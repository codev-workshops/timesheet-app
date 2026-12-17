const express = require('express');
const PDFDocument = require('pdfkit');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { invoiceSchema, updateInvoiceStatusSchema } = require('../validation/schemas');

const router = express.Router();

// All routes require authentication
router.use(authenticateUser);

const INVOICE_COLUMNS = `id, invoice_number, client_id, user_email, status, issue_date, due_date,
  period_start, period_end, hourly_rate, currency, subtotal, tax_rate,
  tax_amount, total, notes, client_name_snapshot, client_address_snapshot,
  created_at, updated_at`;

const VALID_STATUSES = ['draft', 'sent', 'paid', 'void'];

const ALLOWED_TRANSITIONS = {
  draft: ['sent', 'void'],
  sent: ['paid', 'void'],
  paid: [],
  void: []
};

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) return reject(err);
      resolve({
        lastID: this ? this.lastID : undefined,
        changes: this ? this.changes : undefined
      });
    });
  });
}

function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return false;
  }
  const [year, month, day] = str.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
  );
}

function formatDateUTC(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function roundCurrency(value) {
  return Math.round(Number((Number(value) * 100).toPrecision(12))) / 100;
}

const txQueues = new WeakMap();
const inFlightInvoiceCreations = new Set();

function withTransactionQueue(db, fn) {
  const prev = txQueues.get(db) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => next);
  txQueues.set(db, tail);

  return prev.then(async () => {
    try {
      return await fn();
    } finally {
      release();
      if (txQueues.get(db) === tail) {
        txQueues.delete(db);
      }
    }
  });
}

function hasOverlappingInFlight(userEmail, clientId, periodStart, periodEnd) {
  for (const active of inFlightInvoiceCreations) {
    if (
      active.userEmail === userEmail &&
      active.clientId === clientId &&
      active.periodStart <= periodEnd &&
      periodStart <= active.periodEnd
    ) {
      return true;
    }
  }
  return false;
}

function parsePositiveIntId(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return NaN;
  }
  const parsed = parseInt(raw, 10);
  return parsed > 0 ? parsed : NaN;
}

// List invoices for authenticated user
router.get('/', async (req, res) => {
  try {
    const { clientId, status } = req.query;
    const startDate = req.query.startDate || req.query.start;
    const endDate = req.query.endDate || req.query.end;

    let query = `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE user_email = ?`;
    const params = [req.userEmail];

    if (clientId !== undefined && clientId !== '') {
      const clientIdNum = parsePositiveIntId(String(clientId));
      if (isNaN(clientIdNum)) {
        return res.status(400).json({ error: 'Invalid client ID' });
      }
      query += ' AND client_id = ?';
      params.push(clientIdNum);
    }

    if (status !== undefined && status !== '') {
      if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid status filter' });
      }
      query += ' AND status = ?';
      params.push(status);
    }

    if (startDate !== undefined && startDate !== '') {
      if (!isValidIsoDate(String(startDate))) {
        return res.status(400).json({ error: 'Invalid start date (expected YYYY-MM-DD)' });
      }
      query += ' AND issue_date >= ?';
      params.push(String(startDate));
    }

    if (endDate !== undefined && endDate !== '') {
      if (!isValidIsoDate(String(endDate))) {
        return res.status(400).json({ error: 'Invalid end date (expected YYYY-MM-DD)' });
      }
      query += ' AND issue_date <= ?';
      params.push(String(endDate));
    }

    query += ' ORDER BY issue_date DESC, id DESC';

    const db = getDatabase();
    const rows = await dbAll(db, query, params);
    res.json({ invoices: rows });
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create a new invoice from unbilled work entries
router.post('/', async (req, res, next) => {
  const { error, value } = invoiceSchema.validate(req.body);
  if (error) {
    return next(error);
  }

  const { clientId, periodStart, periodEnd, taxRate, dueDate, notes } = value;

  if (hasOverlappingInFlight(req.userEmail, clientId, periodStart, periodEnd)) {
    return res.status(409).json({
      error: 'An invoice creation for this client and period is already in progress'
    });
  }

  const inFlightEntry = { userEmail: req.userEmail, clientId, periodStart, periodEnd };
  inFlightInvoiceCreations.add(inFlightEntry);

  const db = getDatabase();

  try {
    const result = await withTransactionQueue(db, async () => {
      let txStarted = false;
      try {
        await dbRun(db, 'BEGIN TRANSACTION');
        txStarted = true;

        // Verify client ownership
        const client = await dbGet(
          db,
          'SELECT id, name, hourly_rate, currency, billing_address, tax_id FROM clients WHERE id = ? AND user_email = ?',
          [clientId, req.userEmail]
        );

        if (!client) {
          await dbRun(db, 'ROLLBACK');
          txStarted = false;
          return { status: 404, body: { error: 'Client not found' } };
        }

        if (client.hourly_rate == null || Number(client.hourly_rate) <= 0) {
          await dbRun(db, 'ROLLBACK');
          txStarted = false;
          return {
            status: 400,
            body: { error: 'Client must have a positive hourly rate configured' }
          };
        }

        const normalizedDateExpr = `CASE WHEN typeof(we.date) IN ('integer', 'real') THEN date(we.date / 1000, 'unixepoch') ELSE substr(we.date, 1, 10) END`;

        const entries = await dbAll(
          db,
          `SELECT we.id,
                  ${normalizedDateExpr} AS date,
                  we.hours,
                  we.description
           FROM work_entries we
           WHERE we.client_id = ?
             AND we.user_email = ?
             AND (${normalizedDateExpr}) >= ?
             AND (${normalizedDateExpr}) <= ?
             AND NOT EXISTS (
               SELECT 1
               FROM invoice_line_items ili
               JOIN invoices inv ON ili.invoice_id = inv.id
               WHERE ili.work_entry_id = we.id
                 AND inv.status != 'void'
             )
           ORDER BY date ASC, we.id ASC`,
          [clientId, req.userEmail, periodStart, periodEnd]
        );

        if (!entries || entries.length === 0) {
          await dbRun(db, 'ROLLBACK');
          txStarted = false;
          return {
            status: 400,
            body: { error: 'No unbilled work entries found for the specified period' }
          };
        }

        const hourlyRate = Number(client.hourly_rate);
        const lineItemsToInsert = entries.map((entry) => {
          const hours = Number(entry.hours);
          const amount = roundCurrency(hours * hourlyRate);
          const dateStr = typeof entry.date === 'number'
            ? new Date(entry.date).toISOString().split('T')[0]
            : String(entry.date).slice(0, 10);
          return {
            work_entry_id: entry.id,
            hours,
            rate: hourlyRate,
            amount,
            description: entry.description || null,
            date: dateStr
          };
        });

        const subtotal = roundCurrency(lineItemsToInsert.reduce((sum, item) => sum + item.amount, 0));
        const effectiveTaxRate = Number(taxRate || 0);
        const taxAmount = roundCurrency(subtotal * (effectiveTaxRate / 100));
        const total = roundCurrency(subtotal + taxAmount);

        // Allocate invoice number from user_settings
        let settings = await dbGet(
          db,
          'SELECT user_email, invoice_prefix, next_invoice_number, default_payment_terms_days, business_name, business_address FROM user_settings WHERE user_email = ?',
          [req.userEmail]
        );

        if (!settings) {
          await dbRun(
            db,
            'INSERT INTO user_settings (user_email, invoice_prefix, next_invoice_number, default_payment_terms_days) VALUES (?, ?, ?, ?)',
            [req.userEmail, 'INV', 1, 30]
          );
          settings = {
            user_email: req.userEmail,
            invoice_prefix: 'INV',
            next_invoice_number: 1,
            default_payment_terms_days: 30
          };
        }

        const prefix = settings.invoice_prefix || 'INV';
        const seq = settings.next_invoice_number;
        const paymentTermsDays = settings.default_payment_terms_days != null ? Number(settings.default_payment_terms_days) : 30;

        const now = new Date();
        const issueDate = formatDateUTC(now);
        const year = now.getUTCFullYear();
        const invoiceNumber = `${prefix}-${year}-${String(seq).padStart(4, '0')}`;

        const computedDueDate = dueDate || formatDateUTC(
          new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + paymentTermsDays))
        );

        await dbRun(
          db,
          'UPDATE user_settings SET next_invoice_number = next_invoice_number + 1 WHERE user_email = ?',
          [req.userEmail]
        );

        const currency = client.currency || 'USD';
        const insertResult = await dbRun(
          db,
          `INSERT INTO invoices (
            invoice_number, client_id, user_email, status, issue_date, due_date,
            period_start, period_end, hourly_rate, currency, subtotal, tax_rate,
            tax_amount, total, notes, client_name_snapshot, client_address_snapshot
          ) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            invoiceNumber,
            client.id,
            req.userEmail,
            issueDate,
            computedDueDate,
            periodStart,
            periodEnd,
            hourlyRate,
            currency,
            subtotal,
            effectiveTaxRate,
            taxAmount,
            total,
            notes || null,
            client.name,
            client.billing_address || null
          ]
        );

        const invoiceId = insertResult.lastID;

        for (const item of lineItemsToInsert) {
          await dbRun(
            db,
            `INSERT INTO invoice_line_items (
              invoice_id, work_entry_id, hours, rate, amount, description, date
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              invoiceId,
              item.work_entry_id,
              item.hours,
              item.rate,
              item.amount,
              item.description,
              item.date
            ]
          );
        }

        const createdInvoice = await dbGet(
          db,
          `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE id = ? AND user_email = ?`,
          [invoiceId, req.userEmail]
        );

        const lineItems = await dbAll(
          db,
          'SELECT id, invoice_id, work_entry_id, hours, rate, amount, description, date FROM invoice_line_items WHERE invoice_id = ? ORDER BY date ASC, id ASC',
          [invoiceId]
        );

        await dbRun(db, 'COMMIT');
        txStarted = false;

        return {
          status: 201,
          body: {
            message: 'Invoice created successfully',
            invoice: {
              ...createdInvoice,
              lineItems
            }
          }
        };
      } catch (err) {
        if (txStarted) {
          try {
            await dbRun(db, 'ROLLBACK');
          } catch (rollbackErr) {
            console.error('Rollback error:', rollbackErr);
          }
        }
        throw err;
      }
    });

    return res.status(result.status).json(result.body);
  } catch (err) {
    if (
      err &&
      (err.code === 'SQLITE_CONSTRAINT' || (err.message && err.message.includes('UNIQUE constraint failed')))
    ) {
      const msg = err.message || '';
      if (msg.includes('invoice_number')) {
        return res.status(409).json({ error: 'Invoice number already exists' });
      }
      return res.status(409).json({ error: 'One or more work entries are already billed' });
    }

    console.error('Database error:', err);
    res.status(500).json({ error: 'Failed to create invoice' });
  } finally {
    inFlightInvoiceCreations.delete(inFlightEntry);
  }
});

// Download invoice as PDF
router.get('/:id/pdf', async (req, res) => {
  const invoiceId = parsePositiveIntId(req.params.id);
  if (isNaN(invoiceId)) {
    return res.status(400).json({ error: 'Invalid invoice ID' });
  }

  try {
    const db = getDatabase();
    const invoice = await dbGet(
      db,
      `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE id = ? AND user_email = ?`,
      [invoiceId, req.userEmail]
    );

    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const lineItems = await dbAll(
      db,
      'SELECT id, invoice_id, work_entry_id, hours, rate, amount, description, date FROM invoice_line_items WHERE invoice_id = ? ORDER BY date ASC, id ASC',
      [invoiceId]
    );

    const settings = await dbGet(
      db,
      'SELECT business_name, business_address FROM user_settings WHERE user_email = ?',
      [req.userEmail]
    );

    const doc = new PDFDocument({ margin: 50 });
    const safeFilename = String(invoice.invoice_number).replace(/[^a-zA-Z0-9_-]/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.pdf"`);

    doc.pipe(res);

    const currency = invoice.currency || 'USD';
    const fmtMoney = (val) => `${currency} ${Number(val).toFixed(2)}`;

    // Business header
    const businessName = (settings && settings.business_name) || req.userEmail;
    doc.fontSize(20).text(businessName, 50, 50);
    if (settings && settings.business_address) {
      doc.fontSize(10).text(settings.business_address, 50, doc.y + 4);
    }

    // Invoice title & metadata
    doc.fontSize(22).text('INVOICE', 350, 50, { align: 'right', width: 200 });
    doc.fontSize(10)
      .text(`Invoice #: ${invoice.invoice_number}`, 350, 80, { align: 'right', width: 200 })
      .text(`Status: ${String(invoice.status).toUpperCase()}`, 350, 95, { align: 'right', width: 200 })
      .text(`Issue Date: ${invoice.issue_date}`, 350, 110, { align: 'right', width: 200 })
      .text(`Due Date: ${invoice.due_date}`, 350, 125, { align: 'right', width: 200 })
      .text(`Period: ${invoice.period_start} to ${invoice.period_end}`, 350, 140, { align: 'right', width: 200 });

    // Bill To section
    const billToTop = Math.max(doc.y, 165);
    doc.fontSize(12).text('Bill To:', 50, billToTop);
    doc.fontSize(11).text(invoice.client_name_snapshot, 50, doc.y + 4);
    if (invoice.client_address_snapshot) {
      doc.fontSize(10).text(invoice.client_address_snapshot, 50, doc.y + 2);
    }

    doc.moveDown(1.5);

    // Table header
    const drawTableHeader = (y) => {
      doc.fontSize(10)
        .text('Date', 50, y, { width: 80 })
        .text('Description', 135, y, { width: 205 })
        .text('Hours', 345, y, { width: 55, align: 'right' })
        .text('Rate', 405, y, { width: 65, align: 'right' })
        .text('Amount', 475, y, { width: 75, align: 'right' });
      doc.moveTo(50, y + 15).lineTo(550, y + 15).stroke();
      return y + 22;
    };

    let currentY = drawTableHeader(doc.y);

    lineItems.forEach((item) => {
      if (currentY > 700) {
        doc.addPage();
        currentY = drawTableHeader(50);
      }

      const desc = item.description || 'Work entry';
      const descHeight = doc.heightOfString(desc, { width: 205 });
      const rowHeight = Math.max(descHeight, 14) + 6;

      doc.fontSize(10)
        .text(String(item.date), 50, currentY, { width: 80 })
        .text(desc, 135, currentY, { width: 205 })
        .text(Number(item.hours).toFixed(2), 345, currentY, { width: 55, align: 'right' })
        .text(Number(item.rate).toFixed(2), 405, currentY, { width: 65, align: 'right' })
        .text(Number(item.amount).toFixed(2), 475, currentY, { width: 75, align: 'right' });

      currentY += rowHeight;
    });

    // Totals
    if (currentY > 650) {
      doc.addPage();
      currentY = 50;
    }

    doc.moveTo(340, currentY + 6).lineTo(550, currentY + 6).stroke();
    currentY += 16;

    doc.fontSize(10)
      .text('Subtotal:', 340, currentY, { width: 120, align: 'right' })
      .text(fmtMoney(invoice.subtotal), 465, currentY, { width: 85, align: 'right' });
    currentY += 16;

    doc.text(`Tax (${Number(invoice.tax_rate).toFixed(2)}%):`, 340, currentY, { width: 120, align: 'right' })
      .text(fmtMoney(invoice.tax_amount), 465, currentY, { width: 85, align: 'right' });
    currentY += 18;

    doc.fontSize(12)
      .text('Total:', 340, currentY, { width: 120, align: 'right' })
      .text(fmtMoney(invoice.total), 465, currentY, { width: 85, align: 'right' });

    if (invoice.notes) {
      currentY += 35;
      if (currentY > 700) {
        doc.addPage();
        currentY = 50;
      }
      doc.fontSize(11).text('Notes:', 50, currentY);
      doc.fontSize(10).text(invoice.notes, 50, currentY + 15, { width: 500 });
    }

    doc.end();
  } catch (err) {
    console.error('Database error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  }
});

// Get single invoice with line items
router.get('/:id', async (req, res) => {
  const invoiceId = parsePositiveIntId(req.params.id);
  if (isNaN(invoiceId)) {
    return res.status(400).json({ error: 'Invalid invoice ID' });
  }

  try {
    const db = getDatabase();
    const invoice = await dbGet(
      db,
      `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE id = ? AND user_email = ?`,
      [invoiceId, req.userEmail]
    );

    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const lineItems = await dbAll(
      db,
      'SELECT id, invoice_id, work_entry_id, hours, rate, amount, description, date FROM invoice_line_items WHERE invoice_id = ? ORDER BY date ASC, id ASC',
      [invoiceId]
    );

    res.json({
      invoice: {
        ...invoice,
        lineItems
      }
    });
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update invoice status
router.patch('/:id', async (req, res, next) => {
  const invoiceId = parsePositiveIntId(req.params.id);
  if (isNaN(invoiceId)) {
    return res.status(400).json({ error: 'Invalid invoice ID' });
  }

  const { error, value } = updateInvoiceStatusSchema.validate(req.body);
  if (error) {
    return next(error);
  }

  const { status: newStatus } = value;
  const db = getDatabase();

  try {
    const invoice = await dbGet(
      db,
      `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE id = ? AND user_email = ?`,
      [invoiceId, req.userEmail]
    );

    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const allowed = ALLOWED_TRANSITIONS[invoice.status] || [];
    if (!allowed.includes(newStatus)) {
      return res.status(400).json({
        error: `Invalid status transition from '${invoice.status}' to '${newStatus}'`
      });
    }

    if (newStatus === 'void') {
      await withTransactionQueue(db, async () => {
        let voidTxStarted = false;
        try {
          await dbRun(db, 'BEGIN TRANSACTION');
          voidTxStarted = true;

          await dbRun(db, 'DELETE FROM invoice_line_items WHERE invoice_id = ?', [invoiceId]);
          await dbRun(
            db,
            'UPDATE invoices SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_email = ?',
            [newStatus, invoiceId, req.userEmail]
          );

          await dbRun(db, 'COMMIT');
          voidTxStarted = false;
        } catch (voidErr) {
          if (voidTxStarted) {
            try {
              await dbRun(db, 'ROLLBACK');
            } catch (rollbackErr) {
              console.error('Rollback error:', rollbackErr);
            }
          }
          throw voidErr;
        }
      });
    } else {
      await dbRun(
        db,
        'UPDATE invoices SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_email = ?',
        [newStatus, invoiceId, req.userEmail]
      );
    }

    const updatedInvoice = await dbGet(
      db,
      `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE id = ? AND user_email = ?`,
      [invoiceId, req.userEmail]
    );

    const lineItems = await dbAll(
      db,
      'SELECT id, invoice_id, work_entry_id, hours, rate, amount, description, date FROM invoice_line_items WHERE invoice_id = ? ORDER BY date ASC, id ASC',
      [invoiceId]
    );

    res.json({
      message: 'Invoice status updated successfully',
      invoice: {
        ...updatedInvoice,
        lineItems
      }
    });
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ error: 'Failed to update invoice status' });
  }
});

// Delete a draft invoice
router.delete('/:id', async (req, res) => {
  const invoiceId = parsePositiveIntId(req.params.id);
  if (isNaN(invoiceId)) {
    return res.status(400).json({ error: 'Invalid invoice ID' });
  }

  const db = getDatabase();

  try {
    const invoice = await dbGet(
      db,
      'SELECT id, status FROM invoices WHERE id = ? AND user_email = ?',
      [invoiceId, req.userEmail]
    );

    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    if (invoice.status !== 'draft') {
      return res.status(400).json({ error: 'Only draft invoices can be deleted' });
    }

    await withTransactionQueue(db, async () => {
      let delTxStarted = false;
      try {
        await dbRun(db, 'BEGIN TRANSACTION');
        delTxStarted = true;

        await dbRun(db, 'DELETE FROM invoice_line_items WHERE invoice_id = ?', [invoiceId]);
        await dbRun(db, 'DELETE FROM invoices WHERE id = ? AND user_email = ?', [invoiceId, req.userEmail]);

        await dbRun(db, 'COMMIT');
        delTxStarted = false;
      } catch (delErr) {
        if (delTxStarted) {
          try {
            await dbRun(db, 'ROLLBACK');
          } catch (rollbackErr) {
            console.error('Rollback error:', rollbackErr);
          }
        }
        throw delErr;
      }
    });

    res.json({ message: 'Invoice deleted successfully' });
  } catch (err) {
    console.error('Database error:', err);
    res.status(500).json({ error: 'Failed to delete invoice' });
  }
});

module.exports = router;

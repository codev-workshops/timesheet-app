const express = require('express');
const { getDatabase } = require('../database/init');
const { workEntryDateColumn } = require('../database/workEntryDate');
const { authenticateUser } = require('../middleware/auth');
const { createObjectCsvStringifier } = require('csv-writer');
const PDFDocument = require('pdfkit');

const router = express.Router();

const CSV_FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

// Prefix values that spreadsheet apps would interpret as formulas (CSV/formula injection).
function sanitizeCsvValue(value) {
  if (typeof value === 'string' && CSV_FORMULA_PREFIXES.some(prefix => value.startsWith(prefix))) {
    return `'${value}`;
  }
  return value;
}

function sanitizeCsvRecord(record) {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, sanitizeCsvValue(value)])
  );
}

const REPORT_COLUMNS = `id, hours, description, ${workEntryDateColumn}, created_at, updated_at`;
const EXPORT_COLUMNS = `hours, description, ${workEntryDateColumn}, created_at`;

function sendInternalError(res, err) {
  console.error('Database error:', err);
  return res.status(500).json({ error: 'Internal server error' });
}

function sumHours(workEntries) {
  return workEntries.reduce((sum, entry) => sum + Number.parseFloat(entry.hours), 0);
}

function reportFilename(client, extension) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `${client.name.replace(/[^a-zA-Z0-9]/g, '_')}_report_${timestamp}.${extension}`;
}

// Validates :clientId, loads the shared client and the requesting user's work
// entries for it, then calls onLoaded(client, workEntries). Sends 400/404/500 itself.
function withClientWorkEntries(req, res, columns, onLoaded) {
  const clientId = Number.parseInt(req.params.clientId);

  if (Number.isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }

  const db = getDatabase();

  db.get(
    'SELECT id, name FROM clients WHERE id = ?',
    [clientId],
    (err, client) => {
      if (err) {
        return sendInternalError(res, err);
      }

      if (!client) {
        return res.status(404).json({ error: 'Client not found' });
      }

      db.all(
        `SELECT ${columns}
         FROM work_entries we
         WHERE client_id = ? AND user_email = ? 
         ORDER BY date DESC`,
        [clientId, req.userEmail],
        (err, workEntries) => {
          if (err) {
            return sendInternalError(res, err);
          }

          onLoaded(client, workEntries);
        }
      );
    }
  );
}

// All routes require authentication
router.use(authenticateUser);

// Get hourly report for specific client
router.get('/client/:clientId', (req, res) => {
  withClientWorkEntries(req, res, REPORT_COLUMNS, (client, workEntries) => {
    res.json({
      client: client,
      workEntries: workEntries,
      totalHours: sumHours(workEntries),
      entryCount: workEntries.length
    });
  });
});

// Export client report as CSV
router.get('/export/csv/:clientId', (req, res) => {
  withClientWorkEntries(req, res, EXPORT_COLUMNS, (client, workEntries) => {
    const filename = reportFilename(client, 'csv');

    let csv;
    try {
      const csvStringifier = createObjectCsvStringifier({
        header: [
          { id: 'date', title: 'Date' },
          { id: 'hours', title: 'Hours' },
          { id: 'description', title: 'Description' },
          { id: 'created_at', title: 'Created At' }
        ]
      });
      csv = csvStringifier.getHeaderString() +
        csvStringifier.stringifyRecords(workEntries.map(sanitizeCsvRecord));
    } catch (error) {
      console.error('Error creating CSV:', error);
      return res.status(500).json({ error: 'Failed to generate CSV report' });
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  });
});

// Export client report as PDF
router.get('/export/pdf/:clientId', (req, res) => {
  withClientWorkEntries(req, res, EXPORT_COLUMNS, (client, workEntries) => {
    // Create PDF
    const doc = new PDFDocument();
    const filename = reportFilename(client, 'pdf');

    // Set response headers
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    // Pipe PDF to response
    doc.pipe(res);

    // Add content to PDF
    doc.fontSize(20).text(`Time Report for ${client.name}`, { align: 'center' });
    doc.moveDown();

    const totalHours = sumHours(workEntries);
    doc.fontSize(14).text(`Total Hours: ${totalHours.toFixed(2)}`);
    doc.text(`Total Entries: ${workEntries.length}`);
    doc.text(`Generated: ${new Date().toLocaleString()}`);
    doc.moveDown();

    // Add table header
    doc.fontSize(12).text('Date', 50, doc.y, { width: 100 });
    doc.text('Hours', 150, doc.y - 15, { width: 80 });
    doc.text('Description', 230, doc.y - 15, { width: 300 });
    doc.moveDown();

    // Add horizontal line
    doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
    doc.moveDown(0.5);

    // Add work entries
    workEntries.forEach((entry, index) => {
      // Check if we need a new page
      if (doc.y > 700) {
        doc.addPage();
      }

      const y = doc.y;
      doc.text(entry.date, 50, y, { width: 100 });
      doc.text(entry.hours.toString(), 150, y, { width: 80 });
      doc.text(entry.description || 'No description', 230, y, { width: 300 });
      doc.moveDown();

      // Add separator line every 5 entries
      if ((index + 1) % 5 === 0) {
        doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
        doc.moveDown(0.5);
      }
    });

    // Finalize PDF
    doc.end();
  });
});

module.exports = router;

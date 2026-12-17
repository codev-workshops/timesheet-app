const request = require('supertest');
const express = require('express');
const invoiceRoutes = require('../../routes/invoices');
const clientRoutes = require('../../routes/clients');
const workEntryRoutes = require('../../routes/workEntries');
const { getDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');
const { createMockDatabase } = require('../helpers/mockInvoiceDb');

jest.mock('../../database/init');
jest.mock('../../middleware/auth', () => ({
  authenticateUser: (req, res, next) => {
    req.userEmail = req.headers['x-user-email'] || 'user-a@example.com';
    next();
  }
}));

const app = express();
app.use(express.json());
app.use('/api/invoices', invoiceRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/work-entries', workEntryRoutes);
app.use(errorHandler);

const USER_A = 'user-a@example.com';
const USER_B = 'user-b@example.com';

function binaryParser(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('Invoice Routes & End-to-End Billing Workflows', () => {
  let mockDb;

  beforeEach(() => {
    mockDb = createMockDatabase();
    mockDb.seedUser(USER_A);
    mockDb.seedUser(USER_B);
    getDatabase.mockReturnValue(mockDb);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('1. Invoice Creation Happy Path (POST /api/invoices)', () => {
    test('should create an invoice with line items, client snapshots, tax, and totals', async () => {
      const client = mockDb.seedClient({
        name: 'Acme Corp',
        address: '100 Main St, Austin, TX 78701',
        hourly_rate: 120,
        currency: 'USD',
        user_email: USER_A
      });

      const entry1 = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 4,
        description: 'Backend API design',
        date: '2026-01-05'
      });
      const entry2 = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 2.5,
        description: 'Database migration',
        date: '2026-01-12'
      });
      // Entry outside period should NOT be included
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 8,
        description: 'February work',
        date: '2026-02-02'
      });

      const res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: 10,
          dueDate: '2026-02-15',
          notes: 'Net 15 terms'
        });

      expect(res.status).toBe(201);
      expect(res.body.message).toBe('Invoice created successfully');

      const { invoice } = res.body;
      expect(invoice).toBeDefined();
      expect(invoice.id).toBeDefined();
      expect(invoice.status).toBe('draft');
      expect(invoice.client_id).toBe(client.id);
      expect(invoice.period_start).toBe('2026-01-01');
      expect(invoice.period_end).toBe('2026-01-31');
      expect(invoice.client_name_snapshot).toBe('Acme Corp');
      expect(invoice.client_address_snapshot).toBe('100 Main St, Austin, TX 78701');
      expect(Number(invoice.hourly_rate)).toBe(120);
      expect(invoice.currency).toBe('USD');
      expect(Number(invoice.subtotal)).toBe(780);
      expect(Number(invoice.tax_rate)).toBe(10);
      expect(Number(invoice.tax_amount)).toBe(78);
      expect(Number(invoice.total)).toBe(858);
      expect(invoice.due_date).toBe('2026-02-15');
      expect(invoice.notes).toBe('Net 15 terms');

      expect(Array.isArray(invoice.lineItems)).toBe(true);
      expect(invoice.lineItems).toHaveLength(2);
      const entryIds = invoice.lineItems.map((li) => li.work_entry_id);
      expect(entryIds).toEqual(expect.arrayContaining([entry1.id, entry2.id]));
      const amounts = invoice.lineItems.map((li) => Number(li.amount));
      expect(amounts).toEqual(expect.arrayContaining([480, 300]));
    });

    test('should preserve client snapshot fields even after client is modified', async () => {
      const client = mockDb.seedClient({
        name: 'Original Name LLC',
        address: '10 Old Rd',
        hourly_rate: 150,
        currency: 'EUR',
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 2,
        description: 'Discovery',
        date: '2026-01-10'
      });

      const createRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });

      expect(createRes.status).toBe(201);
      const invoiceId = createRes.body.invoice.id;

      // Mutate client record directly to simulate a later client update
      client.name = 'Renamed Corp';
      client.address = '999 New Blvd';
      client.hourly_rate = 250;
      client.currency = 'GBP';

      const getRes = await request(app)
        .get(`/api/invoices/${invoiceId}`)
        .set('x-user-email', USER_A);

      expect(getRes.status).toBe(200);
      expect(getRes.body.invoice.client_name_snapshot).toBe('Original Name LLC');
      expect(getRes.body.invoice.client_address_snapshot).toBe('10 Old Rd');
      expect(Number(getRes.body.invoice.hourly_rate)).toBe(150);
      expect(getRes.body.invoice.currency).toBe('EUR');
    });

    test('should return 400 on validation errors and 404 for unknown client', async () => {
      const missingFields = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({ periodStart: '2026-01-01' });
      expect(missingFields.status).toBe(400);

      const unknownClient = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: 9999,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(unknownClient.status).toBe(404);
    });

    test('should list invoices with filters via GET /api/invoices and fetch detail via GET /api/invoices/:id', async () => {
      const client1 = mockDb.seedClient({ name: 'Client 1', hourly_rate: 100, user_email: USER_A });
      const client2 = mockDb.seedClient({ name: 'Client 2', hourly_rate: 200, user_email: USER_A });

      mockDb.seedWorkEntry({ client_id: client1.id, user_email: USER_A, hours: 3, date: '2026-01-10' });
      mockDb.seedWorkEntry({ client_id: client2.id, user_email: USER_A, hours: 5, date: '2026-02-10' });

      const inv1Res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({ clientId: client1.id, periodStart: '2026-01-01', periodEnd: '2026-01-31' });
      expect(inv1Res.status).toBe(201);

      const inv2Res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({ clientId: client2.id, periodStart: '2026-02-01', periodEnd: '2026-02-28' });
      expect(inv2Res.status).toBe(201);

      // Mark invoice 1 as sent
      await request(app)
        .patch(`/api/invoices/${inv1Res.body.invoice.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });

      const allRes = await request(app).get('/api/invoices').set('x-user-email', USER_A);
      expect(allRes.status).toBe(200);
      expect(allRes.body.invoices).toHaveLength(2);

      const byClientRes = await request(app)
        .get(`/api/invoices?clientId=${client1.id}`)
        .set('x-user-email', USER_A);
      expect(byClientRes.status).toBe(200);
      expect(byClientRes.body.invoices).toHaveLength(1);
      expect(byClientRes.body.invoices[0].id).toBe(inv1Res.body.invoice.id);

      const byStatusRes = await request(app)
        .get('/api/invoices?status=sent')
        .set('x-user-email', USER_A);
      expect(byStatusRes.status).toBe(200);
      expect(byStatusRes.body.invoices).toHaveLength(1);
      expect(byStatusRes.body.invoices[0].status).toBe('sent');

      const invalidIdRes = await request(app)
        .get('/api/invoices/not-a-number')
        .set('x-user-email', USER_A);
      expect(invalidIdRes.status).toBe(400);

      const notFoundRes = await request(app)
        .get('/api/invoices/99999')
        .set('x-user-email', USER_A);
      expect(notFoundRes.status).toBe(404);
    });
  });

  describe('2. Missing or Invalid Client Hourly Rate (400)', () => {
    test('should return 400 when client hourly_rate is null', async () => {
      const client = mockDb.seedClient({
        name: 'No Rate Client',
        hourly_rate: null,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 5,
        date: '2026-01-10'
      });

      const res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
      expect(mockDb.getTable('invoices')).toHaveLength(0);
    });

    test('should return 400 when client hourly_rate is zero or negative', async () => {
      const zeroRateClient = mockDb.seedClient({
        name: 'Zero Rate Client',
        hourly_rate: 0,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: zeroRateClient.id,
        user_email: USER_A,
        hours: 3,
        date: '2026-01-10'
      });

      const zeroRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: zeroRateClient.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(zeroRes.status).toBe(400);

      const negRateClient = mockDb.seedClient({
        name: 'Negative Rate Client',
        hourly_rate: -25,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: negRateClient.id,
        user_email: USER_A,
        hours: 3,
        date: '2026-01-10'
      });

      const negRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: negRateClient.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(negRes.status).toBe(400);
    });
  });

  describe('3. Empty Period Rejection (400)', () => {
    test('should return 400 when no unbilled work entries exist in the period', async () => {
      const client = mockDb.seedClient({
        name: 'Empty Period Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      // Work entry exists outside the requested date range
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 4,
        date: '2026-03-15'
      });

      const res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
      expect(mockDb.getTable('invoices')).toHaveLength(0);
    });
  });

  describe('4. Double-Billing Prevention (Exclusion & 409 UNIQUE Constraint)', () => {
    test('should exclude already-billed work entries from subsequent invoices', async () => {
      const client = mockDb.seedClient({
        name: 'Repeat Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      const entry1 = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 4,
        description: 'Week 1',
        date: '2026-01-05'
      });

      // First invoice bills entry1
      const firstRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(firstRes.status).toBe(201);
      expect(firstRes.body.invoice.lineItems).toHaveLength(1);

      // Creating another invoice for the same period with no new entries returns 400
      const duplicatePeriodRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(duplicatePeriodRes.status).toBe(400);

      // Adding a new entry in the same period bills ONLY the new unbilled entry
      const entry2 = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 6,
        description: 'Week 2',
        date: '2026-01-18'
      });

      const secondRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(secondRes.status).toBe(201);
      expect(secondRes.body.invoice.lineItems).toHaveLength(1);
      expect(secondRes.body.invoice.lineItems[0].work_entry_id).toBe(entry2.id);
      expect(secondRes.body.invoice.lineItems[0].work_entry_id).not.toBe(entry1.id);
      expect(Number(secondRes.body.invoice.subtotal)).toBe(600);
    });

    test('should return 409 on UNIQUE constraint violation on work_entry_id and roll back', async () => {
      const client = mockDb.seedClient({
        name: 'Race Condition Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      const entry = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 5,
        description: 'Concurrent entry',
        date: '2026-01-15'
      });

      // Simulate a concurrent request inserting a line item for this work_entry_id
      // right before this request inserts into invoice_line_items
      mockDb.setBeforeInsertLineItemHook((row, state) => {
        state.invoice_line_items.push({
          id: 999,
          invoice_id: 888,
          work_entry_id: entry.id,
          date: entry.date,
          description: entry.description,
          hours: entry.hours,
          rate: 100,
          amount: 500,
          created_at: new Date().toISOString()
        });
      });

      const res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });

      expect(res.status).toBe(409);
      expect(res.body.error).toBeDefined();
      // Transaction rolled back: no orphan invoice should remain
      expect(mockDb.getTable('invoices')).toHaveLength(0);
    });
  });

  describe('5. Status Transition Rules (PATCH /api/invoices/:id)', () => {
    async function createDraftInvoice() {
      const client = mockDb.seedClient({
        name: 'Status Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 2,
        date: '2026-01-10'
      });
      const res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(res.status).toBe(201);
      return res.body.invoice;
    }

    test('should allow draft -> sent -> paid transitions', async () => {
      const draft = await createDraftInvoice();

      const sentRes = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });
      expect(sentRes.status).toBe(200);
      expect(sentRes.body.message).toBe('Invoice status updated successfully');
      expect(sentRes.body.invoice.status).toBe('sent');
      expect(Array.isArray(sentRes.body.invoice.lineItems)).toBe(true);

      const paidRes = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'paid' });
      expect(paidRes.status).toBe(200);
      expect(paidRes.body.invoice.status).toBe('paid');
    });

    test('should allow draft -> void and sent -> void transitions', async () => {
      const draft1 = await createDraftInvoice();
      const voidFromDraft = await request(app)
        .patch(`/api/invoices/${draft1.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'void' });
      expect(voidFromDraft.status).toBe(200);
      expect(voidFromDraft.body.invoice.status).toBe('void');

      const draft2 = await createDraftInvoice();
      await request(app)
        .patch(`/api/invoices/${draft2.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });
      const voidFromSent = await request(app)
        .patch(`/api/invoices/${draft2.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'void' });
      expect(voidFromSent.status).toBe(200);
      expect(voidFromSent.body.invoice.status).toBe('void');
    });

    test('should reject disallowed status transitions with 400', async () => {
      // draft -> paid is disallowed
      const draft = await createDraftInvoice();
      const draftToPaid = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'paid' });
      expect(draftToPaid.status).toBe(400);

      // sent -> draft is disallowed
      await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });
      const sentToDraft = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'draft' });
      expect(sentToDraft.status).toBe(400);

      // paid -> void and paid -> sent are disallowed
      await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'paid' });
      const paidToVoid = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'void' });
      expect(paidToVoid.status).toBe(400);

      const paidToSent = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });
      expect(paidToSent.status).toBe(400);

      // void -> sent and void -> paid are disallowed
      const draftForVoid = await createDraftInvoice();
      await request(app)
        .patch(`/api/invoices/${draftForVoid.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'void' });

      const voidToSent = await request(app)
        .patch(`/api/invoices/${draftForVoid.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });
      expect(voidToSent.status).toBe(400);

      const voidToPaid = await request(app)
        .patch(`/api/invoices/${draftForVoid.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'paid' });
      expect(voidToPaid.status).toBe(400);
    });

    test('should reject content edits and extra fields on PATCH /api/invoices/:id with 400', async () => {
      const draft = await createDraftInvoice();

      // Extra field alongside status
      const withExtraField = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent', notes: 'Tampered notes' });
      expect(withExtraField.status).toBe(400);

      // Move to sent, then attempt content-only edit
      await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });

      const contentEditOnSent = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ notes: 'Edited after send', subtotal: 1 });
      expect(contentEditOnSent.status).toBe(400);

      const invalidStatus = await request(app)
        .patch(`/api/invoices/${draft.id}`)
        .set('x-user-email', USER_A)
        .send({ status: 'cancelled' });
      expect(invalidStatus.status).toBe(400);
    });
  });

  describe('6. Voiding Releases Work Entries', () => {
    test('should delete invoice_line_items on void while keeping invoice record, allowing re-billing', async () => {
      const client = mockDb.seedClient({
        name: 'Voidable Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      const entry = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 5,
        description: 'Re-billable work',
        date: '2026-01-12'
      });

      const firstRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(firstRes.status).toBe(201);
      const firstInvoiceId = firstRes.body.invoice.id;

      // Transition to sent, then void
      await request(app)
        .patch(`/api/invoices/${firstInvoiceId}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });

      const voidRes = await request(app)
        .patch(`/api/invoices/${firstInvoiceId}`)
        .set('x-user-email', USER_A)
        .send({ status: 'void' });
      expect(voidRes.status).toBe(200);
      expect(voidRes.body.invoice.status).toBe('void');
      expect(voidRes.body.invoice.lineItems).toEqual([]);

      // Invoice record remains in DB, but line items are deleted
      const storedInvoices = mockDb.getTable('invoices');
      expect(storedInvoices).toHaveLength(1);
      expect(storedInvoices[0].status).toBe('void');
      expect(mockDb.getTable('invoice_line_items')).toHaveLength(0);

      // The released work entry can now be billed on a new invoice
      const secondRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(secondRes.status).toBe(201);
      expect(secondRes.body.invoice.id).not.toBe(firstInvoiceId);
      expect(secondRes.body.invoice.lineItems).toHaveLength(1);
      expect(secondRes.body.invoice.lineItems[0].work_entry_id).toBe(entry.id);
    });
  });

  describe('7. Billed Work Entry Guard (409 on PUT/DELETE /api/work-entries/:id)', () => {
    test('should return 409 when editing or deleting a work entry linked to a non-void invoice', async () => {
      const client = mockDb.seedClient({
        name: 'Locked Entry Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      const billedEntry = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 4,
        description: 'Billed task',
        date: '2026-01-10'
      });
      const unbilledEntry = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 2,
        description: 'Unbilled task',
        date: '2026-02-10'
      });

      const invRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(invRes.status).toBe(201);
      const invoiceId = invRes.body.invoice.id;

      // Draft invoice blocks edit and delete with 409
      const putOnDraft = await request(app)
        .put(`/api/work-entries/${billedEntry.id}`)
        .set('x-user-email', USER_A)
        .send({ hours: 6 });
      expect(putOnDraft.status).toBe(409);

      const deleteOnDraft = await request(app)
        .delete(`/api/work-entries/${billedEntry.id}`)
        .set('x-user-email', USER_A);
      expect(deleteOnDraft.status).toBe(409);

      // Sent invoice still blocks edit and delete with 409
      await request(app)
        .patch(`/api/invoices/${invoiceId}`)
        .set('x-user-email', USER_A)
        .send({ status: 'sent' });

      const putOnSent = await request(app)
        .put(`/api/work-entries/${billedEntry.id}`)
        .set('x-user-email', USER_A)
        .send({ hours: 6 });
      expect(putOnSent.status).toBe(409);

      const deleteOnSent = await request(app)
        .delete(`/api/work-entries/${billedEntry.id}`)
        .set('x-user-email', USER_A);
      expect(deleteOnSent.status).toBe(409);

      // Unbilled entry can still be updated and deleted normally
      const putUnbilled = await request(app)
        .put(`/api/work-entries/${unbilledEntry.id}`)
        .set('x-user-email', USER_A)
        .send({ hours: 3 });
      expect(putUnbilled.status).toBe(200);

      const deleteUnbilled = await request(app)
        .delete(`/api/work-entries/${unbilledEntry.id}`)
        .set('x-user-email', USER_A);
      expect(deleteUnbilled.status).toBe(200);

      // After voiding the invoice, the previously billed entry can be edited and deleted again
      await request(app)
        .patch(`/api/invoices/${invoiceId}`)
        .set('x-user-email', USER_A)
        .send({ status: 'void' });

      const putAfterVoid = await request(app)
        .put(`/api/work-entries/${billedEntry.id}`)
        .set('x-user-email', USER_A)
        .send({ hours: 5 });
      expect(putAfterVoid.status).toBe(200);

      const deleteAfterVoid = await request(app)
        .delete(`/api/work-entries/${billedEntry.id}`)
        .set('x-user-email', USER_A);
      expect(deleteAfterVoid.status).toBe(200);
    });
  });

  describe('8. Per-Line Rounding Correctness', () => {
    test('should round each line item to 2 decimals before summing (no floating-point drift)', async () => {
      // 3 lines of 0.33h * 100.01 = 33.0033 each -> 33.00 per line -> subtotal = 99.00
      // (Unrounded sum would be 0.99 * 100.01 = 99.0099 -> 99.01, proving per-line rounding)
      const client = mockDb.seedClient({
        name: 'Precision Client',
        hourly_rate: 100.01,
        user_email: USER_A
      });

      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 0.33, date: '2026-01-01' });
      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 0.33, date: '2026-01-02' });
      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 0.33, date: '2026-01-03' });

      const res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: 8.25
        });

      expect(res.status).toBe(201);
      const { invoice } = res.body;

      expect(invoice.lineItems).toHaveLength(3);
      invoice.lineItems.forEach((li) => {
        expect(Number(li.amount)).toBe(33);
      });

      // subtotal = 33 + 33 + 33 = 99.00
      // taxAmount = Math.round(99 * 0.0825 * 100) / 100 = Math.round(816.75) / 100 = 8.17
      // total = 99.00 + 8.17 = 107.17
      expect(Number(invoice.subtotal)).toBe(99);
      expect(Number(invoice.tax_amount)).toBe(8.17);
      expect(Number(invoice.total)).toBe(107.17);
    });

    test('should correctly round 1.5 * 33.33 and 2.25 * 33.33 without floating-point artifacts', async () => {
      const client = mockDb.seedClient({
        name: 'Fractional Rate Client',
        hourly_rate: 33.33,
        user_email: USER_A
      });

      // 1.5 * 33.33 = 49.995 -> Math.round(4999.5) / 100 = 50.00
      // 2.25 * 33.33 = 74.9925 -> Math.round(7499.25) / 100 = 74.99
      // subtotal = 124.99
      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 1.5, date: '2026-01-05' });
      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 2.25, date: '2026-01-06' });

      const res = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: 7.5
        });

      expect(res.status).toBe(201);
      const { invoice } = res.body;

      const amounts = invoice.lineItems.map((li) => Number(li.amount)).sort((a, b) => a - b);
      expect(amounts).toEqual([50, 74.99]);
      expect(Number(invoice.subtotal)).toBe(124.99);
      // taxAmount = Math.round(124.99 * 0.075 * 100) / 100 = Math.round(937.425) / 100 = 9.37
      expect(Number(invoice.tax_amount)).toBe(9.37);
      expect(Number(invoice.total)).toBe(134.36);
    });
  });

  describe('9. Invoice Number Sequencing', () => {
    test('should allocate sequential invoice numbers with default INV prefix', async () => {
      const year = new Date().getFullYear();
      const client = mockDb.seedClient({
        name: 'Seq Client',
        hourly_rate: 100,
        user_email: USER_A
      });

      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 1, date: '2026-01-05' });
      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 2, date: '2026-02-05' });

      const res1 = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({ clientId: client.id, periodStart: '2026-01-01', periodEnd: '2026-01-31' });
      expect(res1.status).toBe(201);
      expect(res1.body.invoice.invoice_number).toBe(`INV-${year}-0001`);

      const res2 = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({ clientId: client.id, periodStart: '2026-02-01', periodEnd: '2026-02-28' });
      expect(res2.status).toBe(201);
      expect(res2.body.invoice.invoice_number).toBe(`INV-${year}-0002`);
    });

    test('should use custom invoice_prefix and next_invoice_number from user_settings', async () => {
      const year = new Date().getFullYear();
      mockDb.seedUserSettings({
        user_email: USER_A,
        invoice_prefix: 'ACME',
        next_invoice_number: 42
      });

      const client = mockDb.seedClient({
        name: 'Custom Prefix Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 1, date: '2026-01-05' });
      mockDb.seedWorkEntry({ client_id: client.id, user_email: USER_A, hours: 2, date: '2026-02-05' });

      const res1 = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({ clientId: client.id, periodStart: '2026-01-01', periodEnd: '2026-01-31' });
      expect(res1.status).toBe(201);
      expect(res1.body.invoice.invoice_number).toBe(`ACME-${year}-0042`);

      const res2 = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({ clientId: client.id, periodStart: '2026-02-01', periodEnd: '2026-02-28' });
      expect(res2.status).toBe(201);
      expect(res2.body.invoice.invoice_number).toBe(`ACME-${year}-0043`);
    });
  });

  describe('10. Ownership Isolation (Multi-Tenant Security)', () => {
    test('User B cannot view, update, delete, download PDF, create invoice, or preview unbilled for User A resources', async () => {
      const clientA = mockDb.seedClient({
        name: 'User A Client',
        hourly_rate: 150,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: clientA.id,
        user_email: USER_A,
        hours: 4,
        date: '2026-01-10'
      });

      const createRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: clientA.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(createRes.status).toBe(201);
      const invoiceA = createRes.body.invoice;

      // User B listing invoices should NOT see User A's invoice
      const listB = await request(app)
        .get('/api/invoices')
        .set('x-user-email', USER_B);
      expect(listB.status).toBe(200);
      expect(listB.body.invoices).toEqual([]);

      // User B cannot GET User A's invoice
      const getB = await request(app)
        .get(`/api/invoices/${invoiceA.id}`)
        .set('x-user-email', USER_B);
      expect(getB.status).toBe(404);

      // User B cannot PATCH User A's invoice
      const patchB = await request(app)
        .patch(`/api/invoices/${invoiceA.id}`)
        .set('x-user-email', USER_B)
        .send({ status: 'sent' });
      expect(patchB.status).toBe(404);

      // User B cannot DELETE User A's draft invoice
      const deleteB = await request(app)
        .delete(`/api/invoices/${invoiceA.id}`)
        .set('x-user-email', USER_B);
      expect(deleteB.status).toBe(404);

      // User B cannot download PDF of User A's invoice
      const pdfB = await request(app)
        .get(`/api/invoices/${invoiceA.id}/pdf`)
        .set('x-user-email', USER_B);
      expect(pdfB.status).toBe(404);

      // User B cannot create an invoice for User A's client
      const createForClientAByB = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_B)
        .send({
          clientId: clientA.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(createForClientAByB.status).toBe(404);

      // User B cannot preview unbilled entries for User A's client
      const unbilledB = await request(app)
        .get(`/api/clients/${clientA.id}/unbilled?start=2026-01-01&end=2026-01-31`)
        .set('x-user-email', USER_B);
      expect(unbilledB.status).toBe(404);
    });
  });

  describe('11. Draft Deletion (DELETE /api/invoices/:id)', () => {
    test('should delete a draft invoice and its line items, releasing entries', async () => {
      const client = mockDb.seedClient({
        name: 'Delete Draft Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 3,
        date: '2026-01-10'
      });

      const createRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(createRes.status).toBe(201);
      const invoiceId = createRes.body.invoice.id;

      const deleteRes = await request(app)
        .delete(`/api/invoices/${invoiceId}`)
        .set('x-user-email', USER_A);
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body.message).toBe('Invoice deleted successfully');

      expect(mockDb.getTable('invoices')).toHaveLength(0);
      expect(mockDb.getTable('invoice_line_items')).toHaveLength(0);

      // Work entry is released and can be billed again
      const rebillRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });
      expect(rebillRes.status).toBe(201);
    });

    test('should return 400 when attempting to delete sent, paid, or void invoices', async () => {
      async function createWithStatus(targetStatus) {
        const client = mockDb.seedClient({
          name: `Client ${targetStatus}`,
          hourly_rate: 100,
          user_email: USER_A
        });
        mockDb.seedWorkEntry({
          client_id: client.id,
          user_email: USER_A,
          hours: 2,
          date: '2026-01-10'
        });
        const res = await request(app)
          .post('/api/invoices')
          .set('x-user-email', USER_A)
          .send({
            clientId: client.id,
            periodStart: '2026-01-01',
            periodEnd: '2026-01-31'
          });
        const id = res.body.invoice.id;
        if (targetStatus === 'sent' || targetStatus === 'paid') {
          await request(app)
            .patch(`/api/invoices/${id}`)
            .set('x-user-email', USER_A)
            .send({ status: 'sent' });
        }
        if (targetStatus === 'paid') {
          await request(app)
            .patch(`/api/invoices/${id}`)
            .set('x-user-email', USER_A)
            .send({ status: 'paid' });
        }
        if (targetStatus === 'void') {
          await request(app)
            .patch(`/api/invoices/${id}`)
            .set('x-user-email', USER_A)
            .send({ status: 'void' });
        }
        return id;
      }

      const sentId = await createWithStatus('sent');
      const paidId = await createWithStatus('paid');
      const voidId = await createWithStatus('void');

      const delSent = await request(app).delete(`/api/invoices/${sentId}`).set('x-user-email', USER_A);
      expect(delSent.status).toBe(400);

      const delPaid = await request(app).delete(`/api/invoices/${paidId}`).set('x-user-email', USER_A);
      expect(delPaid.status).toBe(400);

      const delVoid = await request(app).delete(`/api/invoices/${voidId}`).set('x-user-email', USER_A);
      expect(delVoid.status).toBe(400);

      // All three invoices must still exist
      expect(mockDb.getTable('invoices')).toHaveLength(3);
    });

    test('should return 400 for invalid ID and 404 for non-existent invoice on DELETE', async () => {
      const invalidRes = await request(app)
        .delete('/api/invoices/abc')
        .set('x-user-email', USER_A);
      expect(invalidRes.status).toBe(400);

      const notFoundRes = await request(app)
        .delete('/api/invoices/9999')
        .set('x-user-email', USER_A);
      expect(notFoundRes.status).toBe(404);
    });
  });

  describe('12. Invoice PDF Export (GET /api/invoices/:id/pdf)', () => {
    test('should return 200 with application/pdf and attachment Content-Disposition header', async () => {
      const client = mockDb.seedClient({
        name: 'PDF Client',
        address: '742 Evergreen Terrace',
        hourly_rate: 125,
        currency: 'USD',
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 4,
        description: 'PDF Deliverable',
        date: '2026-01-20'
      });

      const createRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
          taxRate: 5,
          notes: 'Thank you for your business'
        });
      expect(createRes.status).toBe(201);
      const { id, invoice_number: invoiceNumber } = createRes.body.invoice;

      const pdfRes = await request(app)
        .get(`/api/invoices/${id}/pdf`)
        .set('x-user-email', USER_A)
        .buffer(true)
        .parse(binaryParser);

      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers['content-type']).toMatch(/application\/pdf/);
      expect(pdfRes.headers['content-disposition']).toMatch(
        new RegExp(`attachment;\\s*filename="?${invoiceNumber}\\.pdf"?`)
      );
      expect(Buffer.isBuffer(pdfRes.body)).toBe(true);
      expect(pdfRes.body.length).toBeGreaterThan(0);
      expect(pdfRes.body.slice(0, 5).toString('utf8')).toBe('%PDF-');
    });

    test('should return 400 for invalid invoice ID and 404 for unknown invoice on PDF export', async () => {
      const invalidRes = await request(app)
        .get('/api/invoices/invalid/pdf')
        .set('x-user-email', USER_A);
      expect(invalidRes.status).toBe(400);

      const notFoundRes = await request(app)
        .get('/api/invoices/9999/pdf')
        .set('x-user-email', USER_A);
      expect(notFoundRes.status).toBe(404);
    });
  });

  describe('13. Unbilled Work Entries Preview (GET /api/clients/:id/unbilled)', () => {
    test('should return unbilled work entries, totalHours, and subtotal for date range', async () => {
      const client = mockDb.seedClient({
        name: 'Preview Client',
        hourly_rate: 120,
        currency: 'USD',
        user_email: USER_A
      });

      const entry1 = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 3,
        description: 'Task 1',
        date: '2026-01-05'
      });
      const entry2 = mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 2.5,
        description: 'Task 2',
        date: '2026-01-15'
      });
      // Entry outside range
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 5,
        description: 'Out of range',
        date: '2026-02-05'
      });

      const res = await request(app)
        .get(`/api/clients/${client.id}/unbilled?start=2026-01-01&end=2026-01-31`)
        .set('x-user-email', USER_A);

      expect(res.status).toBe(200);
      expect(res.body.client).toBeDefined();
      expect(res.body.client.id).toBe(client.id);
      expect(res.body.periodStart).toBe('2026-01-01');
      expect(res.body.periodEnd).toBe('2026-01-31');
      expect(res.body.workEntries).toHaveLength(2);
      expect(res.body.workEntries.map((e) => e.id)).toEqual(
        expect.arrayContaining([entry1.id, entry2.id])
      );
      expect(Number(res.body.totalHours)).toBe(5.5);
      expect(Number(res.body.subtotal)).toBe(660);

      // Once billed, unbilled preview should return empty
      await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31'
        });

      const afterBillRes = await request(app)
        .get(`/api/clients/${client.id}/unbilled?start=2026-01-01&end=2026-01-31`)
        .set('x-user-email', USER_A);

      expect(afterBillRes.status).toBe(200);
      expect(afterBillRes.body.workEntries).toEqual([]);
      expect(Number(afterBillRes.body.totalHours)).toBe(0);
      expect(Number(afterBillRes.body.subtotal)).toBe(0);
    });

    test('should return 400 for invalid client ID or missing dates, and 404 for unknown client', async () => {
      const invalidId = await request(app)
        .get('/api/clients/invalid/unbilled?start=2026-01-01&end=2026-01-31')
        .set('x-user-email', USER_A);
      expect(invalidId.status).toBe(400);

      const notFound = await request(app)
        .get('/api/clients/9999/unbilled?start=2026-01-01&end=2026-01-31')
        .set('x-user-email', USER_A);
      expect(notFound.status).toBe(404);
    });
  });

  describe('14. QA Regression Fixes (half-cent rounding, concurrency, per-user invoice numbers)', () => {
    test('rounds half-cent amounts half-up (0.50 h * 81.35 = 40.68) in preview and invoice', async () => {
      const client = mockDb.seedClient({
        name: 'CAD Client',
        hourly_rate: 81.35,
        currency: 'CAD',
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 0.5,
        description: 'Half-cent task',
        date: '2026-03-10'
      });

      const previewRes = await request(app)
        .get(`/api/clients/${client.id}/unbilled?start=2026-03-01&end=2026-03-31`)
        .set('x-user-email', USER_A);

      expect(previewRes.status).toBe(200);
      expect(Number(previewRes.body.workEntries[0].amount)).toBe(40.68);
      expect(Number(previewRes.body.subtotal)).toBe(40.68);

      const createRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: client.id,
          periodStart: '2026-03-01',
          periodEnd: '2026-03-31'
        });

      expect(createRes.status).toBe(201);
      expect(Number(createRes.body.invoice.lineItems[0].amount)).toBe(40.68);
      expect(Number(createRes.body.invoice.subtotal)).toBe(40.68);
      expect(Number(createRes.body.invoice.total)).toBe(40.68);
    });

    test('concurrent duplicate POST /api/invoices returns 201 and 409 without creating a duplicate', async () => {
      const client = mockDb.seedClient({
        name: 'Concurrent Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: client.id,
        user_email: USER_A,
        hours: 2,
        description: 'Concurrent task',
        date: '2026-03-15'
      });

      const payload = {
        clientId: client.id,
        periodStart: '2026-03-01',
        periodEnd: '2026-03-31'
      };

      // Introduce a brief async delay on DB queries so both HTTP requests overlap mid-transaction
      const origAll = mockDb.all;
      mockDb.all = (sql, params, cb) => {
        const callback = typeof params === 'function' ? params : cb;
        const args = typeof params === 'function' ? [] : params;
        setTimeout(() => origAll(sql, args, callback), 25);
      };

      const [res1, res2] = await Promise.all([
        request(app).post('/api/invoices').set('x-user-email', USER_A).send(payload),
        request(app).post('/api/invoices').set('x-user-email', USER_A).send(payload)
      ]);

      mockDb.all = origAll;

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const listRes = await request(app).get('/api/invoices').set('x-user-email', USER_A);
      expect(listRes.status).toBe(200);
      expect(listRes.body.invoices).toHaveLength(1);

      const retryRes = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send(payload);
      expect(retryRes.status).toBe(400);
    });

    test('two different users can each create their first invoice (INV-YYYY-0001)', async () => {
      const clientA = mockDb.seedClient({
        name: 'User A Client',
        hourly_rate: 100,
        user_email: USER_A
      });
      mockDb.seedWorkEntry({
        client_id: clientA.id,
        user_email: USER_A,
        hours: 1,
        description: 'Task A',
        date: '2026-04-05'
      });

      const clientB = mockDb.seedClient({
        name: 'User B Client',
        hourly_rate: 120,
        user_email: USER_B
      });
      mockDb.seedWorkEntry({
        client_id: clientB.id,
        user_email: USER_B,
        hours: 1,
        description: 'Task B',
        date: '2026-04-05'
      });

      const resA = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_A)
        .send({
          clientId: clientA.id,
          periodStart: '2026-04-01',
          periodEnd: '2026-04-30'
        });

      const resB = await request(app)
        .post('/api/invoices')
        .set('x-user-email', USER_B)
        .send({
          clientId: clientB.id,
          periodStart: '2026-04-01',
          periodEnd: '2026-04-30'
        });

      expect(resA.status).toBe(201);
      expect(resB.status).toBe(201);
      expect(resA.body.invoice.invoice_number).toMatch(/^INV-\d{4}-0001$/);
      expect(resB.body.invoice.invoice_number).toBe(resA.body.invoice.invoice_number);
    });
  });
});

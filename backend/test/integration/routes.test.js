const request = require('supertest');
const { startApp } = require('./start-app');

const owner = 'owner@example.com';
const otherUser = 'other@example.com';

let app;
let api;
let ownerToken;
let otherToken;

beforeAll(async () => {
  app = await startApp();
  api = request(app.url);
  ownerToken = (await api.post('/api/auth/login').send({ email: owner }).expect(201)).body.token;
  otherToken = (await api.post('/api/auth/login').send({ email: otherUser }).expect(201)).body.token;
});

afterAll(async () => {
  await app?.stop();
});

function asUser(req, token = ownerToken) {
  return req.auth(token, { type: 'bearer' });
}

async function createClient(name) {
  const response = await asUser(api.post('/api/clients')).send({ name }).expect(201);
  return response.body.client;
}

async function createEntry(clientId, description) {
  const response = await asUser(api.post('/api/work-entries'))
    .send({ clientId, description, hours: 2.5, date: '2025-01-15' })
    .expect(201);
  return response.body.workEntry;
}

test('registers on first login and reads the same user on subsequent requests', async () => {
  const email = 'login@example.com';
  await api.post('/api/auth/login').send({ email: 'invalid' }).expect(400);
  await api.post('/api/auth/login').send({ email }).expect(201);
  const login = await api.post('/api/auth/login').send({ email }).expect(200);
  expect(login.body.user).toMatchObject({ email, createdAt: expect.any(String) });
  await asUser(api.get('/api/auth/me'), login.body.token).expect(200, { user: login.body.user });
});

test('creates, updates, lists and deletes a client for its owner', async () => {
  await api.get('/api/clients').set('x-user-email', owner).expect(401);
  const client = await createClient('Client CRUD');
  const url = `/api/clients/${client.id}`;
  const update = await asUser(api.put(url)).send({ department: 'Engineering' }).expect(200);
  expect(update.body.client).toMatchObject({ id: client.id, department: 'Engineering' });
  const list = await asUser(api.get('/api/clients')).expect(200);
  expect(list.body.clients).toContainEqual(update.body.client);
  await asUser(api.get(url), otherToken).set('x-user-email', owner).expect(404);
  await asUser(api.delete(url)).expect(200);
  await asUser(api.get(url)).expect(404);
});

test('persists and filters work entries and lets their owner update and delete them', async () => {
  const client = await createClient('Timesheet CRUD');
  const entry = await createEntry(client.id, 'Implementation');
  const url = `/api/work-entries/${entry.id}`;
  const update = await asUser(api.put(url)).send({ hours: 3.5 }).expect(200);
  const read = await asUser(api.get(url)).expect(200);
  expect(read.body.workEntry).toMatchObject({ ...update.body.workEntry, hours: 3.5 });
  const list = await asUser(api.get('/api/work-entries')).query({ clientId: client.id }).expect(200);
  expect(list.body.workEntries).toEqual([read.body.workEntry]);
  await asUser(api.get(url), otherToken).expect(404);
  await asUser(api.delete(url)).expect(200);
  await asUser(api.get(url)).expect(404);
});

test('aggregates persisted entries and exports the report as CSV and PDF', async () => {
  const client = await createClient('Report Client');
  const entry = await createEntry(client.id, 'Customer planning');
  await createEntry(client.id, 'Customer review');
  const reportUrl = `/api/reports/client/${client.id}`;
  const report = await asUser(api.get(reportUrl)).expect(200);
  expect(report.body).toMatchObject({ client: { id: client.id }, totalHours: 5, entryCount: 2 });
  expect(report.body.workEntries).toContainEqual(expect.objectContaining({ id: entry.id }));
  await asUser(api.get(reportUrl), otherToken).expect(404);

  const csv = await asUser(api.get(`/api/reports/export/csv/${client.id}`))
    .expect('Content-Type', /text\/csv/)
    .expect('Content-Disposition', /attachment;.*\.csv/)
    .expect(200);
  expect(csv.text).toContain('Date,Hours,Description,Created At');
  expect(csv.text).toContain('2.5,Customer planning');
  expect(csv.text).toContain('2.5,Customer review');

  await asUser(api.get(`/api/reports/export/pdf/${client.id}`))
    .expect('Content-Type', /application\/pdf/)
    .expect('Content-Disposition', /attachment;.*\.pdf/)
    .expect(200);
});

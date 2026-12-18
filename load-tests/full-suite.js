import { group, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { DEFAULT_THRESHOLDS, getStages } from './config.js';
import {
  createClient,
  createWorkEntry,
  deleteClient,
  exportClientCsv,
  exportClientPdf,
  getClient,
  getClientReport,
  getCurrentUser,
  listClients,
  listWorkEntries,
  login,
  updateClient,
  vuEmail,
} from './helpers.js';

const authDuration = new Trend('flow_auth_duration', true);
const clientCrudDuration = new Trend('flow_client_crud_duration', true);
const workEntryDuration = new Trend('flow_work_entry_duration', true);
const reportJsonDuration = new Trend('flow_report_json_duration', true);
const reportCsvDuration = new Trend('flow_report_csv_duration', true);
const reportPdfDuration = new Trend('flow_report_pdf_duration', true);

export const options = {
  stages: getStages(),
  thresholds: {
    ...DEFAULT_THRESHOLDS,
    flow_auth_duration: ['p(95)<500'],
    flow_client_crud_duration: ['p(95)<500'],
    flow_work_entry_duration: ['p(95)<500'],
    flow_report_json_duration: ['p(95)<500'],
    flow_report_csv_duration: ['p(95)<500'],
    flow_report_pdf_duration: ['p(95)<500'],
  },
};

export default function () {
  const email = vuEmail(__VU, 'suite-vu');
  const suffix = `V${__VU}I${__ITER}`;
  let clientId = null;

  group('1. Authentication Flow', () => {
    const loginRes = login(email);
    authDuration.add(loginRes.timings.duration);

    const meRes = getCurrentUser(email);
    authDuration.add(meRes.timings.duration);
  });
  sleep(0.2);

  group('2. Client CRUD (Create, List, Read, Update)', () => {
    const { res: createRes, client } = createClient(email, suffix);
    clientCrudDuration.add(createRes.timings.duration);

    const listRes = listClients(email);
    clientCrudDuration.add(listRes.timings.duration);

    if (client && client.id) {
      clientId = client.id;
      const getRes = getClient(email, clientId);
      clientCrudDuration.add(getRes.timings.duration);

      const updateRes = updateClient(email, clientId, {
        description: `Updated ${suffix}`,
        department: 'Engineering',
      });
      clientCrudDuration.add(updateRes.timings.duration);
    }
  });
  sleep(0.2);

  if (!clientId) {
    return;
  }

  group('3. Work Entry Creation & Listing', () => {
    for (let i = 0; i < 3; i++) {
      const { res: entryRes } = createWorkEntry(email, clientId, i);
      workEntryDuration.add(entryRes.timings.duration);
    }

    const listRes = listWorkEntries(email, clientId);
    workEntryDuration.add(listRes.timings.duration);
  });
  sleep(0.2);

  group('4. Report Generation (JSON, CSV, PDF)', () => {
    const jsonRes = getClientReport(email, clientId);
    reportJsonDuration.add(jsonRes.timings.duration);

    const csvRes = exportClientCsv(email, clientId);
    reportCsvDuration.add(csvRes.timings.duration);

    const pdfRes = exportClientPdf(email, clientId);
    reportPdfDuration.add(pdfRes.timings.duration);
  });
  sleep(0.2);

  group('5. Client Cleanup (Delete)', () => {
    const delRes = deleteClient(email, clientId);
    clientCrudDuration.add(delRes.timings.duration);
  });
  sleep(0.3);
}

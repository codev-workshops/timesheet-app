import { sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { DEFAULT_THRESHOLDS, getStages } from '../config.js';
import {
  createClient,
  createWorkEntry,
  exportClientCsv,
  exportClientPdf,
  getClientReport,
  login,
  vuEmail,
} from '../helpers.js';

const reportJsonDuration = new Trend('report_json_duration', true);
const reportCsvDuration = new Trend('report_csv_duration', true);
const reportPdfDuration = new Trend('report_pdf_duration', true);

export const options = {
  stages: getStages(),
  thresholds: {
    ...DEFAULT_THRESHOLDS,
    report_json_duration: ['p(95)<500'],
    report_csv_duration: ['p(95)<500'],
    report_pdf_duration: ['p(95)<500'],
  },
};

let vuClientId = null;

export default function () {
  const email = vuEmail(__VU, 'reports-vu');

  // Seed one client with 10 work entries per VU so CSV/PDF exports generate realistic payloads
  if (!vuClientId) {
    login(email);
    const { client } = createClient(email, `ReportsV${__VU}`);
    if (client && client.id) {
      vuClientId = client.id;
      for (let i = 0; i < 10; i++) {
        createWorkEntry(email, vuClientId, i);
      }
    }
  }

  if (!vuClientId) {
    sleep(0.5);
    return;
  }

  const jsonRes = getClientReport(email, vuClientId);
  reportJsonDuration.add(jsonRes.timings.duration);
  sleep(0.2);

  const csvRes = exportClientCsv(email, vuClientId);
  reportCsvDuration.add(csvRes.timings.duration);
  sleep(0.2);

  const pdfRes = exportClientPdf(email, vuClientId);
  reportPdfDuration.add(pdfRes.timings.duration);
  sleep(0.4);
}

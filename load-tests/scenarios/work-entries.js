import { sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { DEFAULT_THRESHOLDS, getStages } from '../config.js';
import {
  createClient,
  createWorkEntry,
  listWorkEntries,
  login,
  vuEmail,
} from '../helpers.js';

const workEntryCreateDuration = new Trend('work_entry_create_duration', true);
const workEntryListDuration = new Trend('work_entry_list_duration', true);

export const options = {
  stages: getStages(),
  thresholds: {
    ...DEFAULT_THRESHOLDS,
    work_entry_create_duration: ['p(95)<500'],
    work_entry_list_duration: ['p(95)<500'],
  },
};

let vuClientId = null;

export default function () {
  const email = vuEmail(__VU, 'entries-vu');

  if (!vuClientId) {
    login(email);
    const { client } = createClient(email, `EntriesV${__VU}`);
    vuClientId = client ? client.id : null;
  }

  if (!vuClientId) {
    sleep(0.5);
    return;
  }

  const { res: createRes } = createWorkEntry(email, vuClientId, __ITER % 30);
  workEntryCreateDuration.add(createRes.timings.duration);
  sleep(0.2);

  const listRes = listWorkEntries(email, vuClientId);
  workEntryListDuration.add(listRes.timings.duration);
  sleep(0.3);
}

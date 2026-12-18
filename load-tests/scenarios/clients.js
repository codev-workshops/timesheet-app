import { sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { DEFAULT_THRESHOLDS, getStages } from '../config.js';
import {
  createClient,
  deleteClient,
  getClient,
  listClients,
  login,
  updateClient,
  vuEmail,
} from '../helpers.js';

const clientCrudDuration = new Trend('client_crud_duration', true);

export const options = {
  stages: getStages(),
  thresholds: {
    ...DEFAULT_THRESHOLDS,
    client_crud_duration: ['p(95)<500'],
  },
};

export default function () {
  const email = vuEmail(__VU, 'clients-vu');

  if (__ITER === 0) {
    login(email);
  }

  const suffix = `V${__VU}I${__ITER}`;
  const { res: createRes, client } = createClient(email, suffix);
  clientCrudDuration.add(createRes.timings.duration);
  sleep(0.2);

  const listRes = listClients(email);
  clientCrudDuration.add(listRes.timings.duration);

  if (client && client.id) {
    const getRes = getClient(email, client.id);
    clientCrudDuration.add(getRes.timings.duration);
    sleep(0.2);

    const updateRes = updateClient(email, client.id, {
      description: `Updated description for ${suffix}`,
      department: 'Platform',
    });
    clientCrudDuration.add(updateRes.timings.duration);
    sleep(0.2);

    const delRes = deleteClient(email, client.id);
    clientCrudDuration.add(delRes.timings.duration);
  }

  sleep(0.3);
}

import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PredictionAccuracy, PredictionAccuracyByClient } from '../types/api';
import { ApiClient } from './client';

const canary = 'Synthetic Canary, canary@example.invalid';
const VERSION = 'cod10-01f21ac1f5b4';
const valid: PredictionAccuracy = {
  count: 3, mae: 0.42, withinHalfHourRate: 0.6667, toleranceHours: 0.5, modelVersion: null,
  byClient: [
    { clientId: 2, count: 1, mae: 0.25, withinHalfHourRate: 1 },
    { clientId: 7, count: 2, mae: 0.505, withinHalfHourRate: 0.5 },
  ],
};
const empty: PredictionAccuracy = {
  count: 0, mae: null, withinHalfHourRate: null, toleranceHours: 0.5, modelVersion: null, byClient: [],
};

function transport(data: unknown, status = 200) {
  return vi.fn(async (config: InternalAxiosRequestConfig) => {
    const response = { data, headers: new AxiosHeaders(), status, statusText: '', config };
    if (status !== 200) throw new AxiosError(canary, undefined, config, undefined, response);
    return response;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it('QE01: types are exact and values come back unchanged', async () => {
  // @ts-expect-error clientName is not part of the contract
  const extra: PredictionAccuracyByClient = { clientId: 1, count: 1, mae: 0, withinHalfHourRate: 1, clientName: 'x' };
  expect(extra.clientId).toBe(1);
  const client = new ApiClient(transport(valid));
  await expect(client.getPredictionAccuracy()).resolves.toStrictEqual(valid);
  await expect(new ApiClient(transport(empty)).getPredictionAccuracy()).resolves.toStrictEqual(empty);
});

describe('QE01: one same-origin GET with only a nonblank modelVersion', () => {
  it.each([
    [undefined, undefined],
    [null, undefined],
    ['', undefined],
    ['   ', undefined],
    [VERSION, { modelVersion: VERSION }],
    [`  ${VERSION} `, { modelVersion: VERSION }],
  ])('modelVersion %j', async (modelVersion, params) => {
    const body = { ...valid, modelVersion: params ? VERSION : null };
    const adapter = transport(body);
    localStorage.setItem('userEmail', 'qe@example.invalid');
    await new ApiClient(adapter).getPredictionAccuracy({ modelVersion });
    expect(adapter).toHaveBeenCalledTimes(1);
    const [config] = adapter.mock.calls[0];
    expect(config.method).toBe('get');
    expect(config.url).toBe('/api/predictions/accuracy');
    expect(config.baseURL ?? '').not.toMatch(/^https?:/);
    expect(config.params).toStrictEqual(params);
    expect(config.data).toBeUndefined();
    expect(JSON.stringify({ url: config.url, params: config.params })).not.toContain('@');
  });
});

describe('QE02: invalid bodies, HTTP and network errors reject with the fixed message', () => {
  const item = valid.byClient[0];
  const cases: [string, unknown][] = [
    ['null body', null],
    ['string body', 'oops'],
    ['missing key', { ...valid, modelVersion: undefined }],
    ['extra top-level key', { ...valid, extra: 1 }],
    ['extra item key', { ...valid, byClient: [{ ...item, clientName: canary }, valid.byClient[1]] }],
    ['missing item key', { ...valid, byClient: [{ clientId: 2, count: 1, mae: 0.25 }, valid.byClient[1]] }],
    ['negative count', { ...valid, count: -1 }],
    ['fractional count', { ...valid, count: 1.5 }],
    ['string count', { ...valid, count: '3' }],
    ['empty with metrics', { ...empty, mae: 0, withinHalfHourRate: 0 }],
    ['empty with items', { ...empty, byClient: [item] }],
    ['null mae with count', { ...valid, mae: null }],
    ['negative mae', { ...valid, mae: -0.1 }],
    ['infinite mae', { ...valid, mae: Infinity }],
    ['NaN mae', { ...valid, mae: Number.NaN }],
    ['rate above 1', { ...valid, withinHalfHourRate: 1.01 }],
    ['rate below 0', { ...valid, withinHalfHourRate: -0.01 }],
    ['percent rate', { ...valid, withinHalfHourRate: 66.67 }],
    ['wrong tolerance', { ...valid, toleranceHours: 1 }],
    ['zero client id', { ...valid, byClient: [{ ...item, clientId: 0 }, valid.byClient[1]] }],
    ['fractional client id', { ...valid, byClient: [{ ...item, clientId: 1.5 }, valid.byClient[1]] }],
    ['item count 0', { ...valid, count: 2, byClient: [{ ...item, count: 0 }, valid.byClient[1]] }],
    ['unsorted items', { ...valid, byClient: [valid.byClient[1], item] }],
    ['duplicate items', { ...valid, count: 2, byClient: [item, item] }],
    ['count sum mismatch', { ...valid, count: 4 }],
    ['item rate above 1', { ...valid, byClient: [{ ...item, withinHalfHourRate: 2 }, valid.byClient[1]] }],
    ['non-array byClient', { ...valid, byClient: {} }],
    ['unexpected version', { ...valid, modelVersion: VERSION }],
  ];
  it.each(cases)('%s', async (_name, body) => {
    const rejection = new ApiClient(transport(body)).getPredictionAccuracy();
    await expect(rejection).rejects.toStrictEqual(new Error('Prediction accuracy is unavailable'));
  });

  it('rejects a version echo that differs from the filter', async () => {
    const adapter = transport({ ...valid, modelVersion: 'other' });
    await expect(new ApiClient(adapter).getPredictionAccuracy({ modelVersion: VERSION }))
      .rejects.toStrictEqual(new Error('Prediction accuracy is unavailable'));
  });

  it.each([400, 403, 404, 500, 503])('HTTP %i', async status => {
    const error = await new ApiClient(transport({ error: canary }, status)).getPredictionAccuracy().catch(e => e);
    expect(error).toStrictEqual(new Error('Prediction accuracy is unavailable'));
    expect(String(error)).not.toContain('Canary');
  });

  it('network error', async () => {
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
      throw new AxiosError(canary, 'ERR_NETWORK', config);
    });
    await expect(new ApiClient(adapter).getPredictionAccuracy())
      .rejects.toStrictEqual(new Error('Prediction accuracy is unavailable'));
  });
});

it('QE04: 401 goes through the existing interceptor', async () => {
  localStorage.setItem('userEmail', 'qe@example.invalid');
  const error = await new ApiClient(transport({ error: canary }, 401)).getPredictionAccuracy().catch(e => e);
  expect(localStorage.getItem('userEmail')).toBeNull();
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).not.toContain('Canary');
});

it('report and work-entry endpoints use the same client', async () => {
  const adapter = transport({ ok: true });
  const client = new ApiClient(adapter);
  await client.getClientReport(7);
  await client.exportClientReportCsv(7);
  await client.exportClientReportPdf(7);
  await client.getWorkEntry(3);
  await client.healthCheck();
  expect(adapter.mock.calls.map(([config]) => config.url)).toStrictEqual([
    '/api/reports/client/7', '/api/reports/export/csv/7', '/api/reports/export/pdf/7', '/api/work-entries/3', '/health',
  ]);
  expect(adapter.mock.calls[1][0].responseType).toBe('blob');
});

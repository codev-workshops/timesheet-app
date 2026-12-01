import { AxiosError, AxiosHeaders, CanceledError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PredictDurationRequest, PredictDurationResponse } from '../types/api';
import { ApiClient } from './client';
import { PredictionError } from './predictionError';

const example: PredictDurationResponse = {
  predictedHours: 2.5, lowerHours: 1.75, upperHours: 3.5, intervalLevel: 0.9,
  confidence: null, modelVersion: 'cod10-01f21ac1f5b4',
};
const request = { description: '  Review synthetic billing tasks  ' };
const canary = 'Synthetic Canary, canary@example.invalid, +1 202-555-0142';

function transport(data: unknown, status = 200, retryAfter?: string) {
  return vi.fn(async (config: InternalAxiosRequestConfig) => {
    const headers = new AxiosHeaders(retryAfter === undefined ? {} : { 'Retry-After': retryAfter });
    const response = { data, headers, status, statusText: '', config };
    if (status !== 200) throw new AxiosError(canary, undefined, config, undefined, response);
    return response;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('QE01: response types use the browser contract and allow null confidence', () => {
  const response: PredictDurationResponse = {
    ...example,
    // @ts-expect-error The private serving field is not a browser response field.
    predicted_hours: 2.5,
  };
  expect(response.confidence).toBeNull();
});

describe('QE02: prediction request', () => {
  it.each([
    [{}, {}],
    [{ clientId: null, date: null }, {}],
    [{ clientId: 0, date: '' }, {}],
    [{ clientId: -1 }, {}],
    [{ clientId: 1.5 }, {}],
    [{ clientId: 7, date: '2024-02-29' }, { clientId: 7, date: '2024-02-29' }],
    [{ clientId: Number.MAX_SAFE_INTEGER }, { clientId: Number.MAX_SAFE_INTEGER }],
  ] satisfies [Partial<PredictDurationRequest>, Partial<PredictDurationRequest>][])(
    'only sends the allowed fields (%j)',
    async (fields, expected) => {
      const adapter = transport(example);
      const client = new ApiClient(adapter);
      const signal = new AbortController().signal;
      localStorage.setItem('userEmail', 'qe@example.invalid');
      const extra = { email: canary, hours: 9, history: [10], features: ['synthetic'] };

      await client.predictDuration({ ...request, ...fields, ...extra }, { signal });

      expect(adapter).toHaveBeenCalledTimes(1);
      const [config] = adapter.mock.calls[0];
      expect(config).toMatchObject({
        baseURL: '', url: '/api/predictions/duration', method: 'post', timeout: 2000,
      });
      expect(config.params).toBeUndefined();
      expect(config.headers.get('x-user-email')).toBe('qe@example.invalid');
      expect(config.signal).toBe(signal);
      expect(JSON.parse(config.data)).toEqual({ description: request.description.trim(), ...expected });
    },
  );

  it('rejects a client ID above the safe-integer limit without making a request', async () => {
    const adapter = transport(example);
    await expect(new ApiClient(adapter).predictDuration({ ...request, clientId: Number.MAX_SAFE_INTEGER + 1 }))
      .rejects.toMatchObject({ kind: 'invalid_request' });
    expect(adapter).not.toHaveBeenCalled();
  });
});

describe('QE03: prediction response validation', () => {
  it.each([example, { ...example, lowerHours: 0.25, upperHours: 24 }])('returns %j unchanged', async data => {
    await expect(new ApiClient(transport(data)).predictDuration(request)).resolves.toEqual(data);
  });

  const { confidence: removed, ...missingKey } = example;
  it.each([
    { ...example, extra: removed },
    missingKey,
    ...['2.5', 2.37, 0, 24.25, Infinity, NaN].map(predictedHours => ({ ...example, predictedHours })),
    { ...example, lowerHours: 3.5, upperHours: 1.75 },
    { ...example, lowerHours: 2.75 },
    { ...example, upperHours: 2 },
    { ...example, intervalLevel: 90 },
    { ...example, confidence: '0.9' },
    { ...example, modelVersion: '  ' },
  ])('rejects malformed %j', async data => {
    await expect(new ApiClient(transport(data)).predictDuration(request)).rejects.toMatchObject({
      name: 'PredictionError', kind: 'unavailable',
    });
  });
});

describe('QE04: typed prediction failures', () => {
  it.each([
    [503, 'unavailable'], [400, 'invalid_request'], [413, 'invalid_request'], [415, 'invalid_request'],
    [404, 'not_found'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    await expect(new ApiClient(transport({ error: canary }, status)).predictDuration(request))
      .rejects.toMatchObject({ name: 'PredictionError', kind });
  });

  it.each([
    ['7', 7], [undefined, undefined], ['0', undefined], ['-1', undefined], ['1.5', undefined],
    ['Tue, 01 Dec 2026 09:00:00 GMT', undefined],
  ])('maps Retry-After %s to %s seconds', async (header, seconds) => {
    await expect(new ApiClient(transport({ error: canary }, 429, header)).predictDuration(request))
      .rejects.toMatchObject({ kind: 'rate_limited', retryAfterSeconds: seconds });
  });

  it.each(['ERR_NETWORK', 'ECONNABORTED'])('maps %s to unavailable', async code => {
    const adapter = vi.fn().mockRejectedValue(new AxiosError(canary, code));
    await expect(new ApiClient(adapter).predictDuration(request)).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('maps cancellation to aborted', async () => {
    const adapter = vi.fn().mockRejectedValue(new CanceledError(canary));
    await expect(new ApiClient(adapter).predictDuration(request)).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('maps 401 after the existing interceptor clears identity and redirects once', async () => {
    const redirect = vi.fn();
    vi.stubGlobal('window', { location: { set href(url: string) { redirect(url); } } });
    localStorage.setItem('userEmail', 'qe@example.invalid');

    await expect(new ApiClient(transport({ error: canary }, 401)).predictDuration(request))
      .rejects.toMatchObject({ kind: 'unauthorized' });
    expect(localStorage.getItem('userEmail')).toBeNull();
    expect(redirect).toHaveBeenCalledExactlyOnceWith('/login');
  });

  it('does not distinguish a foreign client from an unknown client', async () => {
    const predict = (message: string) => new ApiClient(transport({ error: message }, 404))
      .predictDuration(request).catch((error: unknown) => error);
    const [foreign, missing] = await Promise.all([predict('foreign client'), predict('unknown client')]);
    expect(foreign).toEqual(missing);
    expect(foreign).toMatchObject({ kind: 'not_found' });
  });
});

it('QE10: the description appears only in the POST body, not URL, storage, logs or errors', async () => {
  const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
  const adapter = transport({ error: canary }, 503);
  const client = new ApiClient(adapter);
  const error: unknown = await client.predictDuration({ description: canary, date: '2024-02-29' })
    .catch((error: unknown) => error);
  const [config] = adapter.mock.calls[0];
  expect(JSON.parse(config.data)).toEqual({ description: canary, date: '2024-02-29' });
  expect(config.url).toBe('/api/predictions/duration');
  expect(config.params).toBeUndefined();
  expect(error).toBeInstanceOf(PredictionError);
  expect(Object.values(Object.getOwnPropertyDescriptors(error)).map(property => property.value).join(' '))
    .not.toContain(canary);
  expect(error).not.toHaveProperty('cause');
  expect(error).not.toHaveProperty('response');
  expect(error).not.toHaveProperty('request');
  expect(localStorage.length + sessionStorage.length).toBe(0);
  logs.forEach(log => expect(log).not.toHaveBeenCalled());
});

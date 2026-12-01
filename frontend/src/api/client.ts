import axios, { type AxiosAdapter, type AxiosInstance, type AxiosResponse } from 'axios';
import type {
  ClientReport,
  CreateWorkEntryRequest,
  PredictDurationRequest,
  PredictDurationResponse,
  PredictionAccuracy,
  PredictionAccuracyByClient,
  UpdateWorkEntryRequest,
} from '../types/api';
import { PredictionError } from './predictionError';
import { accuracyUnavailable } from '../utils/accuracyFormat';

// Use empty string to make requests relative to the current origin
// Vite proxy will forward /api requests to the backend
const API_BASE_URL = '';

function isQuarterHour(value: unknown): value is number {
  return typeof value === 'number' && value >= 0.25 && value <= 24 && Number.isInteger(value * 4);
}

function isDurationPrediction(body: unknown): body is PredictDurationResponse {
  if (typeof body !== 'object' || body === null || Object.keys(body).length !== 6) {
    return false;
  }
  const keys = ['predictedHours', 'lowerHours', 'upperHours', 'intervalLevel', 'confidence', 'modelVersion'] as const;
  if (!keys.every(key => Object.hasOwn(body, key))) return false;
  const { predictedHours, lowerHours, upperHours, intervalLevel, confidence, modelVersion } =
    body as Record<(typeof keys)[number], unknown>;
  return isQuarterHour(predictedHours) && isQuarterHour(lowerHours) && isQuarterHour(upperHours) &&
    lowerHours <= predictedHours && predictedHours <= upperHours &&
    typeof intervalLevel === 'number' && intervalLevel > 0 && intervalLevel < 1 &&
    (confidence === null || (typeof confidence === 'number' && Number.isFinite(confidence))) &&
    typeof modelVersion === 'string' && modelVersion.trim().length > 0;
}

function hasExactKeys(body: unknown, keys: readonly string[]): body is Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  const own = Object.keys(body);
  return own.length === keys.length && keys.every(key => Object.hasOwn(body, key));
}

const isCount = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
const isHours = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

const accuracyKeys = ['count', 'mae', 'withinHalfHourRate', 'toleranceHours', 'modelVersion', 'byClient'] as const;
const accuracyClientKeys = ['clientId', 'count', 'mae', 'withinHalfHourRate'] as const;

function isAccuracyByClient(item: unknown): item is PredictionAccuracyByClient {
  return hasExactKeys(item, accuracyClientKeys) && isCount(item.clientId, 1) && isCount(item.count, 1) &&
    isHours(item.mae) && isRate(item.withinHalfHourRate);
}

function isPredictionAccuracy(body: unknown, modelVersion: string | null): body is PredictionAccuracy {
  if (!hasExactKeys(body, accuracyKeys)) return false;
  const { count, mae, withinHalfHourRate, toleranceHours, byClient } = body;
  if (!isCount(count, 0) || toleranceHours !== 0.5 || body.modelVersion !== modelVersion) return false;
  if (!Array.isArray(byClient) || !byClient.every(isAccuracyByClient)) return false;
  if (count === 0) return mae === null && withinHalfHourRate === null && byClient.length === 0;

  let total = 0;
  for (const [index, item] of byClient.entries()) {
    if (index > 0 && item.clientId <= byClient[index - 1].clientId) return false;
    total += item.count;
  }
  return isHours(mae) && isRate(withinHalfHourRate) && total === count;
}

function toPredictionError(error: unknown): PredictionError {
  if (axios.isCancel(error)) return new PredictionError('aborted');
  if (!axios.isAxiosError(error)) return new PredictionError('unavailable');
  switch (error.response?.status) {
    case 400:
    case 413:
    case 415:
      return new PredictionError('invalid_request');
    case 401:
      return new PredictionError('unauthorized');
    case 404:
      return new PredictionError('not_found');
    case 429: {
      const header = Object.entries(error.response.headers).find(([name]) => name.toLowerCase() === 'retry-after')?.[1];
      const seconds = typeof header === 'string' && /^\d+$/.test(header.trim()) ? Number(header) : NaN;
      return new PredictionError('rate_limited', Number.isSafeInteger(seconds) && seconds >= 1 ? seconds : undefined);
    }
    default:
      return new PredictionError('unavailable');
  }
}

export class ApiClient {
  private client: AxiosInstance;

  constructor(adapter?: AxiosAdapter) {
    this.client = axios.create({
      baseURL: API_BASE_URL,
      timeout: 10000,
      adapter,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Request interceptor to add email header
    this.client.interceptors.request.use(
      (config) => {
        const userEmail = localStorage.getItem('userEmail');
        if (userEmail) {
          config.headers['x-user-email'] = userEmail;
        }
        return config;
      },
      (error) => {
        return Promise.reject(error);
      }
    );

    // Response interceptor for error handling
    this.client.interceptors.response.use(
      (response: AxiosResponse) => response,
      (error) => {
        if (error.response?.status === 401) {
          // Clear stored email on auth error
          localStorage.removeItem('userEmail');
          window.location.href = '/login';
        }
        return Promise.reject(error);
      }
    );
  }

  // Auth endpoints
  async login(email: string) {
    const response = await this.client.post('/api/auth/login', { email });
    return response.data;
  }

  async getCurrentUser() {
    const response = await this.client.get('/api/auth/me');
    return response.data;
  }

  // Client endpoints
  async getClients() {
    const response = await this.client.get('/api/clients');
    return response.data;
  }

  async getClient(id: number) {
    const response = await this.client.get(`/api/clients/${id}`);
    return response.data;
  }

  async createClient(clientData: { name: string; description?: string; department?: string; email?: string }) {
    const response = await this.client.post('/api/clients', clientData);
    return response.data;
  }

  async updateClient(id: number, clientData: { name?: string; description?: string; department?: string; email?: string }) {
    const response = await this.client.put(`/api/clients/${id}`, clientData);
    return response.data;
  }

  async deleteClient(id: number) {
    const response = await this.client.delete(`/api/clients/${id}`);
    return response.data;
  }

  async deleteAllClients() {
    const response = await this.client.delete('/api/clients');
    return response.data;
  }

  // Work entry endpoints
  async getWorkEntries(clientId?: number) {
    const params = clientId ? { clientId } : {};
    const response = await this.client.get('/api/work-entries', { params });
    return response.data;
  }

  async getWorkEntry(id: number) {
    const response = await this.client.get(`/api/work-entries/${id}`);
    return response.data;
  }

  async createWorkEntry(entryData: CreateWorkEntryRequest) {
    const response = await this.client.post('/api/work-entries', entryData);
    return response.data;
  }

  async updateWorkEntry(id: number, entryData: UpdateWorkEntryRequest) {
    const response = await this.client.put(`/api/work-entries/${id}`, entryData);
    return response.data;
  }

  async deleteWorkEntry(id: number) {
    const response = await this.client.delete(`/api/work-entries/${id}`);
    return response.data;
  }

  async predictDuration(
    { description, clientId, date }: PredictDurationRequest,
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<PredictDurationResponse> {
    const body: PredictDurationRequest = { description: description.trim() };
    if (typeof clientId === 'number') {
      if (clientId > Number.MAX_SAFE_INTEGER) throw new PredictionError('invalid_request');
      if (clientId > 0 && Number.isSafeInteger(clientId)) body.clientId = clientId;
    }
    if (date) body.date = date;

    let response: AxiosResponse<unknown>;
    try {
      response = await this.client.post<unknown>('/api/predictions/duration', body, { signal, timeout: 2000 });
    } catch (error) {
      throw toPredictionError(error);
    }
    if (!isDurationPrediction(response.data)) throw new PredictionError('unavailable');
    return response.data;
  }

  async getPredictionAccuracy({ modelVersion }: { modelVersion?: string | null } = {}): Promise<PredictionAccuracy> {
    const version = modelVersion?.trim() || null;
    let response: AxiosResponse<unknown>;
    try {
      response = await this.client.get<unknown>(
        '/api/predictions/accuracy',
        version === null ? undefined : { params: { modelVersion: version } },
      );
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) throw new Error('Unauthorized');
      throw new Error(accuracyUnavailable);
    }
    if (!isPredictionAccuracy(response.data, version)) throw new Error(accuracyUnavailable);
    return response.data;
  }

  // Report endpoints
  async getClientReport(clientId: number): Promise<ClientReport> {
    const response = await this.client.get<ClientReport>(`/api/reports/client/${clientId}`);
    return response.data;
  }

  async exportClientReportCsv(clientId: number) {
    const response = await this.client.get(`/api/reports/export/csv/${clientId}`, {
      responseType: 'blob',
    });
    return response.data;
  }

  async exportClientReportPdf(clientId: number) {
    const response = await this.client.get(`/api/reports/export/pdf/${clientId}`, {
      responseType: 'blob',
    });
    return response.data;
  }

  // Health check
  async healthCheck() {
    const response = await this.client.get('/health');
    return response.data;
  }
}

export const apiClient = new ApiClient();
export default apiClient;

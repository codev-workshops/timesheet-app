import axios, { type AxiosInstance, type AxiosResponse } from 'axios';
import type {
  CreateClientRequest,
  UpdateClientRequest,
  CreateInvoiceRequest,
  Invoice,
  InvoiceFilters,
  InvoiceStatus,
  UnbilledPreview,
} from '../types/api';

// Use empty string to make requests relative to the current origin
// Vite proxy will forward /api requests to the backend
const API_BASE_URL = '';

class ApiClient {
  private client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: API_BASE_URL,
      timeout: 10000,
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

  async createClient(clientData: CreateClientRequest) {
    const response = await this.client.post('/api/clients', clientData);
    return response.data;
  }

  async updateClient(id: number, clientData: UpdateClientRequest) {
    const response = await this.client.put(`/api/clients/${id}`, clientData);
    return response.data;
  }

  async getClientUnbilledEntries(clientId: number, start: string, end: string): Promise<UnbilledPreview> {
    const response = await this.client.get<UnbilledPreview>(`/api/clients/${clientId}/unbilled`, {
      params: { start, end },
    });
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

  async createWorkEntry(entryData: { clientId: number; hours: number; description?: string; date: string }) {
    const response = await this.client.post('/api/work-entries', entryData);
    return response.data;
  }

  async updateWorkEntry(id: number, entryData: { clientId?: number; hours?: number; description?: string; date?: string }) {
    const response = await this.client.put(`/api/work-entries/${id}`, entryData);
    return response.data;
  }

  async deleteWorkEntry(id: number) {
    const response = await this.client.delete(`/api/work-entries/${id}`);
    return response.data;
  }

  // Report endpoints
  async getClientReport(clientId: number) {
    const response = await this.client.get(`/api/reports/client/${clientId}`);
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

  // Invoice endpoints
  async getInvoices(filters?: InvoiceFilters): Promise<{ invoices: Invoice[] }> {
    const params: Record<string, string | number> = {};
    if (filters?.clientId) params.clientId = filters.clientId;
    if (filters?.status) params.status = filters.status;
    if (filters?.startDate) params.startDate = filters.startDate;
    if (filters?.endDate) params.endDate = filters.endDate;
    const response = await this.client.get<{ invoices: Invoice[] }>('/api/invoices', { params });
    return response.data;
  }

  async getInvoice(id: number): Promise<{ invoice: Invoice }> {
    const response = await this.client.get<{ invoice: Invoice }>(`/api/invoices/${id}`);
    return response.data;
  }

  async createInvoice(data: CreateInvoiceRequest): Promise<{ message: string; invoice: Invoice }> {
    const response = await this.client.post<{ message: string; invoice: Invoice }>('/api/invoices', data);
    return response.data;
  }

  async updateInvoiceStatus(
    id: number,
    status: Exclude<InvoiceStatus, 'draft'>
  ): Promise<{ message: string; invoice: Invoice }> {
    const response = await this.client.patch<{ message: string; invoice: Invoice }>(`/api/invoices/${id}`, {
      status,
    });
    return response.data;
  }

  async deleteInvoice(id: number): Promise<{ message: string }> {
    const response = await this.client.delete<{ message: string }>(`/api/invoices/${id}`);
    return response.data;
  }

  async downloadInvoicePdf(id: number): Promise<Blob> {
    const response = await this.client.get<Blob>(`/api/invoices/${id}/pdf`, {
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

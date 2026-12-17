export interface User {
  email: string;
  createdAt: string;
}

export interface Client {
  id: number;
  name: string;
  description: string | null;
  department: string | null;
  email: string | null;
  hourly_rate: number | null;
  currency: string;
  billing_address: string | null;
  tax_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkEntry {
  id: number;
  client_id: number;
  hours: number;
  description: string | null;
  date: string;
  created_at: string;
  updated_at: string;
  client_name?: string;
  is_billed?: boolean;
  invoice_id?: number | null;
  invoice_number?: string | null;
}

export interface WorkEntryWithClient extends WorkEntry {
  client_name: string;
}

export interface ClientReport {
  client: Client;
  workEntries: WorkEntry[];
  totalHours: number;
  entryCount: number;
}

export interface CreateClientRequest {
  name: string;
  description?: string;
  department?: string;
  email?: string;
  hourlyRate?: number | null;
  currency?: string;
  billingAddress?: string;
  taxId?: string;
}

export interface UpdateClientRequest {
  name?: string;
  description?: string;
  department?: string;
  email?: string;
  hourlyRate?: number | null;
  currency?: string;
  billingAddress?: string;
  taxId?: string;
}

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'void';

export interface InvoiceLineItem {
  id: number;
  invoice_id: number;
  work_entry_id: number | null;
  hours: number;
  rate: number;
  amount: number;
  description: string | null;
  date: string;
}

export interface Invoice {
  id: number;
  invoice_number: string;
  client_id: number | null;
  user_email: string;
  status: InvoiceStatus;
  issue_date: string;
  due_date: string;
  period_start: string;
  period_end: string;
  hourly_rate: number;
  currency: string;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  total: number;
  notes: string | null;
  client_name_snapshot: string;
  client_address_snapshot: string | null;
  created_at: string;
  updated_at: string;
  lineItems?: InvoiceLineItem[];
}

export interface CreateInvoiceRequest {
  clientId: number;
  periodStart: string;
  periodEnd: string;
  taxRate?: number;
  dueDate?: string;
  notes?: string;
}

export interface InvoiceFilters {
  clientId?: number;
  status?: InvoiceStatus;
  startDate?: string;
  endDate?: string;
}

export interface UnbilledEntry {
  id: number;
  date: string;
  hours: number;
  description: string | null;
  rate: number | null;
  amount: number;
}

export interface UnbilledPreview {
  client: {
    id: number;
    name: string;
    hourly_rate: number | null;
    currency: string;
    billing_address: string | null;
    tax_id: string | null;
  };
  periodStart: string;
  periodEnd: string;
  workEntries: UnbilledEntry[];
  totalHours: number;
  subtotal: number;
}

export interface CreateWorkEntryRequest {
  clientId: number;
  hours: number;
  description?: string;
  date: string;
}

export interface UpdateWorkEntryRequest {
  clientId?: number;
  hours?: number;
  description?: string;
  date?: string;
}

export interface LoginRequest {
  email: string;
}

export interface LoginResponse {
  message: string;
  user: User;
}

export interface ApiResponse<T> {
  data?: T;
  error?: string;
  message?: string;
}

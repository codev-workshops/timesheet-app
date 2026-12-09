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
  deadline: string | null;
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
  deadline?: string;
}

export interface UpdateClientRequest {
  name?: string;
  description?: string;
  department?: string;
  email?: string;
  deadline?: string;
}

export interface TeamWorkloadUserHours {
  user_email: string;
  total_hours: number;
  entry_count: number;
}

export interface UpcomingDeadline {
  id: number;
  name: string;
  deadline: string;
  days_remaining: number;
  contributors: string[];
}

export interface TopClient {
  id: number;
  name: string;
  active_entries: number;
  total_hours: number;
}

export interface TeamWorkloadResponse {
  windowDays: number;
  weekPeriod: string;
  hoursByUser: TeamWorkloadUserHours[];
  upcomingDeadlines: UpcomingDeadline[];
  topClients: TopClient[];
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

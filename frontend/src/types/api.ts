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

export type WorkloadStatus = 'overloaded' | 'high' | 'normal' | 'underutilized';

export interface MemberWorkload {
  email: string;
  name: string | null;
  capacityHours: number;
  totalHours: number;
  entryCount: number;
  utilizationPct: number;
  status: WorkloadStatus;
  byClient: Array<{
    clientId: number;
    clientName: string;
    hours: number;
  }>;
  byDay: Array<{
    date: string;
    hours: number;
  }>;
}

export interface TeamWorkloadReport {
  period: {
    start: string;
    end: string;
  };
  overloadThresholdHours?: number | null;
  members: MemberWorkload[];
  teamTotals: {
    memberCount: number;
    totalHours: number;
    avgUtilizationPct: number;
    overloadedCount: number;
  };
}

export interface CreateClientRequest {
  name: string;
  description?: string;
  department?: string;
  email?: string;
}

export interface UpdateClientRequest {
  name?: string;
  description?: string;
  department?: string;
  email?: string;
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

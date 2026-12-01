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
  date: string | number;
  predicted_hours: number | null;
  prediction_model_version: string | null;
  created_at: string;
  updated_at: string;
  client_name?: string;
}

export interface WorkEntryWithClient extends WorkEntry {
  client_name: string;
}

export interface ClientReportEntry {
  id: number;
  hours: number;
  description: string | null;
  date: string | number;
  created_at: string;
  updated_at: string;
  predicted_hours?: number | null;
  prediction_model_version?: string | null;
}

export interface ClientReport {
  client: Pick<Client, 'id' | 'name'>;
  workEntries: ClientReportEntry[];
  totalHours: number;
  entryCount: number;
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
  predictedHours?: number;
  predictionModelVersion?: string;
}

export type UpdateWorkEntryRequest = Partial<CreateWorkEntryRequest>;

export interface PredictDurationRequest {
  description: string;
  clientId?: number | null;
  date?: string | null;
}

export interface PredictDurationResponse {
  predictedHours: number;
  lowerHours: number;
  upperHours: number;
  intervalLevel: number;
  confidence: number | null;
  modelVersion: string;
}

export interface PredictionAccuracyByClient {
  clientId: number;
  count: number;
  mae: number;
  withinHalfHourRate: number;
}

export interface PredictionAccuracy {
  count: number;
  mae: number | null;
  withinHalfHourRate: number | null;
  toleranceHours: number;
  modelVersion: string | null;
  byClient: PredictionAccuracyByClient[];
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

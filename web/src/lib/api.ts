import { clearToken, getToken, goToLogin } from './auth';
import type {
  AuthStatus,
  AuthUser,
  Environment,
  FlowDetail,
  FlowGraph,
  FlowSummary,
  GraphIssues,
  ReportSummary,
  RuntimeStats,
  SessionLogPage,
  SessionOutcome,
  ServerConfig,
  ServiceCodeLink,
  SignInResult,
  SimStep,
  UserRow,
  TemplateInfo,
  VersionDetail,
  VersionSummary,
} from './types';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';

export class ApiError extends Error {
  issues?: GraphIssues;
  status: number;
  constructor(message: string, status: number, issues?: GraphIssues) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}

async function request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('Cannot reach the API. Check that it is running (default port 4000).', 0);
  }

  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }

  // Signed out or the sign-in expired: go to the sign-in page (not for the sign-in calls themselves).
  if (response.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/setup')) {
    clearToken();
    goToLogin();
  }

  if (!response.ok) {
    const body = (json ?? {}) as { message?: unknown; issues?: GraphIssues };
    const message = Array.isArray(body.message)
      ? body.message.join(' ')
      : typeof body.message === 'string'
        ? body.message
        : `Request failed (${response.status}).`;
    throw new ApiError(message, response.status, body.issues);
  }
  return json as T;
}

/** Builds a query string, leaving out empty values. */
function query(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '') params.set(key, String(value));
  return params.toString();
}

export const api = {
  authStatus: () => request<AuthStatus>('/auth/status'),
  login: (email: string, password: string) =>
    request<SignInResult>('/auth/login', { method: 'POST', body: { email, password } }),
  setup: (body: { code: string; name: string; email: string; password: string }) =>
    request<SignInResult>('/auth/setup', { method: 'POST', body }),
  me: () => request<AuthUser>('/auth/me'),
  logout: () => request<{ ok: true }>('/auth/logout', { method: 'POST', body: {} }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<AuthUser>('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),

  users: () => request<UserRow[]>('/users'),
  createUser: (body: { name: string; email: string; role: 'editor' | 'admin'; temporaryPassword: string }) =>
    request<UserRow>('/users', { method: 'POST', body }),
  updateUser: (id: string, body: { name?: string; role?: 'editor' | 'admin'; active?: boolean }) =>
    request<UserRow>(`/users/${id}`, { method: 'PATCH', body }),
  resetPassword: (id: string, temporaryPassword: string) =>
    request<UserRow>(`/users/${id}/reset-password`, { method: 'POST', body: { temporaryPassword } }),

  config: () => request<ServerConfig>('/config'),
  templates: () => request<TemplateInfo[]>('/templates'),
  template: (key: string) => request<TemplateInfo & { graph: FlowGraph }>(`/templates/${key}`),
  validate: (graph: FlowGraph) => request<GraphIssues>('/validate', { method: 'POST', body: { graph } }),

  listFlows: (env: Environment) => request<FlowSummary[]>(`/${env}/flows`),
  getFlow: (env: Environment, id: string) => request<FlowDetail>(`/${env}/flows/${id}`),
  createFlow: (env: Environment, body: { name: string; description?: string; templateKey?: string }) =>
    request<FlowDetail>(`/${env}/flows`, { method: 'POST', body }),
  updateFlow: (env: Environment, id: string, body: { name?: string; description?: string; graph?: FlowGraph }) =>
    request<FlowDetail>(`/${env}/flows/${id}`, { method: 'PUT', body }),
  deleteFlow: (env: Environment, id: string) => request<{ ok: true }>(`/${env}/flows/${id}`, { method: 'DELETE' }),

  versions: (env: Environment, id: string) => request<VersionSummary[]>(`/${env}/flows/${id}/versions`),
  version: (env: Environment, id: string, version: number) =>
    request<VersionDetail>(`/${env}/flows/${id}/versions/${version}`),
  saveVersion: (env: Environment, id: string, note: string) =>
    request<VersionSummary>(`/${env}/flows/${id}/versions`, { method: 'POST', body: { note } }),
  promote: (id: string, body: { version: number; confirmName: string; note?: string }) =>
    request<FlowDetail>(`/sandbox/flows/${id}/promote`, { method: 'POST', body }),
  rollback: (id: string, body: { version: number; confirmName: string }) =>
    request<FlowDetail>(`/live/flows/${id}/rollback`, { method: 'POST', body }),

  serviceCodes: () => request<ServiceCodeLink[]>('/live/service-codes'),
  setServiceCode: (body: { serviceCode: string; flowId: string; confirmName: string }) =>
    request<ServiceCodeLink[]>('/live/service-codes', { method: 'PUT', body }),
  removeServiceCode: (serviceCode: string) =>
    request<ServiceCodeLink[]>('/live/service-codes/remove', { method: 'POST', body: { serviceCode } }),
  runtimeStats: () => request<RuntimeStats>('/runtime/stats'),
  reportSummary: (f: { days: number; flowId?: string }) =>
    request<ReportSummary>(`/reports/summary?${query({ days: f.days, flowId: f.flowId })}`),
  reportSessions: (f: { days: number; flowId?: string; outcome?: SessionOutcome; page?: number }) =>
    request<SessionLogPage>(`/reports/sessions?${query(f)}`),

  simStart: (body: { flowId: string; graph: FlowGraph; mode: 'mock' | 'test-api' }) =>
    request<SimStep>('/simulator/start', { method: 'POST', body }),
  simInput: (sessionId: string, input: string) =>
    request<SimStep>(`/simulator/${sessionId}/input`, { method: 'POST', body: { input } }),
  simEnd: (sessionId: string) => request<{ ok: true }>(`/simulator/${sessionId}`, { method: 'DELETE' }),
};

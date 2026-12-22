// Mirrors api/src/engine/types.ts. Keep the two in sync.
// These are `type` aliases (not interfaces) so React Flow accepts them as node data.

export type Environment = 'sandbox' | 'live';

export type NodeType =
  | 'start'
  | 'menu'
  | 'input'
  | 'api'
  | 'condition'
  | 'confirm'
  | 'message'
  | 'end';

export type ApiOutcome = 'success' | 'notFound' | 'duplicate' | 'systemDown' | 'error';

export type ValidatorKind =
  | 'none'
  | 'phone'
  | 'name'
  | 'idNumber'
  | 'measurement'
  | 'integer'
  | 'dateFuture'
  | 'dateOfBirth'
  | 'pattern';

/** In a menu built from a list, an option with a `key` is an extra choice typed with that number (e.g. 99). */
export type MenuOption = { id: string; label: string; value?: string; key?: string };

export type NodeData = {
  label?: string;
  message?: string;
  options?: MenuOption[];
  listVar?: string;
  labelField?: string;
  valueField?: string;
  labelTemplate?: string;
  filterBy?: string;
  saveAs?: string;
  allowBack?: boolean;
  validator?: ValidatorKind;
  errorMessage?: string;
  min?: number;
  max?: number;
  minAge?: number;
  pattern?: string;
  connection?: string;
  method?: 'GET' | 'POST';
  path?: string;
  body?: string;
  omitEncryptedHeader?: boolean;
  outcomes?: ApiOutcome[];
  mockOutcome?: ApiOutcome;
  mockResponse?: string;
  variable?: string;
  operator?: 'equals' | 'notEquals' | 'contains' | 'exists' | 'notExists';
  value?: string;
};

export type FlowNode = {
  id: string;
  type: NodeType;
  position: { x: number; y: number };
  data: NodeData;
};

export type FlowEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  label?: string;
};

export type FlowGraph = { nodes: FlowNode[]; edges: FlowEdge[] };

export type FlowSummary = {
  id: string;
  environment: Environment;
  name: string;
  description: string;
  currentVersion: number;
  versionCount: number;
  nodeCount: number;
  updatedAt: string;
};

export type FlowDetail = {
  id: string;
  environment: Environment;
  name: string;
  description: string;
  draft: FlowGraph;
  currentVersion: number;
  updatedAt: string;
};

export type VersionSummary = {
  id: string;
  version: number;
  note: string;
  source: string | null;
  createdBy?: string | null;
  createdAt: string;
  isCurrent: boolean;
};

export type VersionDetail = VersionSummary & { graph: FlowGraph };

/** One problem from the flow check. `nodeId` is the step it is about, when there is one. */
export type GraphIssue = { message: string; nodeId?: string };

export type GraphIssues = { errors: GraphIssue[]; warnings: GraphIssue[] };

/** An API connection's name and whether it is set up. Addresses and keys never reach the browser. */
export type ConnectionInfo = { name: string; test: boolean; production: boolean };

export type ServerConfig = {
  ussdEnv: 'test' | 'production';
  simulatorEnabled: boolean;
  testApiConfigured: boolean;
  connections?: ConnectionInfo[];
};

/** A USSD code and the Live flow that answers it. */
export type ServiceCodeLink = {
  serviceCode: string;
  flowId: string;
  flowName: string | null;
  currentVersion: number | null;
  updatedAt: string;
  updatedBy?: string | null;
};

export type Role = 'editor' | 'admin';
export type AuthUser = { id: string; email: string; name: string; role: Role; mustChangePassword: boolean };
export type AuthStatus = { needsSetup: boolean; setupEnabled: boolean };
export type SignInResult = { token: string; expiresAt: string; user: AuthUser };
export type UserRow = AuthUser & { active: boolean; locked: boolean; lastLoginAt: string | null; createdAt: string };

/** How the Africa's Talking runtime is set up, and how fast it has been answering. */
export type RuntimeStats = {
  callbackEnabled: boolean;
  backend: 'test' | 'production';
  requests: number;
  averageMs: number;
  p95Ms: number;
  slowestMs: number;
};

export type SessionOutcome = 'in-progress' | 'completed' | 'dropped' | 'refused' | 'error' | 'resumed';

export type ReportSummary = {
  days: number;
  retentionDays: number;
  perDay: Array<{ day: string; sessions: number; completed: number; dropped: number }>;
  totals: Record<SessionOutcome, number>;
  averageCompletedMs: number | null;
  dropOff: Array<{ label: string; count: number }>;
};

export type SessionLogRow = {
  sessionId: string;
  flowName: string;
  flowVersion: number | null;
  serviceCode: string;
  phoneLast3: string;
  startedAt: string;
  durationMs: number;
  requests: number;
  steps: number;
  lastNodeLabel: string;
  outcome: SessionOutcome;
  note: string;
};

export type SessionLogPage = { page: number; pageSize: number; total: number; rows: SessionLogRow[] };

export type TemplateInfo = { key: string; name: string; description: string; notes: string[] };

export type SimStep = {
  sessionId: string;
  response: string;
  ended: boolean;
  activeNodeId: string | null;
  trace: Array<{ nodeId: string; note?: string }>;
  vars: Record<string, unknown>;
};

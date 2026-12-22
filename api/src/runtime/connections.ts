// Named API connections. Each API step on the canvas names a connection ("agent" by default);
// its addresses, key, timeout and retries come only from .env and never reach the browser.
//
//   agent (always there):  AGENT_TEST_URL, AGENT_PROD_URL, AGENT_API_KEY,
//                          optional AGENT_TIMEOUT_MS, AGENT_READ_RETRIES
//   others:                API_CONNECTIONS=crm,stock  then for each NAME:
//                          API_<NAME>_TEST_URL, API_<NAME>_PROD_URL, API_<NAME>_KEY,
//                          optional API_<NAME>_KEY_HEADER (default x-api-key),
//                          API_<NAME>_TIMEOUT_MS, API_<NAME>_READ_RETRIES

export const DEFAULT_CONNECTION = 'agent';
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 15000;
const MAX_READ_RETRIES = 2;

export interface ApiConnection {
  name: string;
  testUrl?: string;
  prodUrl?: string;
  apiKey?: string;
  /** The header the key is sent in. */
  keyHeader: string;
  timeoutMs: number;
  /** Extra tries for GET requests that fail or time out. Never used for POST. */
  readRetries: number;
  /** The agent backend expects is_encrypted: false on most calls. */
  sendsEncryptedHeader: boolean;
}

/** What the browser may know about a connection: its name and whether it is set up. */
export interface ConnectionInfo {
  name: string;
  test: boolean;
  production: boolean;
}

const clamp = (value: string | undefined, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return value != null && value !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

export function loadConnections(get: (key: string) => string | undefined): Map<string, ApiConnection> {
  const connections = new Map<string, ApiConnection>();
  connections.set(DEFAULT_CONNECTION, {
    name: DEFAULT_CONNECTION,
    testUrl: get('AGENT_TEST_URL') || undefined,
    prodUrl: get('AGENT_PROD_URL') || undefined,
    apiKey: get('AGENT_API_KEY') || undefined,
    keyHeader: 'ussd-api-key',
    timeoutMs: clamp(get('AGENT_TIMEOUT_MS'), MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, 15000),
    readRetries: clamp(get('AGENT_READ_RETRIES'), 0, MAX_READ_RETRIES, 0),
    sendsEncryptedHeader: true,
  });

  const names = (get('API_CONNECTIONS') ?? '')
    .split(',')
    .map((n) => n.trim().toLowerCase())
    .filter((n) => /^[a-z][a-z0-9_]{0,30}$/.test(n) && n !== DEFAULT_CONNECTION);
  for (const name of names) {
    const key = (suffix: string) => get(`API_${name.toUpperCase()}_${suffix}`) || undefined;
    connections.set(name, {
      name,
      testUrl: key('TEST_URL'),
      prodUrl: key('PROD_URL'),
      apiKey: key('KEY'),
      keyHeader: key('KEY_HEADER') ?? 'x-api-key',
      timeoutMs: clamp(key('TIMEOUT_MS'), MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, 10000),
      readRetries: clamp(key('READ_RETRIES'), 0, MAX_READ_RETRIES, 0),
      sendsEncryptedHeader: false,
    });
  }
  return connections;
}

export function connectionInfo(connections: Map<string, ApiConnection>): ConnectionInfo[] {
  return [...connections.values()].map((c) => ({
    name: c.name,
    test: Boolean(c.testUrl && c.apiKey),
    production: Boolean(c.prodUrl && c.apiKey),
  }));
}

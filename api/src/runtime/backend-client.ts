// Calls the agent backend and turns its answer into a flow outcome (success, notFound, duplicate,
// systemDown, error). Shared by the simulator's "Test API" mode and the live USSD runtime.
// Which address is used is decided by the caller. Nothing from a request or response body is logged.

import { Logger } from '@nestjs/common';
import { ApiCallResult, EngineIO } from '../engine/engine.js';
import { interpolateJson, interpolatePath } from '../engine/template.js';
import { FlowNode } from '../engine/types.js';
import { ApiConnection, DEFAULT_CONNECTION } from './connections.js';

export interface BackendTarget {
  /** Base address of the backend, from .env. Never shown to users. */
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  /** Header the key goes in. Default: ussd-api-key (the agent backend). */
  keyHeader?: string;
  /** Extra tries for GET requests that fail, time out or answer 5xx. POST is never retried. */
  readRetries?: number;
  /** False for backends that do not expect is_encrypted. Default true. */
  sendsEncryptedHeader?: boolean;
}

export type SendOptions = { omitEncryptedHeader?: boolean; connection?: string };

/** The address and key to use for a connection: its test or its production side. Null if not set up. */
export function targetFor(connection: ApiConnection | undefined, side: 'test' | 'production'): BackendTarget | null {
  const baseUrl = side === 'production' ? connection?.prodUrl : connection?.testUrl;
  if (!connection || !baseUrl || !connection.apiKey) return null;
  return {
    baseUrl,
    apiKey: connection.apiKey,
    timeoutMs: connection.timeoutMs,
    keyHeader: connection.keyHeader,
    readRetries: connection.readRetries,
    sendsEncryptedHeader: connection.sendsEncryptedHeader,
  };
}

/** Removes top-level fields that are null (an optional answer the agent skipped). */
export function dropNullFields(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null));
}

/** Only paths on the configured host are allowed. */
export function isSafePath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('..') && !path.includes('://');
}

function errorText(json: any): string {
  const fieldErrors = Array.isArray(json?.body?.errors)
    ? json.body.errors.map((e: any) => e?.message).filter(Boolean).join('; ')
    : '';
  return fieldErrors || json?.headers?.status_message || json?.message || 'The API rejected the request.';
}

/** Turns an HTTP status and body text into a flow outcome, the same way index.js reads replies. */
export function interpretReply(method: 'GET' | 'POST', status: number, text: string): ApiCallResult {
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON body: handled below
  }
  const ok = status >= 200 && status < 300;

  if (json?._success_ === false) {
    return { outcome: 'systemDown', message: json.message ?? 'System is temporarily down' };
  }
  const headerCode = Number(json?.headers?.status_code);
  if (status === 409 || headerCode === 409) {
    return { outcome: 'duplicate', body: json?.body ?? null, message: errorText(json) };
  }
  if (status === 404 || headerCode === 404) {
    return { outcome: 'notFound', body: json?.body ?? null, message: errorText(json) };
  }
  if ([502, 503].includes(status) || [502, 503].includes(headerCode)) {
    return { outcome: 'systemDown', message: 'System is temporarily down' };
  }
  if (!ok || json == null || json.headers?.status === false || (Number.isFinite(headerCode) && headerCode >= 400)) {
    return { outcome: 'error', body: json?.body ?? null, message: errorText(json) };
  }
  // Like index.js: a lookup that answers with no body means "does not exist".
  if (method === 'GET' && json.body == null) {
    return { outcome: 'notFound', body: null, message: errorText(json) };
  }
  return { outcome: 'success', body: json.body ?? json };
}

export async function callBackend(
  target: BackendTarget,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  options: SendOptions,
  logger: Logger,
): Promise<ApiCallResult> {
  if (!isSafePath(path)) return { outcome: 'error', message: 'The API path is not allowed.' };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    [target.keyHeader ?? 'ussd-api-key']: target.apiKey,
  };
  if (target.sendsEncryptedHeader !== false && !options.omitEncryptedHeader) headers.is_encrypted = 'false';

  const route = `${options.connection ?? DEFAULT_CONNECTION} ${path.split('?')[0]}`;
  // Only reads are tried again: repeating a POST could create the same record twice.
  const attempts = 1 + (method === 'GET' ? Math.max(0, target.readRetries ?? 0) : 0);
  for (let attempt = 1; ; attempt++) {
    const last = attempt >= attempts;
    try {
      const response = await fetch(`${target.baseUrl.replace(/\/+$/, '')}${path}`, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: AbortSignal.timeout(target.timeoutMs ?? 15000),
      });
      const text = await response.text();
      logger.log(`${method} ${route} -> HTTP ${response.status}${attempt > 1 ? ` (try ${attempt})` : ''}`);
      if (response.status >= 500 && !last) continue;
      return interpretReply(method, response.status, text);
    } catch (error) {
      logger.warn(`${method} ${route} failed: ${(error as Error).name}${last ? '' : ', trying again'}`);
      if (last) return { outcome: 'error', message: 'The backend did not respond.' };
    }
  }
}

/** An EngineIO that fills in each API step's path and body, then sends it with `send`. */
export function backendIo(
  send: (method: 'GET' | 'POST', path: string, body: unknown, options: SendOptions) => Promise<ApiCallResult>,
): EngineIO {
  return {
    callApi: async (node: FlowNode, vars) => {
      const d = node.data;
      let body: unknown;
      if (d.body) {
        try {
          body = dropNullFields(JSON.parse(interpolateJson(d.body, vars)));
        } catch {
          return { outcome: 'error', message: 'The request body is not valid JSON.' };
        }
      }
      return send(d.method ?? 'GET', interpolatePath(d.path ?? '', vars), body, {
        omitEncryptedHeader: d.omitEncryptedHeader,
        connection: d.connection || DEFAULT_CONNECTION,
      });
    },
  };
}

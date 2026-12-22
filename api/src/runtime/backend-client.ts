// Calls the agent backend and turns its answer into a flow outcome (success, notFound, duplicate,
// systemDown, error). Shared by the simulator's "Test API" mode and the live USSD runtime.
// Which address is used is decided by the caller. Nothing from a request or response body is logged.

import { Logger } from '@nestjs/common';
import { ApiCallResult, EngineIO } from '../engine/engine.js';
import { interpolateJson, interpolatePath } from '../engine/template.js';
import { FlowNode } from '../engine/types.js';

export interface BackendTarget {
  /** Base address of the backend, from .env. Never shown to users. */
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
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
  options: { omitEncryptedHeader?: boolean },
  logger: Logger,
): Promise<ApiCallResult> {
  if (!isSafePath(path)) return { outcome: 'error', message: 'The API path is not allowed.' };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'ussd-api-key': target.apiKey,
  };
  if (!options.omitEncryptedHeader) headers.is_encrypted = 'false';

  const route = path.split('?')[0];
  try {
    const response = await fetch(`${target.baseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(target.timeoutMs ?? 15000),
    });
    const text = await response.text();
    logger.log(`${method} ${route} -> HTTP ${response.status}`);
    return interpretReply(method, response.status, text);
  } catch (error) {
    logger.warn(`${method} ${route} failed: ${(error as Error).name}`);
    return { outcome: 'error', message: 'The backend did not respond.' };
  }
}

/** An EngineIO that fills in each API step's path and body, then sends it with `send`. */
export function backendIo(
  send: (method: 'GET' | 'POST', path: string, body: unknown, options: { omitEncryptedHeader?: boolean }) => Promise<ApiCallResult>,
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
      });
    },
  };
}

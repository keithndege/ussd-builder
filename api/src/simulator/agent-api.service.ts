import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiCallResult } from '../engine/engine.js';

/**
 * Calls the TEST backend API for the simulator. It only ever reads AGENT_TEST_URL;
 * the production URL is never used here. Nothing from a request or response body is logged.
 */
@Injectable()
export class AgentApiService {
  private readonly logger = new Logger(AgentApiService.name);

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.config.get('AGENT_TEST_URL') && this.config.get('AGENT_API_KEY'));
  }

  async call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    options: { omitEncryptedHeader?: boolean } = {},
  ): Promise<ApiCallResult> {
    const baseUrl = (this.config.get<string>('AGENT_TEST_URL') ?? '').replace(/\/+$/, '');
    const apiKey = this.config.get<string>('AGENT_API_KEY');
    if (!baseUrl || !apiKey) {
      return { outcome: 'error', message: 'The test API is not configured on the server.' };
    }
    // Only paths on the configured host are allowed.
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('..') || path.includes('://')) {
      return { outcome: 'error', message: 'The API path is not allowed.' };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'ussd-api-key': apiKey,
    };
    if (!options.omitEncryptedHeader) headers.is_encrypted = 'false';

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: AbortSignal.timeout(15000),
      });

      const text = await response.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        // non-JSON body: handled below
      }
      this.logger.log(`${method} ${path.split('?')[0]} -> HTTP ${response.status}`);

      if (json?._success_ === false) {
        return { outcome: 'systemDown', message: json.message ?? 'System is temporarily down' };
      }
      const headerCode = Number(json?.headers?.status_code);
      if (response.status === 409 || headerCode === 409) {
        return { outcome: 'duplicate', body: json?.body ?? null, message: this.errorText(json) };
      }
      if (response.status === 404 || headerCode === 404) {
        return { outcome: 'notFound', body: json?.body ?? null, message: this.errorText(json) };
      }
      if ([502, 503].includes(response.status) || [502, 503].includes(headerCode)) {
        return { outcome: 'systemDown', message: 'System is temporarily down' };
      }
      if (
        !response.ok ||
        json == null ||
        json.headers?.status === false ||
        (Number.isFinite(headerCode) && headerCode >= 400)
      ) {
        return { outcome: 'error', body: json?.body ?? null, message: this.errorText(json) };
      }
      // Like index.js: a lookup that answers with no body means "does not exist".
      if (method === 'GET' && json.body == null) {
        return { outcome: 'notFound', body: null, message: this.errorText(json) };
      }
      return { outcome: 'success', body: json.body ?? json };
    } catch (error) {
      this.logger.warn(`${method} ${path.split('?')[0]} failed: ${(error as Error).name}`);
      return { outcome: 'error', message: 'The test API did not respond.' };
    }
  }

  private errorText(json: any): string {
    const fieldErrors = Array.isArray(json?.body?.errors)
      ? json.body.errors.map((e: any) => e?.message).filter(Boolean).join('; ')
      : '';
    return fieldErrors || json?.headers?.status_message || json?.message || 'The API rejected the request.';
  }
}

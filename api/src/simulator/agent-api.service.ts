import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiCallResult } from '../engine/engine.js';
import { callBackend } from '../runtime/backend-client.js';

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
    const baseUrl = this.config.get<string>('AGENT_TEST_URL');
    const apiKey = this.config.get<string>('AGENT_API_KEY');
    if (!baseUrl || !apiKey) {
      return { outcome: 'error', message: 'The test API is not configured on the server.' };
    }
    return callBackend({ baseUrl, apiKey }, method, path, body, options, this.logger);
  }
}

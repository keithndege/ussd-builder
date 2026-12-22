import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiCallResult } from '../engine/engine.js';
import { callBackend, SendOptions, targetFor } from '../runtime/backend-client.js';
import { ApiConnection, ConnectionInfo, connectionInfo, DEFAULT_CONNECTION, loadConnections } from '../runtime/connections.js';

/**
 * Calls backends for the simulator's "Test API" mode. It only ever uses each connection's
 * TEST address (AGENT_TEST_URL for the agent backend); production addresses are never read here.
 * Nothing from a request or response body is logged.
 */
@Injectable()
export class AgentApiService {
  private readonly logger = new Logger(AgentApiService.name);
  private readonly connections: Map<string, ApiConnection>;

  constructor(config: ConfigService) {
    this.connections = loadConnections((key) => config.get<string>(key));
  }

  /** True when the agent backend's test address and key are set. */
  isConfigured(): boolean {
    return targetFor(this.connections.get(DEFAULT_CONNECTION), 'test') !== null;
  }

  /** Connection names, and whether each is set up. No addresses or keys. */
  connectionInfo(): ConnectionInfo[] {
    return connectionInfo(this.connections);
  }

  async call(method: 'GET' | 'POST', path: string, body?: unknown, options: SendOptions = {}): Promise<ApiCallResult> {
    const name = options.connection ?? DEFAULT_CONNECTION;
    const target = targetFor(this.connections.get(name), 'test');
    if (!target) return { outcome: 'error', message: `The test address for the "${name}" connection is not set up on the server.` };
    return callBackend(target, method, path, body, options, this.logger);
  }
}

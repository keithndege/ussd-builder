import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { AgentApiService } from './agent-api.service.js';
import { ApiCallResult, EngineIO, EngineState, startFlow, stepFlow, StepResult } from '../engine/engine.js';
import { backendIo } from '../runtime/backend-client.js';
import { FlowGraph, FlowNode } from '../engine/types.js';
import { validateGraph } from '../engine/graph.js';

export type SimulatorMode = 'mock' | 'test-api';

interface Session {
  graph: FlowGraph;
  state: EngineState;
  mode: SimulatorMode;
  touchedAt: number;
}

const SESSION_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class SimulatorService {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly config: ConfigService,
    private readonly agentApi: AgentApiService,
  ) {
    const timer = setInterval(() => this.sweep(), 60_000);
    timer.unref();
  }

  /** The simulator only runs where USSD_ENV=test (see AGENTS.md section 4). */
  isEnabled(): boolean {
    return this.config.get('USSD_ENV') === 'test';
  }

  assertEnabled() {
    if (!this.isEnabled()) {
      throw new ForbiddenException('The simulator is disabled because USSD_ENV is not "test".');
    }
  }

  get testApiConfigured(): boolean {
    return this.agentApi.isConfigured();
  }

  get connections() {
    return this.agentApi.connectionInfo();
  }

  async start(
    graph: FlowGraph,
    mode: SimulatorMode,
    agent: { phone?: string; name?: string; id?: string },
  ) {
    this.assertEnabled();
    if (mode === 'test-api' && !this.agentApi.isConfigured()) {
      throw new BadRequestException('The test API is not configured on the server. Use mock mode.');
    }
    const issues = validateGraph(graph);
    if (issues.errors.length > 0) {
      throw new BadRequestException({ message: 'Fix these problems before testing.', issues });
    }

    const result = await startFlow(
      graph,
      {
        agentPhone: agent.phone || '254700000000',
        agentName: agent.name || 'Test Agent',
        agentId: agent.id || '1',
      },
      this.makeIo(mode),
    );

    const sessionId = randomUUID();
    this.sessions.set(sessionId, { graph, state: result.state, mode, touchedAt: Date.now() });
    return this.present(sessionId, result);
  }

  async input(sessionId: string, input: string) {
    this.assertEnabled();
    const session = this.sessions.get(sessionId);
    if (!session) throw new NotFoundException('That test session has expired. Start a new one.');

    const result = await stepFlow(session.graph, session.state, input ?? '', this.makeIo(session.mode));
    session.state = result.state;
    session.touchedAt = Date.now();
    if (result.state.ended) this.sessions.delete(sessionId);
    return this.present(sessionId, result);
  }

  end(sessionId: string) {
    this.sessions.delete(sessionId);
    return { ok: true };
  }

  private present(sessionId: string, result: StepResult) {
    return {
      sessionId,
      response: result.response,
      ended: result.state.ended,
      activeNodeId: result.state.nodeId,
      trace: result.trace,
      vars: result.state.vars,
    };
  }

  private makeIo(mode: SimulatorMode): EngineIO {
    if (mode === 'mock') return { callApi: async (node: FlowNode) => this.mockCall(node) };
    return backendIo((method, path, body, options) => this.agentApi.call(method, path, body, options));
  }

  private mockCall(node: FlowNode): ApiCallResult {
    const outcome = node.data.mockOutcome ?? 'success';
    let body: unknown = {};
    if (node.data.mockResponse) {
      try {
        body = JSON.parse(node.data.mockResponse);
      } catch {
        return { outcome: 'error', message: 'The test response is not valid JSON.' };
      }
    }
    return outcome === 'success'
      ? { outcome, body }
      : { outcome, body: null, message: `Mocked ${outcome} result` };
  }

  private sweep() {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [id, session] of this.sessions) {
      if (session.touchedAt < cutoff) this.sessions.delete(id);
    }
  }
}

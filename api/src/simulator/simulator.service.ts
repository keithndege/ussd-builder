import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { AgentApiService } from './agent-api.service.js';
import { ApiCallResult, EngineIO, EngineState, startFlow, stepFlow, StepResult } from '../engine/engine.js';
import { interpolateJson, interpolatePath } from '../engine/template.js';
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

/** Removes top-level fields that are null (an optional answer the agent skipped). */
function dropNullFields(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null));
}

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
    return {
      callApi: async (node: FlowNode, vars): Promise<ApiCallResult> => {
        const d = node.data;
        if (mode === 'mock') return this.mockCall(node);

        let body: unknown;
        if (d.body) {
          try {
            body = dropNullFields(JSON.parse(interpolateJson(d.body, vars)));
          } catch {
            return { outcome: 'error', message: 'The request body is not valid JSON.' };
          }
        }
        return this.agentApi.call(d.method ?? 'GET', interpolatePath(d.path ?? '', vars), body, {
          omitEncryptedHeader: d.omitEncryptedHeader,
        });
      },
    };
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

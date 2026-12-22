// The USSD runtime: answers Africa's Talking with the Live flow linked to the dialled code.
//
// Africa's Talking sends every answer so far in `text`, joined by "*" (e.g. "1*0712345678").
// We remember the text we last answered, so the newest answer is whatever comes after it.
// That also lets us spot a repeated request (same text again) and send the same reply
// without calling the backend a second time.
//
// This file has no database or network code: those come in through RuntimeDeps,
// so the logic can be tested with fakes.

import { EngineIO, EngineState, showCurrent, startFlow, stepFlow, StepResult } from '../engine/engine.js';
import { FlowGraph } from '../engine/types.js';
import { AgentCheck } from './agent-check.js';

export const SESSION_TTL_MS = 10 * 60 * 1000;

export const RUNTIME_MESSAGES = {
  noSession: 'Unable to identify your USSD session. Please try again.',
  noPhone: 'Unable to identify your phone number. Please try again.',
  noFlow: 'This service is not available right now. Please try again later.',
  expired: 'Your session has expired. Please dial again.',
  outOfStep: 'Something went wrong. Please dial again.',
  unavailable: 'Service is temporarily unavailable. Please try again later.',
  resumeOffer: 'You have an unfinished session.\n1. Continue where you left off\n2. Start again',
} as const;

export interface UssdRequest {
  sessionId: string;
  phoneNumber: string;
  serviceCode: string;
  text: string;
}

/** What is kept for one USSD session between requests. */
export interface SessionRecord {
  sessionId: string;
  flowId: string;
  flowVersion: number;
  /** Engine state. Holds the agent's answers, so it is cleared as soon as the session ends. */
  state: EngineState | null;
  /** The `text` we last answered, and the reply we gave. */
  lastText: string;
  lastResponse: string;
  ended: boolean;
  updatedAt: Date;
  /** A keyed hash of the agent's number, used only to find a dropped session. Never the number. */
  phoneKey: string;
  /** While asking "continue or start again": the dropped session it would continue. */
  resumeFrom: string | null;
}

export interface LiveFlow {
  flowId: string;
  version: number;
  graph: FlowGraph;
}

export interface SessionStore {
  /**
   * Runs `work` while no other request can touch this session (a row lock in PostgreSQL).
   * `work` gets the saved record (or null) and returns what to save: a record, or null to delete.
   */
  withSession<T>(
    sessionId: string,
    work: (current: SessionRecord | null) => Promise<{ save: SessionRecord | null; result: T }>,
  ): Promise<T>;
  /** The newest unfinished session for this agent on this flow, touched after `since`. */
  findDropped(phoneKey: string, flowId: string, since: Date, exceptSessionId: string): Promise<SessionRecord | null>;
  /** Removes a session that has been resumed or replaced. Returns it as it was. */
  take(sessionId: string): Promise<SessionRecord | null>;
}

export interface RuntimeDeps {
  store: SessionStore;
  /** The Live flow linked to a USSD code, at its current version. Null when none is linked. */
  flowForCode(serviceCode: string): Promise<LiveFlow | null>;
  /** A saved Live version: a session keeps the version it started on, even if a new one is promoted. */
  flowVersion(flowId: string, version: number): Promise<FlowGraph | null>;
  checkAgent(phoneNumber: string): Promise<AgentCheck>;
  /** Keyed hash of a 254-format number. */
  phoneKey(phone254: string): string;
  io(): EngineIO;
  now?(): Date;
}

export type ReplyKind = 'new' | 'step' | 'repeat' | 'refused' | 'error' | 'resume-offer' | 'resumed';

export interface RuntimeReply {
  /** Plain text for Africa's Talking, starting with "CON " or "END ". */
  text: string;
  kind: ReplyKind;
  /** Where the session is now: the step it waits on, or the step it ended on. For reports. */
  flowId?: string;
  flowVersion?: number;
  ended: boolean;
  /** Steps walked during this request, in order. */
  trace: string[];
  /** When a dropped session was continued: its id, so reports can join the two. */
  resumedFrom?: string;
}

/** What one request does to a session: the record to save (null deletes it) and the reply. */
type Outcome = { save: SessionRecord | null; result: RuntimeReply };

const end = (message: string, kind: ReplyKind = 'refused'): RuntimeReply => ({
  text: `END ${message}`,
  kind,
  ended: true,
  trace: [],
});

export class UssdRuntime {
  constructor(private readonly deps: RuntimeDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  async handle(req: UssdRequest): Promise<RuntimeReply> {
    const sessionId = (req.sessionId ?? '').trim();
    const text = req.text ?? '';
    if (!sessionId || sessionId.length > 100) return end(RUNTIME_MESSAGES.noSession);
    if (!(req.phoneNumber ?? '').trim()) return end(RUNTIME_MESSAGES.noPhone);

    return this.deps.store.withSession<RuntimeReply>(sessionId, async (current): Promise<Outcome> => {
      const fresh = current && this.now().getTime() - current.updatedAt.getTime() <= SESSION_TTL_MS ? current : null;

      // Same text as last time: Africa's Talking repeated the request. Answer again, call nothing.
      if (fresh && text === fresh.lastText) {
        return {
          save: fresh,
          result: { text: fresh.lastResponse, kind: 'repeat', ended: fresh.ended, flowId: fresh.flowId, flowVersion: fresh.flowVersion, trace: [] },
        };
      }

      if (!fresh) {
        // A new session always starts with empty text. Anything else is a session we no longer know.
        if (text !== '') return { save: null, result: end(RUNTIME_MESSAGES.expired) };
        return this.begin(sessionId, req);
      }

      if (fresh.resumeFrom) return this.answerResume(fresh, text);
      if (fresh.ended || !fresh.state) return { save: fresh, result: end(RUNTIME_MESSAGES.expired) };

      const prefix = fresh.lastText === '' ? '' : `${fresh.lastText}*`;
      if (!text.startsWith(prefix)) {
        return { save: null, result: end(RUNTIME_MESSAGES.outOfStep, 'error') };
      }
      // Everything after what we already answered is the new answer (it may itself contain "*").
      const input = text.slice(prefix.length);
      return this.continue(fresh, text, input);
    });
  }

  private async begin(sessionId: string, req: UssdRequest): Promise<Outcome> {
    const flow = await this.deps.flowForCode(req.serviceCode ?? '');
    if (!flow) return { save: null, result: end(RUNTIME_MESSAGES.noFlow) };

    const agent = await this.deps.checkAgent(req.phoneNumber);
    if (agent.kind === 'refused') {
      return { save: null, result: { ...end(agent.message), flowId: flow.flowId, flowVersion: flow.version } };
    }

    const agentVars = { agentName: agent.name, agentId: agent.agentId, agentPhone: agent.phoneNumber };
    const record: SessionRecord = {
      sessionId,
      flowId: flow.flowId,
      flowVersion: flow.version,
      state: null,
      lastText: '',
      lastResponse: '',
      ended: false,
      updatedAt: this.now(),
      phoneKey: this.deps.phoneKey(agent.phoneNumber),
      resumeFrom: null,
    };

    // The same agent dropped out of this flow less than 10 minutes ago: offer to carry on.
    const since = new Date(this.now().getTime() - SESSION_TTL_MS);
    const dropped = await this.deps.store.findDropped(record.phoneKey, flow.flowId, since, sessionId);
    if (dropped) {
      const response = `CON ${RUNTIME_MESSAGES.resumeOffer}`;
      return {
        save: {
          ...record,
          // Keep the agent's details so "Start again" can begin without a second agent check.
          state: { nodeId: null, vars: agentVars, ended: false, page: 0 },
          lastResponse: response,
          resumeFrom: dropped.sessionId,
        },
        result: { text: response, kind: 'resume-offer' as ReplyKind, ended: false, flowId: flow.flowId, flowVersion: flow.version, trace: [] },
      };
    }

    const step = await startFlow(flow.graph, agentVars, this.deps.io());
    return this.saveStep(record, '', step, 'new');
  }

  /** The agent answered "1. Continue where you left off / 2. Start again". */
  private async answerResume(session: SessionRecord, text: string): Promise<Outcome> {
    const choice = text.trim();
    if (choice === '1') {
      const old = await this.deps.store.take(session.resumeFrom!);
      const graph = old?.state ? await this.deps.flowVersion(old.flowId, old.flowVersion) : null;
      if (old?.state && graph) {
        // Carry on with the old answers, on the version the old session started on.
        const step = showCurrent(graph, old.state);
        const result = this.saveStep({ ...session, flowVersion: old.flowVersion, resumeFrom: null }, text, step, 'resumed');
        return { ...result, result: { ...result.result, resumedFrom: old.sessionId } };
      }
      // The old session has gone meanwhile: start again instead.
    } else if (choice !== '2') {
      const response = `CON Invalid selection.\n${RUNTIME_MESSAGES.resumeOffer}`;
      return {
        save: { ...session, lastText: text, lastResponse: response, updatedAt: this.now() },
        result: { text: response, kind: 'resume-offer' as ReplyKind, ended: false, flowId: session.flowId, flowVersion: session.flowVersion, trace: [] },
      };
    } else {
      await this.deps.store.take(session.resumeFrom!);
    }

    // Start again, on the version this session was opened with.
    const graph = await this.deps.flowVersion(session.flowId, session.flowVersion);
    if (!graph) return { save: null, result: end(RUNTIME_MESSAGES.unavailable, 'error') };
    const step = await startFlow(graph, session.state?.vars ?? {}, this.deps.io());
    return this.saveStep({ ...session, resumeFrom: null }, text, step, 'new');
  }

  private async continue(session: SessionRecord, text: string, input: string): Promise<Outcome> {
    const graph = await this.deps.flowVersion(session.flowId, session.flowVersion);
    if (!graph) return { save: null, result: end(RUNTIME_MESSAGES.unavailable, 'error') };
    const step = await stepFlow(graph, session.state!, input, this.deps.io());
    return this.saveStep(session, text, step, 'step');
  }

  private saveStep(session: SessionRecord, text: string, step: StepResult, kind: ReplyKind): Outcome {
    const ended = step.state.ended;
    const record: SessionRecord = {
      ...session,
      // The answers are dropped as soon as the session ends. Only the last reply stays, for repeats.
      state: ended ? null : step.state,
      lastText: text,
      lastResponse: step.response,
      ended,
      updatedAt: this.now(),
    };
    return {
      save: record,
      result: {
        text: step.response,
        kind,
        ended,
        flowId: session.flowId,
        flowVersion: session.flowVersion,
        trace: step.trace.map((t) => t.nodeId),
      } satisfies RuntimeReply,
    };
  }
}

/** USSD codes look like *384*123# */
export function isServiceCode(value: string): boolean {
  return /^\*[0-9*]{1,30}#$/.test(value);
}

import { describe, expect, it } from 'vitest';
import { ApiCallResult, EngineIO } from '../engine/engine.js';
import { FlowGraph } from '../engine/types.js';
import { buildExistingJourney } from '../templates/existing-journey.js';
import { AgentCheck } from './agent-check.js';
import { RUNTIME_MESSAGES, RuntimeDeps, SESSION_TTL_MS, SessionRecord, SessionStore, UssdRuntime } from './runtime.core.js';

/** Stands in for PostgreSQL: a map of saved sessions, copied in and out like a database would. */
class MemoryStore implements SessionStore {
  rows = new Map<string, SessionRecord>();
  async withSession<T>(id: string, work: (c: SessionRecord | null) => Promise<{ save: SessionRecord | null; result: T }>) {
    const current = this.rows.get(id);
    const { save, result } = await work(current ? structuredClone(current) : null);
    if (save) this.rows.set(id, structuredClone(save));
    else this.rows.delete(id);
    return result;
  }
  async findDropped(phoneKey: string, flowId: string, since: Date, except: string) {
    const open = [...this.rows.values()]
      .filter((r) => r.phoneKey === phoneKey && r.flowId === flowId && !r.ended && r.state && r.lastText !== '' && !r.resumeFrom)
      .filter((r) => r.sessionId !== except && r.updatedAt > since)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    return open[0] ? structuredClone(open[0]) : null;
  }
  async take(id: string) {
    const row = this.rows.get(id) ?? null;
    this.rows.delete(id);
    return row;
  }
}

const CODE = '*384*123#';
const verified: AgentCheck = { kind: 'verified', name: 'Amina', agentId: '7', phoneNumber: '254700000001' };

function setup(over: Partial<RuntimeDeps> = {}) {
  const store = new MemoryStore();
  const graph = buildExistingJourney();
  const calls: string[] = [];
  let clock = new Date('2026-12-22T08:00:00Z');
  const backend: EngineIO = {
    callApi: async (node): Promise<ApiCallResult> => {
      const path = node.data.path ?? '';
      calls.push(`${node.data.method ?? 'GET'} ${path.split('?')[0]}`);
      if (path.startsWith('/api/v1/ussd/check-lead')) return { outcome: 'notFound' };
      if (path.startsWith('/api/v1/ussd/leadsources')) return { outcome: 'success', body: [{ id: 1, name: 'Radio' }] };
      if (path === '/api/v1/ussd/lead') return { outcome: 'success', body: { coreLead: { leadId: 'L-1', firstName: 'Jane' } } };
      return { outcome: 'success', body: {} };
    },
  };
  const versions = new Map<string, FlowGraph>([['flow-1:3', graph]]);
  const deps: RuntimeDeps = {
    store,
    flowForCode: async (code) => (code === CODE ? { flowId: 'flow-1', version: 3, graph } : null),
    flowVersion: async (id, v) => versions.get(`${id}:${v}`) ?? null,
    checkAgent: async () => verified,
    phoneKey: (phone) => `key:${phone}`,
    io: () => backend,
    now: () => clock,
    ...over,
  };
  const make = () => new UssdRuntime(deps);
  const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
  return { store, calls, versions, make, advance, runtime: make() };
}

const req = (text: string, sessionId = 'ATUid_1') => ({ sessionId, phoneNumber: '+254700000001', serviceCode: CODE, text });

describe('USSD runtime', () => {
  it('starts with the agent check, then walks the Live flow answer by answer', async () => {
    const { runtime } = setup();
    expect((await runtime.handle(req(''))).text).toBe('CON Hello, Amina! Select an option:\n1. New Client Registration\n2. Check Client Status');
    expect((await runtime.handle(req('1'))).text).toContain('Enter client phone number');
    expect((await runtime.handle(req('1*0712345678'))).text).toContain('Proceed with new customer registration');
  });

  it('refuses before any menu when the agent check fails', async () => {
    const { runtime, store } = setup({ checkAgent: async () => ({ kind: 'refused', message: 'Nope.' }) });
    const reply = await runtime.handle(req(''));
    expect(reply.text).toBe('END Nope.');
    expect(store.rows.size).toBe(0);
  });

  it('ends politely when no Live flow is linked to the code', async () => {
    const { runtime } = setup();
    expect((await runtime.handle({ ...req(''), serviceCode: '*999#' })).text).toBe(`END ${RUNTIME_MESSAGES.noFlow}`);
  });

  it('answers a repeated request with the same reply and does not call the backend again', async () => {
    const { runtime, calls } = setup();
    const answers = ['', '1', '1*0712345678', '1*0712345678*1', '1*0712345678*1*Jane', '1*0712345678*1*Jane*W', '1*0712345678*1*Jane*W*Kitale', '1*0712345678*1*Jane*W*Kitale*1'];
    for (const text of answers) await runtime.handle(req(text));
    const confirm = '1*0712345678*1*Jane*W*Kitale*1*1';
    const first = await runtime.handle(req(confirm));
    const before = calls.filter((c) => c === 'POST /api/v1/ussd/lead').length;
    const again = await runtime.handle(req(confirm));
    expect(first.text).toContain('Customer registered successfully');
    expect(again.text).toBe(first.text);
    expect(again.kind).toBe('repeat');
    expect(calls.filter((c) => c === 'POST /api/v1/ussd/lead').length).toBe(before);
    expect(before).toBe(1);
  });

  it('carries on after a restart, because sessions live in the store', async () => {
    const env = setup();
    await env.runtime.handle(req(''));
    await env.runtime.handle(req('1'));
    const restarted = env.make(); // a new runtime, same database
    expect((await restarted.handle(req('1*0712345678'))).text).toContain('Proceed with new customer registration');
  });

  it('keeps the version a session started on, even after a new promotion', async () => {
    const env = setup();
    await env.runtime.handle(req(''));
    const v4: FlowGraph = structuredClone(env.versions.get('flow-1:3')!);
    v4.nodes.find((n) => n.id === 'reg-phone')!.data.message = 'NEW TEXT';
    env.versions.set('flow-1:4', v4);
    expect((await env.runtime.handle(req('1'))).text).not.toContain('NEW TEXT');
    expect(env.store.rows.get('ATUid_1')!.flowVersion).toBe(3);
  });

  it('treats everything after the last answered text as one answer, even with a "*" in it', async () => {
    const { runtime, store } = setup();
    await runtime.handle(req(''));
    await runtime.handle(req('1'));
    await runtime.handle(req('1*0712345678'));
    await runtime.handle(req('1*0712345678*1'));
    await runtime.handle(req('1*0712345678*1*Jane*x'));
    expect(store.rows.get('ATUid_1')!.lastText).toBe('1*0712345678*1*Jane*x');
  });

  it('forgets the answers as soon as the session ends, but repeats the last reply', async () => {
    const { runtime, store } = setup();
    await runtime.handle(req(''));
    await runtime.handle(req('1'));
    await runtime.handle(req('1*0712345678'));
    const last = await runtime.handle(req('1*0712345678*2')); // decline: registration cancelled
    expect(last.text).toBe('END Registration cancelled. Thank you.');
    const row = store.rows.get('ATUid_1')!;
    expect(row.ended).toBe(true);
    expect(row.state).toBeNull();
    expect((await runtime.handle(req('1*0712345678*2'))).text).toBe(last.text);
  });

  it('ends sessions idle for more than 10 minutes', async () => {
    const env = setup();
    await env.runtime.handle(req(''));
    env.advance(SESSION_TTL_MS + 1000);
    expect((await env.runtime.handle(req('1'))).text).toBe(`END ${RUNTIME_MESSAGES.expired}`);
  });

  it('refuses requests without a session id or phone number', async () => {
    const { runtime } = setup();
    expect((await runtime.handle({ ...req(''), sessionId: '' })).text).toBe(`END ${RUNTIME_MESSAGES.noSession}`);
    expect((await runtime.handle({ ...req(''), phoneNumber: '' })).text).toBe(`END ${RUNTIME_MESSAGES.noPhone}`);
  });

  it('ends when the text does not follow on from the last answer', async () => {
    const { runtime } = setup();
    await runtime.handle(req(''));
    await runtime.handle(req('1'));
    expect((await runtime.handle(req('2*0712345678'))).text).toBe(`END ${RUNTIME_MESSAGES.outOfStep}`);
  });
});

describe('resuming a dropped session', () => {
  /** Two sessions from the same agent: the first drops after a few answers. */
  async function dropAfterName() {
    const env = setup();
    for (const text of ['', '1', '1*0712345678', '1*0712345678*1', '1*0712345678*1*Jane']) {
      await env.runtime.handle(req(text, 'first'));
    }
    return env;
  }

  it('offers to continue when the same agent dials again within 10 minutes', async () => {
    const env = await dropAfterName();
    expect((await env.runtime.handle(req('', 'second'))).text).toBe(`CON ${RUNTIME_MESSAGES.resumeOffer}`);
  });

  it('1 continues on the screen it stopped at, with the earlier answers', async () => {
    const env = await dropAfterName();
    await env.runtime.handle(req('', 'second'));
    const resumed = await env.runtime.handle(req('1', 'second'));
    expect(resumed.text).toBe("CON Enter customer's Last Name:");
    expect(resumed.resumedFrom).toBe('first');
    expect(env.store.rows.has('first')).toBe(false);
    // The next answers follow on from "1".
    expect((await env.runtime.handle(req('1*Wanjiru', 'second'))).text).toBe("CON Enter customer's Location:");
    expect(env.store.rows.get('second')!.state!.vars.firstName).toBe('Jane');
  });

  it('2 starts again from the main menu and forgets the dropped session', async () => {
    const env = await dropAfterName();
    await env.runtime.handle(req('', 'second'));
    expect((await env.runtime.handle(req('2', 'second'))).text).toContain('Hello, Amina!');
    expect(env.store.rows.has('first')).toBe(false);
    expect((await env.runtime.handle(req('2*1', 'second'))).text).toContain('Enter client phone number');
  });

  it('asks again on any other answer', async () => {
    const env = await dropAfterName();
    await env.runtime.handle(req('', 'second'));
    expect((await env.runtime.handle(req('5', 'second'))).text).toBe(`CON Invalid selection.\n${RUNTIME_MESSAGES.resumeOffer}`);
  });

  it('does not offer after 10 minutes, or when nothing had been answered', async () => {
    const late = await dropAfterName();
    late.advance(SESSION_TTL_MS + 1000);
    expect((await late.runtime.handle(req('', 'second'))).text).toContain('Hello, Amina!');

    const fresh = setup();
    await fresh.runtime.handle(req('', 'first'));
    expect((await fresh.runtime.handle(req('', 'second'))).text).toContain('Hello, Amina!');
  });
});

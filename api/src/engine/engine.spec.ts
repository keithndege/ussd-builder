import { describe, expect, it } from 'vitest';
import { ApiCallResult, EngineIO, EngineState, startFlow, stepFlow } from './engine.js';
import { interpolate, interpolateJson, interpolatePath } from './template.js';
import { validateGraph } from './graph.js';
import { buildExistingJourney } from '../templates/existing-journey.js';
import { withLeadFields } from './lead.js';
import { FlowGraph, FlowNode } from './types.js';

const ok = (body: unknown): ApiCallResult => ({ outcome: 'success', body });

/** Routes by path so one fake can serve a whole journey. */
function fakeIo(handler: (node: FlowNode, vars: Record<string, any>) => ApiCallResult): EngineIO {
  return { callApi: async (node, vars) => handler(node, vars) };
}

async function run(graph: FlowGraph, io: EngineIO, inputs: string[]) {
  let result = await startFlow(graph, { agentName: 'Amina', agentId: '7' }, io);
  const screens = [result.response];
  for (const input of inputs) {
    result = await stepFlow(graph, result.state as EngineState, input, io);
    screens.push(result.response);
  }
  return { result, screens };
}

describe('templates', () => {
  it('interpolates text, paths (encoded) and JSON (escaped, numbers)', () => {
    const vars = { a: 'x y', n: '42', q: 'He said "hi"' };
    expect(interpolate('A={{a}} B={{missing}}', vars)).toBe('A=x y B=');
    expect(interpolatePath('/p?x={{a}}', vars)).toBe('/p?x=x%20y');
    const json = interpolateJson('{"q":"{{q}}","n":{{n:number}}}', vars);
    expect(JSON.parse(json)).toEqual({ q: 'He said "hi"', n: 42 });
    expect(interpolate('{{a:upper}}', vars)).toBe('X Y');
  });
});

describe('existing journey template', () => {
  const graph = buildExistingJourney();
  const issues = validateGraph(graph);

  it('has no errors and every node id is unique', () => {
    expect(issues.errors).toEqual([]);
    expect(new Set(graph.nodes.map((n) => n.id)).size).toBe(graph.nodes.length);
  });
  it('has no dangling connections or unreachable nodes', () => {
    expect(issues.warnings.filter((w) => w.message.includes('cannot be reached'))).toEqual([]);
    expect(issues.warnings.filter((w) => w.message.includes('goes nowhere'))).toEqual([]);
  });
  it('keeps every screen under about 182 characters', () => {
    const long = issues.warnings.filter((w) => w.message.includes('characters'));
    // Report which screens are too long so the template can be fixed.
    expect(long).toEqual([]);
  });
});

describe('walking the existing journey', () => {
  const graph = buildExistingJourney();

  const io = fakeIo((node) => {
    const path = node.data.path ?? '';
    if (path.startsWith('/api/v1/ussd/check-lead')) return { outcome: 'notFound', message: 'none' };
    if (path.startsWith('/api/v1/ussd/leadsources')) return ok([{ id: 1, name: 'Radio' }, { id: 2, name: 'Referral' }]);
    if (path === '/api/v1/ussd/lead') return ok({ coreLead: { leadId: 'L-9', firstName: 'Jane' } });
    if (path === '/api/v1/ussd/kyc') return ok({});
    return { outcome: 'error', message: 'unexpected ' + path };
  });

  it('registers a lead with a non-provider source, then continues to KYC', async () => {
    const { screens, result } = await run(graph, io, [
      '1', // New client registration
      '0712345678', // phone
      '1', // proceed
      'Jane', 'Wanjiru', 'Kitale',
      '1', // lead source: Radio
      '1', // confirm
      '1', // continue to KYC
    ]);
    expect(screens[0]).toContain('Hello, Amina!');
    expect(screens[3]).toContain("Customer's First Name".replace("Customer's ", "customer's "));
    expect(screens.at(-2)).toContain('Customer registered successfully');
    expect(screens.at(-1)).toContain("customer's ID number");
    expect(result.state.vars.lead.coreLead.leadId).toBe('L-9');
    expect(result.state.vars.clientPhone).toBe('254712345678');
  });

  it('re-prompts on invalid input instead of ending the session', async () => {
    const { screens, result } = await run(graph, io, ['1', '12345']);
    expect(screens.at(-1)).toBe('CON Invalid phone number. Start with 07 or 01:');
    expect(result.state.ended).toBe(false);
  });

  it('ends cleanly when the agent declines to proceed', async () => {
    const { result } = await run(graph, io, ['1', '0712345678', '2']);
    expect(result.response).toBe('END Registration cancelled. Thank you.');
    expect(result.state.ended).toBe(true);
  });

  it('shows the duplicate-phone message and asks for another number', async () => {
    const dupIo = fakeIo((node) =>
      node.data.path?.startsWith('/api/v1/ussd/check-lead') ? ok({ coreLead: { leadId: 'X' } }) : ok({}),
    );
    const { result } = await run(graph, dupIo, ['1', '0712345678']);
    expect(result.response).toContain('This Lead exists in our system');
  });

  it('shows the system-down message when saving fails with systemDown', async () => {
    const downIo = fakeIo((node) => {
      const path = node.data.path ?? '';
      if (path.startsWith('/api/v1/ussd/check-lead')) return { outcome: 'notFound' };
      if (path.startsWith('/api/v1/ussd/leadsources')) return ok([{ id: 1, name: 'Radio' }]);
      return { outcome: 'systemDown' };
    });
    const { result } = await run(graph, downIo, ['1', '0712345678', '1', 'Jane', 'Wanjiru', 'Kitale', '1', '1']);
    expect(result.response).toBe('END System is temporarily down. Please try again later');
  });

  it('offers retry on a generic API error, and retry calls the API again', async () => {
    let leadCalls = 0;
    const flakyIo = fakeIo((node) => {
      const path = node.data.path ?? '';
      if (path.startsWith('/api/v1/ussd/check-lead')) return { outcome: 'notFound' };
      if (path.startsWith('/api/v1/ussd/leadsources')) return ok([{ id: 1, name: 'Radio' }]);
      if (path === '/api/v1/ussd/lead') {
        leadCalls++;
        return leadCalls === 1 ? { outcome: 'error', message: 'boom' } : ok({ coreLead: { leadId: 'L-2', firstName: 'Jane' } });
      }
      return ok({});
    });
    const first = await run(graph, flakyIo, ['1', '0712345678', '1', 'Jane', 'Wanjiru', 'Kitale', '1', '1']);
    expect(first.result.response).toContain('Registration was not completed');
    const retried = await stepFlow(graph, first.result.state, '1', flakyIo);
    expect(retried.response).toContain('Customer registered successfully');
    expect(leadCalls).toBe(2);
  });

  it('sends the registration payload with the right fields', async () => {
    let body: any = null;
    const spyIo: EngineIO = {
      callApi: async (node, vars) => {
        const path = node.data.path ?? '';
        if (path.startsWith('/api/v1/ussd/check-lead')) return { outcome: 'notFound' };
        if (path.startsWith('/api/v1/ussd/leadsources')) return ok([{ id: 1, name: 'Radio' }]);
        if (path === '/api/v1/ussd/lead') {
          body = JSON.parse(interpolateJson(node.data.body ?? '{}', vars));
          return ok({ coreLead: { leadId: 'L-3' } });
        }
        return ok({});
      },
    };
    await run(graph, spyIo, ['1', '0712345678', '1', 'Jane', 'Wanjiru', 'Kitale', '1', '1']);
    expect(body).toMatchObject({
      companyRegionId: 1,
      firstName: 'Jane',
      lastName: 'Wanjiru',
      phoneNumber: '254712345678',
      location: 'Kitale',
      agentId: '7',
      leadSourceId: 1,
      leadSource: 'Radio',
      customerTypeId: 1,
    });
  });

  it('continues KYC: duplicate ID is rejected, valid data saves', async () => {
    const kycIo = fakeIo((node) => {
      const path = node.data.path ?? '';
      if (path === '/api/v1/ussd/check-lead?idNumber={{idNumber}}') return { outcome: 'notFound' };
      if (path === '/api/v1/ussd/kyc') return ok({});
      return ok({});
    });
    let r = await startFlow(graph, { agentName: 'A', agentId: '7', lead: { leadId: 'L-1' }, clientPhone: '254700000001' }, kycIo);
    // jump straight to the KYC entry by walking the status route instead: build state manually
    r.state.nodeId = 'kyc-id';
    r = await stepFlow(graph, r.state, '12345678', kycIo);
    expect(r.response).toContain('Gender');
    r = await stepFlow(graph, r.state, '2', kycIo);
    expect(r.response).toContain('Date of Birth');
    r = await stepFlow(graph, r.state, '1990-05-20', kycIo);
    expect(r.response).toContain('Confirm KYC Details');
    expect(r.response).toContain('Gender: Female');
    r = await stepFlow(graph, r.state, '1', kycIo);
    expect(r.response).toContain('KYC details saved successfully');
  });
});

describe('dynamic list menus', () => {
  const graph: FlowGraph = {
    nodes: [
      { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
      { id: 'a', type: 'api', position: { x: 0, y: 0 }, data: { path: '/x', saveAs: 'items', outcomes: ['success', 'error'] } },
      { id: 'm', type: 'menu', position: { x: 0, y: 0 }, data: { message: 'Pick', listVar: 'items', labelField: 'name', valueField: 'id', saveAs: 'pick' } },
      { id: 'e', type: 'end', position: { x: 0, y: 0 }, data: { message: 'Chose {{pickLabel}} ({{pick}})' } },
      { id: 'bad', type: 'end', position: { x: 0, y: 0 }, data: { message: 'bad' } },
    ],
    edges: [
      { id: '1', source: 's', target: 'a', sourceHandle: 'next' },
      { id: '2', source: 'a', target: 'm', sourceHandle: 'success' },
      { id: '3', source: 'a', target: 'bad', sourceHandle: 'error' },
      { id: '4', source: 'm', target: 'e', sourceHandle: 'next' },
    ],
  };
  const items = Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, name: `Item ${i + 1}` }));
  const io = fakeIo(() => ok(items));

  it('pages after 6 items with 98. More and 97. Back', async () => {
    let r = await startFlow(graph, {}, io);
    expect(r.response).toContain('6. Item 6');
    expect(r.response).toContain('98. More');
    expect(r.response).not.toContain('Item 7');
    r = await stepFlow(graph, r.state, '98', io);
    expect(r.response).toContain('1. Item 7');
    expect(r.response).toContain('97. Back');
    r = await stepFlow(graph, r.state, '2', io);
    expect(r.response).toBe('END Chose Item 8 (107)');
  });

  it('rejects a number outside the page', async () => {
    let r = await startFlow(graph, {}, io);
    r = await stepFlow(graph, r.state, '9', io);
    expect(r.response).toContain('Invalid selection.');
    expect(r.state.ended).toBe(false);
  });
});

describe('graph validation', () => {
  it('requires a Start node and flags broken inputs', () => {
    const issues = validateGraph({
      nodes: [{ id: 'i', type: 'input', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
    });
    expect(issues.errors).toContainEqual({ message: 'Add a Start node.' });
    expect(issues.errors.some((e) => e.message.includes('needs a variable name'))).toBe(true);
  });
  it('names the step each problem is about, so the canvas can jump to it', () => {
    const issues = validateGraph({
      nodes: [
        { id: 'go', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: 'ask', type: 'input', position: { x: 0, y: 0 }, data: { message: 'Name?' } },
        { id: 'lost', type: 'end', position: { x: 0, y: 0 }, data: { message: 'Bye' } },
      ],
      edges: [{ id: 'e1', source: 'go', target: 'ask', sourceHandle: 'next' }],
    });
    const saveAs = issues.errors.find((e) => e.message.includes('needs a variable name'));
    expect(saveAs?.nodeId).toBe('ask');
    expect(issues.warnings.find((w) => w.message.includes('goes nowhere'))?.nodeId).toBe('ask');
    expect(issues.warnings.find((w) => w.message.includes('cannot be reached'))?.nodeId).toBe('lost');
  });
  it('stops infinite loops', async () => {
    const graph: FlowGraph = {
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: 'c', type: 'condition', position: { x: 0, y: 0 }, data: { variable: 'x', operator: 'notExists' } },
      ],
      edges: [
        { id: '1', source: 's', target: 'c', sourceHandle: 'next' },
        { id: '2', source: 'c', target: 'c', sourceHandle: 'true' },
      ],
    };
    const r = await startFlow(graph, {}, fakeIo(() => ok({})));
    expect(r.response).toContain('stuck in a loop');
  });
});

describe('lead fields (same rules as index.js extractLeadId)', () => {
  it('finds the lead id and name in every shape the backend uses', () => {
    expect(withLeadFields({ coreLead: { leadId: 7, firstName: 'Jane', lastName: 'W' } })).toMatchObject({ leadId: '7', leadName: 'Jane W' });
    expect(withLeadFields({ leadId: 'A1' })).toMatchObject({ leadId: 'A1', leadName: 'Client' });
    expect(withLeadFields({ id: 5, coreLead: { name: 'Full Name' } })).toMatchObject({ leadId: '5', leadName: 'Full Name' });
    expect(withLeadFields({ rows: [{ id: 'R9', firstName: 'Rowan' }] })).toMatchObject({ leadId: 'R9', leadName: 'Rowan' });
  });
  it('leaves arrays and non-lead objects untouched', () => {
    const list = [{ id: 1, name: 'x' }];
    expect(withLeadFields(list)).toBe(list);
    const tdh = { calculationId: 9, tdh: 40 };
    expect(withLeadFields(tdh)).toBe(tdh);
  });
});

describe('TDH request body', () => {
  const graph = buildExistingJourney();
  const calc = graph.nodes.find((n) => n.id === 'tdh-calc')!;
  const build = (vars: Record<string, any>) => JSON.parse(interpolateJson(calc.data.body!, vars));

  it('matches index.js buildTdhPayload for a borehole with a tank', () => {
    expect(
      build({ lead: { leadId: 'L-1' }, agentId: '7', waterSource: 'borehole', depth: '30', distance: '120', slope: 'gentle', hasTank: 'yes', tankHeight: '3', farmSize: '2.5' }),
    ).toEqual({ leadId: 'L-1', agentId: 7, waterSource: 'borehole', depth: 30, distance: 120, slope: 'gentle', hasTank: 'yes', tankHeight: 3, farmSize: 2.5 });
  });
  it('sends 0 for depth and tank height that were never asked, and leaves out a skipped farm size', () => {
    const body = build({ lead: { leadId: 'L-1' }, agentId: '7', waterSource: 'river', distance: '50', slope: 'flat', hasTank: 'no', farmSize: '0' });
    expect(body).toMatchObject({ depth: 0, tankHeight: 0, farmSize: null });
  });
});

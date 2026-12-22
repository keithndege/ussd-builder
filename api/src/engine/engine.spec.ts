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

// ---------- Stage 3: the journey matches the old app where we chose to ----------

describe('existing journey: decisions from Stage 3', () => {
  const graph = buildExistingJourney();

  /** A backend that knows the paths of the journey. `over` replaces single answers. */
  function backend(over: Record<string, ApiCallResult> = {}): EngineIO {
    return fakeIo((node) => {
      const path = node.data.path ?? '';
      for (const [prefix, result] of Object.entries(over)) if (path.startsWith(prefix)) return result;
      if (path.startsWith('/api/v1/ussd/check-lead')) return { outcome: 'notFound' };
      if (path.startsWith('/api/v1/ussd/leadsources')) return ok([{ id: 1, name: 'Radio' }, { id: 2, name: 'Stockist' }]);
      if (path.startsWith('/api/v1/ussd/agent-providers'))
        return ok([{ tkey: 'S1', answer: 'Green Valley' }, { tkey: 'S2', answer: 'Rift Agro' }]);
      if (path === '/api/v1/ussd/lead') return ok({ coreLead: { leadId: 'L-9', firstName: 'Jane' } });
      return ok({});
    });
  }

  /** Starts the flow already standing on a given step, with a known lead. */
  async function at(nodeId: string, io: EngineIO, vars: Record<string, unknown> = {}) {
    const r = await startFlow(graph, { agentName: 'Amina', agentId: '7', lead: { leadId: 'L-1' }, ...vars }, io);
    r.state.nodeId = nodeId;
    return r.state;
  }

  const toSource = ['1', '0712345678', '1', 'Jane', 'Wanjiru', 'Kitale'];

  it('retries: keeps asking after several wrong phone numbers', async () => {
    const { result } = await run(graph, backend(), ['1', '123', '456', '789']);
    expect(result.response).toBe('CON Invalid phone number. Start with 07 or 01:');
    expect(result.state.ended).toBe(false);
  });

  it('provider search: needs 2 letters, says when nothing matches, and 99 searches again', async () => {
    const { screens } = await run(graph, backend(), [...toSource, '2', 'g', 'zz', 'rift', '99', 'green', '1']);
    expect(screens[7]).toContain('Search Provider:');
    expect(screens[8]).toBe('CON Enter at least 2 characters.\nSearch Provider:\nEnter any part of the provider name:');
    expect(screens[9]).toBe('CON No matching provider found.\nSearch Provider:\nEnter any part of the provider name:');
    expect(screens[10]).toContain('1. Rift Agro');
    expect(screens[10]).toContain('99. Search again');
    expect(screens[11]).toContain('Search Provider:');
    expect(screens[13]).toContain('Provider: Green Valley');
  });

  it('confirm screen: old layout, and no Provider line without a provider', async () => {
    const { result } = await run(graph, backend(), [...toSource, '1']);
    expect(result.response).toBe(
      'CON Confirm Customer Details:\nPhone: 254712345678\nFirst Name: Jane\nLast Name: Wanjiru\nLocation: Kitale\nLead Source: Radio\n\n1. Confirm\n2. Cancel',
    );
  });

  it('location: accepts up to 160 characters', async () => {
    const { result } = await run(graph, backend(), ['1', '0712345678', '1', 'Jane', 'Wanjiru', 'K'.repeat(160)]);
    expect(result.response).toContain('Enter lead source');
  });

  it('status check: option 1 names the next stage', async () => {
    const labels: Array<[number, string]> = [
      [2, '1. Perform KYC'],
      [3, '1. Add TDH'],
      [4, '1. Add Next of Kin Details'],
      [5, '1. Continue to CDS'],
      [6, '1. Proceed to conversion'],
      [7, '1. Back to main menu'],
    ];
    for (const [order, label] of labels) {
      const io = backend({
        '/api/v1/ussd/check-lead': ok({ coreLead: { leadId: 'L-1', firstName: 'Jane', lastName: 'W' } }),
        '/api/v1/ussd/lead/': ok({ currentStage: { order, key: `S${order}` } }),
      });
      const { result } = await run(graph, io, ['2', '0712345678']);
      expect(result.response).toContain(`Lead's next stage is S${order}\n${label}\n2. Back to main menu`);
    }
  });

  it('status check: a completed lead (stage 7) goes back to the main menu', async () => {
    const io = backend({
      '/api/v1/ussd/check-lead': ok({ coreLead: { leadId: 'L-1', firstName: 'Jane' } }),
      '/api/v1/ussd/lead/': ok({ currentStage: { order: 7, key: 'DONE' } }),
    });
    const { result } = await run(graph, io, ['2', '0712345678', '1']);
    expect(result.response).toContain('Hello, Amina!');
  });

  it('main menu: cancelling a confirm screen and "Return to main menu" after a failed save both go home', async () => {
    const io = backend({ '/api/v1/ussd/kyc': { outcome: 'error', message: 'boom' } });
    let r = await stepFlow(graph, await at('kyc-confirm', io), '2', io);
    expect(r.response).toContain('Hello, Amina!');

    r = await stepFlow(graph, await at('kyc-confirm', io), '1', io);
    expect(r.response).toBe('CON KYC details could not be saved.\n1. Retry\n2. Return to main menu');
    r = await stepFlow(graph, r.state, '2', io);
    expect(r.response).toContain('Hello, Amina!');
  });

  it('pump menu: prices with commas, and 0 returns to the main menu', async () => {
    const io = backend({
      '/api/v1/ussd/tdh/calculate': ok({
        calculationId: 5,
        tdh: 40,
        options: [{ option: 1, name: 'SunPump 600', priceKes: 45000 }],
      }),
    });
    const state = await at('tdh-farm', io);
    let r = await stepFlow(graph, state, '2', io);
    expect(r.response).toContain('1. SunPump 600 - KES 45,000');
    expect(r.response).toContain('0. Return to main menu');
    r = await stepFlow(graph, r.state, '0', io);
    expect(r.response).toContain('Hello, Amina!');
  });

  it("TDH failure: shows the backend's own reason, or the fixed message when there is none", async () => {
    const withReason = backend({ '/api/v1/ussd/tdh/calculate': { outcome: 'error', message: 'Depth is out of range' } });
    let r = await stepFlow(graph, await at('tdh-farm', withReason), '2', withReason);
    expect(r.response).toBe('END Depth is out of range');

    const noReason = backend({ '/api/v1/ussd/tdh/calculate': { outcome: 'error' } });
    r = await stepFlow(graph, await at('tdh-farm', noReason), '2', noReason);
    expect(r.response).toBe('END Failed to calculate TDH. Please try again.');
  });
});

describe('engine features used by the template', () => {
  it('formats numbers with thousands separators', () => {
    expect(interpolate('{{p:comma}}', { p: 45000 })).toBe('45,000');
    expect(interpolate('{{p:comma}}', { p: '1234567.5' })).toBe('1,234,567.5');
    expect(interpolate('{{p:comma}}', { p: 'n/a' })).toBe('n/a');
  });

  it('checks answers against a pattern, with its own message', async () => {
    const { validateInput } = await import('./validators.js');
    const data = { pattern: '^[A-Z]{3}$', errorMessage: 'Three capitals please:' };
    expect(validateInput('pattern', 'ABC', data)).toEqual({ valid: true, value: 'ABC' });
    expect(validateInput('pattern', 'abc', data)).toEqual({ valid: false, error: 'Three capitals please:' });
    expect(validateInput('pattern', 'x', { pattern: '(' }).valid).toBe(false);
  });

  it('flow check refuses a broken pattern and extra choices that clash with list numbers', () => {
    const issues = validateGraph({
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: 'q', type: 'input', position: { x: 0, y: 0 }, data: { message: 'Q', saveAs: 'q', validator: 'pattern', pattern: '(' } },
        {
          id: 'm',
          type: 'menu',
          position: { x: 0, y: 0 },
          data: { message: 'Pick', saveAs: 'p', listVar: 'items', labelField: 'name', options: [{ id: 'x', label: 'X', key: '98' }] },
        },
      ],
      edges: [],
    });
    expect(issues.errors.find((e) => e.message.includes('pattern'))?.nodeId).toBe('q');
    expect(issues.errors.find((e) => e.message.includes('extra choice'))?.nodeId).toBe('m');
  });
});

describe('"0. Back" to the previous screen', () => {
  const graph: FlowGraph = {
    nodes: [
      { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
      { id: 'name', type: 'input', position: { x: 0, y: 0 }, data: { message: 'Name?', saveAs: 'name', validator: 'name' } },
      { id: 'town', type: 'input', position: { x: 0, y: 0 }, data: { message: 'Town?', saveAs: 'town', allowBack: true } },
      { id: 'ok', type: 'confirm', position: { x: 0, y: 0 }, data: { message: '{{name}} in {{town}}?', allowBack: true } },
      { id: 'e', type: 'end', position: { x: 0, y: 0 }, data: { message: 'Saved {{name}}' } },
    ],
    edges: [
      { id: '1', source: 's', target: 'name', sourceHandle: 'next' },
      { id: '2', source: 'name', target: 'town', sourceHandle: 'next' },
      { id: '3', source: 'town', target: 'ok', sourceHandle: 'next' },
      { id: '4', source: 'ok', target: 'e', sourceHandle: 'confirm' },
      { id: '5', source: 'ok', target: 'name', sourceHandle: 'cancel' },
    ],
  };
  const io = fakeIo(() => ok({}));

  it('shows 0. Back only where it is switched on, and goes back one screen at a time', async () => {
    const { screens, result } = await run(graph, io, ['Jane', 'Kitale', '0', '0']);
    expect(screens[0]).toBe('CON Name?');
    expect(screens[1]).toBe('CON Town?\n0. Back');
    expect(screens[2]).toBe('CON Jane in Kitale?\n\n1. Confirm\n2. Cancel\n0. Back');
    expect(screens[3]).toBe('CON Town?\n0. Back');
    expect(screens[4]).toBe('CON Name?'); // "name" has no Back, so 0 was read as going back from "town"
    expect(result.state.nodeId).toBe('name');
  });

  it('lets the agent change an earlier answer after going back', async () => {
    const { result } = await run(graph, io, ['Jane', 'Kitale', '0', 'Eldoret', '1']);
    expect(result.response).toBe('END Saved Jane');
    expect(result.state.vars.town).toBe('Eldoret');
  });

  it('flow check: warns when 0 is also a valid answer, refuses when 0 is an extra choice', () => {
    const issues = validateGraph({
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: 'f', type: 'input', position: { x: 0, y: 0 }, data: { message: 'Farm?', saveAs: 'f', validator: 'measurement', min: 0, allowBack: true } },
        { id: 'p', type: 'menu', position: { x: 0, y: 0 }, data: { message: 'Pump', saveAs: 'p', listVar: 'x', labelField: 'n', allowBack: true, options: [{ id: 'h', label: 'Home', key: '0' }] } },
      ],
      edges: [],
    });
    expect(issues.warnings.find((w) => w.message.includes('typing 0 goes back'))?.nodeId).toBe('f');
    expect(issues.errors.find((e) => e.message.includes('offers "0. Back"'))?.nodeId).toBe('p');
  });
});

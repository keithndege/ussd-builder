// The flow engine: walks a FlowGraph one USSD request at a time.
// It is pure apart from `io.callApi`, which the caller supplies (mock or real).

import { nextNodeId, findStart, listExtras, outputHandles, PAGE_SIZE } from './graph.js';
import { interpolate, getPath, Vars } from './template.js';
import { validateInput } from './validators.js';
import { withLeadFields } from './lead.js';
import { ApiOutcome, FlowGraph, FlowNode } from './types.js';

export interface EngineState {
  /** The node currently waiting for the agent's answer. */
  nodeId: string | null;
  vars: Vars;
  ended: boolean;
  /** Current page of a dynamic menu. */
  page: number;
  /** Screens the agent has left, newest last, so "0. Back" can return to them. */
  history?: string[];
}

export interface ApiCallResult {
  outcome: ApiOutcome;
  body?: any;
  message?: string;
}

export interface EngineIO {
  callApi(node: FlowNode, vars: Vars): Promise<ApiCallResult>;
}

export interface TraceEntry {
  nodeId: string;
  note?: string;
}

export interface StepResult {
  /** Starts with "CON " (more input expected) or "END " (session over). */
  response: string;
  state: EngineState;
  trace: TraceEntry[];
}

const MAX_HOPS = 60;
/** How many screens "0. Back" can remember. */
const HISTORY_LIMIT = 20;
export const BACK_KEY = '0';
export { PAGE_SIZE };

interface ListItem {
  label: string;
  value: string;
  raw: any;
}

function getListItems(node: FlowNode, vars: Vars): ListItem[] {
  const d = node.data;
  const source = d.listVar ? getPath(vars, d.listVar) : undefined;
  if (!Array.isArray(source)) return [];

  let items = source.slice(0, 500).map((raw): ListItem => {
    const label = d.labelTemplate
      ? interpolate(d.labelTemplate, raw ?? {})
      : String(getPath(raw, d.labelField ?? 'name') ?? '');
    const valueRaw = d.valueField ? getPath(raw, d.valueField) : label;
    return { label, value: String(valueRaw ?? label), raw };
  });
  items = items.filter((i) => i.label !== '');

  if (d.filterBy) {
    const needle = String(getPath(vars, d.filterBy) ?? '').trim().toLowerCase();
    if (needle) items = items.filter((i) => i.label.toLowerCase().includes(needle));
  }
  return items;
}

/** "0. Back" is shown when the step offers it and there is a screen to go back to. */
function backLine(node: FlowNode, state: EngineState): string {
  return node.data.allowBack && (state.history?.length ?? 0) > 0 ? `\n${BACK_KEY}. Back` : '';
}

function renderPrompt(node: FlowNode, state: EngineState, prefix = ''): string {
  return renderScreen(node, state, prefix) + backLine(node, state);
}

function renderScreen(node: FlowNode, state: EngineState, prefix: string): string {
  const d = node.data;
  const text = interpolate(d.message ?? '', state.vars);

  switch (node.type) {
    case 'menu': {
      if (d.listVar) {
        const items = getListItems(node, state.vars);
        const start = state.page * PAGE_SIZE;
        const pageItems = items.slice(start, start + PAGE_SIZE);
        const lines = pageItems.map((item, i) => `${i + 1}. ${item.label}`);
        if (start + PAGE_SIZE < items.length) lines.push('98. More');
        if (state.page > 0) lines.push('97. Back');
        for (const extra of listExtras(d)) lines.push(`${extra.key!.trim()}. ${interpolate(extra.label, state.vars)}`);
        return `CON ${prefix}${text}\n${lines.join('\n')}`;
      }
      const lines = (d.options ?? []).map((o, i) => `${i + 1}. ${interpolate(o.label, state.vars)}`);
      return `CON ${prefix}${text}\n${lines.join('\n')}`;
    }
    case 'confirm':
      return `CON ${prefix}${text}\n\n1. Confirm\n2. Cancel`;
    case 'input':
    case 'message':
    default:
      return `CON ${prefix}${text}`;
  }
}

function evaluateCondition(node: FlowNode, vars: Vars): boolean {
  const d = node.data;
  const actual = getPath(vars, d.variable ?? '');
  const actualText = actual == null ? '' : String(actual);
  const expected = interpolate(d.value ?? '', vars);

  switch (d.operator ?? 'equals') {
    case 'equals':
      return actualText.toLowerCase() === expected.toLowerCase();
    case 'notEquals':
      return actualText.toLowerCase() !== expected.toLowerCase();
    case 'contains':
      return actualText.toLowerCase().includes(expected.toLowerCase());
    case 'exists':
      return actualText !== '';
    case 'notExists':
      return actualText === '';
    default:
      return false;
  }
}

function endResult(message: string, state: EngineState, trace: TraceEntry[]): StepResult {
  state.ended = true;
  state.nodeId = null;
  return { response: `END ${message}`, state, trace };
}

/** Runs automatic nodes (start, api, condition) until a node needs input or the flow ends. */
async function advance(
  graph: FlowGraph,
  fromId: string | null,
  state: EngineState,
  io: EngineIO,
  trace: TraceEntry[],
): Promise<StepResult> {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  let currentId = fromId;
  let hops = 0;

  while (currentId) {
    if (++hops > MAX_HOPS) {
      return endResult('This flow is stuck in a loop. Please contact support.', state, trace);
    }
    const node = byId.get(currentId);
    if (!node) return endResult('A step in this flow is missing.', state, trace);

    switch (node.type) {
      case 'start': {
        trace.push({ nodeId: node.id });
        currentId = nextNodeId(graph, node.id, 'next');
        if (!currentId) return endResult('This flow has no first step.', state, trace);
        break;
      }

      case 'api': {
        const result = await io.callApi(node, state.vars);
        if (node.data.saveAs) state.vars[node.data.saveAs] = withLeadFields(result.body ?? null);
        state.vars.lastOutcome = result.outcome;
        state.vars.lastError = result.message ?? '';

        const handles = outputHandles(node);
        let handle: string = result.outcome;
        if (!handles.includes(handle)) handle = handles.includes('error') ? 'error' : handle;

        trace.push({ nodeId: node.id, note: result.outcome });
        currentId = nextNodeId(graph, node.id, handle);
        if (!currentId) {
          return endResult(`The API call returned "${result.outcome}" and no path continues.`, state, trace);
        }
        break;
      }

      case 'condition': {
        const answer = evaluateCondition(node, state.vars);
        trace.push({ nodeId: node.id, note: String(answer) });
        currentId = nextNodeId(graph, node.id, String(answer));
        if (!currentId) {
          return endResult(`The condition is ${answer} and no path continues.`, state, trace);
        }
        break;
      }

      case 'menu': {
        if (node.data.listVar && getListItems(node, state.vars).length === 0) {
          trace.push({ nodeId: node.id, note: 'empty' });
          currentId = nextNodeId(graph, node.id, 'empty');
          if (!currentId) return endResult('No options are available right now.', state, trace);
          break;
        }
        trace.push({ nodeId: node.id });
        state.nodeId = node.id;
        state.page = 0;
        return { response: renderPrompt(node, state), state, trace };
      }

      case 'input':
      case 'confirm':
      case 'message': {
        trace.push({ nodeId: node.id });
        state.nodeId = node.id;
        state.page = 0;
        return { response: renderPrompt(node, state), state, trace };
      }

      case 'end': {
        trace.push({ nodeId: node.id });
        return endResult(interpolate(node.data.message ?? 'Thank you.', state.vars), state, trace);
      }

      default:
        return endResult('Unknown step type.', state, trace);
    }
  }

  return endResult('This flow ended without a closing message.', state, trace);
}

/** Shows the screen a saved session is waiting on, again. Used to resume a dropped session. */
export function showCurrent(graph: FlowGraph, state: EngineState): StepResult {
  const node = graph.nodes.find((n) => n.id === state.nodeId);
  if (!node || state.ended) return endResult('This session cannot be resumed.', { ...state }, []);
  return { response: renderPrompt(node, state), state, trace: [{ nodeId: node.id }] };
}

export async function startFlow(
  graph: FlowGraph,
  initialVars: Vars,
  io: EngineIO,
): Promise<StepResult> {
  const state: EngineState = { nodeId: null, vars: { ...initialVars }, ended: false, page: 0 };
  const start = findStart(graph);
  if (!start) return endResult('This flow has no Start node.', state, []);
  return advance(graph, start.id, state, io, []);
}

export async function stepFlow(
  graph: FlowGraph,
  previous: EngineState,
  rawInput: string,
  io: EngineIO,
): Promise<StepResult> {
  const state: EngineState = {
    nodeId: previous.nodeId,
    vars: { ...previous.vars },
    ended: previous.ended,
    page: previous.page,
    history: [...(previous.history ?? [])],
  };
  const trace: TraceEntry[] = [];

  if (state.ended || !state.nodeId) return endResult('This session has ended.', state, trace);

  const node = graph.nodes.find((n) => n.id === state.nodeId);
  if (!node) return endResult('A step in this flow is missing.', state, trace);

  const input = rawInput.trim();
  const d = node.data;

  const retry = (prefix: string): StepResult => ({
    response: renderPrompt(node, state, prefix),
    state,
    trace,
  });

  // "0. Back": show the previous screen again, as it was asked.
  if (d.allowBack && input === BACK_KEY && (state.history?.length ?? 0) > 0) {
    const previousId = state.history!.pop()!;
    const previousNode = graph.nodes.find((n) => n.id === previousId);
    if (previousNode) {
      state.nodeId = previousNode.id;
      state.page = 0;
      trace.push({ nodeId: node.id, note: 'back' });
      trace.push({ nodeId: previousNode.id });
      return { response: renderPrompt(previousNode, state), state, trace };
    }
  }

  /** Remembers this screen before moving on, so the next one can go back to it. */
  const leave = (next: string | null) => {
    state.history = [...(state.history ?? []), node.id].slice(-HISTORY_LIMIT);
    return advance(graph, next, state, io, trace);
  };

  switch (node.type) {
    case 'menu': {
      const n = Number(input);
      if (d.listVar) {
        const items = getListItems(node, state.vars);
        const start = state.page * PAGE_SIZE;
        const extra = listExtras(d).find((o) => o.key!.trim() === input);
        if (extra) {
          trace.push({ nodeId: node.id, note: extra.label });
          return advance(graph, nextNodeId(graph, node.id, `opt:${extra.id}`), state, io, trace);
        }
        if (input === '98' && start + PAGE_SIZE < items.length) {
          state.page += 1;
          return retry('');
        }
        if (input === '97' && state.page > 0) {
          state.page -= 1;
          return retry('');
        }
        const item = /^\d+$/.test(input) ? items.slice(start, start + PAGE_SIZE)[n - 1] : undefined;
        if (!item) return retry('Invalid selection.\n');

        if (d.saveAs) {
          state.vars[d.saveAs] = item.value;
          state.vars[`${d.saveAs}Label`] = item.label;
          state.vars[`${d.saveAs}Item`] = item.raw;
        }
        trace.push({ nodeId: node.id, note: item.label });
        return leave(nextNodeId(graph, node.id, 'next'));
      }

      const options = d.options ?? [];
      if (!/^\d+$/.test(input) || n < 1 || n > options.length) return retry('Invalid selection.\n');
      const option = options[n - 1];
      if (d.saveAs) {
        state.vars[d.saveAs] = option.value ?? option.label;
        state.vars[`${d.saveAs}Label`] = option.label;
      }
      trace.push({ nodeId: node.id, note: option.label });
      return leave(nextNodeId(graph, node.id, `opt:${option.id}`));
    }

    case 'input': {
      const result = validateInput(d.validator, input, d);
      if (!result.valid) {
        return { response: `CON ${result.error}`, state, trace };
      }
      if (d.saveAs) state.vars[d.saveAs] = result.value;
      trace.push({ nodeId: node.id, note: 'valid' });
      return leave(nextNodeId(graph, node.id, 'next'));
    }

    case 'confirm': {
      if (input !== '1' && input !== '2') return retry('Invalid selection.\n');
      const handle = input === '1' ? 'confirm' : 'cancel';
      trace.push({ nodeId: node.id, note: handle });
      return leave(nextNodeId(graph, node.id, handle));
    }

    case 'message': {
      return leave(nextNodeId(graph, node.id, 'next'));
    }

    default:
      return endResult('This step cannot take input.', state, trace);
  }
}

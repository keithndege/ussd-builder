import { FlowEdge, FlowGraph, FlowNode, MenuOption, API_OUTCOMES } from './types.js';
import { compilePattern } from './validators.js';

/** List menus show this many items per page. */
export const PAGE_SIZE = 6;
import { interpolateJson } from './template.js';

/** The output handles (exits) a node offers. Edges use these ids as `sourceHandle`. */
export function outputHandles(node: FlowNode): string[] {
  const d = node.data ?? {};
  switch (node.type) {
    case 'start':
    case 'input':
    case 'message':
      return ['next'];
    case 'menu':
      return d.listVar
        ? ['next', 'empty', ...listExtras(d).map((o) => `opt:${o.id}`)]
        : (d.options ?? []).map((o) => `opt:${o.id}`);
    case 'api': {
      const chosen = (d.outcomes ?? []).filter((o) => API_OUTCOMES.includes(o));
      return chosen.length > 0 ? chosen : ['success', 'error'];
    }
    case 'condition':
      return ['true', 'false'];
    case 'confirm':
      return ['confirm', 'cancel'];
    case 'end':
    default:
      return [];
  }
}

/** Extra numbered choices under a list menu (e.g. "99. Search again"). Only options with a key count. */
export function listExtras(d: FlowNode['data']): MenuOption[] {
  return (d?.options ?? []).filter((o) => typeof o.key === 'string' && o.key.trim() !== '');
}

/** Numbers the list itself uses: 1 to 6 for items, 97 back and 98 more. */
function reservedKey(key: string): boolean {
  const n = Number(key);
  return key === '97' || key === '98' || (n >= 1 && n <= PAGE_SIZE);
}

export function findStart(graph: FlowGraph): FlowNode | undefined {
  return graph.nodes.find((n) => n.type === 'start');
}

export function nextNodeId(
  graph: FlowGraph,
  from: string,
  handle: string,
): string | null {
  const edge = graph.edges.find(
    (e: FlowEdge) => e.source === from && (e.sourceHandle ?? 'next') === handle,
  );
  return edge ? edge.target : null;
}

/** One problem found by the flow check. `nodeId` names the step it is about, when there is one. */
export interface GraphIssue {
  message: string;
  nodeId?: string;
}

export interface GraphIssues {
  errors: GraphIssue[];
  warnings: GraphIssue[];
}

const USSD_SCREEN_LIMIT = 182;

function nodeName(n: FlowNode): string {
  return `"${n.data?.label || n.type}"`;
}

/**
 * Checks a graph. Errors block publishing; warnings are shown but allowed.
 * `connections`, when given, are the API connection names this server knows.
 */
export function validateGraph(graph: FlowGraph, connections?: string[]): GraphIssues {
  const errors: GraphIssue[] = [];
  const warnings: GraphIssue[] = [];
  const error = (message: string, nodeId?: string) => errors.push(nodeId ? { message, nodeId } : { message });
  const warn = (message: string, nodeId?: string) => warnings.push(nodeId ? { message, nodeId } : { message });

  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    return { errors: [{ message: 'The flow is empty or malformed.' }], warnings };
  }

  const ids = new Set<string>();
  for (const n of graph.nodes) {
    if (ids.has(n.id)) error(`Two nodes share the id ${n.id}.`, n.id);
    ids.add(n.id);
  }

  const starts = graph.nodes.filter((n) => n.type === 'start');
  if (starts.length === 0) error('Add a Start node.');
  if (starts.length > 1) error('Use only one Start node.', starts[1].id);
  if (!graph.nodes.some((n) => n.type === 'end')) {
    warn('There is no End node, so a session never closes cleanly.');
  }

  for (const e of graph.edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) {
      error('A connection points to a node that no longer exists.', ids.has(e.source) ? e.source : undefined);
      break;
    }
  }

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  for (const n of graph.nodes) {
    const d = n.data ?? {};
    const name = nodeName(n);

    if (n.type === 'menu') {
      if (!d.listVar && (d.options ?? []).length === 0) error(`Menu ${name} needs at least one option.`, n.id);
      if (d.listVar && !d.labelField && !d.labelTemplate) error(`Menu ${name} builds from a list, so it needs a label field.`, n.id);
      if (d.listVar) {
        const keys = listExtras(d).map((o) => o.key!.trim());
        for (const key of keys) {
          if (!/^\d{1,3}$/.test(key) || reservedKey(key)) {
            error(`Menu ${name} has an extra choice numbered "${key}". Use 0, 7 to 96 or 99: 1 to 6, 97 and 98 belong to the list.`, n.id);
          }
        }
        if (new Set(keys).size !== keys.length) error(`Menu ${name} uses the same number for two extra choices.`, n.id);
      }
      if (!d.saveAs) warn(`Menu ${name} does not save the choice to a variable.`, n.id);
      if (!d.listVar) {
        const text = [d.message ?? '', ...(d.options ?? []).map((o, i) => `${i + 1}. ${o.label}`)].join('\n');
        if (text.length > USSD_SCREEN_LIMIT) {
          warn(`Menu ${name} is about ${text.length} characters. Phones show roughly ${USSD_SCREEN_LIMIT}.`, n.id);
        }
      }
    }
    if (d.allowBack && d.listVar && listExtras(d).some((o) => o.key?.trim() === '0')) {
      error(`Menu ${name} offers "0. Back" but also uses 0 for an extra choice. Pick one.`, n.id);
    }
    if (d.allowBack && n.type === 'input' && ((d.validator === 'measurement' && d.min === 0) || (d.validator === 'integer' && (d.min ?? 1) <= 0))) {
      warn(`Input ${name} offers "0. Back", so typing 0 goes back and cannot be used as an answer.`, n.id);
    }
    if (n.type === 'input') {
      if (!d.saveAs) error(`Input ${name} needs a variable name to save the answer.`, n.id);
      if (!d.message) error(`Input ${name} needs a prompt.`, n.id);
      if (d.validator === 'pattern' && !compilePattern(d.pattern)) {
        error(`Input ${name} checks a pattern, but the pattern is missing or not valid.`, n.id);
      }
    }
    if (n.type === 'api') {
      if (!d.path || !d.path.startsWith('/')) error(`API call ${name} needs a path starting with /.`, n.id);
      if (connections && !connections.includes(d.connection || 'agent')) {
        warn(`API call ${name} uses the "${d.connection}" connection, which is not set up on this server.`, n.id);
      }
      if (d.body) {
        try {
          JSON.parse(interpolateJson(d.body, {}));
        } catch {
          error(`API call ${name} has a body that is not valid JSON.`, n.id);
        }
      }
      if (d.mockResponse) {
        try {
          JSON.parse(d.mockResponse);
        } catch {
          error(`API call ${name} has a test response that is not valid JSON.`, n.id);
        }
      }
    }
    if (n.type === 'condition') {
      if (!d.variable) error(`Condition ${name} needs a variable to check.`, n.id);
    }
    if ((n.type === 'message' || n.type === 'confirm' || n.type === 'end') && !d.message) {
      error(`${n.type === 'end' ? 'End' : n.type === 'confirm' ? 'Confirm' : 'Message'} ${name} needs text.`, n.id);
    }
    if ((d.message?.length ?? 0) > USSD_SCREEN_LIMIT) {
      warn(`The text of ${name} is longer than ${USSD_SCREEN_LIMIT} characters.`, n.id);
    }

    // Every exit should lead somewhere.
    for (const handle of outputHandles(n)) {
      if (handle === 'empty') continue; // optional exit of list menus
      const out = graph.edges.filter((e) => e.source === n.id && (e.sourceHandle ?? 'next') === handle);
      if (out.length === 0) {
        warn(`${nodeName(n)} has an exit "${handle.replace('opt:', 'option ')}" that goes nowhere.`, n.id);
      } else if (out.length > 1) {
        warn(`${nodeName(n)} has more than one connection from "${handle}". Only the first is used.`, n.id);
      }
    }
  }

  // Unreachable nodes
  const start = starts[0];
  if (start) {
    const seen = new Set<string>([start.id]);
    const queue = [start.id];
    while (queue.length > 0) {
      const id = queue.shift() as string;
      for (const e of graph.edges) {
        if (e.source === id && !seen.has(e.target) && byId.has(e.target)) {
          seen.add(e.target);
          queue.push(e.target);
        }
      }
    }
    for (const n of graph.nodes) {
      if (!seen.has(n.id)) warn(`${nodeName(n)} cannot be reached from Start.`, n.id);
    }
  }

  return { errors, warnings };
}

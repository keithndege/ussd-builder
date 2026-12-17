import { FlowEdge, FlowGraph, FlowNode, API_OUTCOMES } from './types.js';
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
      return d.listVar ? ['next', 'empty'] : (d.options ?? []).map((o) => `opt:${o.id}`);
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

export interface GraphIssues {
  errors: string[];
  warnings: string[];
}

const USSD_SCREEN_LIMIT = 182;

function nodeName(n: FlowNode): string {
  return `"${n.data?.label || n.type}"`;
}

/** Checks a graph. Errors block publishing; warnings are shown but allowed. */
export function validateGraph(graph: FlowGraph): GraphIssues {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    return { errors: ['The flow is empty or malformed.'], warnings };
  }

  const ids = new Set<string>();
  for (const n of graph.nodes) {
    if (ids.has(n.id)) errors.push(`Two nodes share the id ${n.id}.`);
    ids.add(n.id);
  }

  const starts = graph.nodes.filter((n) => n.type === 'start');
  if (starts.length === 0) errors.push('Add a Start node.');
  if (starts.length > 1) errors.push('Use only one Start node.');
  if (!graph.nodes.some((n) => n.type === 'end')) {
    warnings.push('There is no End node, so a session never closes cleanly.');
  }

  for (const e of graph.edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) {
      errors.push('A connection points to a node that no longer exists.');
      break;
    }
  }

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  for (const n of graph.nodes) {
    const d = n.data ?? {};
    const name = nodeName(n);

    if (n.type === 'menu') {
      if (!d.listVar && (d.options ?? []).length === 0) errors.push(`Menu ${name} needs at least one option.`);
      if (d.listVar && !d.labelField && !d.labelTemplate) errors.push(`Menu ${name} builds from a list, so it needs a label field.`);
      if (!d.saveAs) warnings.push(`Menu ${name} does not save the choice to a variable.`);
      if (!d.listVar) {
        const text = [d.message ?? '', ...(d.options ?? []).map((o, i) => `${i + 1}. ${o.label}`)].join('\n');
        if (text.length > USSD_SCREEN_LIMIT) {
          warnings.push(`Menu ${name} is about ${text.length} characters. Phones show roughly ${USSD_SCREEN_LIMIT}.`);
        }
      }
    }
    if (n.type === 'input') {
      if (!d.saveAs) errors.push(`Input ${name} needs a variable name to save the answer.`);
      if (!d.message) errors.push(`Input ${name} needs a prompt.`);
    }
    if (n.type === 'api') {
      if (!d.path || !d.path.startsWith('/')) errors.push(`API call ${name} needs a path starting with /.`);
      if (d.body) {
        try {
          JSON.parse(interpolateJson(d.body, {}));
        } catch {
          errors.push(`API call ${name} has a body that is not valid JSON.`);
        }
      }
      if (d.mockResponse) {
        try {
          JSON.parse(d.mockResponse);
        } catch {
          errors.push(`API call ${name} has a test response that is not valid JSON.`);
        }
      }
    }
    if (n.type === 'condition') {
      if (!d.variable) errors.push(`Condition ${name} needs a variable to check.`);
    }
    if ((n.type === 'message' || n.type === 'confirm' || n.type === 'end') && !d.message) {
      errors.push(`${n.type === 'end' ? 'End' : n.type === 'confirm' ? 'Confirm' : 'Message'} ${name} needs text.`);
    }
    if ((d.message?.length ?? 0) > USSD_SCREEN_LIMIT) {
      warnings.push(`The text of ${name} is longer than ${USSD_SCREEN_LIMIT} characters.`);
    }

    // Every exit should lead somewhere.
    for (const handle of outputHandles(n)) {
      if (handle === 'empty') continue; // optional exit of list menus
      const out =graph.edges.filter((e) => e.source === n.id && (e.sourceHandle ?? 'next') === handle);
      if (out.length === 0) {
        warnings.push(`${nodeName(n)} has an exit "${handle.replace('opt:', 'option ')}" that goes nowhere.`);
      } else if (out.length > 1) {
        warnings.push(`${nodeName(n)} has more than one connection from "${handle}". Only the first is used.`);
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
      if (!seen.has(n.id)) warnings.push(`${nodeName(n)} cannot be reached from Start.`);
    }
  }

  return { errors, warnings };
}

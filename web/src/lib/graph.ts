import type { Edge, Node } from '@xyflow/react';
import type { ApiOutcome, FlowGraph, FlowNode, MenuOption, NodeData, NodeType } from './types';

export type RfNode = Node<NodeData, NodeType>;

export const API_OUTCOMES: ApiOutcome[] = ['success', 'notFound', 'duplicate', 'systemDown', 'error'];

export const OUTCOME_LABELS: Record<ApiOutcome, string> = {
  success: 'Success',
  notFound: 'Not found',
  duplicate: 'Already exists',
  systemDown: 'System down',
  error: 'Error',
};

export const KIND_LABELS: Record<NodeType, string> = {
  start: 'Start',
  menu: 'Menu',
  input: 'Question',
  api: 'API call',
  condition: 'Condition',
  confirm: 'Confirm',
  message: 'Message',
  end: 'End',
};

/** Extra numbered choices under a list menu (e.g. "99. Search again"). Matches the server. */
export function listExtras(data: NodeData): MenuOption[] {
  return (data.options ?? []).filter((o) => typeof o.key === 'string' && o.key.trim() !== '');
}

/** The exits a node offers. Matches api/src/engine/graph.ts, which the server uses to walk the flow. */
export function outputHandles(type: NodeType, data: NodeData): string[] {
  switch (type) {
    case 'start':
    case 'input':
    case 'message':
      return ['next'];
    case 'menu':
      return data.listVar
        ? ['next', 'empty', ...listExtras(data).map((o) => `opt:${o.id}`)]
        : (data.options ?? []).map((o) => `opt:${o.id}`);
    case 'api': {
      const chosen = (data.outcomes ?? []).filter((o) => API_OUTCOMES.includes(o));
      return chosen.length > 0 ? chosen : ['success', 'error'];
    }
    case 'condition':
      return ['true', 'false'];
    case 'confirm':
      return ['confirm', 'cancel'];
    default:
      return [];
  }
}

export function exitLabel(type: NodeType, data: NodeData, handle: string): string {
  if (type === 'menu') {
    if (handle === 'next') return 'Choice made';
    if (handle === 'empty') return 'List is empty';
    if (data.listVar) {
      const extra = listExtras(data).find((o) => `opt:${o.id}` === handle);
      return extra ? `${extra.key}. ${extra.label || '(empty)'}` : handle;
    }
    const index = (data.options ?? []).findIndex((o) => `opt:${o.id}` === handle);
    const option = data.options?.[index];
    return option ? `${index + 1}. ${option.label || '(empty)'}` : handle;
  }
  if (type === 'api') return OUTCOME_LABELS[handle as ApiOutcome] ?? handle;
  if (type === 'condition') return handle === 'true' ? 'Yes' : 'No';
  if (type === 'confirm') return handle === 'confirm' ? 'Confirmed' : 'Cancelled';
  return 'Next';
}

export function graphToFlow(graph: FlowGraph, readOnly: boolean): { nodes: RfNode[]; edges: Edge[] } {
  const nodes: RfNode[] = graph.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    position: n.position,
    data: n.data ?? {},
    deletable: !readOnly && n.type !== 'start',
    draggable: !readOnly,
  }));
  const edges: Edge[] = graph.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? 'next',
    type: 'insertable',
    deletable: !readOnly,
  }));
  return { nodes, edges };
}

export function flowToGraph(nodes: RfNode[], edges: Edge[]): FlowGraph {
  return {
    nodes: nodes.map(
      (n): FlowNode => ({
        id: n.id,
        type: n.type as NodeType,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        data: n.data,
      }),
    ),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
    })),
  };
}

let counter = 0;
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Math.random().toString(36).slice(2, 7)}${counter}`;
}

export function defaultData(type: NodeType): NodeData {
  switch (type) {
    case 'menu':
      return {
        label: 'Menu',
        message: 'Select an option:',
        saveAs: 'choice',
        options: [
          { id: 'a1', label: 'Option one' },
          { id: 'a2', label: 'Option two' },
        ],
      };
    case 'input':
      return { label: 'Question', message: 'Enter a value:', saveAs: 'answer', validator: 'none' };
    case 'confirm':
      return { label: 'Confirm', message: 'Confirm these details?' };
    case 'message':
      return { label: 'Message', message: 'Details saved. Press any key to continue.' };
    case 'end':
      return { label: 'End', message: 'Thank you.' };
    case 'api':
      return {
        label: 'API call',
        method: 'GET',
        path: '/api/v1/ussd/',
        outcomes: ['success', 'error'],
        mockOutcome: 'success',
        mockResponse: '{}',
      };
    case 'condition':
      return { label: 'Condition', variable: '', operator: 'equals', value: '' };
    default:
      return { label: 'Start' };
  }
}

/** Masks values that look like phone numbers or ID/date answers in the simulator's variable view. */
export function maskValue(key: string, value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (/(id|dob)/i.test(key) && /Number|Dob|dob/.test(key) && typeof value === 'string') {
    return value.length > 3 ? `${'*'.repeat(value.length - 3)}${value.slice(-3)}` : '***';
  }
  if (typeof value === 'string' && /^254\d{9}$/.test(value)) return `${value.slice(0, 4)}****${value.slice(-3)}`;
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

import { BadRequestException } from '@nestjs/common';
import { FlowEdge, FlowGraph, FlowNode, NodeType } from '../engine/types.js';

const NODE_TYPES: NodeType[] = ['start', 'menu', 'input', 'api', 'condition', 'confirm', 'message', 'end'];
const MAX_NODES = 400;
const MAX_EDGES = 800;

/** Keeps only the fields a graph is allowed to have, so junk never reaches the database. */
export function sanitizeGraph(input: unknown): FlowGraph {
  const raw = input as { nodes?: unknown; edges?: unknown } | null;
  if (!raw || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) {
    throw new BadRequestException('A flow needs "nodes" and "edges" lists.');
  }
  if (raw.nodes.length > MAX_NODES || raw.edges.length > MAX_EDGES) {
    throw new BadRequestException('This flow is too large.');
  }

  const nodes: FlowNode[] = raw.nodes.map((n: any) => {
    if (!n || typeof n.id !== 'string' || !NODE_TYPES.includes(n.type)) {
      throw new BadRequestException('A node has a missing id or an unknown type.');
    }
    const x = Number(n.position?.x);
    const y = Number(n.position?.y);
    return {
      id: n.id.slice(0, 80),
      type: n.type,
      position: { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0 },
      data: n.data && typeof n.data === 'object' ? n.data : {},
    };
  });

  const edges: FlowEdge[] = raw.edges.map((e: any) => {
    if (!e || typeof e.source !== 'string' || typeof e.target !== 'string') {
      throw new BadRequestException('A connection is missing its source or target.');
    }
    return {
      id: typeof e.id === 'string' ? e.id.slice(0, 200) : `e:${e.source}:${e.sourceHandle ?? 'next'}:${e.target}`,
      source: e.source,
      target: e.target,
      sourceHandle: typeof e.sourceHandle === 'string' ? e.sourceHandle : null,
      ...(typeof e.label === 'string' ? { label: e.label.slice(0, 80) } : {}),
    };
  });

  return { nodes, edges };
}

export function emptyGraph(): FlowGraph {
  return {
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { label: 'Agent dials USSD' },
      },
    ],
    edges: [],
  };
}

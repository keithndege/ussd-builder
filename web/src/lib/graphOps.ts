// Pure editing operations on a flow graph.
// Each function takes a graph and returns a NEW graph. The original is never changed,
// which makes these easy to test and lets the canvas keep old graphs for undo.
import { outputHandles } from './graph';
import type { FlowEdge, FlowGraph, FlowNode, NodeType } from './types';

export type Direction = 'up' | 'down';

/** The exit an edge leaves from. Old edges without one use "next". */
export const handleOf = (e: FlowEdge): string => e.sourceHandle ?? 'next';

/** Edge ids follow the same pattern the canvas uses when you draw a connection. */
export function makeEdge(source: string, handle: string, target: string): FlowEdge {
  return { id: `e:${source}:${handle}:${target}`, source, target, sourceHandle: handle };
}

/**
 * Moves one option of a menu step up or down by one place.
 *
 * Connections (edges) are tied to an option's id through `sourceHandle: "opt:<id>"`,
 * not to its position, so the edges are left exactly as they are and every option
 * keeps leading to the same next step.
 *
 * If the move is not possible (unknown step, unknown option, first option moved up,
 * last option moved down), the original graph is returned unchanged.
 */
export function moveOption(graph: FlowGraph, nodeId: string, optionId: string, direction: Direction): FlowGraph {
  const node = graph.nodes.find((n) => n.id === nodeId);
  const options = node?.data.options;
  if (!node || !options) return graph;

  const from = options.findIndex((o) => o.id === optionId);
  const to = direction === 'up' ? from - 1 : from + 1;
  if (from === -1 || to < 0 || to >= options.length) return graph;

  const reordered = [...options];
  [reordered[from], reordered[to]] = [reordered[to], reordered[from]];

  return {
    nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, options: reordered } } : n)),
    edges: graph.edges,
  };
}

export type InsertResult = {
  graph: FlowGraph;
  /** False when nothing was changed (unknown line, Start step, or a line touching the step itself). */
  ok: boolean;
  /** Exits of the inserted step that are not connected yet. */
  openExits: string[];
  /** True when the step has no exits (an End), so the old line's target is no longer reached from here. */
  targetDropped: boolean;
};

/**
 * Puts a step in the middle of an existing connection A -> B, giving A -> step -> B.
 * The step reaches B through its first exit (Next, the first menu option, the first API outcome...).
 * `node` can be a new step, or one already in the graph that has been taken out with takeOutStep.
 */
export function insertStepOnEdge(graph: FlowGraph, edgeId: string, node: FlowNode): InsertResult {
  const edge = graph.edges.find((e) => e.id === edgeId);
  const unchanged: InsertResult = { graph, ok: false, openExits: [], targetDropped: false };
  if (!edge || node.type === 'start' || edge.source === node.id || edge.target === node.id) return unchanged;

  const exits = outputHandles(node.type, node.data);
  const first = exits[0];
  const exists = graph.nodes.some((n) => n.id === node.id);
  const nodes = exists ? graph.nodes.map((n) => (n.id === node.id ? node : n)) : [...graph.nodes, node];

  const edges = graph.edges.filter((e) => e.id !== edgeId && !(first && e.source === node.id && handleOf(e) === first));
  edges.push(makeEdge(edge.source, handleOf(edge), node.id));
  if (first) edges.push(makeEdge(node.id, first, edge.target));

  const connected = new Set(edges.filter((e) => e.source === node.id).map(handleOf));
  return {
    graph: { nodes, edges },
    ok: true,
    openExits: exits.filter((h) => !connected.has(h)),
    targetDropped: !first,
  };
}

export type TakeOutResult =
  | { status: 'done'; graph: FlowGraph }
  /** The step has several connected exits: say which one the incoming lines should follow, then call again. */
  | { status: 'chooseExit'; exits: string[] }
  | { status: 'refused'; reason: string };

/**
 * Lifts a step out of the flow and joins its neighbours, so A -> step -> B becomes A -> B.
 * The step stays on the canvas with no connections, ready to be inserted elsewhere.
 *
 * - One connected exit: incoming lines are joined to where it led.
 * - Several connected exits: nothing changes until `keepExit` names the one to follow.
 * - No connected exits: incoming lines are simply removed.
 */
export function takeOutStep(graph: FlowGraph, nodeId: string, keepExit?: string): TakeOutResult {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) return { status: 'refused', reason: 'That step no longer exists.' };
  if (node.type === 'start') return { status: 'refused', reason: 'The Start step cannot be moved.' };

  const outgoing = graph.edges.filter((e) => e.source === nodeId && e.target !== nodeId);
  const used = new Set(outgoing.map(handleOf));
  const connectedExits = outputHandles(node.type, node.data).filter((h) => used.has(h));

  let target: string | null = null;
  if (connectedExits.length === 1) {
    target = outgoing.find((e) => handleOf(e) === connectedExits[0])!.target;
  } else if (connectedExits.length > 1) {
    if (!keepExit || !connectedExits.includes(keepExit)) return { status: 'chooseExit', exits: connectedExits };
    target = outgoing.find((e) => handleOf(e) === keepExit)!.target;
  }

  const incoming = graph.edges.filter((e) => e.target === nodeId && e.source !== nodeId);
  const rest = graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
  const rejoined = target
    ? incoming.filter((e) => e.source !== target).map((e) => makeEdge(e.source, handleOf(e), target))
    : [];

  return { status: 'done', graph: { nodes: graph.nodes, edges: [...rest, ...rejoined] } };
}

/**
 * Copies the chosen steps and the connections between them. Connections to steps outside
 * the selection are dropped, and the Start step is never copied.
 */
export function copySelection(graph: FlowGraph, ids: string[]): FlowGraph {
  const keep = new Set(graph.nodes.filter((n) => ids.includes(n.id) && n.type !== 'start').map((n) => n.id));
  return structuredClone({
    nodes: graph.nodes.filter((n) => keep.has(n.id)),
    edges: graph.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  });
}

/** Adds a copied piece of flow with fresh ids, shifted by `offset`. Returns the ids of the new steps. */
export function pasteGraph(
  graph: FlowGraph,
  clip: FlowGraph,
  offset: { x: number; y: number },
  makeId: (type: NodeType) => string,
): { graph: FlowGraph; newIds: string[] } {
  const ids = new Map<string, string>();
  const nodes = clip.nodes
    .filter((n) => n.type !== 'start')
    .map((n): FlowNode => {
      const id = makeId(n.type);
      ids.set(n.id, id);
      return { ...structuredClone(n), id, position: { x: n.position.x + offset.x, y: n.position.y + offset.y } };
    });
  const edges = clip.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => makeEdge(ids.get(e.source)!, handleOf(e), ids.get(e.target)!));
  return {
    graph: { nodes: [...graph.nodes, ...nodes], edges: [...graph.edges, ...edges] },
    newIds: nodes.map((n) => n.id),
  };
}

/** Copies one step with a new id, slightly offset and with no connections. */
export function duplicateStep(
  graph: FlowGraph,
  nodeId: string,
  makeId: (type: NodeType) => string,
): { graph: FlowGraph; newId: string | null } {
  const clip = copySelection(graph, [nodeId]);
  if (clip.nodes.length === 0) return { graph, newId: null };
  const pasted = pasteGraph(graph, { nodes: clip.nodes, edges: [] }, { x: 40, y: 40 }, makeId);
  return { graph: pasted.graph, newId: pasted.newIds[0] };
}

export type Size = { width: number; height: number };

const COLUMN_GAP = 90;
const ROW_GAP = 40;
const GROUP_GAP = 160;
const DEFAULT_SIZE: Size = { width: 260, height: 140 };

/**
 * Lays the flow out left to right. Each column holds the steps the same number of moves
 * away from Start; a step sits level with the step that leads to it when there is room.
 * Steps that Start cannot reach are laid out the same way, below the main flow.
 * Only positions change: no connection is added or removed.
 */
export function tidyLayout(graph: FlowGraph, sizeOf: (id: string) => Size | undefined = () => undefined): FlowGraph {
  const size = (id: string) => sizeOf(id) ?? DEFAULT_SIZE;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  // Children of each step, in the order of its exits, so option 1 sits above option 2.
  const children = new Map<string, string[]>();
  for (const n of graph.nodes) {
    const order = outputHandles(n.type, n.data);
    const out = graph.edges
      .filter((e) => e.source === n.id && byId.has(e.target))
      .sort((a, b) => order.indexOf(handleOf(a)) - order.indexOf(handleOf(b)));
    children.set(n.id, out.map((e) => e.target));
  }

  const positions = new Map<string, { x: number; y: number }>();
  const start = graph.nodes.find((n) => n.type === 'start');
  const roots = [...(start ? [start] : []), ...graph.nodes.filter((n) => n !== start)];
  let groupTop = 0;

  for (const root of roots) {
    if (positions.has(root.id)) continue;

    // Breadth-first: a step's column is its distance from the root.
    const columns: string[][] = [];
    const parent = new Map<string, string>();
    const seen = new Set([root.id]);
    let layer = [root.id];
    while (layer.length > 0) {
      columns.push(layer);
      const next: string[] = [];
      for (const id of layer) {
        for (const child of children.get(id) ?? []) {
          if (seen.has(child) || positions.has(child)) continue;
          seen.add(child);
          parent.set(child, id);
          next.push(child);
        }
      }
      layer = next;
    }

    let x = 0;
    let groupBottom = groupTop;
    for (const column of columns) {
      let nextFree = groupTop;
      let widest = 0;
      for (const id of column) {
        const p = parent.get(id);
        const y = Math.max(nextFree, p ? positions.get(p)!.y : groupTop);
        positions.set(id, { x, y });
        const s = size(id);
        nextFree = y + s.height + ROW_GAP;
        widest = Math.max(widest, s.width);
        groupBottom = Math.max(groupBottom, y + s.height);
      }
      x += widest + COLUMN_GAP;
    }
    groupTop = groupBottom + GROUP_GAP;
  }

  return {
    nodes: graph.nodes.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position })),
    edges: graph.edges,
  };
}

// Pure editing operations on a flow graph.
// Each function takes a graph and returns a NEW graph. The original is never changed,
// which makes these easy to test and, later, easy to undo.
import type { FlowGraph } from './types';

export type Direction = 'up' | 'down';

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

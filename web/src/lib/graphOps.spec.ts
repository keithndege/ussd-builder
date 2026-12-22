import { describe, expect, it } from 'vitest';
import { moveOption } from './graphOps';
import type { FlowGraph } from './types';

/** A menu with three options, each joined to its own next step. */
function sampleGraph(): FlowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: {} },
      {
        id: 'menu',
        type: 'menu',
        position: { x: 200, y: 0 },
        data: {
          message: 'Select an option:',
          options: [
            { id: 'a', label: 'Register' },
            { id: 'b', label: 'Check status' },
            { id: 'c', label: 'Help' },
          ],
        },
      },
      { id: 'endA', type: 'end', position: { x: 400, y: 0 }, data: {} },
      { id: 'endB', type: 'end', position: { x: 400, y: 100 }, data: {} },
      { id: 'endC', type: 'end', position: { x: 400, y: 200 }, data: {} },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'menu', sourceHandle: 'next' },
      { id: 'e1', source: 'menu', target: 'endA', sourceHandle: 'opt:a' },
      { id: 'e2', source: 'menu', target: 'endB', sourceHandle: 'opt:b' },
      { id: 'e3', source: 'menu', target: 'endC', sourceHandle: 'opt:c' },
    ],
  };
}

const optionIds = (g: FlowGraph) => g.nodes.find((n) => n.id === 'menu')!.data.options!.map((o) => o.id);

/** Where each option leads, e.g. { a: 'endA' }. */
const targets = (g: FlowGraph) =>
  Object.fromEntries(g.edges.filter((e) => e.source === 'menu').map((e) => [e.sourceHandle!.slice(4), e.target]));

describe('moveOption', () => {
  it('leaves the graph unchanged when the first option is moved up', () => {
    const graph = sampleGraph();
    expect(moveOption(graph, 'menu', 'a', 'up')).toBe(graph);
  });

  it('leaves the graph unchanged when the last option is moved down', () => {
    const graph = sampleGraph();
    expect(moveOption(graph, 'menu', 'c', 'down')).toBe(graph);
  });

  it('moves a middle option up and down', () => {
    const graph = sampleGraph();
    expect(optionIds(moveOption(graph, 'menu', 'b', 'up'))).toEqual(['b', 'a', 'c']);
    expect(optionIds(moveOption(graph, 'menu', 'b', 'down'))).toEqual(['a', 'c', 'b']);
  });

  it('keeps every option joined to the same next step', () => {
    const graph = sampleGraph();
    const moved = moveOption(graph, 'menu', 'c', 'up');
    expect(optionIds(moved)).toEqual(['a', 'c', 'b']);
    expect(targets(moved)).toEqual({ a: 'endA', b: 'endB', c: 'endC' });
  });

  it('does not change the original graph', () => {
    const graph = sampleGraph();
    const before = structuredClone(graph);
    moveOption(graph, 'menu', 'b', 'up');
    expect(graph).toEqual(before);
  });

  it('ignores an unknown step or option', () => {
    const graph = sampleGraph();
    expect(moveOption(graph, 'nope', 'a', 'down')).toBe(graph);
    expect(moveOption(graph, 'menu', 'nope', 'down')).toBe(graph);
  });
});

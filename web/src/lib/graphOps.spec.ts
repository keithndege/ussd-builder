import { describe, expect, it } from 'vitest';
import { copySelection, duplicateStep, insertStepOnEdge, moveOption, pasteGraph, takeOutStep, tidyLayout } from './graphOps';
import type { FlowGraph, FlowNode, NodeType } from './types';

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

// ---------- Helpers for the tests below ----------

const step = (id: string, type: NodeType, data: FlowNode['data'] = {}): FlowNode => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data,
});
const link = (source: string, handle: string, target: string) => ({
  id: `e:${source}:${handle}:${target}`,
  source,
  target,
  sourceHandle: handle,
});
/** Every connection as "source.exit>target", sorted, so tests compare plain text. */
const wiring = (g: FlowGraph) => g.edges.map((e) => `${e.source}.${e.sourceHandle ?? 'next'}>${e.target}`).sort();

/** start -> name -> location -> done */
function line(): FlowGraph {
  return {
    nodes: [
      step('start', 'start'),
      step('name', 'input', { message: 'Name?', saveAs: 'name' }),
      step('location', 'input', { message: 'Location?', saveAs: 'loc' }),
      step('done', 'end', { message: 'Thanks' }),
    ],
    edges: [link('start', 'next', 'name'), link('name', 'next', 'location'), link('location', 'next', 'done')],
  };
}

let counter = 0;
const fakeId = (type: NodeType) => `${type}-new${++counter}`;

describe('insertStepOnEdge', () => {
  it('puts a new step between two joined steps', () => {
    const graph = line();
    const msg = step('msg', 'message', { message: 'Hi' });
    const result = insertStepOnEdge(graph, 'e:name:next:location', msg);
    expect(result.ok).toBe(true);
    expect(wiring(result.graph)).toEqual(['location.next>done', 'msg.next>location', 'name.next>msg', 'start.next>name']);
    expect(result.openExits).toEqual([]);
    expect(graph.nodes).toHaveLength(4); // original untouched
  });

  it('connects only the first exit of a step with several exits, and reports the rest', () => {
    const confirm = step('ok', 'confirm', { message: 'Sure?' });
    const result = insertStepOnEdge(line(), 'e:name:next:location', confirm);
    expect(wiring(result.graph)).toContain('ok.confirm>location');
    expect(result.openExits).toEqual(['cancel']);
  });

  it('uses the first menu option as the way through', () => {
    const menu = step('m', 'menu', { options: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }] });
    const result = insertStepOnEdge(line(), 'e:start:next:name', menu);
    expect(wiring(result.graph)).toContain('m.opt:x>name');
    expect(result.openExits).toEqual(['opt:y']);
  });

  it('says when an End step cuts the line', () => {
    const result = insertStepOnEdge(line(), 'e:name:next:location', step('stop', 'end', { message: 'Bye' }));
    expect(result.targetDropped).toBe(true);
    expect(wiring(result.graph)).toContain('name.next>stop');
  });

  it('refuses a Start step or an unknown line', () => {
    expect(insertStepOnEdge(line(), 'e:name:next:location', step('s2', 'start')).ok).toBe(false);
    expect(insertStepOnEdge(line(), 'missing', step('msg', 'message')).ok).toBe(false);
  });
});

describe('takeOutStep', () => {
  it('joins the neighbours of a step with one exit', () => {
    const result = takeOutStep(line(), 'name');
    expect(result.status).toBe('done');
    if (result.status !== 'done') return;
    expect(wiring(result.graph)).toEqual(['location.next>done', 'start.next>location']);
    expect(result.graph.nodes.some((n) => n.id === 'name')).toBe(true); // still on the canvas
  });

  it('never moves the Start step', () => {
    expect(takeOutStep(line(), 'start').status).toBe('refused');
  });

  it('asks which exit to follow when several are connected', () => {
    const graph: FlowGraph = {
      nodes: [...line().nodes, step('ok', 'confirm', { message: 'Sure?' })],
      edges: [link('start', 'next', 'ok'), link('ok', 'confirm', 'name'), link('ok', 'cancel', 'done')],
    };
    const ask = takeOutStep(graph, 'ok');
    expect(ask).toEqual({ status: 'chooseExit', exits: ['confirm', 'cancel'] });

    const chosen = takeOutStep(graph, 'ok', 'cancel');
    expect(chosen.status).toBe('done');
    if (chosen.status !== 'done') return;
    expect(wiring(chosen.graph)).toEqual(['start.next>done']);
  });

  it('moving Location before Name keeps the flow in one line', () => {
    const out = takeOutStep(line(), 'location');
    if (out.status !== 'done') throw new Error('expected done');
    const location = out.graph.nodes.find((n) => n.id === 'location')!;
    const placed = insertStepOnEdge(out.graph, 'e:start:next:name', location);
    expect(wiring(placed.graph)).toEqual(['location.next>name', 'name.next>done', 'start.next>location']);
    expect(placed.graph.nodes).toHaveLength(4);
  });
});

describe('copy, paste and duplicate', () => {
  it('copies only connections inside the selection, and never Start', () => {
    const clip = copySelection(line(), ['start', 'name', 'location']);
    expect(clip.nodes.map((n) => n.id)).toEqual(['name', 'location']);
    expect(wiring(clip)).toEqual(['name.next>location']);
  });

  it('pastes with fresh ids and the inside connections rebuilt', () => {
    const clip = copySelection(line(), ['name', 'location']);
    const { graph, newIds } = pasteGraph(line(), clip, { x: 50, y: 60 }, fakeId);
    expect(graph.nodes).toHaveLength(6);
    expect(newIds).toHaveLength(2);
    expect(wiring(graph)).toContain(`${newIds[0]}.next>${newIds[1]}`);
    expect(graph.nodes.find((n) => n.id === newIds[0])!.position).toEqual({ x: 50, y: 60 });
  });

  it('duplicates a step without its connections', () => {
    const { graph, newId } = duplicateStep(line(), 'name', fakeId);
    expect(newId).not.toBeNull();
    expect(graph.edges.some((e) => e.source === newId || e.target === newId)).toBe(false);
    expect(graph.nodes.find((n) => n.id === newId)!.data.saveAs).toBe('name');
    expect(duplicateStep(line(), 'start', fakeId).newId).toBeNull();
  });
});

describe('tidyLayout', () => {
  it('lays the flow out left to right without changing connections', () => {
    const graph = line();
    const tidy = tidyLayout(graph);
    expect(tidy.edges).toBe(graph.edges);
    const x = (id: string) => tidy.nodes.find((n) => n.id === id)!.position.x;
    expect(x('start')).toBeLessThan(x('name'));
    expect(x('name')).toBeLessThan(x('location'));
    expect(x('location')).toBeLessThan(x('done'));
  });

  it('stacks the exits of a menu without overlap', () => {
    const graph = sampleGraph();
    const tidy = tidyLayout(graph, () => ({ width: 200, height: 100 }));
    const ys = ['endA', 'endB', 'endC'].map((id) => tidy.nodes.find((n) => n.id === id)!.position.y);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(100);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(100);
  });

  it('puts steps that Start cannot reach below the main flow', () => {
    const graph = line();
    graph.nodes.push(step('lost', 'message', { message: 'x' }));
    const tidy = tidyLayout(graph, () => ({ width: 200, height: 100 }));
    const lost = tidy.nodes.find((n) => n.id === 'lost')!.position;
    expect(lost.y).toBeGreaterThan(100);
  });
});

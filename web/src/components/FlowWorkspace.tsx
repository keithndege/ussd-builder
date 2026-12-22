'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from '@xyflow/react';
import { Dialog } from './Dialog';
import { FlowNodeCard } from './FlowNodeCard';
import { EDGE_HIT_ATTR, EdgeToolsContext, InsertableEdge, type EdgeTools } from './InsertableEdge';
import { Inspector } from './Inspector';
import { DRAG_TYPE, Palette } from './Palette';
import { defaultData, exitLabel, flowToGraph, graphToFlow, KIND_LABELS, newId, outputHandles, type RfNode } from '@/lib/graph';
import {
  copySelection,
  duplicateStep,
  handleOf,
  insertStepOnEdge,
  makeEdge,
  moveOption,
  pasteGraph,
  takeOutStep,
  tidyLayout,
  type Direction,
  type InsertResult,
} from '@/lib/graphOps';
import type { ConnectionInfo, FlowGraph, FlowNode, NodeData, NodeType } from '@/lib/types';

const nodeTypes = {
  start: FlowNodeCard,
  menu: FlowNodeCard,
  input: FlowNodeCard,
  api: FlowNodeCard,
  condition: FlowNodeCard,
  confirm: FlowNodeCard,
  message: FlowNodeCard,
  end: FlowNodeCard,
};
const edgeTypes = { insertable: InsertableEdge };

/** How many steps back undo can go. */
const HISTORY_LIMIT = 100;
/** Typing in a settings box is saved to the undo history after this pause. */
const TYPING_PAUSE_MS = 1000;

// Copied steps live here, so you can copy in one flow and paste in another in the same tab.
let clipboard: FlowGraph | null = null;
let pasteCount = 0;

export type HistoryState = { canUndo: boolean; canRedo: boolean };

export type WorkspaceHandle = {
  getGraph: () => FlowGraph;
  loadGraph: (graph: FlowGraph) => void;
  undo: () => void;
  redo: () => void;
  tidy: () => void;
  /** Selects a step and brings it into view. */
  focusNode: (id: string) => void;
};

type Props = {
  initialGraph: FlowGraph;
  readOnly: boolean;
  activeNodeId?: string | null;
  onDirty?: () => void;
  onHistoryChange?: (state: HistoryState) => void;
  onNotice?: (text: string, isError?: boolean) => void;
  /** API connection names, for the API step settings. */
  connections?: ConnectionInfo[];
};

/** The same graph, written the way the canvas writes it, so two copies compare as equal text. */
function normalize(graph: FlowGraph): FlowGraph {
  const flow = graphToFlow(graph, false);
  return flowToGraph(flow.nodes, flow.edges);
}

/** True while the cursor is in a text box, where the browser's own undo and copy must work. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

function stepName(node: { type?: string; data: NodeData }): string {
  return `"${node.data.label || KIND_LABELS[node.type as NodeType] || 'Step'}"`;
}

/** Tells the user what an insert left unconnected. Empty when nothing needs doing. */
function insertNotice(node: FlowNode, result: InsertResult): string {
  if (result.targetDropped) return `${stepName(node)} is an End step, so the step after it is no longer reached from here.`;
  if (result.openExits.length === 0) return '';
  const open = result.openExits.map((h) => exitLabel(node.type, node.data, h)).join(', ');
  return `${stepName(node)} is in place. Still to connect: ${open}.`;
}

function midpoint(graph: FlowGraph, edgeId: string): { x: number; y: number } {
  const edge = graph.edges.find((e) => e.id === edgeId);
  const a = graph.nodes.find((n) => n.id === edge?.source)?.position ?? { x: 0, y: 0 };
  const b = graph.nodes.find((n) => n.id === edge?.target)?.position ?? a;
  return { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) + 40 };
}

export const FlowWorkspace = forwardRef<WorkspaceHandle, Props>(function FlowWorkspace(
  { initialGraph, readOnly, activeNodeId, onDirty, onHistoryChange, onNotice, connections },
  ref,
) {
  const initial = useMemo(() => graphToFlow(initialGraph, readOnly), [initialGraph, readOnly]);
  const [nodes, setNodes, onNodesChange] = useNodesState<RfNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const rf = useReactFlow<RfNode, Edge>();
  const wrapRef = useRef<HTMLDivElement>(null);

  // Latest values for callbacks that must not re-create on every change.
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  const callbacks = useRef({ onDirty, onHistoryChange, onNotice });
  callbacks.current = { onDirty, onHistoryChange, onNotice };
  const dirty = () => callbacks.current.onDirty?.();
  const notice = (text: string, isError = false) => callbacks.current.onNotice?.(text, isError);

  const currentGraph = useCallback(() => flowToGraph(nodesRef.current, edgesRef.current), []);

  // ---------- Undo history ----------
  // `snapshot` is the graph as it was after the last finished change. Each new finished change
  // pushes the old snapshot onto `past`. Undo moves one snapshot from `past` to `future`.
  const past = useRef<FlowGraph[]>([]);
  const future = useRef<FlowGraph[]>([]);
  const snapshot = useRef<FlowGraph | null>(null);
  const snapshotKey = useRef('');
  if (snapshot.current === null) {
    snapshot.current = normalize(initialGraph);
    snapshotKey.current = JSON.stringify(snapshot.current);
  }
  const typingTimer = useRef<number | null>(null);

  const notifyHistory = useCallback(() => {
    callbacks.current.onHistoryChange?.({
      canUndo: !readOnly && (past.current.length > 0 || typingTimer.current !== null),
      canRedo: !readOnly && future.current.length > 0,
    });
  }, [readOnly]);

  /** Saves the graph as a new step in the history, unless nothing actually changed. */
  const record = useCallback(
    (graph?: FlowGraph) => {
      if (readOnly) return;
      const next = normalize(graph ?? currentGraph());
      const key = JSON.stringify(next);
      if (key === snapshotKey.current) return;
      past.current.push(snapshot.current!);
      if (past.current.length > HISTORY_LIMIT) past.current.shift();
      future.current = [];
      snapshot.current = next;
      snapshotKey.current = key;
      notifyHistory();
    },
    [currentGraph, notifyHistory, readOnly],
  );

  /** If typing is waiting to be saved to the history, save it now. */
  const flushTyping = useCallback(() => {
    if (typingTimer.current === null) return;
    window.clearTimeout(typingTimer.current);
    typingTimer.current = null;
    record();
    notifyHistory();
  }, [notifyHistory, record]);

  const scheduleTypingRecord = useCallback(() => {
    if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => {
      typingTimer.current = null;
      record();
      notifyHistory();
    }, TYPING_PAUSE_MS);
    notifyHistory();
  }, [notifyHistory, record]);

  /** For changes React Flow makes itself (drag, delete key): save once the screen has updated. */
  const recordSoon = useCallback(() => {
    window.setTimeout(() => record(), 0);
  }, [record]);

  useEffect(() => {
    notifyHistory();
    return () => {
      if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
    };
  }, [notifyHistory]);

  /** Puts a graph on the canvas. Keeps the selection (or selects `select`) and the measured sizes. */
  const showGraph = useCallback(
    (graph: FlowGraph, select?: string[]) => {
      const keep = new Set(select ?? nodesRef.current.filter((n) => n.selected).map((n) => n.id));
      const measured = new Map(nodesRef.current.map((n) => [n.id, n.measured]));
      const next = graphToFlow(graph, readOnly);
      setNodes(next.nodes.map((n) => ({ ...n, selected: keep.has(n.id), measured: measured.get(n.id) })));
      setEdges(next.edges);
    },
    [readOnly, setEdges, setNodes],
  );

  /** Every editing action ends here: show the new graph, add it to the history, mark unsaved. */
  const apply = useCallback(
    (graph: FlowGraph, select?: string[]) => {
      if (readOnly) return;
      flushTyping();
      showGraph(graph, select);
      record(graph);
      dirty();
    },
    [flushTyping, readOnly, record, showGraph],
  );

  // ---------- Moving a step ----------
  const [moving, setMoving] = useState<{ nodeId: string; before: FlowGraph } | null>(null);
  const movingRef = useRef(moving);
  movingRef.current = moving;
  const [exitChoice, setExitChoice] = useState<{ nodeId: string; exits: string[] } | null>(null);
  const [menuEdgeId, setMenuEdgeId] = useState<string | null>(null);

  const cancelMove = useCallback(() => {
    const m = movingRef.current;
    if (!m) return;
    showGraph(m.before, [m.nodeId]);
    setMoving(null);
  }, [showGraph]);

  const undo = useCallback(() => {
    if (readOnly) return;
    if (movingRef.current) return cancelMove();
    flushTyping();
    const previous = past.current.pop();
    if (!previous) return;
    future.current.push(snapshot.current!);
    snapshot.current = previous;
    snapshotKey.current = JSON.stringify(previous);
    showGraph(previous);
    dirty();
    notifyHistory();
  }, [cancelMove, flushTyping, notifyHistory, readOnly, showGraph]);

  const redo = useCallback(() => {
    if (readOnly || movingRef.current) return;
    flushTyping();
    const next = future.current.pop();
    if (!next) return;
    past.current.push(snapshot.current!);
    snapshot.current = next;
    snapshotKey.current = JSON.stringify(next);
    showGraph(next);
    dirty();
    notifyHistory();
  }, [flushTyping, notifyHistory, readOnly, showGraph]);

  const startMove = useCallback(
    (nodeId: string, keepExit?: string) => {
      if (readOnly) return;
      flushTyping();
      const before = currentGraph();
      const result = takeOutStep(before, nodeId, keepExit);
      if (result.status === 'refused') return notice(result.reason, true);
      if (result.status === 'chooseExit') return setExitChoice({ nodeId, exits: result.exits });
      setExitChoice(null);
      setMenuEdgeId(null);
      showGraph(result.graph, [nodeId]);
      setMoving({ nodeId, before });
    },
    [currentGraph, flushTyping, readOnly, showGraph],
  );

  const placeMoving = useCallback(
    (edgeId: string) => {
      const m = movingRef.current;
      if (!m) return;
      const graph = currentGraph();
      const node = graph.nodes.find((n) => n.id === m.nodeId);
      if (!node) return;
      const result = insertStepOnEdge(graph, edgeId, { ...node, position: midpoint(graph, edgeId) });
      if (!result.ok) return;
      setMoving(null);
      // The history still holds the graph from before the step was taken out,
      // so taking it out and putting it back is one undo step.
      apply(result.graph, [node.id]);
      const text = insertNotice(node, result);
      if (text) notice(text);
    },
    [apply, currentGraph],
  );

  // ---------- Adding and inserting steps ----------
  const addNode = useCallback(
    (type: NodeType, position?: { x: number; y: number }) => {
      if (readOnly || type === 'start' || movingRef.current) return;
      let at = position;
      if (!at) {
        const rect = wrapRef.current?.getBoundingClientRect();
        const center = rect
          ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
          : { x: 0, y: 0 };
        const jitter = (nodesRef.current.length % 5) * 24;
        at = { x: center.x - 125 + jitter, y: center.y - 60 + jitter };
      }
      const node: FlowNode = { id: newId(type), type, position: { x: Math.round(at.x), y: Math.round(at.y) }, data: defaultData(type) };
      const graph = currentGraph();
      apply({ nodes: [...graph.nodes, node], edges: graph.edges }, [node.id]);
    },
    [apply, currentGraph, readOnly, rf],
  );

  const insertNew = useCallback(
    (edgeId: string, type: NodeType, at?: { x: number; y: number }) => {
      if (readOnly || movingRef.current) return;
      const graph = currentGraph();
      const position = at ?? midpoint(graph, edgeId);
      const node: FlowNode = { id: newId(type), type, position: { x: Math.round(position.x), y: Math.round(position.y) }, data: defaultData(type) };
      const result = insertStepOnEdge(graph, edgeId, node);
      if (!result.ok) return;
      apply(result.graph, [node.id]);
      const text = insertNotice(node, result);
      if (text) notice(text);
    },
    [apply, currentGraph, readOnly],
  );

  // ---------- Copy, paste, duplicate, tidy ----------
  const copy = useCallback((): boolean => {
    const ids = nodesRef.current.filter((n) => n.selected).map((n) => n.id);
    const clip = copySelection(currentGraph(), ids);
    if (clip.nodes.length === 0) return false;
    clipboard = clip;
    pasteCount = 0;
    notice(`Copied ${clip.nodes.length} step${clip.nodes.length === 1 ? '' : 's'}. Press Ctrl+V to paste.`);
    return true;
  }, [currentGraph]);

  const paste = useCallback(() => {
    if (!clipboard || readOnly || movingRef.current) return;
    pasteCount += 1;
    const offset = 40 * pasteCount;
    const { graph, newIds } = pasteGraph(currentGraph(), clipboard, { x: offset, y: offset }, newId);
    apply(graph, newIds);
  }, [apply, currentGraph, readOnly]);

  const duplicate = useCallback(
    (nodeId: string) => {
      if (readOnly || movingRef.current) return;
      const { graph, newId: copyId } = duplicateStep(currentGraph(), nodeId, newId);
      if (copyId) apply(graph, [copyId]);
    },
    [apply, currentGraph, readOnly],
  );

  const tidy = useCallback(() => {
    if (readOnly || movingRef.current) return;
    const sizeOf = (id: string) => {
      const m = rf.getNode(id)?.measured;
      return m?.width && m?.height ? { width: m.width, height: m.height } : undefined;
    };
    apply(tidyLayout(currentGraph(), sizeOf));
    window.setTimeout(() => rf.fitView({ padding: 0.2, maxZoom: 1, duration: 300 }), 50);
  }, [apply, currentGraph, readOnly, rf]);

  const focusNode = useCallback(
    (id: string) => {
      if (!rf.getNode(id)) return;
      setNodes((current) => current.map((n) => ({ ...n, selected: n.id === id })));
      rf.fitView({ nodes: [{ id }], padding: 1.2, maxZoom: 1, duration: 350 });
    },
    [rf, setNodes],
  );

  useImperativeHandle(
    ref,
    () => ({
      getGraph: currentGraph,
      loadGraph: (graph: FlowGraph) => {
        flushTyping();
        setMoving(null);
        showGraph(graph, []);
        record(graph); // loading an old version can be undone
        window.setTimeout(() => rf.fitView({ padding: 0.2, maxZoom: 1, duration: 300 }), 50);
      },
      undo,
      redo,
      tidy,
      focusNode,
    }),
    [currentGraph, flushTyping, focusNode, record, redo, rf, showGraph, tidy, undo],
  );

  // Keyboard shortcuts. Inside a text box the browser keeps its own undo, copy and paste.
  useEffect(() => {
    if (readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelMove();
        setMenuEdgeId(null);
        return;
      }
      if (isTyping(e.target) || !(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (key === 'y') {
        e.preventDefault();
        redo();
      } else if (key === 'd') {
        e.preventDefault();
        const selected = nodesRef.current.filter((n) => n.selected);
        if (selected.length === 1) duplicate(selected[0].id);
      } else if (key === 'c') {
        if (copy()) e.preventDefault();
      } else if (key === 'v' && clipboard) {
        e.preventDefault();
        paste();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancelMove, copy, duplicate, paste, readOnly, redo, undo]);

  // On first open, frame the beginning of the flow. A big flow is not squeezed into a tiny overview.
  const framed = useRef(false);
  const onInit = useCallback(() => {
    if (framed.current) return;
    framed.current = true;
    window.setTimeout(() => {
      const all = nodesRef.current;
      const start = all.find((n) => n.type === 'start') ?? all[0];
      if (!start || all.length <= 12) {
        rf.fitView({ padding: 0.2, maxZoom: 1 });
        return;
      }
      const near = all.filter(
        (n) =>
          n.position.x >= start.position.x - 100 &&
          n.position.x <= start.position.x + 1500 &&
          n.position.y >= start.position.y - 100 &&
          n.position.y <= start.position.y + 900,
      );
      rf.fitView({ nodes: near.map((n) => ({ id: n.id })), padding: 0.15, maxZoom: 0.9 });
    }, 250);
  }, [rf]);

  // Follow the simulator: bring the active step into view.
  useEffect(() => {
    if (activeNodeId) {
      rf.fitView({ nodes: [{ id: activeNodeId }], padding: 1.2, maxZoom: 1, duration: 350 });
    }
  }, [activeNodeId, rf]);

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      onNodesChange(changes);
      if (readOnly) return;
      const list = changes.toArray();
      if (list.some((c) => c.type === 'position' || c.type === 'remove' || c.type === 'add')) dirty();
      if (list.some((c) => c.type === 'remove')) recordSoon();
    },
    [onNodesChange, readOnly, recordSoon],
  );

  const handleEdgesChange = useCallback(
    (changes: Parameters<typeof onEdgesChange>[0]) => {
      onEdgesChange(changes);
      if (!readOnly && changes.toArray().some((c) => c.type === 'remove' || c.type === 'add')) {
        dirty();
        recordSoon();
      }
    },
    [onEdgesChange, readOnly, recordSoon],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (readOnly) return;
      const handle = connection.sourceHandle ?? 'next';
      const graph = currentGraph();
      // Each exit leads to one place, so a new connection replaces the old one.
      const kept = graph.edges.filter((e) => !(e.source === connection.source && handleOf(e) === handle));
      apply({ nodes: graph.nodes, edges: [...kept, makeEdge(connection.source, handle, connection.target)] });
    },
    [apply, currentGraph, readOnly],
  );

  const isValidConnection = useCallback(
    (connection: { source: string; target: string }) =>
      connection.source !== connection.target && rf.getNode(connection.target)?.type !== 'start',
    [rf],
  );

  // ---------- Dragging a step from the left list onto a line ----------
  const [dropEdgeId, setDropEdgeId] = useState<string | null>(null);
  const edgeAt = (x: number, y: number): string | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      const id = el.getAttribute(EDGE_HIT_ATTR);
      if (id) return id;
    }
    return null;
  };

  const onDragOver = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      if (readOnly || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
      const id = edgeAt(event.clientX, event.clientY);
      setDropEdgeId((current) => (current === id ? current : id));
    },
    [readOnly],
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      setDropEdgeId(null);
      const type = event.dataTransfer.getData(DRAG_TYPE) as NodeType;
      if (!type) return;
      const position = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const at = { x: position.x - 125, y: position.y - 30 };
      const edgeId = edgeAt(event.clientX, event.clientY);
      if (edgeId) insertNew(edgeId, type, at);
      else addNode(type, at);
    },
    [addNode, insertNew, rf],
  );

  const updateNodeData = useCallback(
    (id: string, patch: Partial<NodeData>) => {
      if (readOnly) return;
      const node = nodesRef.current.find((n) => n.id === id);
      if (!node) return;
      const nextData = { ...node.data, ...patch };
      const valid = outputHandles(node.type!, nextData);
      setNodes((current) => current.map((n) => (n.id === id ? { ...n, data: nextData } : n)));
      // Drop connections from exits that no longer exist (a removed option, an unticked outcome).
      setEdges((current) => current.filter((e) => e.source !== id || valid.includes(e.sourceHandle ?? 'next')));
      dirty();
      scheduleTypingRecord();
    },
    [readOnly, scheduleTypingRecord, setEdges, setNodes],
  );

  const onMoveOption = useCallback(
    (nodeId: string, optionId: string, direction: Direction) => apply(moveOption(currentGraph(), nodeId, optionId, direction)),
    [apply, currentGraph],
  );

  const edgeTools = useMemo<EdgeTools>(
    () => ({
      readOnly,
      moving: moving !== null,
      menuEdgeId,
      setMenuEdgeId,
      dropEdgeId,
      onInsert: (edgeId, type) => insertNew(edgeId, type),
      onPlace: placeMoving,
    }),
    [dropEdgeId, insertNew, menuEdgeId, moving, placeMoving, readOnly],
  );

  const displayNodes = useMemo(
    () =>
      activeNodeId || moving
        ? nodes.map((n) =>
            n.id === activeNodeId || n.id === moving?.nodeId
              ? { ...n, data: { ...n.data, __active: n.id === activeNodeId, __moving: n.id === moving?.nodeId } as NodeData }
              : n,
          )
        : nodes,
    [nodes, activeNodeId, moving],
  );

  const selected = nodes.filter((n) => n.selected);
  const selectedNode = selected.length === 1 ? selected[0] : null;
  const movingNode = moving ? nodes.find((n) => n.id === moving.nodeId) : null;
  const choiceNode = exitChoice ? nodes.find((n) => n.id === exitChoice.nodeId) : null;
  const editable = !readOnly && !moving;

  return (
    <div className="workspace">
      <Palette onAdd={(type) => addNode(type)} disabled={!editable} />

      <div
        className="canvas-wrap"
        ref={wrapRef}
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) setDropEdgeId(null);
        }}
        onDrop={onDrop}
      >
        {readOnly && <div className="readonly-badge">Read-only</div>}
        {movingNode && (
          <div className="move-banner" role="status">
            Moving {stepName(movingNode)}. Click <strong>Put here</strong> on the line where it
            should go.
            <button type="button" className="btn btn-sm" onClick={cancelMove}>
              Cancel
            </button>
          </div>
        )}
        <EdgeToolsContext.Provider value={edgeTools}>
          <ReactFlow<RfNode, Edge>
            style={{ position: 'absolute', inset: 0 }}
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={onConnect}
            onNodeDragStart={flushTyping}
            onNodeDragStop={recordSoon}
            onSelectionDragStop={recordSoon}
            onPaneClick={() => setMenuEdgeId(null)}
            isValidConnection={isValidConnection}
            nodesDraggable={editable}
            nodesConnectable={editable}
            elementsSelectable
            deleteKeyCode={editable ? ['Backspace', 'Delete'] : null}
            defaultEdgeOptions={{ type: 'insertable', markerEnd: { type: MarkerType.ArrowClosed, color: '#c2570c' } }}
            onInit={onInit}
            minZoom={0.05}
            maxZoom={1.5}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="#e9d3bd" />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor="#f97316" maskColor="rgba(255,247,239,0.7)" />
          </ReactFlow>
        </EdgeToolsContext.Provider>
      </div>

      <Inspector
        node={selectedNode}
        readOnly={!editable}
        onChange={updateNodeData}
        onMoveOption={onMoveOption}
        onDuplicate={duplicate}
        onMoveStep={(id) => startMove(id)}
        connections={connections}
      />

      {exitChoice && choiceNode && (
        <Dialog
          title={`Move ${stepName(choiceNode)}`}
          lead="This step has several exits. The steps that lead into it will be joined to the step one exit leads to. Its other exits are disconnected."
          onClose={() => setExitChoice(null)}
        >
          <div className="exit-choices">
            {exitChoice.exits.map((handle) => {
              const target = edges.find((e) => e.source === choiceNode.id && (e.sourceHandle ?? 'next') === handle)?.target;
              const targetNode = nodes.find((n) => n.id === target);
              return (
                <button type="button" className="btn" key={handle} onClick={() => startMove(choiceNode.id, handle)}>
                  Follow &ldquo;{exitLabel(choiceNode.type!, choiceNode.data, handle)}&rdquo;
                  {targetNode && <small> to {targetNode.data.label || KIND_LABELS[targetNode.type!]}</small>}
                </button>
              );
            })}
            <button type="button" className="btn btn-quiet" onClick={() => setExitChoice(null)}>
              Cancel
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
});

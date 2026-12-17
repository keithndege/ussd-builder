'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from '@xyflow/react';
import { FlowNodeCard } from './FlowNodeCard';
import { Inspector } from './Inspector';
import { DRAG_TYPE, Palette } from './Palette';
import { defaultData, flowToGraph, graphToFlow, newId, outputHandles, type RfNode } from '@/lib/graph';
import type { FlowGraph, NodeData, NodeType } from '@/lib/types';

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

export type WorkspaceHandle = {
  getGraph: () => FlowGraph;
  loadGraph: (graph: FlowGraph) => void;
};

type Props = {
  initialGraph: FlowGraph;
  readOnly: boolean;
  activeNodeId?: string | null;
  onDirty?: () => void;
};

export const FlowWorkspace = forwardRef<WorkspaceHandle, Props>(function FlowWorkspace(
  { initialGraph, readOnly, activeNodeId, onDirty },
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

  useImperativeHandle(
    ref,
    () => ({
      getGraph: () => flowToGraph(nodesRef.current, edgesRef.current),
      loadGraph: (graph: FlowGraph) => {
        const next = graphToFlow(graph, readOnly);
        setNodes(next.nodes);
        setEdges(next.edges);
        window.setTimeout(() => rf.fitView({ padding: 0.2, maxZoom: 1, duration: 300 }), 50);
      },
    }),
    [readOnly, rf, setEdges, setNodes],
  );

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
      if (!readOnly && changes.toArray().some((c) => c.type === 'position' || c.type === 'remove' || c.type === 'add')) {
        onDirty?.();
      }
    },
    [onNodesChange, onDirty, readOnly],
  );

  const handleEdgesChange = useCallback(
    (changes: Parameters<typeof onEdgesChange>[0]) => {
      onEdgesChange(changes);
      if (!readOnly && changes.toArray().some((c) => c.type === 'remove' || c.type === 'add')) onDirty?.();
    },
    [onEdgesChange, onDirty, readOnly],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (readOnly) return;
      const handle = connection.sourceHandle ?? 'next';
      setEdges((current) =>
        addEdge(
          { ...connection, sourceHandle: handle, id: `e:${connection.source}:${handle}:${connection.target}` },
          // Each exit leads to one place, so a new connection replaces the old one.
          current.filter((e) => !(e.source === connection.source && (e.sourceHandle ?? 'next') === handle)),
        ),
      );
      onDirty?.();
    },
    [onDirty, readOnly, setEdges],
  );

  const isValidConnection = useCallback(
    (connection: { source: string; target: string }) =>
      connection.source !== connection.target && rf.getNode(connection.target)?.type !== 'start',
    [rf],
  );

  const addNode = useCallback(
    (type: NodeType, position?: { x: number; y: number }) => {
      if (readOnly || type === 'start') return;
      let at = position;
      if (!at) {
        const rect = wrapRef.current?.getBoundingClientRect();
        const center = rect
          ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
          : { x: 0, y: 0 };
        const jitter = (nodesRef.current.length % 5) * 24;
        at = { x: center.x - 125 + jitter, y: center.y - 60 + jitter };
      }
      const node: RfNode = {
        id: newId(type),
        type,
        position: at,
        data: defaultData(type),
        selected: true,
      };
      setNodes((current) => [...current.map((n) => ({ ...n, selected: false })), node]);
      onDirty?.();
    },
    [onDirty, readOnly, rf, setNodes],
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData(DRAG_TYPE) as NodeType;
      if (!type) return;
      const position = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addNode(type, { x: position.x - 125, y: position.y - 30 });
    },
    [addNode, rf],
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
      onDirty?.();
    },
    [onDirty, readOnly, setEdges, setNodes],
  );

  const displayNodes = useMemo(
    () =>
      activeNodeId
        ? nodes.map((n) => (n.id === activeNodeId ? { ...n, data: { ...n.data, __active: true } as NodeData } : n))
        : nodes,
    [nodes, activeNodeId],
  );

  const selected = nodes.filter((n) => n.selected);
  const selectedNode = selected.length === 1 ? selected[0] : null;

  return (
    <div className="workspace">
      <Palette onAdd={(type) => addNode(type)} disabled={readOnly} />

      <div className="canvas-wrap" ref={wrapRef} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        {readOnly && <div className="readonly-badge">Read-only</div>}
        <ReactFlow<RfNode, Edge>
          style={{ position: 'absolute', inset: 0 }}
          nodes={displayNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={onConnect}
          isValidConnection={isValidConnection}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          elementsSelectable
          deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
          defaultEdgeOptions={{ markerEnd: { type: MarkerType.ArrowClosed, color: '#c2570c' } }}
          onInit={onInit}
          minZoom={0.05}
          maxZoom={1.5}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="#e9d3bd" />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor="#f97316" maskColor="rgba(255,247,239,0.7)" />
        </ReactFlow>
      </div>

      <Inspector node={selectedNode} readOnly={readOnly} onChange={updateNodeData} />
    </div>
  );
});

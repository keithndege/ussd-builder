'use client';

import { useEffect } from 'react';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { Icon } from './Icon';
import { exitLabel, KIND_LABELS, outputHandles, type RfNode } from '@/lib/graph';
import type { NodeType } from '@/lib/types';

function iconClass(type: NodeType): string {
  if (type === 'api' || type === 'condition') return 'node-icon node-icon-logic';
  if (type === 'start' || type === 'end') return 'node-icon node-icon-edge';
  return 'node-icon';
}

function preview(type: NodeType, data: RfNode['data']): string {
  if (type === 'api') return `${data.method ?? 'GET'} ${data.path ?? ''}`;
  if (type === 'condition') return `${data.variable || '?'} ${data.operator ?? 'equals'} ${data.value ?? ''}`.trim();
  if (type === 'start') return 'The session begins here.';
  return data.message ?? '';
}

export function FlowNodeCard({ id, type, data, selected }: NodeProps<RfNode>) {
  const updateNodeInternals = useUpdateNodeInternals();
  const nodeType = type as NodeType;
  const handles = outputHandles(nodeType, data);
  const handleKey = handles.join('|');

  // Exits change when options or outcomes change, so React Flow must re-measure them.
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, handleKey, updateNodeInternals]);

  const { __active: active, __moving: moving } = data as { __active?: boolean; __moving?: boolean };

  return (
    <div className={`flow-node${selected ? ' selected' : ''}${active ? ' active' : ''}${moving ? ' moving' : ''}`}>
      {nodeType !== 'start' && <Handle type="target" position={Position.Left} style={{ top: 22 }} />}
      <div className="node-head">
        <span className={iconClass(nodeType)}>
          <Icon name={nodeType} size={15} />
        </span>
        <div className="node-titles">
          <div className="node-kind">{KIND_LABELS[nodeType]}</div>
          <div className="node-title">{data.label || KIND_LABELS[nodeType]}</div>
        </div>
      </div>
      <div className="node-body">{preview(nodeType, data)}</div>
      {handles.length > 0 && (
        <div className="node-exits">
          {handles.map((handle) => (
            <div className="node-exit" key={handle}>
              {exitLabel(nodeType, data, handle)}
              <Handle type="source" position={Position.Right} id={handle} style={{ top: '50%' }} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

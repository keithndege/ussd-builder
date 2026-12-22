'use client';

import { Icon } from './Icon';
import type { NodeType } from '@/lib/types';

export const DRAG_TYPE = 'application/x-ussd-node';

export type Item = { type: NodeType; title: string; hint: string; logic?: boolean };

export const SCREENS: Item[] = [
  { type: 'menu', title: 'Menu', hint: 'Numbered choices' },
  { type: 'input', title: 'Question', hint: 'Typed answer, checked' },
  { type: 'confirm', title: 'Confirm', hint: '1 confirm, 2 cancel' },
  { type: 'message', title: 'Message', hint: 'Show text, then go on' },
  { type: 'end', title: 'End', hint: 'Close the session' },
];

export const LOGIC: Item[] = [
  { type: 'api', title: 'API call', hint: 'Talk to the backend', logic: true },
  { type: 'condition', title: 'Condition', hint: 'Branch on a value', logic: true },
];

export function Palette({ onAdd, disabled }: { onAdd: (type: NodeType) => void; disabled: boolean }) {
  const renderItem = (item: Item) => (
    <button
      key={item.type}
      type="button"
      className="palette-item"
      draggable={!disabled}
      disabled={disabled}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, item.type);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={() => onAdd(item.type)}
    >
      <span className={`node-icon${item.logic ? ' node-icon-logic' : ''}`}>
        <Icon name={item.type} size={15} />
      </span>
      <span>
        {item.title}
        <small>{item.hint}</small>
      </span>
    </button>
  );

  return (
    <aside className="palette" aria-label="Steps you can add">
      <div className="palette-group">
        <h3>Screens</h3>
        {SCREENS.map(renderItem)}
      </div>
      <div className="palette-group">
        <h3>Logic</h3>
        {LOGIC.map(renderItem)}
      </div>
      <p className="palette-tip">
        {disabled
          ? 'This flow is read-only.'
          : 'Drag a step onto the canvas, or click it to add it. Drag from a dot on the right edge of a step to the step that comes next.'}
      </p>
    </aside>
  );
}

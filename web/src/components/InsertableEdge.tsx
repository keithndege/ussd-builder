'use client';

import { createContext, useContext } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';
import { Icon } from './Icon';
import { LOGIC, SCREENS } from './Palette';
import type { NodeType } from '@/lib/types';

/** What every connection needs to know from the canvas. */
export type EdgeTools = {
  readOnly: boolean;
  /** A step is being moved: the button on each line becomes "Put here". */
  moving: boolean;
  /** The line whose step list is open, if any. */
  menuEdgeId: string | null;
  setMenuEdgeId: (id: string | null) => void;
  /** The line a step from the left list is being dragged over. */
  dropEdgeId: string | null;
  onInsert: (edgeId: string, type: NodeType) => void;
  onPlace: (edgeId: string) => void;
};

export const EdgeToolsContext = createContext<EdgeTools | null>(null);

/** Marks the wide invisible line used to find which connection the pointer is over. */
export const EDGE_HIT_ATTR = 'data-edge-drop';

/**
 * A normal curved connection with a small button in its middle.
 * EdgeLabelRenderer draws ordinary HTML above the canvas at a point on the line,
 * which is how the button can be clicked like any other button.
 */
export function InsertableEdge(props: EdgeProps) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, style, selected } = props;
  const tools = useContext(EdgeToolsContext);
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });

  const highlighted = tools?.dropEdgeId === id || (tools?.moving ?? false);
  const menuOpen = tools?.menuEdgeId === id;

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{
          ...style,
          stroke: tools?.dropEdgeId === id ? '#16a34a' : selected ? '#c2570c' : undefined,
          strokeWidth: tools?.dropEdgeId === id ? 3.5 : selected ? 2.5 : undefined,
        }}
      />
      {/* Invisible wide line so a dragged step can find this connection. */}
      <path d={path} fill="none" stroke="#000" strokeOpacity={0} strokeWidth={26} pointerEvents="stroke" {...{ [EDGE_HIT_ATTR]: id }} />
      {tools && !tools.readOnly && (
        <EdgeLabelRenderer>
          <div
            className={`edge-tools nodrag nopan${highlighted ? ' edge-tools-on' : ''}${menuOpen ? ' edge-tools-open' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {tools.moving ? (
              <button type="button" className="edge-place" onClick={() => tools.onPlace(id)}>
                <Icon name="down" size={12} /> Put here
              </button>
            ) : (
              <button
                type="button"
                className="edge-plus"
                aria-label="Insert a step on this connection"
                aria-expanded={menuOpen}
                onClick={() => tools.setMenuEdgeId(menuOpen ? null : id)}
              >
                <Icon name="plus" size={12} />
              </button>
            )}
            {menuOpen && !tools.moving && (
              <div className="edge-menu" role="menu" aria-label="Step to insert">
                {[...SCREENS, ...LOGIC].map((item) => (
                  <button
                    type="button"
                    role="menuitem"
                    key={item.type}
                    onClick={() => {
                      tools.setMenuEdgeId(null);
                      tools.onInsert(id, item.type);
                    }}
                  >
                    <Icon name={item.type} size={13} /> {item.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

import type { NodeType } from '@/lib/types';

const PATHS: Record<string, string> = {
  start: 'M8 5.5v13l11-6.5z',
  menu: 'M5 6.5h14M5 12h14M5 17.5h9',
  input: 'M4 17.5h16M6 13l2.5-6.5h.5L11.5 13M7 11h3.5M14.5 13.5V7l3 3.2 3-3.2v6.5',
  api: 'M13 3 5 13.5h6L10 21l9-11.5h-6.2z',
  condition: 'M6 4v6a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4v2M6 4h0M18 4h0M18 20h0',
  confirm: 'M5 12.5l4.5 4.5L19 7.5',
  message: 'M5 6h14v9H10l-4 3.5V15H5z',
  end: 'M7 7h10v10H7z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  play: 'M8 5.5v13l11-6.5z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  warn: 'M12 4 3 19h18zM12 10v4M12 16.5v.5',
  history: 'M4 12a8 8 0 1 0 2.4-5.7L4 8.5M4 4v4.5h4.5M12 8v4.5l3 2',
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  layout: 'M4 5h6v5H4zM14 5h6v5h-6zM9 14h6v5H9zM7 10v2h10v-2M12 12v2',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  rocket: 'M12 3c3 1.5 5 4.5 5 8l-2 3H9l-2-3c0-3.5 2-6.5 5-8zM9 14l-2 4M15 14l2 4M12 9.5h.01',
};

export function Icon({ name, size = 16 }: { name: NodeType | keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name] ?? PATHS.plus} />
    </svg>
  );
}

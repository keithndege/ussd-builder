// Shared shapes for a flow graph. The web app keeps a matching copy in web/src/lib/types.ts.

export type NodeType =
  | 'start'
  | 'menu'
  | 'input'
  | 'api'
  | 'condition'
  | 'confirm'
  | 'message'
  | 'end';

export type ApiOutcome = 'success' | 'notFound' | 'duplicate' | 'systemDown' | 'error';

export const API_OUTCOMES: ApiOutcome[] = [
  'success',
  'notFound',
  'duplicate',
  'systemDown',
  'error',
];

export type ValidatorKind =
  | 'none'
  | 'phone'
  | 'name'
  | 'idNumber'
  | 'measurement'
  | 'integer'
  | 'dateFuture'
  | 'dateOfBirth';

export interface MenuOption {
  id: string;
  label: string;
  /** Value saved into the variable when this option is chosen. Defaults to the label. */
  value?: string;
}

export interface NodeData {
  /** Short title shown on the canvas. */
  label?: string;
  /** Screen text for menu / input / confirm / message / end nodes. Supports {{variables}}. */
  message?: string;

  // menu
  options?: MenuOption[];
  /** Variable holding a list (from an API call) to build the menu from. */
  listVar?: string;
  labelField?: string;
  valueField?: string;
  /** Optional label format per list item, e.g. "{{name}} - KES {{priceKes}}". */
  labelTemplate?: string;
  /** Variable with text used to filter a dynamic list by label. */
  filterBy?: string;

  // menu + input
  saveAs?: string;

  // input
  validator?: ValidatorKind;
  errorMessage?: string;
  min?: number;
  max?: number;
  minAge?: number;

  // api
  method?: 'GET' | 'POST';
  path?: string;
  body?: string;
  /** Some endpoints (TDH) must be called without the is_encrypted header. */
  omitEncryptedHeader?: boolean;
  outcomes?: ApiOutcome[];
  mockOutcome?: ApiOutcome;
  mockResponse?: string;

  // condition
  variable?: string;
  operator?: 'equals' | 'notEquals' | 'contains' | 'exists' | 'notExists';
  value?: string;
}

export interface FlowNode {
  id: string;
  type: NodeType;
  position: { x: number; y: number };
  data: NodeData;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  label?: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export type Environment = 'sandbox' | 'live';

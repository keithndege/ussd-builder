// Mirrors index.js extractLeadId() and the lead-name logic in the status flow, so flows can use
// {{lead.leadId}} and {{lead.leadName}} no matter which shape the backend answers with.

type Obj = Record<string, any>;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export function extractLeadId(body: unknown): string | null {
  if (!isObject(body)) return null;
  const candidates = [
    body.coreLead?.leadId,
    body.leadId,
    body.id,
    body.rows?.[0]?.leadId,
    body.rows?.[0]?.id,
  ];
  for (const value of candidates) {
    if (value != null && value !== '') return String(value);
  }
  return null;
}

export function extractLeadName(body: unknown): string {
  if (!isObject(body)) return 'Client';
  const core: Obj = body.coreLead || body.rows?.[0] || {};
  return (
    core.name ||
    [core.firstName, core.lastName].filter(Boolean).join(' ') ||
    'Client'
  );
}

/** Adds leadId and leadName to an object response when it identifies a lead. Arrays are left alone. */
export function withLeadFields<T>(body: T): T {
  if (!isObject(body)) return body;
  const leadId = extractLeadId(body);
  if (!leadId) return body;
  return { ...body, leadId, leadName: extractLeadName(body) } as T;
}

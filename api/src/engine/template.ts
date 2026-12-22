// {{variable}} templating used in screen text, API paths and JSON bodies.
//
// Modifiers: {{name:upper}}, {{name:lower}}, {{price:comma}} (45000 -> 45,000), and for JSON bodies {{name:number}} and
// {{name:optional}} (a number, or left out of the request when empty or 0).
// {{now}} is the current time as an ISO string when no variable called "now" exists.

export type Vars = Record<string, any>;

const TOKEN = /\{\{\s*([\w.]+)(?::(number|optional|upper|lower|comma))?\s*\}\}/g;

export function getPath(vars: Vars, path: string): any {
  if (path === 'now' && (vars == null || vars.now === undefined)) return new Date().toISOString();
  return path.split('.').reduce((acc: any, key) => (acc == null ? undefined : acc[key]), vars);
}

function toText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function applyCase(text: string, modifier?: string): string {
  if (modifier === 'upper') return text.toUpperCase();
  if (modifier === 'lower') return text.toLowerCase();
  if (modifier === 'comma') {
    // Thousands separators for whole and decimal numbers; anything else is left as it is.
    const n = Number(text);
    return text.trim() !== '' && Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : text;
  }
  return text;
}

/** Plain-text interpolation for screens. Missing variables become an empty string. */
export function interpolate(template: string, vars: Vars): string {
  return template.replace(TOKEN, (_m, name: string, modifier?: string) =>
    applyCase(toText(getPath(vars, name)), modifier),
  );
}

/** Interpolation for URL paths: values are URL-encoded. */
export function interpolatePath(template: string, vars: Vars): string {
  return template.replace(TOKEN, (_m, name: string, modifier?: string) =>
    encodeURIComponent(applyCase(toText(getPath(vars, name)), modifier)),
  );
}

/**
 * Interpolation inside a JSON template. Plain tokens become JSON-safe string content
 * (write them inside quotes: "firstName": "{{first}}"). A token with :number becomes a
 * bare number (write it without quotes: "depth": {{depth:number}}).
 */
export function interpolateJson(template: string, vars: Vars): string {
  return template.replace(TOKEN, (_m, name: string, modifier?: string) => {
    const value = getPath(vars, name);
    if (modifier === 'optional') {
      // A number, or null when the agent skipped it (empty or 0). Top-level nulls are removed before sending.
      const n = Number(value);
      return value == null || value === '' || !Number.isFinite(n) || n === 0 ? 'null' : String(n);
    }
    if (modifier === 'number') {
      const n = Number(value);
      return Number.isFinite(n) ? String(n) : '0';
    }
    return JSON.stringify(applyCase(toText(value), modifier)).slice(1, -1);
  });
}

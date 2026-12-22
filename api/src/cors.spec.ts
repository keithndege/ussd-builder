import { describe, expect, it } from 'vitest';
import { parseCorsOrigins } from './cors.js';

/** Does any entry accept this browser origin? (Mirrors how the cors package checks.) */
function allows(setting: string | undefined, origin: string): boolean {
  return parseCorsOrigins(setting).some((o) => (typeof o === 'string' ? o === origin : o.test(origin)));
}

describe('parseCorsOrigins', () => {
  it('accepts an exact origin', () => {
    expect(allows('http://localhost:3001', 'http://localhost:3001')).toBe(true);
    expect(allows('http://localhost:3001', 'http://localhost:3002')).toBe(false);
  });

  it('accepts any port with ":*"', () => {
    expect(allows('http://localhost:*', 'http://localhost:3000')).toBe(true);
    expect(allows('http://localhost:*', 'http://localhost:3007')).toBe(true);
  });

  it('keeps the host exact with ":*"', () => {
    expect(allows('http://localhost:*', 'http://evil.com:3000')).toBe(false);
    expect(allows('http://localhost:*', 'http://localhost.evil.com:3000')).toBe(false);
    expect(allows('http://localhost:*', 'https://localhost:3000')).toBe(false);
  });

  it('accepts several entries separated by commas', () => {
    const setting = 'http://localhost:*, http://127.0.0.1:3001';
    expect(allows(setting, 'http://localhost:3005')).toBe(true);
    expect(allows(setting, 'http://127.0.0.1:3001')).toBe(true);
    expect(allows(setting, 'http://127.0.0.1:3002')).toBe(false);
  });

  it('defaults to localhost on any port when the setting is missing', () => {
    expect(allows(undefined, 'http://localhost:3003')).toBe(true);
  });
});

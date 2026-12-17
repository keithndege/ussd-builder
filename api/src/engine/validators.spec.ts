import { describe, expect, it } from 'vitest';
import { normalizePhone, todayInZone, validateDateOfBirth, validateFutureDate, validateInput, validateMeasurement } from './validators.js';

describe('normalizePhone', () => {
  it('converts 07 and 01 numbers to 254 format', () => {
    expect(normalizePhone('0712345678')).toBe('254712345678');
    expect(normalizePhone('0112345678')).toBe('254112345678');
    expect(normalizePhone('254712345678')).toBe('254712345678');
  });
  it('rejects bad numbers', () => {
    expect(normalizePhone('0812345678')).toBeNull();
    expect(normalizePhone('07123')).toBeNull();
    expect(normalizePhone('abc')).toBeNull();
  });
});

describe('todayInZone', () => {
  it('uses Nairobi time, not UTC, around midnight', () => {
    // 22:00 UTC on 15 Dec is already 01:00 on 16 Dec in Nairobi (UTC+3)
    const t = todayInZone(new Date('2026-12-15T22:00:00Z'));
    expect(t).toEqual({ year: 2026, month: 12, day: 16 });
  });
});

describe('validateFutureDate', () => {
  const now = new Date('2026-12-15T22:00:00Z'); // 16 Dec in Nairobi
  it('allows today (Nairobi) and later', () => {
    expect(validateFutureDate('2026-12-16', now).valid).toBe(true);
    expect(validateFutureDate('2027-01-01', now).valid).toBe(true);
  });
  it('rejects yesterday (Nairobi)', () => {
    expect(validateFutureDate('2026-12-15', now).valid).toBe(false);
  });
  it('rejects impossible dates and bad formats', () => {
    expect(validateFutureDate('2027-02-30', now).valid).toBe(false);
    expect(validateFutureDate('16/12/2026', now).valid).toBe(false);
  });
});

describe('validateDateOfBirth', () => {
  const now = new Date('2026-12-16T09:00:00Z');
  it('accepts adults', () => {
    expect(validateDateOfBirth('1990-05-20', 18, now).valid).toBe(true);
  });
  it('rejects under 18, future and very old', () => {
    expect(validateDateOfBirth('2012-01-01', 18, now).valid).toBe(false);
    expect(validateDateOfBirth('2030-01-01', 18, now).valid).toBe(false);
    expect(validateDateOfBirth('1850-01-01', 18, now).valid).toBe(false);
  });
  it('handles the exact 18th birthday', () => {
    expect(validateDateOfBirth('2008-12-16', 18, now).valid).toBe(true);
    expect(validateDateOfBirth('2008-12-17', 18, now).valid).toBe(false);
  });
});

describe('validateMeasurement / validateInput', () => {
  it('accepts positive decimals with up to 2 places', () => {
    expect(validateMeasurement('30').valid).toBe(true);
    expect(validateMeasurement('2.5').valid).toBe(true);
    expect(validateMeasurement('0').valid).toBe(false);
    expect(validateMeasurement('2.555').valid).toBe(false);
    expect(validateMeasurement('-3').valid).toBe(false);
  });
  it('allows 0 when min is 0 (skip farm size)', () => {
    expect(validateInput('measurement', '0', { min: 0 }).valid).toBe(true);
  });
  it('validates names, ids and integers', () => {
    expect(validateInput('name', "Mary-Ann O'Neil").valid).toBe(true);
    expect(validateInput('name', 'J0hn').valid).toBe(false);
    expect(validateInput('idNumber', '12345678').valid).toBe(true);
    expect(validateInput('idNumber', '123').valid).toBe(false);
    expect(validateInput('integer', '5', { min: 1, max: 10 }).valid).toBe(true);
    expect(validateInput('integer', '11', { min: 1, max: 10 }).valid).toBe(false);
  });
  it('uses a custom error message when set', () => {
    const r = validateInput('idNumber', 'x', { errorMessage: 'Bad ID' });
    expect(r).toEqual({ valid: false, error: 'Bad ID' });
  });
});

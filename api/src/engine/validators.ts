// Input validators. Ported from index.js (normalizePhone, parsePositiveMeasurement,
// validateCalendarDate, validateDateOfBirth), with one fix: "today" is computed in
// Africa/Nairobi instead of UTC, so dates are right during the 00:00-03:00 window.

import { NodeData, ValidatorKind } from './types.js';

export type ValidationResult =
  | { valid: true; value: string }
  | { valid: false; error: string };

export const TIME_ZONE = 'Africa/Nairobi';

const NAME_REGEX = /^[A-Za-z][A-Za-z '\-]{0,49}$/;

/** Kenyan numbers: 07xxxxxxxx / 01xxxxxxxx -> 2547xxxxxxxx / 2541xxxxxxxx. */
export function normalizePhone(phone: string): string | null {
  let number = phone.replace(/\s/g, '');
  if (/^0[17]\d{8}$/.test(number)) {
    number = '254' + number.substring(1);
  }
  return /^254[17]\d{8}$/.test(number) ? number : null;
}

/** Returns today's calendar date in the given time zone as Y/M/D numbers. */
export function todayInZone(now: Date = new Date(), timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

function parseIsoDate(
  input: string,
  label: string,
): { ok: true; year: number; month: number; day: number } | { ok: false; error: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!match) return { ok: false, error: `Invalid format. Enter ${label} (YYYY-MM-DD):` };

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, error: `Invalid date. Enter ${label} (YYYY-MM-DD):` };
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return { ok: false, error: `That date does not exist. Enter ${label} (YYYY-MM-DD):` };
  }
  return { ok: true, year, month, day };
}

const toUtcMs = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);

export function validateMeasurement(input: string): ValidationResult {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed) || Number(trimmed) <= 0) {
    return { valid: false, error: 'Invalid number. Enter a value above 0 (e.g., 30 or 2.5):' };
  }
  return { valid: true, value: trimmed };
}

export function validateFutureDate(input: string, now: Date = new Date()): ValidationResult {
  const parsed = parseIsoDate(input, 'date');
  if (!parsed.ok) return { valid: false, error: parsed.error };
  const today = todayInZone(now);
  if (toUtcMs(parsed.year, parsed.month, parsed.day) < toUtcMs(today.year, today.month, today.day)) {
    return { valid: false, error: 'Date cannot be in the past. Enter date (YYYY-MM-DD):' };
  }
  return { valid: true, value: input.trim() };
}

export function validateDateOfBirth(
  input: string,
  minAge = 18,
  now: Date = new Date(),
): ValidationResult {
  const parsed = parseIsoDate(input, 'date of birth');
  if (!parsed.ok) return { valid: false, error: parsed.error };

  const today = todayInZone(now);
  if (toUtcMs(parsed.year, parsed.month, parsed.day) > toUtcMs(today.year, today.month, today.day)) {
    return { valid: false, error: 'Date of birth cannot be in the future. Enter DOB (YYYY-MM-DD):' };
  }

  let age = today.year - parsed.year;
  const monthDiff = today.month - parsed.month;
  if (monthDiff < 0 || (monthDiff === 0 && today.day < parsed.day)) age--;

  if (minAge > 0 && age < minAge) {
    return { valid: false, error: `Must be at least ${minAge} years old. Enter DOB (YYYY-MM-DD):` };
  }
  if (age > 120) {
    return { valid: false, error: 'Invalid birth year. Enter DOB (YYYY-MM-DD):' };
  }
  return { valid: true, value: input.trim() };
}

/** Longest pattern a flow may use. Keeps checks quick on the server. */
export const MAX_PATTERN_LENGTH = 200;

/** Turns a step's pattern text into a regular expression, or null if it is missing or broken. */
export function compilePattern(pattern: string | undefined): RegExp | null {
  if (!pattern || pattern.length > MAX_PATTERN_LENGTH) return null;
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

/** Validates one typed answer according to the input node's settings. */
export function validateInput(
  kind: ValidatorKind | undefined,
  raw: string,
  data: NodeData = {},
  now: Date = new Date(),
): ValidationResult {
  const input = raw.trim();
  const custom = data.errorMessage?.trim();
  const fail = (fallback: string): ValidationResult => ({
    valid: false,
    error: custom || fallback,
  });

  switch (kind) {
    case 'phone': {
      const phone = normalizePhone(input);
      return phone ? { valid: true, value: phone } : fail('Invalid phone number. Start with 07 or 01:');
    }
    case 'name':
      return NAME_REGEX.test(input) ? { valid: true, value: input } : fail('Invalid name. Use letters only:');
    case 'idNumber':
      return /^\d{6,10}$/.test(input) ? { valid: true, value: input } : fail('Invalid ID number (6-10 digits):');
    case 'measurement': {
      if (data.min === 0 && input === '0') return { valid: true, value: '0' };
      const result = validateMeasurement(input);
      return result.valid ? result : fail(result.error);
    }
    case 'integer': {
      const min = data.min ?? 1;
      const max = data.max ?? 100;
      const n = Number(input);
      return /^\d+$/.test(input) && Number.isSafeInteger(n) && n >= min && n <= max
        ? { valid: true, value: String(n) }
        : fail(`Invalid number. Enter a whole number (${min}-${max}):`);
    }
    case 'dateFuture': {
      const result = validateFutureDate(input, now);
      return result.valid ? result : fail(result.error);
    }
    case 'dateOfBirth': {
      const result = validateDateOfBirth(input, data.minAge ?? 18, now);
      return result.valid ? result : fail(result.error);
    }
    case 'pattern': {
      const regex = compilePattern(data.pattern);
      if (!regex) return fail('This question has no valid answer pattern. Please contact support.');
      return input.length > 0 && input.length <= 160 && regex.test(input)
        ? { valid: true, value: input }
        : fail('Invalid entry. Try again:');
    }
    case 'none':
    case undefined:
    default:
      return input.length > 0 && input.length <= 160
        ? { valid: true, value: input }
        : fail('Invalid entry. Try again:');
  }
}

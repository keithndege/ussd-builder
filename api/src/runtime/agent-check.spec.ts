import { describe, expect, it } from 'vitest';
import { AGENT_MESSAGES, agentNumber, interpretAgentCheck } from './agent-check.js';

const reply = (value: unknown) => JSON.stringify(value);
const phone = '254712345678';

describe('agent number', () => {
  it("accepts Africa's Talking +254 numbers, and the space form encoding can leave", () => {
    expect(agentNumber('+254712345678')).toBe(phone);
    expect(agentNumber(' 254712345678')).toBe(phone);
    expect(agentNumber('0712345678')).toBe(phone);
    expect(agentNumber('+1555123')).toBeNull();
  });
});

describe('check-agent reply', () => {
  it('verifies an agent with a name and id', () => {
    const result = interpretAgentCheck(
      reply({ headers: { status: true, status_code: 200 }, body: { rows: [{ name: 'Amina', agentId: 42 }] } }),
      phone,
    );
    expect(result).toEqual({ kind: 'verified', name: 'Amina', agentId: '42', phoneNumber: phone });
  });

  it('says "could not find your record" only for status false with 404', () => {
    expect(interpretAgentCheck(reply({ headers: { status: false, status_code: 404 } }), phone)).toEqual({
      kind: 'refused',
      message: AGENT_MESSAGES.notFound,
    });
  });

  it('says the service is unavailable in every other case', () => {
    const cases: Array<string | null> = [
      null, // the call failed or timed out
      'not json',
      reply({ headers: { status_code: 502 } }),
      reply({ headers: { status_code: 503 } }),
      reply({ _success_: false, code: 502 }),
      reply({ _success_: false, code: 503 }),
      reply({ code: -1 }),
      reply({ headers: { status: true, status_code: 200 }, body: { rows: [{ name: 'No id' }] } }),
      reply({ headers: { status: true, status_code: 200 }, body: { rows: [] } }),
      reply({ headers: { status: true, status_code: 404 } }),
      reply({ headers: { status: false, status_code: 500 } }),
    ];
    for (const text of cases) {
      expect(interpretAgentCheck(text, phone)).toEqual({ kind: 'refused', message: AGENT_MESSAGES.unavailable });
    }
  });
});

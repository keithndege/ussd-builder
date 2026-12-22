// Checks that the number dialling in belongs to an agent, the same way index.js verifyAgent() does.
// Nothing about the phone number or the reply is logged.

import { Logger } from '@nestjs/common';
import { normalizePhone } from '../engine/validators.js';
import { BackendTarget } from './backend-client.js';

export const AGENT_MESSAGES = {
  notAgentNumber: 'Your number is not registered as an agent. Please contact your administrator.',
  notFound: 'Dear user, we could not find your record please reach out to your sales team lead or regional trainer.',
  unavailable: 'Service is temporarily unavailable. Please try again later.',
} as const;

export type AgentCheck =
  | { kind: 'verified'; name: string; agentId: string; phoneNumber: string }
  | { kind: 'refused'; message: string };

const refused = (message: string): AgentCheck => ({ kind: 'refused', message });

/**
 * The caller's number from Africa's Talking (e.g. "+254712345678") in 254 format.
 * Form encoding can turn the "+" into a space, so both are removed.
 */
export function agentNumber(phoneNumber: string): string | null {
  return normalizePhone(phoneNumber.replace(/^[\s+]+/, ''));
}

/** Reads the check-agent reply. `text` is the raw body, or null when the call failed or timed out. */
export function interpretAgentCheck(text: string | null, phone254: string): AgentCheck {
  if (text == null) return refused(AGENT_MESSAGES.unavailable);
  let result: any;
  try {
    result = JSON.parse(text);
  } catch {
    return refused(AGENT_MESSAGES.unavailable);
  }
  if (!result || typeof result !== 'object') return refused(AGENT_MESSAGES.unavailable);

  const code = Number(result.code);
  const statusCode = Number(result.headers?.status_code);
  if (
    (result._success_ === false && [502, 503].includes(code)) ||
    code === -1 ||
    [502, 503].includes(statusCode)
  ) {
    return refused(AGENT_MESSAGES.unavailable);
  }
  if (result.headers?.status === false && statusCode === 404) {
    return refused(AGENT_MESSAGES.notFound);
  }
  if (result.headers?.status === true && statusCode === 200) {
    const agent = result.body?.rows?.[0];
    if (!agent?.name || agent.agentId == null || agent.agentId === '') return refused(AGENT_MESSAGES.unavailable);
    return { kind: 'verified', name: String(agent.name), agentId: String(agent.agentId), phoneNumber: phone254 };
  }
  return refused(AGENT_MESSAGES.unavailable);
}

/** Calls GET /api/v1/ussd/check-agent with a 10 second timeout. */
export async function checkAgent(target: BackendTarget, phoneNumber: string, logger: Logger): Promise<AgentCheck> {
  const phone = agentNumber(phoneNumber);
  if (!phone) return refused(AGENT_MESSAGES.notAgentNumber);

  let text: string | null = null;
  try {
    const response = await fetch(
      `${target.baseUrl.replace(/\/+$/, '')}/api/v1/ussd/check-agent?phoneNumber=${encodeURIComponent(phone)}`,
      {
        method: 'GET',
        headers: { 'ussd-api-key': target.apiKey, is_encrypted: 'false' },
        signal: AbortSignal.timeout(10_000),
      },
    );
    text = await response.text();
    logger.log(`GET /api/v1/ussd/check-agent -> HTTP ${response.status}`);
  } catch (error) {
    logger.warn(`GET /api/v1/ussd/check-agent failed: ${(error as Error).name}`);
  }
  return interpretAgentCheck(text, phone);
}

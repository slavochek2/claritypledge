/**
 * P1555: the mirror is told nothing about the app, so for an owner who can see ClarityPledge Support it names who
 * knows. Added by mirror-reply after the request is built; the app draws the button under the answer.
 */
import type { GeminiRequest } from './mirror-agent.ts';

export const SUPPORT_NOTE = 'If your owner asks what you or ClarityPledge can do, how something in the app works or where to start, answer in one short sentence from what you know and tell them to ask ClarityPledge Support, by exactly that name. Never guess how the app works.';

export function withSupportNote(request: GeminiRequest): GeminiRequest {
  const [first, ...rest] = request.systemInstruction.parts;
  return { ...request, systemInstruction: { parts: [{ text: `${first?.text ?? ''}\n\n${SUPPORT_NOTE}` }, ...rest] } };
}

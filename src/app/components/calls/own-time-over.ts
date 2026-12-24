/**
 * @file own-time-over.ts
 * @description P1892: whether this person was taken out of a Free host's call because their 5 minutes were over, so the end
 * says that and not "You were removed from the call." (founder, 2026-12-22: "it didn't explain why"). The engine reports
 * every removal alike; what tells them apart is the end of this person's own time, which the plan state named during the call.
 */
import type { CallPlanState } from '@/app/data/plan-service';

/** The server's clock decides; this device's may be a little behind it. */
const CLOCK_SLACK_MS = 60_000;

let own: { conversationId: string; until: number } | null = null;

/** Called with every answer read during a call. An upgrade or a free seat ends the countdown, and with it the reason. */
export function noteOwnTime(conversationId: string, userId: string | null, state: CallPlanState): void {
  if (!state.grace) return; // `{}`: no longer in the call; what was known before still explains the end
  const mine = state.grace.find((g) => g.user_id === userId);
  own = mine ? { conversationId, until: Date.parse(mine.until) } : null;
}

export function ownTimeWasOver(conversationId: string | null, now: number): boolean {
  return own !== null && own.conversationId === conversationId && own.until <= now + CLOCK_SLACK_MS;
}

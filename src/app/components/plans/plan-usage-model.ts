/**
 * @file plan-usage-model.ts
 * @description P1845: how close a person is to a monthly allowance, and what the notices say. Pure.
 * No text states a number: the enforced limits are still double the pricing page's (P1822, until P1823).
 */
import type { MyPlan } from '@/app/data/plan-service';

export type UsageKind = 'transcription' | 'mirror';

/** The one early warning appears once this share of the allowance is used. */
export const WARN_SHARE = 0.8;

const COPY: Record<UsageKind, { near: string; used: string }> = {
  transcription: { near: "You've used most of this month's transcription time.", used: "This month's transcription time is used up." },
  mirror: { near: "You've used most of this month's Mirror messages.", used: "You've used this month's Mirror messages." },
};
export const HOST_LIMIT_COPY = "The host's transcription time for this month is used up.";

export function usageLevel(plan: MyPlan, kind: UsageKind): 'ok' | 'near' | 'used_up' {
  const [used, limit] = kind === 'mirror'
    ? [plan.mirror_used, plan.mirror_limit]
    : [plan.transcription_minutes_used, plan.transcription_minutes_limit];
  if (used >= limit) return 'used_up';
  return used >= limit * WARN_SHARE ? 'near' : 'ok';
}

/** The month the server counts in (UTC), as `2026-12`. */
export function usageMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** The counts restart on the 1st of the next UTC month. */
function resetLine(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return `Your allowance starts again on ${next.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}.`;
}

export function warningMessage(kind: UsageKind, now: Date): string {
  return `${COPY[kind].near} ${resetLine(now)}`;
}

/**
 * What the notice says once the server refused. `plan` null = still loading or unreadable: nobody is offered Premium
 * on a guess. Transcription is charged to the host, so a refusal while one's own allowance remains is the host's.
 */
export function limitNotice(kind: UsageKind, plan: MyPlan | null, now: Date): { message: string; offerUpgrade: boolean } {
  const { used } = COPY[kind];
  if (!plan) return { message: used, offerUpgrade: false };
  if (kind === 'transcription' && usageLevel(plan, kind) !== 'used_up') return { message: HOST_LIMIT_COPY, offerUpgrade: false };
  if (plan.plan === 'premium') return { message: `${used} ${resetLine(now)}`, offerUpgrade: false };
  return { message: used, offerUpgrade: true };
}

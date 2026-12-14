/**
 * @file call-plan-banner-model.ts
 * @description P1822 D6: what the in-call plan banner says. The server's plan state and the clock in, lines out; the store-app check is the only thing it reads itself.
 * Plain wording, never "kicked out" or "because you didn't pay"; each line says what ends, when, and (for the host)
 * offers the one Upgrade action.
 */
import type { CallPlanState } from '@/app/data/plan-service';
import { isStoreApp } from '@/lib/store-app';

/** How often the plan state is read while in a call. */
export const CALL_PLAN_POLL_MS = 15_000;
/** The free call-length notice appears this long before the call ends. */
export const CALL_END_NOTICE_MS = 10 * 60_000;

export interface PlanBannerLine {
  key: string;
  /** What ends and when. */
  message: string;
  /** The reason or the way out, shown smaller under it (P1845). */
  detail?: string;
  /** The host's lines carry the Upgrade button; the graced person's line does not. */
  showUpgrade: boolean;
}

/** m:ss, never below 0:00. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** P1840: in the Android store app the host's line says what ends and when, and never mentions upgrading (P1738 D7). */
export function planBannerLines(
  state: CallPlanState,
  userId: string | null,
  nowMs: number,
  storeApp: boolean = isStoreApp(),
): PlanBannerLine[] {
  if (!state.host_limited) return [];
  const lines: PlanBannerLine[] = [];
  // First, because it is about everyone, and a long list scrolls on a short phone.
  if (state.is_host && state.ends_at) {
    const left = Date.parse(state.ends_at) - nowMs;
    if (Number.isFinite(left) && left > 0 && left <= CALL_END_NOTICE_MS) {
      lines.push({
        key: 'call-end',
        message: `This call ends in ${formatCountdown(left)}.`,
        detail: 'Free calls end after 90\u00a0minutes.',
        showUpgrade: true,
      });
    }
  }
  for (const g of state.grace ?? []) {
    const left = Date.parse(g.until) - nowMs;
    if (!Number.isFinite(left) || left <= 0) continue;
    if (state.is_host) {
      lines.push({
        key: `grace-${g.user_id}`,
        message: `The call will end for ${g.name} in ${formatCountdown(left)}.`,
        showUpgrade: true,
      });
    } else if (g.user_id === userId) {
      lines.push({
        key: `grace-${g.user_id}`,
        message: `Your time in this call ends in ${formatCountdown(left)}.`,
        detail: "The host's free plan allows one-on-one calls.",
        showUpgrade: false,
      });
    }
  }
  // Said once, under the last person, however many are counting down.
  const lastPerson = lines[lines.length - 1];
  if (state.is_host && lastPerson?.key.startsWith('grace-') && !storeApp) lastPerson.detail = 'To keep them in group calls, upgrade to Premium.';
  return lines;
}

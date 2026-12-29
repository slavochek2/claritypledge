/**
 * @file call-plan-banner-model.ts
 * @description P1822 D6: what the in-call plan banner says. The server's plan state and the clock in, lines out; the store-app check is the only thing it reads itself.
 * Plain wording, never "kicked out" or "because you didn't pay"; each line says what ends, when, and (for the host)
 * offers the one Upgrade action.
 */
import { t } from '@lingui/core/macro';
import type { CallPlanState } from '@/app/data/plan-service';
import { isStoreApp } from '@/lib/store-app';

/** How often the plan state is read while in a call. */
export const CALL_PLAN_POLL_MS = 15_000;
/** A Free host reads that the call ends this long before it does: time to upgrade, which keeps it going. */
export const CALL_END_NOTICE_MS = 10 * 60_000;
/** P1892 (founder, 2026-12-24): everyone else, in any call: a guest, a Premium host's 3 hours, an event's end. */
export const CALL_END_ALL_MS = 5 * 60_000;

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

/** P1840: in the Android store app the host's line says what ends and when, and never mentions upgrading (P1738 D7); CallPlanLines adds the one approved line under it (P1899). */
export function planBannerLines(
  state: CallPlanState,
  userId: string | null,
  nowMs: number,
  storeApp: boolean = isStoreApp(),
): PlanBannerLine[] {
  const lines: PlanBannerLine[] = [];
  // First, because it is about everyone, and a long list scrolls on a short phone.
  if (state.ends_at) {
    const freeHost = state.is_host === true && state.host_limited === true;
    const left = Date.parse(state.ends_at) - nowMs;
    if (Number.isFinite(left) && left > 0 && left <= (freeHost ? CALL_END_NOTICE_MS : CALL_END_ALL_MS)) {
      const message = t`This call ends in ${formatCountdown(left)}.`;
      lines.push(freeHost
        ? { key: 'call-end', message, detail: t`Free calls end after 45\u00a0minutes.`, showUpgrade: true }
        : { key: 'call-end', message, showUpgrade: false });
    }
  }
  if (!state.host_limited) return lines;
  for (const g of state.grace ?? []) {
    const left = Date.parse(g.until) - nowMs;
    if (!Number.isFinite(left) || left <= 0) continue;
    if (state.is_host) {
      lines.push({
        key: `grace-${g.user_id}`,
        message: t`The call will end for ${g.name} in ${formatCountdown(left)}.`,
        showUpgrade: true,
      });
    } else if (g.user_id === userId) {
      lines.push({
        key: `grace-${g.user_id}`,
        message: t`Your time in this call ends in ${formatCountdown(left)}.`,
        detail: t`The host's free plan allows one-on-one calls.`,
        showUpgrade: false,
      });
    }
  }
  // Said once, under the last person, however many are counting down.
  const lastPerson = lines[lines.length - 1];
  if (state.is_host && lastPerson?.key.startsWith('grace-') && !storeApp) lastPerson.detail = t`To keep them in group calls, upgrade to Premium.`;
  return lines;
}

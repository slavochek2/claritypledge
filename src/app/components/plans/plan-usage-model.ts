/**
 * @file plan-usage-model.ts
 * @description P1845, P1892: how close a person is to a monthly allowance, and what the notices and the Usage page say. Pure.
 * The numbers come from the server's answer; none is written here.
 */
import { uiLocale } from '@/i18n/format';
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { Billing, MyPlan } from '@/app/data/plan-service';

/** The one early Mirror warning appears once this share of the allowance is used. */
export const WARN_SHARE = 0.8;

export const USAGE_PATH = '/settings/usage';
export let USAGE_LINK = follow(() => t`See usage`, (words) => { USAGE_LINK = words; }); // [FOUNDER DECISION: label] draft

let MIRROR_NEAR = follow(() => t`You've used most of this month's Mirror messages.`, (words) => { MIRROR_NEAR = words; });
let MIRROR_USED = follow(() => t`You've used this month's Mirror messages.`, (words) => { MIRROR_USED = words; });

export function mirrorLevel(plan: MyPlan): 'ok' | 'near' | 'used_up' {
  if (plan.mirror_unlimited) return 'ok';
  if (plan.mirror_used >= plan.mirror_limit) return 'used_up';
  return plan.mirror_used >= plan.mirror_limit * WARN_SHARE ? 'near' : 'ok';
}

/** How much of a limit is used, in whole percent: 100 only once it is used up. */
export function usedPercent(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.floor((used * 100) / limit)) : 100;
}

/** The menu's "96% · resets Jan 1": the limit closest to its end. Null when none applies to this account. */
export function usageSummary(plan: MyPlan, now: Date): string | null {
  const used = [
    ...(plan.meeting_unlimited ? [] : [usedPercent(plan.meeting_minutes_used, plan.meeting_minutes_limit)]),
    ...(plan.mirror_unlimited ? [] : [usedPercent(plan.mirror_used, plan.mirror_limit)]),
  ];
  if (!used.length) return null;
  const percent = Math.max(...used);
  const day = renewsOn(plan, now, 'short');
  return t`${percent}% · resets ${day}`;
}

/** The month the server counts in (UTC), as `2026-12`. */
export function usageMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** "January 1": the counts restart on the 1st of the next UTC month. */
export function renewalDay(now: Date, month: 'long' | 'short' = 'long'): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toLocaleDateString(uiLocale(), { month, day: 'numeric', timeZone: 'UTC' });
}

/** The day the server says this person's counts restart; the device's own reckoning only while that is not known. */
export function renewsOn(plan: Pick<MyPlan, 'renews_at'> | null, now: Date, month: 'long' | 'short' = 'long'): string {
  const at = plan?.renews_at ? new Date(plan.renews_at) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString(uiLocale(), { month, day: 'numeric', timeZone: 'UTC' }) : renewalDay(now, month);
}

/** "March 24, 2027": a day in the subscription, as Stripe counts it (UTC). */
export function billingDay(billing: Billing): string {
  return new Date(billing.until).toLocaleDateString(uiLocale(), { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** When the subscription renews or ends. No price: the Usage page is also shown in the store app. [FOUNDER DECISION: copy] draft */
export function billingLine(billing: Billing): string {
  const day = billingDay(billing);
  if (billing.guided) {
    if (!billing.continues) return t`Premium is included until ${day}. It then ends.`;
    return billing.period === 'yearly'
      ? t`Premium is included until ${day}, then renews yearly`
      : t`Premium is included until ${day}, then renews monthly`;
  }
  return billing.continues ? t`Renews ${day}` : t`Ends ${day}`;
}

const resetLine = (now: Date) => t`Your allowance starts again on ${renewalDay(now)}.`;

export function warningMessage(now: Date): string {
  return `${MIRROR_NEAR} ${resetLine(now)}`;
}

/** Premium changes something for this person: they are on Free, and a limit it raises applies to them. */
export function upgradeHelps(plan: MyPlan | null, limit: 'meeting' | 'mirror'): boolean {
  return plan?.plan === 'free' && !(limit === 'meeting' ? plan.meeting_unlimited : plan.mirror_unlimited);
}

/** What the Mirror says once the server refused. `plan` null = still loading or unreadable: nobody is offered Premium on a guess. */
export function limitNotice(plan: MyPlan | null, now: Date): { message: string; offerUpgrade: boolean } {
  if (plan?.plan === 'premium') return { message: `${MIRROR_USED} ${resetLine(now)}`, offerUpgrade: false };
  return { message: MIRROR_USED, offerUpgrade: upgradeHelps(plan, 'mirror') };
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** "45 minutes", "5 hours", "1 hour 20 minutes". */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.floor(minutes % 60);
  if (h === 0) return count(m, 'minute');
  return m === 0 ? count(h, 'hour') : `${count(h, 'hour')} ${count(m, 'minute')}`;
}

/** P1892: a host refused a new meeting. Without the plan's answer it names no number. */
export function hoursUsedMessage(plan: MyPlan | null, now: Date): string {
  const what = plan?.meeting_minutes_limit ? t`${hoursText(plan.meeting_minutes_limit)} of meetings` : t`meeting hours`;
  return t`You've used this month's ${what}. They renew on ${renewsOn(plan, now)}.`;
}

/** P1892: a host who joined a call that can outlast the hours left. `minutes` as the call pass gave it. */
export function hoursLeftMessage(minutes: number): string {
  if (minutes <= 0) return t`This month's meeting hours are used up. You can still finish this call.`; // [FOUNDER DECISION: copy] draft
  const left = minutes >= 120 ? count(Math.floor(minutes / 60), 'hour') : count(minutes, 'minute');
  return t`About ${left} left this month. You can finish this call even if it runs longer.`;
}

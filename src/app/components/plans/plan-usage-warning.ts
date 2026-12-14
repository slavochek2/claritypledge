/**
 * @file plan-usage-warning.ts
 * @description P1845: the one early warning per allowance and month. `checkPlanUsage` runs after a use was accepted
 * (a transcription slice, a Mirror reply), reads `my_plan()` at most once per gap, and raises the warning once. A failed
 * read changes nothing: the next use checks again. Once warned, the rest of that month makes no reads.
 */
import { useSyncExternalStore } from 'react';
import * as Sentry from '@sentry/react';
import { fetchMyPlan, type MyPlan } from '@/app/data/plan-service';
import { usageLevel, usageMonth, type UsageKind } from './plan-usage-model';

export interface UsageWarning {
  kind: UsageKind;
  userId: string;
  plan: MyPlan['plan'];
}

const CHECK_GAP_MS: Record<UsageKind, number> = { transcription: 5 * 60_000, mirror: 60_000 };

let warnings: UsageWarning[] = [];
const lastCheck = new Map<string, number>();
/** Warned in this page: holds the "once" when the browser blocks localStorage. */
const warnedHere = new Set<string>();
let reported = false;
const listeners = new Set<() => void>();

function set(next: UsageWarning[]): void {
  warnings = next;
  listeners.forEach((l) => l());
}

const storageKey = (kind: UsageKind, userId: string) => `cp_plan_warned_${kind}_${userId}`;

function alreadyWarned(kind: UsageKind, userId: string, month: string): boolean {
  if (warnedHere.has(`${kind}:${userId}:${month}`)) return true;
  try {
    return localStorage.getItem(storageKey(kind, userId)) === month;
  } catch {
    return false;
  }
}

function rememberWarned(kind: UsageKind, userId: string, month: string): void {
  warnedHere.add(`${kind}:${userId}:${month}`);
  try {
    localStorage.setItem(storageKey(kind, userId), month);
  } catch {
    /* storage blocked: warnedHere still holds it for this page */
  }
}

export async function checkPlanUsage(kind: UsageKind, userId: string | null | undefined): Promise<void> {
  // Metered rule 3: a hidden tab makes no requests.
  if (!userId || document.visibilityState === 'hidden') return;
  const now = Date.now();
  const gapKey = `${kind}:${userId}`;
  if (now - (lastCheck.get(gapKey) ?? -Infinity) < CHECK_GAP_MS[kind]) return;
  if (alreadyWarned(kind, userId, usageMonth(new Date(now)))) return;
  lastCheck.set(gapKey, now);
  try {
    const plan = await fetchMyPlan();
    if (!plan?.enforced || usageLevel(plan, kind) !== 'near') return;
    const month = usageMonth(new Date());
    if (alreadyWarned(kind, userId, month)) return; // another tab warned while this read was out
    rememberWarned(kind, userId, month);
    set([...warnings, { kind, userId, plan: plan.plan }]);
  } catch (error) {
    if (reported) return;
    reported = true;
    Sentry.captureException(error, { level: 'warning', tags: { feature: 'p1845-plan-usage' } });
  }
}

export function dismissUsageWarning(warning: UsageWarning): void {
  set(warnings.filter((w) => w !== warning));
}

/** The limit itself was reached: the early warning would now be false. */
export function withdrawUsageWarning(kind: UsageKind): void {
  if (warnings.some((w) => w.kind === kind)) set(warnings.filter((w) => w.kind !== kind));
}

export function useUsageWarnings(): UsageWarning[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => warnings,
    () => warnings,
  );
}

export function __resetUsageWarningsForTests(): void {
  lastCheck.clear();
  warnedHere.clear();
  reported = false;
  set([]);
}

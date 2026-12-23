/**
 * @file plan-usage-warning.ts
 * @description P1845: the one early Mirror warning a month (P1892 removed transcription's). `checkPlanUsage` runs after a
 * Mirror reply, reads `my_plan()` at most once per gap, and raises the warning once. A failed
 * read changes nothing: the next use checks again. Once warned, the rest of that month makes no reads.
 */
import { useSyncExternalStore } from 'react';
import * as Sentry from '@sentry/react';
import { fetchMyPlan, type MyPlan } from '@/app/data/plan-service';
import { mirrorLevel, usageMonth } from './plan-usage-model';

export interface UsageWarning {
  userId: string;
  plan: MyPlan['plan'];
}

const CHECK_GAP_MS = 60_000;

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

const storageKey = (userId: string) => `cp_plan_warned_mirror_${userId}`;

function alreadyWarned(userId: string, month: string): boolean {
  if (warnedHere.has(`${userId}:${month}`)) return true;
  try {
    return localStorage.getItem(storageKey(userId)) === month;
  } catch {
    return false;
  }
}

function rememberWarned(userId: string, month: string): void {
  warnedHere.add(`${userId}:${month}`);
  try {
    localStorage.setItem(storageKey(userId), month);
  } catch {
    /* storage blocked: warnedHere still holds it for this page */
  }
}

export async function checkPlanUsage(userId: string | null | undefined): Promise<void> {
  // Metered rule 3: a hidden tab makes no requests.
  if (!userId || document.visibilityState === 'hidden') return;
  const now = Date.now();
  if (now - (lastCheck.get(userId) ?? -Infinity) < CHECK_GAP_MS) return;
  if (alreadyWarned(userId, usageMonth(new Date(now)))) return;
  lastCheck.set(userId, now);
  try {
    const plan = await fetchMyPlan();
    if (!plan?.enforced || mirrorLevel(plan) !== 'near') return;
    const month = usageMonth(new Date());
    if (alreadyWarned(userId, month)) return; // another tab warned while this read was out
    rememberWarned(userId, month);
    set([...warnings, { userId, plan: plan.plan }]);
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
export function withdrawUsageWarning(): void {
  if (warnings.length) set([]);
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

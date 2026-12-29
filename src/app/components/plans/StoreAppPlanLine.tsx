/**
 * @file StoreAppPlanLine.tsx
 * @description P1899: what the Android store app shows where a browser offers an upgrade. Plain text, nothing to tap
 * (P1738 D7). The caller decides whether this person would be offered one; in a browser this draws nothing.
 * `announce`: read out when it appears, for a notice whose own spoken part does not hold this line.
 */
import { isStoreApp } from '@/lib/store-app';
import { STORE_APP_PLAN_LINE } from '../../../../supabase/functions/_shared/store-app-plan-line.ts';

export function StoreAppPlanLine({ className, announce = false }: { className?: string; announce?: boolean }) {
  // i18n-ignore: the wording agreed for the store app stays English (P1945)
  return isStoreApp() ? <p role={announce ? 'status' : undefined} className={className} data-testid="store-app-plan-line">{STORE_APP_PLAN_LINE}</p> : null;
}

/**
 * @file StoreAppPlanLine.tsx
 * @description P1899: what the Android store app shows where a browser offers an upgrade. Plain text, nothing to tap
 * (P1738 D7). The caller decides whether this person would be offered one; in a browser this draws nothing.
 */
import { isStoreApp } from '@/lib/store-app';
import { STORE_APP_PLAN_LINE } from '../../../../supabase/functions/_shared/store-app-plan-line.ts';

export function StoreAppPlanLine({ className }: { className?: string }) {
  return isStoreApp() ? <p className={className} data-testid="store-app-plan-line">{STORE_APP_PLAN_LINE}</p> : null;
}

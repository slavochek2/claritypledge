/**
 * @file use-my-plan.ts
 * @description The signed-in person's plan and usage, read once per mount and again when `attempt` changes (P1841, shared since P1845). `null` means
 * "not known": signed out, still loading, or the read failed. Callers never treat null as a plan.
 */
import { useEffect, useState } from 'react';
import * as Sentry from '@sentry/react';
import { fetchMyPlan, type MyPlan } from '@/app/data/plan-service';

export function useMyPlan(userId: string | undefined, attempt = 0): MyPlan | null {
  // The answer is stored with the account it belongs to, so switching account never shows the previous one's plan.
  const [known, setKnown] = useState<{ userId: string; plan: MyPlan | null } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchMyPlan()
      .then((plan) => {
        if (active) setKnown({ userId, plan });
      })
      .catch((error: unknown) => {
        if (active) setKnown({ userId, plan: null });
        Sentry.captureException(error, { level: 'warning', tags: { feature: 'plan-read' } });
      });
    return () => {
      active = false;
    };
  }, [userId, attempt]);

  return userId && known?.userId === userId ? known.plan : null;
}

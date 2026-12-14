/**
 * @file use-current-plan.ts
 * @description P1841: which plan the signed-in person has, for the pricing cards. `null` means "not known": signed out,
 * still loading, or the read failed. Callers must treat null as "may still buy", never as Premium.
 */
import { useEffect, useState } from "react";
import * as Sentry from "@sentry/react";
import { fetchMyPlan, type MyPlan } from "@/app/data/plan-service";

export type CurrentPlan = MyPlan["plan"] | null;

export function useCurrentPlan(userId: string | undefined): CurrentPlan {
  // The answer is stored with the account it belongs to, so switching account never shows the previous one's plan.
  const [known, setKnown] = useState<{ userId: string; plan: CurrentPlan } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchMyPlan()
      .then((result) => {
        if (active) setKnown({ userId, plan: result?.plan ?? null });
      })
      .catch((error: unknown) => {
        if (active) setKnown({ userId, plan: null });
        Sentry.captureException(error, { level: "warning", tags: { feature: "p1841-pricing" } });
      });
    return () => {
      active = false;
    };
  }, [userId]);

  return userId && known?.userId === userId ? known.plan : null;
}

/**
 * @file use-current-plan.ts
 * @description P1841: which plan the signed-in person has, for the pricing cards. `null` means "not known": signed out,
 * still loading, or the read failed. Callers must treat null as "may still buy", never as Premium.
 * P1894: right after paying, the plan arrives a moment later (Stripe tells our server), so it is read again until it does.
 */
import { useEffect, useState } from "react";
import * as Sentry from "@sentry/react";
import { fetchBilling, type Billing, type MyPlan } from "@/app/data/plan-service";
import { useMyPlan } from "@/app/components/plans/use-my-plan";

export type CurrentPlan = MyPlan["plan"] | null;

const RETRY_MS = 2_000;
const MAX_RETRIES = 15;

export interface PlanOnPage {
  plan: CurrentPlan;
  /** The subscription behind Premium; `billing.guided` while the three months of Guided start run. */
  billing: Billing | null;
  /** Just paid and not confirmed yet: nothing may be bought a second time. "late" once the page has stopped asking. */
  settingUp: false | "waiting" | "late";
}

export function useCurrentPlan(userId: string | undefined, justPaid: boolean): PlanOnPage {
  const [attempt, setAttempt] = useState(0);
  const plan = useMyPlan(userId, attempt)?.plan ?? null;
  const asking = !!userId && justPaid && plan !== "premium" && attempt < MAX_RETRIES;
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
    return () => clearTimeout(timer);
  }, [asking, attempt]);

  // Stored with its account, so switching account never shows the previous one's.
  const [known, setKnown] = useState<{ userId: string; billing: Billing | null } | null>(null);
  useEffect(() => {
    if (!userId || plan !== "premium") return;
    let active = true;
    fetchBilling(userId)
      .then((billing) => { if (active) setKnown({ userId, billing }); })
      .catch((error: unknown) => {
        if (active) setKnown({ userId, billing: null });
        Sentry.captureException(error, { level: "warning", tags: { feature: "plan-read" } });
      });
    return () => { active = false; };
  }, [userId, plan]);
  // Premium is not shown before it is known whether it belongs to Guided start: the wrong card would say "Your plan".
  const answer = plan === "premium" && known?.userId === userId ? known : null;
  const confirmed = plan !== "premium" || answer !== null;
  const unconfirmedPayment = !!userId && justPaid && (plan !== "premium" || !confirmed);
  return {
    plan: confirmed ? plan : null,
    billing: answer?.billing ?? null,
    settingUp: unconfirmedPayment && (attempt < MAX_RETRIES ? "waiting" : "late"),
  };
}

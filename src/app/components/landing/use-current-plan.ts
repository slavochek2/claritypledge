/**
 * @file use-current-plan.ts
 * @description P1841: which plan the signed-in person has, for the pricing cards. `null` means "not known": signed out,
 * still loading, or the read failed. Callers must treat null as "may still buy", never as Premium.
 */
import type { MyPlan } from "@/app/data/plan-service";
import { useMyPlan } from "@/app/components/plans/use-my-plan";

export type CurrentPlan = MyPlan["plan"] | null;

export function useCurrentPlan(userId: string | undefined): CurrentPlan {
  return useMyPlan(userId)?.plan ?? null;
}

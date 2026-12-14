/**
 * @file PlanLimitPrompt.tsx
 * @description P1845: the line shown once an allowance is used up. Reads the person's plan first, so Premium is never
 * offered to a Premium member, nor to a guest whose host ran out. While the plan is unknown it says the limit only.
 */
import { useAuth } from '@/auth';
import { limitNotice, type UsageKind } from './plan-usage-model';
import { UpgradePrompt } from './upgrade-prompt';
import { useMyPlan } from './use-my-plan';

export function PlanLimitPrompt({ kind, align, className }: { kind: UsageKind; align?: 'center' | 'start'; className?: string }) {
  const { user } = useAuth();
  const { message, offerUpgrade } = limitNotice(kind, useMyPlan(user?.id), new Date());
  return <UpgradePrompt testId={`${kind}-plan-limit`} align={align} className={className} message={message} showButton={offerUpgrade} />;
}

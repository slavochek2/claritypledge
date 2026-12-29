/**
 * @file PlanLimitPrompt.tsx
 * @description P1845: the line shown once the Mirror's allowance is used up. Reads the person's plan first, so Premium is never
 * offered to a Premium member. While the plan is unknown it says the limit only.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect } from 'react';
import { useAuth } from '@/auth';
import { limitNotice } from './plan-usage-model';
import { withdrawUsageWarning } from './plan-usage-warning';
import { UpgradePrompt } from './upgrade-prompt';
import { useMyPlan } from './use-my-plan';

export function PlanLimitPrompt({ align, className }: {
  align?: 'center' | 'start'; className?: string;
}) {
  useLanguage();
  const { user } = useAuth();
  // "Used most of" is no longer true, and one notice is enough.
  useEffect(() => withdrawUsageWarning(), []);
  const { message, offerUpgrade } = limitNotice(useMyPlan(user?.id), new Date());
  return <UpgradePrompt testId="mirror-plan-limit" align={align} className={className} message={message} showButton={offerUpgrade} />;
}

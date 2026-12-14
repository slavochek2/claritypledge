/**
 * @file PlanUsageWarning.tsx
 * @description P1845: the early warning, mounted once for the whole app. Under the recording bar, so it covers neither
 * Stop and Pause, nor the call controls, nor where the Mirror's new reply appears. Its Upgrade is the blue-bordered style: nothing has stopped yet.
 */
import { useAuth } from '@/auth';
import { isStoreApp } from '@/lib/store-app';
import { PlanNoticeCard } from './PlanNoticeCard';
import { warningMessage } from './plan-usage-model';
import { dismissUsageWarning, useUsageWarnings, type UsageWarning } from './plan-usage-warning';
import { UpgradePrompt } from './upgrade-prompt';

/** The signed-in person is looked up only once there is something to say. */
export function PlanUsageWarning() {
  const warnings = useUsageWarnings();
  return warnings.length > 0 ? <WarningCard warnings={warnings} /> : null;
}

function WarningCard({ warnings }: { warnings: UsageWarning[] }) {
  const { user } = useAuth();
  const warning = warnings.find((w) => w.userId === user?.id);
  if (!warning) return null;
  const offer = warning.plan === 'free' && !isStoreApp();
  const dismiss = () => dismissUsageWarning(warning);
  return (
    <PlanNoticeCard testId="plan-usage-warning" place="top" dismissLabel={offer ? 'Not now' : 'OK'} onDismiss={dismiss}>
      <UpgradePrompt testId={`${warning.kind}-plan-near`} message={warningMessage(warning.kind, new Date())} showButton={offer} buttonVariant="outline" onUpgrade={dismiss} />
    </PlanNoticeCard>
  );
}

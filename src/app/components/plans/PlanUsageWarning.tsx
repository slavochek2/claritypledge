/**
 * @file PlanUsageWarning.tsx
 * @description P1845: the early warning, mounted once for the whole app. At the top of the screen, so it covers neither
 * the Mirror's new reply nor the call controls. Its Upgrade is the blue-bordered style: nothing has stopped yet.
 */
import { Button } from '@/components/ui/button';
import { useAuth } from '@/auth';
import { isStoreApp } from '@/lib/store-app';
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
    <div
      data-testid="plan-usage-warning"
      className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.5rem)] z-[60] mx-auto flex max-w-md flex-col items-center gap-1 rounded-lg border bg-card p-3 shadow-lg"
    >
      <UpgradePrompt testId={`${warning.kind}-plan-near`} message={warningMessage(warning.kind, new Date())} showButton={offer} buttonVariant="outline" onUpgrade={dismiss} />
      <Button variant="ghost" className="min-h-10 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={dismiss}>
        {offer ? 'Not now' : 'OK'}
      </Button>
    </div>
  );
}

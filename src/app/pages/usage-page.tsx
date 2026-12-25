/**
 * @file usage-page.tsx
 * @description P1892: this person's plan and what they used of it this month: hours of meetings they hosted, and Mirror
 * messages, and when a paid plan renews. Opened from the account menu and from the notices about hours. One read per visit; the server decides every number.
 */
import { useCallback, useEffect, useId, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import * as Sentry from '@sentry/react';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { isStoreApp } from '@/lib/store-app';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { PageFrame, PageHeader } from '@/app/components/layout/page-header';
import { StoreAppPlanLine } from '@/app/components/plans/StoreAppPlanLine';
import { billingLine, hoursText, renewsOn, upgradeHelps, usedPercent } from '@/app/components/plans/plan-usage-model';
import { UPGRADE_LABEL, upgradeHref } from '@/app/components/plans/upgrade-prompt-model';
import { fetchBilling, fetchMyPlan, type Billing, type MyPlan } from '@/app/data/plan-service';

// [FOUNDER DECISION: copy] drafts. The label says whose meetings count, so the line under it adds only what it does not say.
const NO_LIMIT = 'No monthly limit';
const MEETINGS_NOTE = 'Transcription included';

function UsageRow({ testId, label, used, limit, text, unlimited, note }: {
  testId: string; label: string; used: number; limit: number; text: (n: number) => string; unlimited: boolean; note?: string;
}) {
  const id = useId();
  const share = usedPercent(used, limit);
  const words = unlimited ? `${text(used)} used` : `${text(used)} of ${text(limit)} used`;
  return (
    <section data-testid={testId} className="space-y-2">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
        <h2 id={id} className="text-sm font-semibold">{label}</h2>
        <p className="text-sm text-muted-foreground">{words}</p>
      </div>
      {unlimited ? <p className="text-sm">{NO_LIMIT}</p> : (
        <div role="progressbar" aria-labelledby={id} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-valuetext={words} className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-blue-600" style={{ width: `${share}%` }} />
        </div>
      )}
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </section>
  );
}

const reportRead = (error: unknown) => {
  Sentry.captureException(error, { level: 'warning', tags: { feature: 'plan-read' } });
  return null;
};

function Usage({ plan, billing }: { plan: MyPlan; billing: Billing | null }) {
  const name = billing?.guided ? 'Guided start' : `${plan.plan === 'premium' ? 'Premium' : 'Free'} plan`;
  const helps = upgradeHelps(plan, 'meeting') || upgradeHelps(plan, 'mirror');
  return (
    <div className="space-y-8" data-testid="usage">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
        <div className="space-y-1">
          <p className="text-lg font-semibold" data-testid="usage-plan">{name}</p>
          {billing && <p className="text-sm text-muted-foreground" data-testid="usage-billing">{billingLine(billing)}</p>}
        </div>
        {helps && !isStoreApp() && <Button asChild className="min-h-10"><Link to={upgradeHref()} data-testid="usage-upgrade">{UPGRADE_LABEL}</Link></Button>}
        {helps && <StoreAppPlanLine className="w-full text-pretty text-sm text-muted-foreground" />}
      </div>
      <UsageRow testId="usage-meetings" label="Meetings you host" used={plan.meeting_minutes_used} limit={plan.meeting_minutes_limit} text={hoursText} unlimited={plan.meeting_unlimited} note={MEETINGS_NOTE} />
      <UsageRow testId="usage-mirror" label="Mirror messages" used={plan.mirror_used} limit={plan.mirror_limit} text={(n) => n.toLocaleString('en-US')} unlimited={plan.mirror_unlimited} />
    </div>
  );
}

export function UsagePage() {
  const { session, isLoading } = useAuth();
  const userId = session?.user.id; // not the profile's: its read can fail, and this page does not need it
  const [read, setRead] = useState<{ userId: string; plan: MyPlan | null; billing: Billing | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setRead(null); setAttempt((n) => n + 1); }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      const plan = await fetchMyPlan().catch(reportRead);
      const billing = plan?.plan === 'premium' ? await fetchBilling(userId).catch(reportRead) : null;
      if (active) setRead({ userId, plan, billing });
    })();
    return () => { active = false; };
  }, [userId, attempt]);

  if (isLoading) return <ClarityPageLoader />;
  if (!session) return <Navigate to={`/login?redirect=${encodeURIComponent('/settings/usage')}`} replace />;
  // The answer is kept with its account, so a switch never shows the previous one's usage.
  const known = read && read.userId === userId ? read : null;
  return (
    <PageFrame size="reading">
      <FocusHeader fallback="/settings" parentName="Settings" />
      <PageHeader title="Usage" description={known?.plan && <span data-testid="usage-renews">Monthly limits reset {renewsOn(known.plan, new Date())}</span>} />
      {!known && (
        <div role="status" aria-label="Loading your usage" className="space-y-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-28 w-full" />
        </div>
      )}
      {known && !known.plan && (
        <div role="alert" className="space-y-3 text-sm">
          <p>Couldn&apos;t load your usage.</p>
          <Button className="min-h-10" onClick={retry}>Try again</Button>
        </div>
      )}
      {known?.plan && <Usage plan={known.plan} billing={known.billing} />}
    </PageFrame>
  );
}

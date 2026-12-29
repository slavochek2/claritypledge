/**
 * @file CallPlanLines.tsx
 * @description P1845: the in-call plan notice as drawn. One panel: what ends and when in bold, the reason under it, and
 * for the host one Upgrade button (beside the text on desktop, under it on a phone). The Android app has no button: the approved line is under the text at every width (P1899).
 * Blue-bordered (P1857, D19): the filled button is the call's own next step.
 */
import { useLanguage } from '@/i18n/use-language';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { isStoreApp } from '@/lib/store-app';
import { StoreAppPlanLine } from '@/app/components/plans/StoreAppPlanLine';
import { UPGRADE_LABEL, upgradeHref } from '@/app/components/plans/upgrade-prompt-model';
import type { PlanBannerLine } from './call-plan-banner-model';
import { DARK_OUTLINE } from './room/room-style';

/** "This call ends in 3:49.": the sentence is announced when it appears; the clock in it is a timer, not read out every second. */
function Message({ text }: { text: string }) {
  const [, before, clock] = /^(.* )(\d+:\d{2})\.$/.exec(text) ?? [];
  return clock ? <>{before}<span role="timer" aria-live="off">{clock}</span>.</> : <>{text}</>;
}

export function CallPlanLines({ lines }: { lines: PlanBannerLine[] }) {
  useLanguage();
  const helps = lines.some((l) => l.showUpgrade);
  const offer = helps && !isStoreApp();
  return (
    <div className="px-3">
      <div
        data-testid="call-plan-banner"
        className={cn('mx-auto flex w-full max-w-xl flex-col gap-3 rounded-lg bg-neutral-800 p-3 text-left text-white sm:px-4', !(helps && isStoreApp()) && 'sm:flex-row sm:items-center sm:justify-between sm:gap-6')}
      >
        {/* Many extra people on a short phone: the list scrolls, the button stays. */}
        <div className="flex max-h-[40dvh] min-w-0 flex-col gap-2 overflow-y-auto">
          {lines.map((l) => (
            <div key={l.key} role="status" data-testid={`call-plan-${l.key}`}>
              <p className="text-balance break-words text-sm font-semibold tabular-nums"><Message text={l.message} /></p>{' '}
              {l.detail && <p className="text-sm text-neutral-300">{l.detail}</p>}
            </div>
          ))}
        </div>
        {offer && (
          <Button asChild className={cn('min-h-10 w-full shrink-0 sm:w-auto', DARK_OUTLINE)}>
            <Link to={upgradeHref()} data-testid="call-plan-upgrade">{UPGRADE_LABEL}</Link>
          </Button>
        )}
        {helps && <StoreAppPlanLine announce className="text-pretty text-sm text-neutral-300" />}
      </div>
    </div>
  );
}

/**
 * @file upgrade-prompt.tsx
 * @description P1822 D6: a small inline line for a plan limit: what ends, when, and one Upgrade action that goes to
 * /pricing (the period kept). Plain wording only; the caller supplies the message.
 * P1840, P1899: in the Android store app the approved line stands in for the button (P1738 D7: no payment offer inside the app).
 */
import { useLanguage } from '@/i18n/use-language';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { isStoreApp } from '@/lib/store-app';
import { StoreAppPlanLine } from './StoreAppPlanLine';
import { UPGRADE_LABEL, upgradeHref } from './upgrade-prompt-model';

export function UpgradePrompt({
  message,
  period,
  testId = 'upgrade-prompt',
  className = '',
  align = 'center',
  showButton = true,
  buttonVariant = 'default',
  onUpgrade,
}: {
  message: string;
  period?: 'monthly' | 'yearly';
  testId?: string;
  className?: string;
  /** 'start' inside a left-aligned thread (Mirror); 'center' in the floating notices. */
  align?: 'center' | 'start';
  /** False when there is nothing to offer: a Premium member, or a plan not read (P1845). */
  showButton?: boolean;
  /** 'outline' (blue-bordered) for the early warning, where nothing has stopped (P1845). */
  buttonVariant?: 'default' | 'outline';
  /** Runs as the link is followed, so a floating notice does not stay over /pricing. */
  onUpgrade?: () => void;
}) {
  useLanguage();
  return (
    <div
      role="status"
      data-testid={testId}
      className={`flex flex-col gap-2 text-sm ${align === 'start' ? 'items-start text-left' : 'items-center text-center'} text-muted-foreground ${className}`}
    >
      <p className="text-balance">{message}</p>
      {showButton && !isStoreApp() && (
        <Button asChild variant={buttonVariant} className="min-h-10">
          <Link to={upgradeHref(period)} onClick={onUpgrade} data-testid={`${testId}-upgrade`}>{UPGRADE_LABEL}</Link>
        </Button>
      )}
      {showButton && <StoreAppPlanLine className="text-balance" />}
    </div>
  );
}

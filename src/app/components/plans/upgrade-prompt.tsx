/**
 * @file upgrade-prompt.tsx
 * @description P1822 D6: a small inline line for a plan limit: what ends, when, and one Upgrade action that goes to
 * /pricing (the period kept). Plain wording only; the caller supplies the message.
 * P1840: the Android store app shows the message without the button (P1738 D7: no payment offer inside the app).
 */
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { isStoreApp } from '@/lib/store-app';
import { UPGRADE_LABEL, upgradeHref } from './upgrade-prompt-model';

export function UpgradePrompt({
  message,
  period,
  testId = 'upgrade-prompt',
  className = '',
  onDark = false,
  align = 'center',
  showButton = true,
}: {
  message: string;
  period?: 'monthly' | 'yearly';
  testId?: string;
  className?: string;
  /** On the dark call screen the text is white. */
  onDark?: boolean;
  /** 'start' inside a left-aligned thread (Mirror); 'center' on the call screen and in the notice. */
  align?: 'center' | 'start';
  /** Several messages at once share one Upgrade action: only the last carries the button. */
  showButton?: boolean;
}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className={`flex flex-col gap-2 text-sm ${align === 'start' ? 'items-start text-left' : 'items-center text-center'} ${onDark ? 'text-white' : 'text-muted-foreground'} ${className}`}
    >
      <p className="text-balance">{message}</p>
      {showButton && !isStoreApp() && (
        <Button asChild className="min-h-10">
          <Link to={upgradeHref(period)} data-testid={`${testId}-upgrade`}>{UPGRADE_LABEL}</Link>
        </Button>
      )}
    </div>
  );
}

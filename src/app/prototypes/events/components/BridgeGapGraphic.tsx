/**
 * P1819 (founder): the banner of a high-stakes meeting event reuses the /coach hero drawing:
 * two heads, both say yes (ticks), but each has a different shape in mind. Same animation as /coach.
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { AgreedGraphic } from '@/app/components/landing/fable/fable-agreed';
import type { AgreedExample } from '@/app/components/landing/fable/fable-content';

const MEETING_EXAMPLE: AgreedExample = copyOf(() => ({
  when: t`The high-stakes meeting`,
  said: t`Agreed, let's go ahead.`,
  agreed: t`2 of 2 said yes`,
  later: t`Later · what it meant`,
  people: [
    { name: t`One side`, did: t`meant one thing`, outcome: 'diverged', picture: 'even' },
    { name: t`Other side`, did: t`meant another`, outcome: 'diverged', picture: 'weighted' },
  ],
  punchline: t`One yes. Two meanings.`,
}));

export function BridgeGapGraphic({ className = '' }: { className?: string }) {
  useLanguage();
  return (
    <div data-testid="bridge-gap-graphic" className={`mx-auto w-full max-w-sm ${className}`}>
      <AgreedGraphic example={MEETING_EXAMPLE} />
    </div>
  );
}

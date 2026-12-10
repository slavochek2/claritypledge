/**
 * P1819 (founder): the banner of a high-stakes meeting event reuses the /coach hero drawing:
 * two heads, both say yes (ticks), but each has a different shape in mind. Same animation as /coach.
 */
import { AgreedGraphic } from '@/app/components/landing/fable/fable-agreed';
import type { AgreedExample } from '@/app/components/landing/fable/fable-content';

const MEETING_EXAMPLE: AgreedExample = {
  when: 'The high-stakes meeting',
  said: "Agreed, let's go ahead.",
  agreed: '2 of 2 said yes',
  later: 'Later · what it meant',
  people: [
    { name: 'One side', did: 'meant one thing', outcome: 'diverged', picture: 'even' },
    { name: 'Other side', did: 'meant another', outcome: 'diverged', picture: 'weighted' },
  ],
  punchline: 'One yes. Two meanings.',
};

export function BridgeGapGraphic({ className = '' }: { className?: string }) {
  return (
    <div data-testid="bridge-gap-graphic" className={`mx-auto w-full max-w-sm ${className}`}>
      <AgreedGraphic example={MEETING_EXAMPLE} />
    </div>
  );
}

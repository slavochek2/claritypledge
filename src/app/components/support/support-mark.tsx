/** P1555: ClarityPledge Support's mark: square, like every agent, with the dashed "agent" ring. Never a person's photo. */
import { ClarityLogo } from '@/components/ui/clarity-logo';

export function SupportMark() {
  return (
    <span
      aria-hidden="true"
      data-testid="support-mark"
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm bg-blue-50 outline-dashed outline-2 outline-offset-1 outline-blue-300 dark:bg-blue-950"
    >
      <ClarityLogo size="sm" iconOnly />
    </span>
  );
}

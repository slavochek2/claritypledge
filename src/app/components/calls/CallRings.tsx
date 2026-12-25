/**
 * @file CallRings.tsx
 * @description P1918: soft waves around a ringing person's picture. Each grows out from the picture's edge to 1.5 times
 * its size and fades to nothing on the way, one after another, so they never reach the name under it (founder: the first
 * version's still rings crossed the name). Sized from the picture (the parent must be `relative`), drawn behind it (the
 * nearest ancestor with `isolate` keeps them above the screen's ground), they take no room and no presses, and are not
 * drawn on a screen 500 px high or less. With reduced motion one still ring is left (index.css, `.call-ring`).
 */
import { cn } from '@/lib/utils';

const DELAYS = ['0s', '1s', '2s'] as const;

export function CallRings({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" data-testid="call-rings" className={cn('pointer-events-none absolute inset-0 -z-10 [@media(max-height:500px)]:hidden', className)}>
      {DELAYS.map((delay) => (
        <span key={delay} className="call-ring absolute inset-0 rounded-full border-[1.5px] border-blue-300" style={{ animationDelay: delay }} />
      ))}
    </span>
  );
}

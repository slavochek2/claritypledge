/**
 * @file BreakoutJoining.tsx
 * @description P1908: between two rooms the whole call is covered, as nothing in it belongs to the next room yet.
 */
import { ClarityLoader } from '@/components/ui/clarity-loader';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { BREAKOUT_COPY as COPY } from './breakout-copy';

export function BreakoutJoining({ b }: { b: Breakouts }) {
  if (!b.joining) return null;
  return (
    <div role="status" data-testid="breakout-joining" className="absolute inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-black px-6 text-center text-white">
      <p className="break-words text-lg font-medium">{b.joining.name ? COPY.joining(b.joining.name) : COPY.returning}</p>
      <span aria-hidden="true"><ClarityLoader size="sm" /></span>
    </div>
  );
}

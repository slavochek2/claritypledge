/**
 * @file BreakoutJoining.tsx
 * @description P1908: between two rooms the whole call is covered, as nothing in it belongs to the next room yet. A move that
 * takes long says so, so nobody takes it for hung (founder, 2026-12-28); the line is a clock on this page and asks nothing.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useState } from 'react';
import { ClarityLoader } from '@/components/ui/clarity-loader';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { BREAKOUT_COPY as COPY } from './breakout-copy';

const SLOW_MS = 8_000;

function Cover({ name }: { name: string | null }) {
  useLanguage();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div role="status" data-testid="breakout-joining" className="absolute inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-black px-6 text-center text-white">
      <p className="break-words text-lg font-medium">{name ? COPY.joining(name) : COPY.returning}</p>
      {slow && <p data-testid="breakout-slow" className="text-base">{COPY.slow}</p>}
      <span aria-hidden="true"><ClarityLoader size="sm" /></span>
    </div>
  );
}

export function BreakoutJoining({ b }: { b: Breakouts }) {
  return b.joining ? <Cover name={b.joining.name} /> : null;
}

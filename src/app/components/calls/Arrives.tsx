/**
 * @file Arrives.tsx
 * @description P1918 D6: a button that arrives when the call is answered (Chat, and Share on a desktop) fades in over
 * 200 ms, once. `on` is false where it was there before: a call opened again from its strip.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { fadeIn } from './fade-in';

export function Arrives({ on, children }: { on: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(on);
  useLayoutEffect(() => {
    if (first.current) fadeIn(ref.current, 200);
  }, []);
  return <div ref={ref}>{children}</div>;
}

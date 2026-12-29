/**
 * @file use-dark-ground.ts
 * @description P1857 D49, P1955: what lies behind a dark full-screen page (the scrollbar's reserved gutter, a phone's overscroll) is dark too while
 * the page stands, or a white edge shows beside it.
 */
import { useLayoutEffect } from 'react';

/** neutral-900, the call screen's ground. */
const GROUND = '#171717';

export function useDarkGround(on = true): void {
  useLayoutEffect(() => {
    if (!on) return;
    const parts = [document.documentElement, document.body];
    const before = parts.map((el) => el.style.backgroundColor);
    for (const el of parts) el.style.backgroundColor = GROUND;
    return () => parts.forEach((el, i) => { el.style.backgroundColor = before[i] ?? ''; });
  }, [on]);
}

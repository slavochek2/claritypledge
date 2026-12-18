/**
 * @file MeetingStage.tsx
 * @description P1857 D49: the call screen's dark ground for every step of the meeting-link page. It stands in the page's own
 * flow, so the bar of a call that runs on (CallBarFallback) stays above it and covers nothing. The ground behind it (the
 * scrollbar's reserved gutter, a phone's overscroll) is dark too while it stands, or a white edge shows beside it.
 */
import { useLayoutEffect, type ReactNode } from 'react';
import { GROUND, STAGE } from './meeting-dark';

export function MeetingStage({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const parts = [document.documentElement, document.body];
    const before = parts.map((el) => el.style.backgroundColor);
    for (const el of parts) el.style.backgroundColor = GROUND;
    return () => parts.forEach((el, i) => { el.style.backgroundColor = before[i] ?? ''; });
  }, []);
  return (
    <div className={STAGE} data-testid="meeting-link-stage">
      {children}
    </div>
  );
}

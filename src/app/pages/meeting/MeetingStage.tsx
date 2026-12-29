/**
 * @file MeetingStage.tsx
 * @description P1857 D49: the call screen's dark ground for every step of the meeting-link page. It stands in the page's own
 * flow, so the bar of a call that runs on (CallBarFallback) stays above it and covers nothing. The ground behind it is dark too
 * (use-dark-ground.ts).
 */
import type { ReactNode } from 'react';
import { useDarkGround } from '@/lib/use-dark-ground';
import { STAGE } from './meeting-dark';

export function MeetingStage({ children }: { children: ReactNode }) {
  useDarkGround();
  return (
    <div className={`relative ${STAGE}`} data-testid="meeting-link-stage">
      {children}
    </div>
  );
}

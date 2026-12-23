/**
 * @file PlanNoticeCard.tsx
 * @description P1845: the floating card of the Mirror's early warning and (P1892) of a transcription refused for the month's hours. While the call screen is up the card is drawn inside it:
 * that screen is a modal over the whole window, so a card outside it is hidden behind it and out of reach of the keyboard.
 */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { useCallScreenElement } from '@/app/components/calls/call-screen-layer';

export function PlanNoticeCard({ children, dismissLabel, onDismiss, place, testId }: {
  children: ReactNode;
  dismissLabel: string;
  onDismiss: () => void;
  /** 'top' clears the page's top bar and the recording bar under it; 'bottom' clears the bottom controls. In a
   *  call it is always the top: the call's own plan notice and its buttons are at the bottom. */
  place: 'top' | 'bottom';
  testId: string;
}) {
  const callScreen = useCallScreenElement();
  const card = (
    <div
      data-testid={testId}
      className={`fixed inset-x-3 z-[60] mx-auto flex max-w-md flex-col items-center gap-1 rounded-lg border bg-card p-3 shadow-lg ${callScreen || place === 'top' ? 'top-[calc(env(safe-area-inset-top)+8rem)]' : 'bottom-20'}`}
    >
      {children}
      <Button variant="ghost" className="min-h-10 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={onDismiss}>
        {dismissLabel}
      </Button>
    </div>
  );
  return callScreen ? createPortal(card, callScreen) : card;
}

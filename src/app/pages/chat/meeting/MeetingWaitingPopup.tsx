/**
 * @file MeetingWaitingPopup.tsx
 * @description P1825 §3: the host's "{name} wants to join this call" card. Desktop: below the chip, at the right. Phone: full
 * width in the flow above the call controls. Admit and View for one person, View only for several; × closes it.
 */
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { MEETING_COPY, wantsToJoinText } from './meeting-copy';
import type { useWaitingPopup } from './use-waiting-popup';

type PopupState = ReturnType<typeof useWaitingPopup>;

export function MeetingWaitingPopup({ state }: { state: PopupState }) {
  const { popup, close, view, admitFirst, stillWaiting, busy } = state;
  if (!popup) return null;
  const single = popup.people.length === 1;
  return (
    <div
      className="mx-auto w-full max-w-md px-2 text-left sm:fixed sm:right-3 sm:top-[calc(4rem+env(safe-area-inset-top))] sm:z-30 sm:mx-0 sm:w-80 sm:px-0"
      data-testid="meeting-waiting-popup"
      data-call-question
    >
      <div role="group" aria-label={wantsToJoinText(popup.people)} className="relative rounded-xl bg-background p-4 text-foreground shadow-lg">
        <button type="button" aria-label={MEETING_COPY.close} onClick={close} className={cn('absolute right-1.5 top-1.5 flex h-10 w-10 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <p className="pr-10 text-base">{wantsToJoinText(popup.people)}</p>
        {popup.line && <p role="alert" className="mt-1 text-sm text-red-700" data-testid="waiting-popup-line">{popup.line}</p>}
        <div className="mt-3 flex gap-2">
          {single && stillWaiting && (
            <Button type="button" className="min-h-10" onClick={() => void admitFirst()} disabled={busy} aria-busy={busy}>{MEETING_COPY.admit}</Button>
          )}
          <Button type="button" variant="outline" className="min-h-10 border-blue-600 text-blue-700" onClick={view}>{MEETING_COPY.view}</Button>
        </div>
      </div>
    </div>
  );
}

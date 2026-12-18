/**
 * @file MeetingWaitingPopup.tsx
 * @description P1825 §3: the host's "{name} wants to join this call" card, at the top of the call with its other notices
 * (P1857 D72, RoomNotices.tsx). Admit and View for one person, View only for several; × closes it.
 */
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { MEETING_COPY, wantsToJoinText } from './meeting-copy';
import type { useWaitingPopup } from './use-waiting-popup';

type PopupState = ReturnType<typeof useWaitingPopup>;

/** `quiet`: something else on screen has the filled button, so Admit is blue-bordered (D72). */
export function MeetingWaitingPopup({ state, quiet = false }: { state: PopupState; quiet?: boolean }) {
  const { popup, close, view, admitFirst, stillWaiting, busy } = state;
  if (!popup) return null;
  const single = popup.people.length === 1;
  return (
    <div
      className="w-full shrink-0 text-left"
      data-testid="meeting-waiting-popup"
      data-call-question={quiet ? undefined : ''}
    >
      <div role="group" aria-label={wantsToJoinText(popup.people)} className="relative rounded-xl bg-background p-4 text-foreground shadow-lg">
        <button type="button" aria-label={MEETING_COPY.close} onClick={close} className={cn('absolute right-1.5 top-1.5 flex h-10 w-10 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <p className="pr-10 text-base">{wantsToJoinText(popup.people)}</p>
        {popup.line && <p role="alert" className="mt-1 text-sm text-red-700" data-testid="waiting-popup-line">{popup.line}</p>}
        <div className="mt-3 flex gap-2">
          {single && stillWaiting && (
            <Button type="button" variant={quiet ? 'outline' : 'default'} className="min-h-10" onClick={() => void admitFirst()} disabled={busy} aria-busy={busy}>{MEETING_COPY.admit}</Button>
          )}
          <Button type="button" variant="outline" className="min-h-10 border-blue-600 text-blue-700" onClick={view}>{MEETING_COPY.view}</Button>
        </div>
      </div>
    </div>
  );
}

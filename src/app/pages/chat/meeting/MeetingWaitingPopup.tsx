/**
 * @file MeetingWaitingPopup.tsx
 * @description P1825 §3: the host's "{name} wants to join this call" card, at the top of the call with its other notices and
 * looking like them (P1857 D72, D113, RoomNotices.tsx). Admit and View for one person, View only for several; × closes it.
 */
import { useLanguage } from '@/i18n/use-language';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NoticeClose } from '@/app/components/calls/room/NoticeClose';
import { ALWAYS_FILLED_ATTR } from '@/app/components/calls/room/one-filled';
import { NOTICE_CARD } from '@/app/components/calls/room/room-style';
import { MEETING_COPY, isInformation, wantsToJoinText } from './meeting-copy';
import type { useWaitingPopup } from './use-waiting-popup';

type PopupState = ReturnType<typeof useWaitingPopup>;

export function MeetingWaitingPopup({ state }: { state: PopupState }) {
  useLanguage();
  const { popup, close, view, admitFirst, stillWaiting, busy, rest } = state;
  if (!popup) return null;
  const single = popup.people.length === 1;
  return (
    <div {...rest} data-testid="meeting-waiting-popup" data-call-notice="waiting" role="group" aria-label={wantsToJoinText(popup.people)} className={cn(NOTICE_CARD, 'pb-2.5 pr-1')}>
      <div className="flex">
        <p className="min-w-0 flex-1 break-words py-2.5 text-sm font-semibold">{wantsToJoinText(popup.people)}</p>
        <NoticeClose onClose={close} />
      </div>
      {popup.line && <p role="alert" className={cn('mb-2 text-sm', !isInformation(popup.line) && 'text-red-700')} data-testid="waiting-popup-line">{popup.line}</p>}
      <div className="flex gap-2 pr-2">
        {/* P1857 D130: always filled, whatever else is: someone is waiting outside (one-filled.ts leaves it out). */}
        {single && stillWaiting && <Button type="button" {...{ [ALWAYS_FILLED_ATTR]: '' }} className="min-h-10" onClick={() => void admitFirst()} disabled={busy} aria-busy={busy}>{MEETING_COPY.admit}</Button>}
        <Button type="button" variant="outline" className="min-h-10 border-blue-600 text-blue-700" onClick={view}>{MEETING_COPY.view}</Button>
      </div>
    </div>
  );
}

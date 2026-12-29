/**
 * @file CallNoticeCard.tsx
 * @description P1857 round 9, D113: one of the call's notices, all of one look and width: its words, and × to close it. It
 * stays while the pointer rests on it or the keyboard is in it. A message opens the chat when its words are pressed, one from
 * a breakout room (P1908) that room's thread.
 */
import { useLanguage } from '@/i18n/use-language';
import { MessageSquare } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { usePageVisible } from '@/app/pages/chat/chat-hooks';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { closeNotice, useNoticeTime, type CallNotice, type CallNoticeKind } from './call-notices';
import { NoticeClose } from './NoticeClose';
import { NOTICE_CARD } from './room-style';
import { useRestingOn } from './use-resting-on';

const TEST_ID: Record<CallNoticeKind, string> = {
  reminder: 'listening-reminder-notice',
  'not-now': 'listening-not-now-notice',
  'round-over': 'call-round-over-notice',
  people: 'call-people-notice',
  transcription: 'call-transcribing-notice',
  message: 'call-chat-notice',
  hours: 'call-hours-notice',
  'room-message': 'call-room-message',
  'rooms-ending': 'call-rooms-ending-notice',
};

/** What pressing the words of a message does; undefined for a notice that is not a message. */
function pressOf({ kind, thread }: CallNotice, onOpenChat: (() => void) | undefined, onOpenThread: (rootId: string) => void) {
  if (kind === 'message') return onOpenChat;
  return kind === 'room-message' && thread ? () => onOpenThread(thread) : undefined;
}

export function CallNoticeCard({ notice, onOpenChat, onOpenThread }: { notice: CallNotice; onOpenChat?: () => void; onOpenThread: (rootId: string) => void }) {
  useLanguage();
  const { id, kind, text } = notice;
  const shown = usePageVisible();
  const { resting, rest } = useRestingOn();
  const close = () => closeNotice(id);
  // Its time starts when it can be seen.
  useNoticeTime(text, shown && !resting, close);
  const words = 'min-w-0 flex-1 break-words py-2 text-left text-sm font-semibold';
  const press = pressOf(notice, onOpenChat, onOpenThread);
  return (
    <div {...rest} data-call-notice={kind} className={cn(NOTICE_CARD, 'flex items-center py-0.5 pr-1')}>
      {press ? (
        <button type="button" data-testid={TEST_ID[kind]} aria-label={`${CALL_SCREEN_COPY.chat}: ${text}`} onClick={() => { close(); press(); }} className={cn(words, 'flex min-h-10 items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
          <MessageSquare className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
          <span className="line-clamp-2 min-w-0 break-words">{text}</span>
        </button>
      ) : (
        <div data-testid={TEST_ID[kind]} role={kind === 'hours' ? 'status' : undefined} className={words}>
          <p>{text}</p>
          {notice.link && (
            <Link to={notice.link.to} onClick={close} className="inline-flex min-h-10 items-center rounded-md text-blue-700 underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {notice.link.label}
            </Link>
          )}
        </div>
      )}
      <NoticeClose onClose={close} />
    </div>
  );
}

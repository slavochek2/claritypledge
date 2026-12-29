/**
 * @file CallRequestCard.tsx
 * @description P1946: a call request in the chat. The person asked sees who invites them, the suggested topic and a
 * Call button that does what the header's Call does, in the same states; the person who asked sees whom they asked. The button follows
 * the header's own answer to "may I call here" (call-offer-reads.ts) and reads nothing itself.
 */
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { getCallRequestState } from '@/app/data/chat-call-requests';
import type { ChatMessage } from '@/app/data/chat-mappers';
import { isIOSDevice } from '@/lib/device/is-ios';
import { useChat } from '../chat-state';
import { MessageNote } from '../MessageParts';
import { cachedOffer, subscribeOfferAnswers } from './call-offer-reads';
import { CALL_REQUEST_COPY, firstNameOf, isRequestText, requestLine } from './call-request';
import { ROOM_CALL_COPY } from './call-room-copy';
import { CALL_HEADER_COPY } from './call-screen-copy';

const CARD = 'mt-1 flex w-full max-w-sm flex-col items-start gap-2 rounded-lg border bg-background p-3';

export function CallRequestCard({ message, note }: { message: ChatMessage; note: ReactNode }) {
  const { userId, authors, chats } = useChat();
  if (!isRequestText(message.body)) return <>{note}</>;
  const chat = chats.find((c) => c.conversationId === message.conversationId);
  if (message.authorId === userId) return <RequestCard message={message} own title={CALL_REQUEST_COPY.own(chat?.other?.name ?? 'them')}><EmailedNote message={message} first={firstNameOf(chat?.other?.name ?? 'them')} /></RequestCard>;
  // Blocked either way, or the account is gone: the message stays, the button goes.
  const name = message.authorId ? authors[message.authorId]?.name ?? chat?.other?.name : undefined;
  if (!chat?.canSend || !name) return <>{note}</>;
  return (
    <RequestCard message={message} title={CALL_REQUEST_COPY.asked(name)}>
      {isIOSDevice()
        ? <p className="text-sm text-muted-foreground">{CALL_REQUEST_COPY.iphone}</p>
        : <CallButton conversationId={message.conversationId} first={firstNameOf(name)} />}
    </RequestCard>
  );
}

function RequestCard({ message, title, own = false, children }: { message: ChatMessage; title: string; own?: boolean; children?: ReactNode }) {
  const line = requestLine(message.body);
  return (
    <div className={CARD} data-testid={own ? 'call-request-own' : 'call-request'}>
      <p className="text-[15px] font-semibold text-foreground [overflow-wrap:anywhere]">
        {title}
        {!line && message.editedAt && <span className="ml-1.5 text-xs font-normal text-muted-foreground" data-testid="edited-mark">(edited)</span>}
      </p>
      {line && <MessageNote body={CALL_REQUEST_COPY.topic(line)} editedAt={message.editedAt} system={false} />}
      {children}
    </div>
  );
}

/** The email usually goes out 1 to 6 minutes after the request; the card says it will until then, and asks every minute. */
const EMAIL_SOON_MS = 10 * 60_000;
const EMAIL_WATCH_MS = 20 * 60_000;
const EMAIL_POLL_MS = 60_000;
/** No email goes out later than this (2 hours, and its retries); one more look after it is the last. */
const EMAIL_LAST_MS = 3 * 3_600_000;

/**
 * That an email will go out, then that it did, only once it did. If none does, the first line ends after its time and nothing
 * replaces it: why not (read, muted, emails off) is the other person's business.
 */
function EmailedNote({ message, first }: { message: ChatMessage; first: string }) {
  const [note, setNote] = useState<'soon' | 'sent' | null>(null);
  const emailed = note === 'sent';
  const { id, conversationId, createdAt } = message;
  useEffect(() => {
    if (emailed) return;
    let live = true;
    const sentAt = new Date(createdAt).getTime();
    const read = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() > sentAt + EMAIL_LAST_MS) document.removeEventListener('visibilitychange', read);
      getCallRequestState(conversationId).then(
        (s) => {
          if (!live) return;
          if (s.lastId === id && s.emailed) setNote('sent');
          else setNote(s.lastId === id && s.mailsRequests && Date.now() < sentAt + EMAIL_SOON_MS ? 'soon' : null);
        },
        () => { /* no line; the next read may answer */ },
      );
    };
    const timer = setInterval(() => (Date.now() > sentAt + EMAIL_WATCH_MS ? clearInterval(timer) : read()), EMAIL_POLL_MS);
    document.addEventListener('visibilitychange', read); // back in the app
    read();
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [emailed, id, conversationId, createdAt]);
  if (!note) return null;
  return (
    <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid={emailed ? 'call-request-emailed' : 'call-request-will-email'}>
      {emailed ? CALL_REQUEST_COPY.emailed(first) : CALL_REQUEST_COPY.willEmail(first)}
    </p>
  );
}

function CallButton({ conversationId, first }: { conversationId: string; first: string }) {
  const action = useCallAction(useRoomCall(), conversationId, first);
  if (!action) return null;
  return (
    <Button className="h-auto min-h-11 max-w-full rounded-lg" onClick={action.run} title={action.label} data-testid="call-request-call">
      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{action.label}</span>
    </Button>
  );
}

/** What the header's Call button would do here now, or null when it offers no call (or this chat's call is on screen already). */
function useCallAction(ctx: CallContextValue | null, id: string, first: string): { label: string; run: () => void } | null {
  const account = ctx?.account ?? null;
  const offered = useSyncExternalStore(subscribeOfferAnswers, useCallback(() => cachedOffer(id, account) === true, [id, account]));
  if (!ctx || !offered) return null;
  if ((ctx.conversationId === id && callBusy(ctx.call.status)) || ctx.direct.outgoing?.conversationId === id) {
    return ctx.screenOpen ? null : { label: CALL_HEADER_COPY.returnToCall, run: () => ctx.setScreenOpen(true) };
  }
  const elsewhere = callBusy(ctx.call.status) || ctx.direct.outgoing !== null;
  return { label: elsewhere ? ROOM_CALL_COPY.switchToThis : CALL_REQUEST_COPY.call(first), run: () => ctx.ring(id, false) };
}

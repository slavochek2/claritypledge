/**
 * @file CallRequestCard.tsx
 * @description P1946: a call request in the chat. The person asked sees who invites them, the suggested topic and a
 * Call button that does what the header's Call does, in the same states; the person who asked sees whom they asked. The button follows
 * the header's own answer to "may I call here" (call-offer-reads.ts) and reads nothing itself.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/i18n/use-language';
import { useRoomCall } from '@/app/contexts/call-context';
import { getCallRequestState } from '@/app/data/chat-call-requests';
import type { ChatMessage } from '@/app/data/chat-mappers';
import { isIOSDevice } from '@/lib/device/is-ios';
import { useChat } from '../chat-state';
import { MessageNote } from '../MessageParts';
import { CALL_REQUEST_COPY, firstNameOf, isRequestText, requestLine } from './call-request';
import { useCallAction } from './use-call-action';

const CARD = 'mt-1 flex w-full max-w-sm flex-col items-start gap-2 rounded-lg border bg-background p-3';

export function CallRequestCard({ message, note }: { message: ChatMessage; note: ReactNode }) {
  useLanguage();
  const { userId, authors, chats } = useChat();
  if (!isRequestText(message.body)) return <>{note}</>;
  const chat = chats.find((c) => c.conversationId === message.conversationId);
  if (message.authorId === userId) return <RequestCard message={message} own title={CALL_REQUEST_COPY.own(chat?.other?.name || null)}><EmailedNote message={message} first={firstNameOf(chat?.other?.name ?? '') || null} /></RequestCard>;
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
  useLanguage();
  const line = requestLine(message.body);
  return (
    <div className={CARD} data-testid={own ? 'call-request-own' : 'call-request'}>
      <p className="text-[15px] font-semibold text-foreground [overflow-wrap:anywhere]">
        {title}
        {!line && message.editedAt && <span className="ml-1.5 text-xs font-normal text-muted-foreground" data-testid="edited-mark">{CALL_REQUEST_COPY.edited}</span>}
      </p>
      {line && <MessageNote body={CALL_REQUEST_COPY.topic(line)} editedAt={message.editedAt} system={false} />}
      {children}
    </div>
  );
}

/** The email usually goes out within 20 seconds; the job's 5-minute round is the second chance. */
const EMAIL_SOON_MS = 60_000;
const EMAIL_WATCH_MS = 20 * 60_000;
/** No email goes out later than this (2 hours, and its retries); one more look after it is the last. */
const EMAIL_LAST_MS = 3 * 3_600_000;

/** That an email went out, only once it did. Nothing otherwise: why not (read, muted, emails off) is the other person's business. */
function EmailedNote({ message, first }: { message: ChatMessage; first: string | null }) {
  useLanguage();
  const [emailed, setEmailed] = useState(false);
  const { id, conversationId, createdAt } = message;
  useEffect(() => {
    if (emailed) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sentAt = new Date(createdAt).getTime();
    const read = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() > sentAt + EMAIL_LAST_MS) document.removeEventListener('visibilitychange', read);
      getCallRequestState(conversationId).then(
        (s) => { if (live && s.lastId === id && s.emailed) setEmailed(true); },
        () => { /* no line; the next read may answer */ },
      );
    };
    const next = () => {
      const age = Date.now() - sentAt;
      if (age < EMAIL_WATCH_MS) timer = setTimeout(() => { read(); next(); }, age < EMAIL_SOON_MS ? 5_000 : 60_000);
    };
    document.addEventListener('visibilitychange', read); // back in the app
    read();
    next();
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', read); };
  }, [emailed, id, conversationId, createdAt]);
  if (!emailed) return null;
  return <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="call-request-emailed">{CALL_REQUEST_COPY.emailed(first)}</p>;
}

function CallButton({ conversationId, first }: { conversationId: string; first: string }) {
  useLanguage();
  const action = useCallAction(useRoomCall(), conversationId, CALL_REQUEST_COPY.call(first));
  if (!action) return null;
  return (
    <Button className="h-auto min-h-11 max-w-full rounded-lg" onClick={action.run} title={action.label} data-testid="call-request-call">
      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{action.label}</span>
    </Button>
  );
}

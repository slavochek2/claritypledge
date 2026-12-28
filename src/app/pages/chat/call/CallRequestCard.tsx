/**
 * @file CallRequestCard.tsx
 * @description P1946: a call request in the chat. The person asked sees the words and a Call button that does what the
 * header's Call does, in the same states; the person who asked sees that they asked, and a link to copy. The button follows
 * the header's own answer to "may I call here" (call-offer-reads.ts) and reads nothing itself.
 */
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import type { ChatMessage } from '@/app/data/chat-mappers';
import { isIOSDevice } from '@/lib/device/is-ios';
import { useChat } from '../chat-state';
import { chatPath } from '../chat-view-model';
import { copyMessageText } from '../message-copy';
import { MessageNote } from '../MessageParts';
import { cachedOffer, subscribeOfferAnswers } from './call-offer-reads';
import { CALL_REQUEST_COPY, firstNameOf, isRequestText, requestLine } from './call-request';
import { ROOM_CALL_COPY } from './call-room-copy';
import { CALL_HEADER_COPY } from './call-screen-copy';

const CARD = 'mt-1 flex w-full max-w-sm flex-col items-start gap-2 rounded-lg border bg-background p-3';

export function CallRequestCard({ message, note }: { message: ChatMessage; note: ReactNode }) {
  const { userId, authors, chats } = useChat();
  if (!isRequestText(message.body)) return <>{note}</>;
  if (message.authorId === userId) return <OwnRequest message={message} />;
  const chat = chats.find((c) => c.conversationId === message.conversationId);
  // Blocked either way, or the account is gone: the message stays, the button goes.
  const name = message.authorId ? authors[message.authorId]?.name ?? chat?.other?.name : undefined;
  if (!chat?.canSend || !name) return <>{note}</>;
  if (isIOSDevice()) {
    return (
      <div className={CARD} data-testid="call-request">
        {note}
        <p className="text-sm text-muted-foreground">{CALL_REQUEST_COPY.iphone}</p>
      </div>
    );
  }
  return <CallButtonCard conversationId={message.conversationId} first={firstNameOf(name)} note={note} />;
}

function OwnRequest({ message }: { message: ChatMessage }) {
  const line = requestLine(message.body);
  return (
    <div className={CARD} data-testid="call-request-own">
      <p className="text-[15px] font-semibold text-foreground">
        {CALL_REQUEST_COPY.own}
        {!line && message.editedAt && <span className="ml-1.5 text-xs font-normal text-muted-foreground" data-testid="edited-mark">(edited)</span>}
      </p>
      {line && <MessageNote body={line} editedAt={message.editedAt} system={false} />}
      <Button
        variant="outline"
        className="min-h-10"
        onClick={() => void copyMessageText(`${window.location.origin}${chatPath(message.conversationId)}`)}
      >
        {CALL_REQUEST_COPY.copyLink}
      </Button>
    </div>
  );
}

function CallButtonCard({ conversationId, first, note }: { conversationId: string; first: string; note: ReactNode }) {
  const ctx = useRoomCall();
  const action = useCallAction(ctx, conversationId, first);
  if (!action) return <>{note}</>;
  return (
    <div className={CARD} data-testid="call-request">
      {note}
      <Button className="h-auto min-h-11 max-w-full rounded-lg" onClick={action.run} title={action.label} data-testid="call-request-call">
        <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{action.label}</span>
      </Button>
    </div>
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

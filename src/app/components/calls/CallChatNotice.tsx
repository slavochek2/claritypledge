/**
 * @file CallChatNotice.tsx
 * @description P1767 (founder): a message that arrives while the chat is closed shows for a few seconds at the top of the
 * call, over the empty corner, so it covers neither a tile's card nor the controls. It is the last in the stack of
 * notices (RoomNotices.tsx), so it stands under a request to you and never covers its Accept (P1857 D72). Tapping it opens the chat. The
 * Chat button's number stays after it goes.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import type { ChatSummary } from '@/app/data/chat-service';
import { isListeningRoundSystemKind } from '@/app/data/call-listening-types';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { listPreview } from '@/app/pages/chat/chat-preview';

const NOTICE_MS = 6000;

/** The chat as it was when a message last raised its unread count; null once it is read, opened or has been up long enough. */
function useArrivedMessage(chat: ChatSummary | undefined, chatOpen: boolean) {
  const [shown, setShown] = useState<string | null>(null);
  const conversationId = chat?.conversationId ?? null;
  const unread = chat?.unreadCount ?? 0;
  const lastId = chat?.lastMessage?.id ?? null;
  const seen = useRef({ conversationId, unread });
  useEffect(() => {
    const before = seen.current;
    seen.current = { conversationId, unread };
    if (chatOpen || unread === 0 || before.conversationId !== conversationId) { setShown(null); return; }
    if (unread > before.unread) setShown(lastId);
  }, [conversationId, unread, lastId, chatOpen]);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  return shown !== null && shown === lastId;
}

export function CallChatNotice({ chat, chatOpen, onOpen }: { chat: ChatSummary | undefined; chatOpen: boolean; onOpen: () => void }) {
  const userId = useContext(ChatContext)?.userId ?? null;
  const arrived = useArrivedMessage(chat, chatOpen);
  // A round's own line in the chat is not a message from someone: the round itself is already on the call screen.
  const isMessage = Boolean(chat?.lastMessage) && !chat?.lastMessage?.isDeleted && !isListeningRoundSystemKind(chat?.lastMessage?.systemKind);
  const line = chat && arrived && isMessage ? listPreview(chat, userId) : null;
  return (
    <div className="flex max-w-[min(20rem,100%)] shrink-0 justify-end">
      {/* Always mounted, so a screen reader hears the message when it arrives; the button is outside it, so it is not read twice. */}
      <span role="status" className="sr-only">{line ? `${line.prefix}${line.text}` : ''}</span>
      {line && (
        <button
          type="button"
          data-testid="call-chat-notice"
          aria-label={`${CALL_SCREEN_COPY.chat}: ${line.prefix}${line.text}`}
          onClick={onOpen}
          className="pointer-events-auto flex min-h-11 min-w-0 items-center gap-2 rounded-xl bg-blue-600 px-3 py-2 text-left text-sm text-white shadow-lg hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2"
        >
          <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="line-clamp-2 min-w-0 break-words">{line.prefix}{line.text}</span>
        </button>
      )}
    </div>
  );
}

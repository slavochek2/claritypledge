/**
 * @file archived-chat-returns.tsx
 * @description P1964: a call I join, in a chat I archived, moves that chat back to my Inbox. Told by the call itself, once per
 * join (useCall's `onInCall`), never read from "in a call, and archived": that would undo an archive made during the call.
 * A component of its own, so the call provider is not drawn again with every change of the chat list.
 */
import { useContext, useLayoutEffect, type MutableRefObject } from 'react';
import { ChatContext } from '@/app/pages/chat/chat-state';

export function ArchivedChatReturns({ inCall, held }: { inCall: MutableRefObject<(conversationId: string) => void>; held: boolean }) {
  const chat = useContext(ChatContext);
  useLayoutEffect(() => {
    inCall.current = (conversationId) => {
      if (!chat || held) return; // a guest has no chat list
      // Not in the list: it is not loaded yet (a call joined from a meeting link), so the server is asked anyway.
      if (chat.chats.find((c) => c.conversationId === conversationId)?.archived === false) return;
      void chat.setArchived(conversationId, false, true);
    };
  }, [inCall, chat, held]);
  return null;
}

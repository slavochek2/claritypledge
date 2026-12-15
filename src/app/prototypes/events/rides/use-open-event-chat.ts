/**
 * @file use-open-event-chat.ts
 * @description P1811: opens an event's own chat (every event has one) for a tap: from the shell's chat list, read again when it is
 * not there yet. Shared by the action block's "Event chat" button and the rides line's link.
 */
import { useContext, useRef } from 'react';
import { useChatNavigate } from '@/app/pages/chat/chat-hooks';
import { toast } from 'sonner';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { RIDES_CHAT_FAILED } from './ride-offer';
import { useStillHere } from './use-still-here';

/** Opens the event's chat from the shell's chat list (every chat this person can read, not only the Inbox), read again on the
 *  tap when it is not there yet (that read also creates a first-used event chat). */
export function useOpenEventChat(eventId: string) {
  // 'follow': the chat gets a Back arrow to the page the person came from (chatNav), on desktop too.
  const go = useChatNavigate();
  const chat = useContext(ChatContext);
  const stillHere = useStillHere();
  const opening = useRef(false);

  return async () => {
    if (opening.current) return;
    const find = (chats: { kind: string; event?: { id: string } | null; conversationId: string }[] | null | undefined) =>
      chats?.find((c) => c.kind === 'event' && c.event?.id === eventId)?.conversationId;
    const known = find(chat?.chats);
    if (known) { go(chatPath(known), 'follow'); return; }
    const here = stillHere();
    opening.current = true;
    const read = async () => (await chat?.refresh().catch(() => null)) ?? null;
    // null also means a newer read overtook this one, so it is read once more before it counts as failed.
    const found = find((await read()) ?? (await read()));
    opening.current = false;
    if (!here()) return;
    if (found) go(chatPath(found), 'follow');
    else toast.error(RIDES_CHAT_FAILED);
  };
}


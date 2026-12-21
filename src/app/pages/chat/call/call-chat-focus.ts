/**
 * @file call-chat-focus.ts
 * @description P1857 round 7, D98: the card Meeting chat opens on in a call, after a publish or "Open meeting chat". Held here, not passed
 * down the call screen: the call's chat list (CallChatPanel.tsx) reads it and jumps to it once, as the chat page does with ?m=. A focus is
 * fresh for PUBLISHED_WAIT_MS; after that the chat opens at its newest message as always. A card inside a thread is the focus of that thread's
 * list only (review round 7: the thread opened at its newest reply, with the card possibly out of view).
 */
import { useSyncExternalStore } from 'react';
import { PUBLISHED_WAIT_MS } from '../published-cards';

let focus: { conversationId: string; id: string; thread: string | null } | null = null;
let ends: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const set = (next: typeof focus) => { focus = next; for (const l of listeners) l(); };

/** The focus ends by itself after PUBLISHED_WAIT_MS, telling its readers (review round 11: it was read against the clock at render, so a
 *  list still showing it kept it, and two readers could disagree on either side of the moment it ran out). */
export function focusCallChatCard(conversationId: string, messageId: string | null, threadRootId: string | null = null): void {
  clearTimeout(ends);
  set(messageId ? { conversationId, id: messageId, thread: threadRootId } : null);
  if (messageId) ends = setTimeout(() => set(null), PUBLISHED_WAIT_MS);
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => focus;

/** The card to open this chat on, or null; with a thread's root, the card to open that thread on. Another chat's card is not this one's
 *  (review round 9: a publish in one call, then another call within the wait, opened its chat on a card it does not hold). */
export function useCallChatFocus(conversationId: string, threadRootId: string | null = null): string | null {
  const f = useSyncExternalStore(subscribe, read, read);
  return f && f.conversationId === conversationId && f.thread === threadRootId ? f.id : null;
}

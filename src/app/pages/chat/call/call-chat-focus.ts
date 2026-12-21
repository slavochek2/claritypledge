/**
 * @file call-chat-focus.ts
 * @description P1857 round 7, D98: the card Meeting chat opens on in a call, after a publish or "Open meeting chat". Held here, not passed
 * down the call screen: the call's chat list (CallChatPanel.tsx) reads it and jumps to it once, as the chat page does with ?m=. A focus is
 * fresh for PUBLISHED_WAIT_MS; after that the chat opens at its newest message as always. A card inside a thread is the focus of that thread's
 * list only (review round 7: the thread opened at its newest reply, with the card possibly out of view).
 */
import { useSyncExternalStore } from 'react';
import { PUBLISHED_WAIT_MS } from '../published-cards';

let focus: { id: string; thread: string | null; at: number } | null = null;
const listeners = new Set<() => void>();

export function focusCallChatCard(messageId: string | null, threadRootId: string | null = null): void {
  focus = messageId ? { id: messageId, thread: threadRootId, at: Date.now() } : null;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => focus;

/** The card to open Meeting chat on, or null; with a thread's root, the card to open that thread on. */
export function useCallChatFocus(threadRootId: string | null = null): string | null {
  const f = useSyncExternalStore(subscribe, read, read);
  return f && f.thread === threadRootId && Date.now() - f.at <= PUBLISHED_WAIT_MS ? f.id : null;
}

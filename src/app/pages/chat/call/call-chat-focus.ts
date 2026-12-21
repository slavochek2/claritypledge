/**
 * @file call-chat-focus.ts
 * @description P1857 round 7, D98: the card Meeting chat opens on in a call, after a publish or "Open meeting chat". Held here, not passed
 * down the call screen: the call's chat list (CallChatPanel.tsx) reads it and jumps to it once, as the chat page does with ?m=. A focus is
 * fresh for PUBLISHED_WAIT_MS; after that the chat opens at its newest message as always.
 */
import { useSyncExternalStore } from 'react';
import { PUBLISHED_WAIT_MS } from '../published-cards';

let focus: { id: string; at: number } | null = null;
const listeners = new Set<() => void>();

export function focusCallChatCard(messageId: string | null): void {
  focus = messageId ? { id: messageId, at: Date.now() } : null;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => focus;

/** The card to open Meeting chat on, or null. */
export function useCallChatFocus(): string | null {
  const f = useSyncExternalStore(subscribe, read, read);
  return f && Date.now() - f.at <= PUBLISHED_WAIT_MS ? f.id : null;
}

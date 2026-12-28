/**
 * @file use-name-follows-people.ts
 * @description P1947: an unnamed meeting is called after the people in it, but someone joining by the link or an email
 * writes no line in the chat, so the others' lists would keep the old name until the next timed re-read. Someone new in the
 * call is the sign: the list is read again, once each time they come in. (Leaving and being added do write a line.)
 */
import { useEffect, useRef } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatContextValue } from '@/app/pages/chat/chat-state';

/** Several people let in together make one read. */
const SETTLE_MS = 1000;

export function useNameFollowsPeople(ctx: CallContextValue | null, chat: Pick<ChatContextValue, 'chats' | 'refresh'> | null): void {
  const seen = useRef(new Set<string>());
  const id = ctx?.conversationId ?? null;
  const meeting = id !== null && chat?.chats.some((c) => c.conversationId === id && c.kind === 'circle') === true;
  const others = meeting ? (ctx?.call.tiles ?? []).filter((t) => !t.isLocal).map((t) => t.identity).sort().join('\n') : '';
  const refresh = chat?.refresh;
  useEffect(() => {
    const keys = others ? others.split('\n').map((who) => `${id} ${who}`) : [];
    for (const k of seen.current) if (!keys.includes(k)) seen.current.delete(k); // gone: coming back counts as new
    if (!refresh || keys.every((k) => seen.current.has(k))) return;
    const timer = setTimeout(() => {
      keys.forEach((k) => seen.current.add(k));
      if (document.visibilityState === 'visible') void refresh(); // hidden: coming back to the tab reads the list anyway
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [id, others, refresh]);
}

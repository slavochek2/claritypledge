/**
 * @file use-name-follows-people.ts
 * @description P1947: an unnamed meeting is called after the people in it, but someone joining by the link or an email
 * writes no line in the chat, so the others' lists would keep the old name until the next timed re-read. Someone new in the
 * call is the sign: the list is read again. Someone back within a minute is not new, so a connection that keeps dropping makes no
 * reads; a longer absence may be a leave and a new join. (Leaving and being added do write a line.)
 */
import { useEffect, useRef } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatContextValue } from '@/app/pages/chat/chat-state';

/** Several people let in together make one read. */
const SETTLE_MS = 1000;
/** At most one read a minute for one person, however often their connection, or this one, drops. */
const BACK_WITHIN_MS = 60_000;

export function useNameFollowsPeople(ctx: CallContextValue | null, chat: Pick<ChatContextValue, 'chats' | 'refresh'> | null): void {
  const seen = useRef(new Map<string, number | null>()); // when they went missing; null while they are here
  const id = ctx?.conversationId ?? null;
  const meeting = id !== null && chat?.chats.some((c) => c.conversationId === id && c.kind === 'circle') === true;
  const others = meeting ? (ctx?.call.tiles ?? []).filter((t) => !t.isLocal).map((t) => t.identity).sort().join('\n') : '';
  const refresh = chat?.refresh;
  useEffect(() => {
    const keys = others ? others.split('\n').map((who) => `${id} ${who}`) : [];
    const now = Date.now();
    for (const [k, gone] of seen.current) {
      if (gone !== null && now - gone > BACK_WITHIN_MS) seen.current.delete(k);
      else if (!keys.includes(k)) seen.current.set(k, gone ?? now);
      else seen.current.set(k, null);
    }
    if (!refresh || keys.every((k) => seen.current.has(k))) return;
    const timer = setTimeout(() => {
      keys.forEach((k) => seen.current.set(k, null));
      if (document.visibilityState === 'visible') void refresh(); // hidden: coming back to the tab reads the list anyway
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [id, others, refresh]);
}

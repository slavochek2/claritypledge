/**
 * @file use-held-in-chat.ts
 * @description P1809 (founder, 2026-12-15): whether a guest's held account is in this chat now. Asked of the server, not the
 * chat list: the list was read before the host let them in, and still lists a meeting the guest has since left. Asked again
 * when the guest leaves the meeting (GUEST_LEFT_EVENT). The Mirror is never a guest's screen: the answer waits for the chat
 * list (it always holds the Mirror), so a direct link to the Mirror is a no even before the list arrives, and a list that
 * failed is a no. null while asking.
 */
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { forgetGuestChat } from '@/app/data/guest-scope';

/** Sent when a guest leaves the meeting from the call screen: the chat behind it closes too. */
export const GUEST_LEFT_EVENT = 'cp-guest-left-meeting';

export function useHeldInChat(conversationId: string | null, kind: string | undefined, list: 'loading' | 'ready' | 'error'): boolean | null {
  const [inChat, setInChat] = useState<{ id: string; yes: boolean; n: number } | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const again = () => setAsked((n) => n + 1);
    window.addEventListener(GUEST_LEFT_EVENT, again);
    return () => window.removeEventListener(GUEST_LEFT_EVENT, again);
  }, []);
  useEffect(() => {
    if (!conversationId) return;
    let live = true;
    void Promise.resolve(supabase.rpc('chat_my_access'))
      .catch((e: unknown) => ({ data: null, error: e }))
      .then(({ data, error }) => {
      if (!live) return;
      const ids = new Set(((data ?? []) as Array<{ conversation_id: string }>).map((r) => r.conversation_id));
      const yes = !error && ids.has(conversationId);
      if (!error && !yes) forgetGuestChat(conversationId); // Back goes to the meeting link, not to this closed chat
      setInChat({ id: conversationId, yes, n: asked });
    });
    return () => {
      live = false;
    };
  }, [conversationId, asked]);
  if (!conversationId || kind === 'mirror') return false;
  if (list === 'loading') return null;
  if (list === 'error') return false; // without the list the Mirror cannot be told apart: no
  if (inChat?.id !== conversationId) return null;
  if (inChat.n !== asked && inChat.yes) return null; // asking again after a leave: never a stale yes
  return inChat.yes;
}

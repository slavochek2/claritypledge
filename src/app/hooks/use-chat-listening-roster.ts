/**
 * @file use-chat-listening-roster.ts
 * @description P1776: who said yes in a one-on-one or group chat, live. Same shape as the event roster
 * (use-listening-roster), so the game reads either one. One read on subscribe (and on reconnect), then
 * Realtime rows on chat_listening_optins patch the set in memory; no polling.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getChatOptedInUserIds, setChatOptIn } from '@/app/data/call-listening-chat';
import { applyRoomMemberRealtimePatch, type ListeningRosterState } from './use-listening-roster';
import { freshSelfWrite, withMember, writeOwnChoice, type SelfWrite } from './self-optin-write';

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export function useChatListeningRoster(enabled: boolean, conversationId: string | null, userId: string | null): ListeningRosterState {
  const [optedInIds, setOptedInIds] = useState<Set<string>>(() => new Set());
  const [rosterLoaded, setRosterLoaded] = useState(false);
  // Your own latest choice wins over a read that overlapped your write (as in the event roster).
  const selfWrite = useRef<SelfWrite>(freshSelfWrite());

  useEffect(() => {
    selfWrite.current = freshSelfWrite();
    setOptedInIds(new Set());
    setRosterLoaded(false);
    if (!enabled || !conversationId || !userId) return;

    let alive = true;
    let initialDone = false;
    let staleWhileHidden = false;
    let inFlight = false;
    let dirty = false;

    const load = async () => {
      if (!alive) return;
      if (inFlight) { dirty = true; return; }
      if (isHidden()) { staleWhileHidden = true; return; }
      inFlight = true;
      try {
        do {
          dirty = false;
          staleWhileHidden = false;
          const seqAtRead = selfWrite.current.seq;
          const writingAtRead = selfWrite.current.inFlight > 0;
          const ids = await getChatOptedInUserIds(conversationId);
          if (!alive) return;
          initialDone = true;
          const overlapped = writingAtRead || selfWrite.current.inFlight > 0 || selfWrite.current.seq !== seqAtRead;
          const choice = selfWrite.current.optedIn;
          setOptedInIds(overlapped && choice !== null ? withMember(ids, userId, choice) : ids);
          setRosterLoaded(true);
        } while (dirty && alive);
      } catch (err) {
        console.error('[chat-listening-roster] load failed:', err);
        if (alive) setRosterLoaded(true);
      } finally {
        inFlight = false;
      }
    };

    const channel = supabase
      .channel(`lg_chat_optin:${conversationId}:${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_listening_optins', filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          // A DELETE carries only the surrogate id (on purpose: Realtime sends it unfiltered), so it names nobody;
          // rows go only when a chat or an account is removed, and the next read drops them.
          if (!alive || payload.eventType === 'DELETE') return;
          const row = payload.new as { user_id?: unknown; opted_in?: unknown } | null;
          setOptedInIds((prev) => applyRoomMemberRealtimePatch(prev, row ? { profile_id: row.user_id, opted_in: row.opted_in } : null));
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void load();
        else if (!initialDone && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) void load();
      });

    const onVisibility = () => { if (!isHidden() && staleWhileHidden) void load(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [enabled, conversationId, userId]);

  const setOptInChoice = useCallback(async (optedIn: boolean): Promise<boolean> => {
    if (!conversationId || !userId) return false;
    // Saying no drops your card at once; a refused write puts it back.
    return writeOwnChoice({
      selfWrite, userId, optedIn, wasIn: optedInIds.has(userId), setOptedInIds,
      send: () => setChatOptIn(conversationId, optedIn),
    });
  }, [conversationId, userId, optedInIds]);

  const optInFromCall = useCallback(async () => setOptInChoice(true), [setOptInChoice]);

  return {
    hostId: null,
    isHost: false,
    optedInIds,
    selfOptedIn: Boolean(userId && optedInIds.has(userId)),
    rosterLoaded,
    selfRoomMemberId: null,
    optInFromCall,
    setOptInChoice,
  };
}

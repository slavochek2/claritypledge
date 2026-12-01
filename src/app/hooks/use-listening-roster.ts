/**
 * @file use-listening-roster.ts
 * @description P1725: event host lookup, unified opt-in roster (reading BOTH event_room_members
 * and event_preparations via lg_get_opted_in_users), filtered Realtime updates with ZERO polling,
 * strict visibility-state gating (metered-services rule 3), and in-call opt-in mutation.
 */
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import {
  getMyRoomStatus,
  joinEventRoom,
  setRoomOptIn,
  setRoomRating,
} from '@/app/data/event-room-service';
import { getEventOptedInUserIds } from '@/app/data/call-listening-game';

export interface ListeningRosterState {
  hostId: string | null;
  isHost: boolean;
  optedInIds: ReadonlySet<string>;
  selfOptedIn: boolean;
  rosterLoaded: boolean;
  selfRoomMemberId: string | null;
  optInFromCall: (comprehensionRating?: number | null) => Promise<boolean>;
}

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export function useListeningRoster(
  enabled: boolean,
  eventId: string | null,
  userId: string | null,
  userName: string,
): ListeningRosterState {
  const [hostId, setHostId] = useState<string | null>(null);
  const [optedInIds, setOptedInIds] = useState<Set<string>>(() => new Set());
  const [rosterLoaded, setRosterLoaded] = useState(false);
  const [selfRoomMemberId, setSelfRoomMemberId] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !eventId || !userId) {
      setHostId(null);
      setOptedInIds(new Set());
      setRosterLoaded(false);
      setSelfRoomMemberId(null);
      return;
    }

    let alive = true;
    let staleWhileHidden = false;
    let inFlight = false;
    let dirty = false;

    const loadRoster = async () => {
      if (!alive) return;
      if (inFlight) { dirty = true; return; }
      if (isHidden()) { staleWhileHidden = true; return; }
      inFlight = true;
      try {
        do {
          dirty = false;
          if (isHidden()) { staleWhileHidden = true; return; }
          staleWhileHidden = false;
          const [ids, myStatus] = await Promise.all([
            getEventOptedInUserIds(eventId),
            getMyRoomStatus(eventId).catch(() => null),
          ]);
          if (!alive) return;
          setOptedInIds(ids);
          if (myStatus?.id) setSelfRoomMemberId(myStatus.id);
          setRosterLoaded(true);
        } while (dirty && alive);
      } catch (err) {
        console.error('[listening-roster] load failed:', err);
      } finally {
        inFlight = false;
      }
    };

    // Fetch event host_id once (visibility-guarded)
    const loadHost = () => {
      if (!alive || isHidden()) return;
      supabase
        .from('events')
        .select('host_id')
        .eq('id', eventId)
        .maybeSingle()
        .then(({ data }) => {
          if (alive && data && typeof data.host_id === 'string') setHostId(data.host_id);
        });
    };

    loadHost();
    void loadRoster();

    // Event-driven Realtime updates only (ZERO periodic polling — metered-services rule 2 & 3)
    const channel = supabase
      .channel(`lg_optin:${eventId}:${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_room_members', filter: `event_id=eq.${eventId}` },
        () => { void loadRoster(); },
      )
      .subscribe();

    const onVisibility = () => {
      if (isHidden()) return;
      if (staleWhileHidden) void loadRoster();
      if (!hostId) loadHost();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

    return () => {
      alive = false;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [enabled, eventId, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const selfOptedIn = Boolean(userId && optedInIds.has(userId));
  const isHost = Boolean(userId && hostId && userId === hostId);

  const optInFromCall = useCallback(
    async (comprehensionRating: number | null = null): Promise<boolean> => {
      if (!eventId || !userId) return false;
      let memberId = selfRoomMemberId;
      if (!memberId) {
        const joined = await joinEventRoom(eventId, userName || 'Participant');
        memberId = joined.id;
        setSelfRoomMemberId(memberId);
      }
      await setRoomOptIn(memberId, true, comprehensionRating);
      if (comprehensionRating !== null) {
        await setRoomRating(memberId, true, comprehensionRating);
      }
      setOptedInIds((prev) => {
        const next = new Set(prev);
        next.add(userId);
        return next;
      });
      return true;
    },
    [eventId, userId, userName, selfRoomMemberId],
  );

  return {
    hostId,
    isHost,
    optedInIds,
    selfOptedIn,
    rosterLoaded,
    selfRoomMemberId,
    optInFromCall,
  };
}

/**
 * @file use-listening-roster.ts
 * @description P1725: event host lookup, live event_room_members opt-in roster subscription,
 * and in-call opt-in mutation (split out of use-listening-game.ts for file/function size limits).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import {
  getMyRoomStatus,
  joinEventRoom,
  setRoomOptIn,
  setRoomRating,
  subscribeToRoomRoster,
  type EventRoomMember,
} from '@/app/data/event-room-service';

export interface ListeningRosterState {
  hostId: string | null;
  isHost: boolean;
  optedInIds: ReadonlySet<string>;
  selfOptedIn: boolean;
  rosterLoaded: boolean;
  selfRoomMemberId: string | null;
  optInFromCall: (comprehensionRating?: number | null) => Promise<boolean>;
}

export function useListeningRoster(
  enabled: boolean,
  eventId: string | null,
  userId: string | null,
  userName: string,
): ListeningRosterState {
  const [hostId, setHostId] = useState<string | null>(null);
  const [roster, setRoster] = useState<EventRoomMember[]>([]);
  const [rosterLoaded, setRosterLoaded] = useState(false);
  const [selfMemberId, setSelfMemberId] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !eventId || !userId) {
      setHostId(null);
      setRoster([]);
      setRosterLoaded(false);
      setSelfMemberId(null);
      return;
    }
    let alive = true;
    void supabase
      .from('events')
      .select('host_id')
      .eq('id', eventId)
      .maybeSingle()
      .then(({ data }) => {
        if (alive && data && typeof data.host_id === 'string') setHostId(data.host_id);
      });

    void getMyRoomStatus(eventId)
      .then((existing) => (existing ? existing : joinEventRoom(eventId, userName || 'Participant')))
      .then((member) => {
        if (!alive || !member) return;
        setSelfMemberId(member.id);
        setRoster((prev) => (prev.some((m) => m.id === member.id) ? prev : [...prev, member]));
        setRosterLoaded(true);
      })
      .catch((err) => {
        console.error('[listening-game] ensure room member failed:', err);
        if (alive) setRosterLoaded(true);
      });

    const unsubRoster = subscribeToRoomRoster(eventId, (members) => {
      if (!alive) return;
      setRoster(members);
      setRosterLoaded(true);
      const mine = members.find((m) => m.profileId === userId);
      if (mine) setSelfMemberId(mine.id);
    });

    return () => {
      alive = false;
      unsubRoster();
    };
  }, [enabled, eventId, userId, userName]);

  const optedInIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of roster) {
      if (m.profileId && m.optedIn === true) set.add(m.profileId);
    }
    return set;
  }, [roster]);

  const selfOptedIn = Boolean(userId && optedInIds.has(userId));
  const isHost = Boolean(userId && hostId && userId === hostId);

  const optInFromCall = useCallback(
    async (comprehensionRating: number | null = null): Promise<boolean> => {
      if (!eventId || !userId) return false;
      let memberId = selfMemberId;
      if (!memberId) {
        const joined = await joinEventRoom(eventId, userName || 'Participant');
        memberId = joined.id;
        setSelfMemberId(memberId);
      }
      const resolvedId = memberId;
      await setRoomOptIn(resolvedId, true, null);
      if (comprehensionRating !== null) {
        await setRoomRating(resolvedId, true, comprehensionRating);
      }
      setRoster((prev) => {
        const found = prev.some((m) => m.id === resolvedId);
        if (found) return prev.map((m) => (m.id === resolvedId ? { ...m, optedIn: true } : m));
        return [
          ...prev,
          {
            id: resolvedId,
            eventId,
            profileId: userId,
            displayName: userName || 'Participant',
            optedIn: true,
            comprehensionRating,
            joinedAt: new Date().toISOString(),
          },
        ];
      });
      return true;
    },
    [eventId, userId, userName, selfMemberId],
  );

  return {
    hostId,
    isHost,
    optedInIds,
    selfOptedIn,
    rosterLoaded,
    selfRoomMemberId: selfMemberId,
    optInFromCall,
  };
}

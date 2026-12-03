/**
 * @file use-listening-roster.ts
 * @description P1725: event host lookup, unified opt-in roster (reading BOTH event_room_members
 * and event_preparations via lg_get_opted_in_users), zero-REST in-memory Realtime patching on
 * event_room_members broadcasts, fallback REST load on channel error/timeout, ZERO periodic
 * polling, strict visibility-state gating, and compare-and-set in-call opt-in + rating mutation.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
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
  setOptInChoice: (optedIn: boolean) => Promise<boolean>;
}

function withMember(prev: Set<string>, id: string, member: boolean): Set<string> {
  const next = new Set(prev);
  if (member) next.add(id);
  else next.delete(id);
  return next;
}

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * Pure in-memory Realtime patch for an event_room_members INSERT/UPDATE payload.
 * Keeps 90-person opt-in fan-out at ZERO REST reads (only the single Realtime broadcast).
 */
export function applyRoomMemberRealtimePatch(
  prev: Set<string>,
  row: { profile_id?: unknown; opted_in?: unknown } | null | undefined,
): Set<string> {
  if (!row || typeof row.profile_id !== 'string' || typeof row.opted_in !== 'boolean') {
    return prev;
  }
  const has = prev.has(row.profile_id);
  if (row.opted_in && !has) {
    const next = new Set(prev);
    next.add(row.profile_id);
    return next;
  }
  if (!row.opted_in && has) {
    const next = new Set(prev);
    next.delete(row.profile_id);
    return next;
  }
  return prev;
}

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
  // Review round 36: your own latest opt-in choice. A roster read that overlapped one of your writes may have
  // read the old row, so its answer takes your own membership from here, whenever it arrives.
  // `tail` queues your writes so the server applies them in the order you chose (review round 38).
  const selfWrite = useRef<{ seq: number; inFlight: number; optedIn: boolean | null; tail: Promise<void> }>({
    seq: 0, inFlight: 0, optedIn: null, tail: Promise.resolve(),
  });

  useEffect(() => {
    // Review round 37: a write still pending from another event or user must not touch this roster.
    selfWrite.current = { seq: 0, inFlight: 0, optedIn: null, tail: Promise.resolve() };
    // Review round 38: every run starts clean, so a switch straight from one event to another never keeps the
    // previous event's membership row, host or roster (a later opt-in would otherwise write the old event's row).
    setHostId(null);
    setOptedInIds(new Set());
    setRosterLoaded(false);
    setSelfRoomMemberId(null);
    if (!enabled || !eventId || !userId) return;

    let alive = true;
    let hostLoaded = false;
    let initialDone = false;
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
          const writeSeqAtRead = selfWrite.current.seq;
          const writeInFlightAtRead = selfWrite.current.inFlight > 0;
          const writeOverlapped = () =>
            writeInFlightAtRead || selfWrite.current.inFlight > 0 || selfWrite.current.seq !== writeSeqAtRead;
          const [ids, myStatus] = await Promise.all([
            getEventOptedInUserIds(eventId),
            getMyRoomStatus(eventId).catch(() => null),
          ]);
          if (!alive) return;
          initialDone = true;
          const choice = selfWrite.current.optedIn;
          setOptedInIds(writeOverlapped() && choice !== null ? withMember(ids, userId, choice) : ids);
          if (myStatus?.id) setSelfRoomMemberId(myStatus.id);
          setRosterLoaded(true);
        } while (dirty && alive);
      } catch (err) {
        console.error('[listening-roster] load failed:', err);
        if (alive) setRosterLoaded(true);
      } finally {
        inFlight = false;
      }
    };

    const loadHost = () => {
      if (!alive || hostLoaded || isHidden()) return;
      supabase
        .from('events')
        .select('host_id')
        .eq('id', eventId)
        .maybeSingle()
        .then(({ data }) => {
          if (alive && data && typeof data.host_id === 'string') {
            hostLoaded = true;
            setHostId(data.host_id);
          }
        });
    };

    loadHost();

    // Event-driven Realtime on event_room_members (ZERO periodic polling, ZERO REST fan-out):
    // - Initial + reconnect snapshot runs on SUBSCRIBED (2 reads: lg_get_opted_in_users + getMyRoomStatus).
    // - If the channel fails/times out before initial load completes, falls back to REST immediately.
    // - Live INSERT/UPDATE broadcasts patch optedInIds in memory with 0 REST reads.
    const channel = supabase
      .channel(`lg_optin:${eventId}:${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_room_members', filter: `event_id=eq.${eventId}` },
        (payload) => {
          if (!alive || payload.eventType === 'DELETE') return;
          const row = payload.new as { id?: unknown; profile_id?: unknown; opted_in?: unknown } | null;
          setOptedInIds((prev) => applyRoomMemberRealtimePatch(prev, row));
          if (row && row.profile_id === userId && typeof row.id === 'string') {
            setSelfRoomMemberId(row.id);
          }
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void loadRoster();
        } else if (!initialDone && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          void loadRoster();
        }
      });

    const onVisibility = () => {
      if (isHidden()) return;
      if (staleWhileHidden) void loadRoster();
      if (!hostLoaded) loadHost();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

    return () => {
      alive = false;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [enabled, eventId, userId]);

  const selfOptedIn = Boolean(userId && optedInIds.has(userId));
  const isHost = Boolean(userId && hostId && userId === hostId);

  // Two-step P1114 contract:
  // - comprehensionRating === null: confirm opt-in via setRoomOptIn(memberId, true, null)
  // - comprehensionRating !== null: attach rating ONLY via compare-and-set setRoomRating(memberId, true, rating)
  const optInFromCall = useCallback(
    async (comprehensionRating: number | null = null): Promise<boolean> => {
      if (!eventId || !userId) return false;
      let memberId = selfRoomMemberId;
      if (!memberId) {
        const joined = await joinEventRoom(eventId, userName || 'Participant');
        memberId = joined.id;
        setSelfRoomMemberId(memberId);
      }
      if (comprehensionRating === null) {
        await setRoomOptIn(memberId, true, null);
      } else {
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

  const setOptInChoice = useCallback(
    async (optedIn: boolean): Promise<boolean> => {
      if (!eventId || !userId) return false;
      const write = selfWrite.current;
      // Review round 34 (AC 243): opting out drops your card at once; a refused write puts it back.
      // Review round 38: this happens before the join too, so a first opt-out is just as immediate.
      const wasIn = optedInIds.has(userId);
      const seq = ++write.seq;
      // Only the latest write of the roster still on screen may change it (review round 37: a slow opt-out
      // answered after a later opt-in, or after the call moved to another event, must not win).
      const latest = () => selfWrite.current === write && write.seq === seq;
      if (latest()) {
        write.optedIn = optedIn;
        if (!optedIn) setOptedInIds((prev) => withMember(prev, userId, false));
      }
      write.inFlight += 1;
      const prior = write.tail;
      let release = () => {};
      write.tail = new Promise<void>((resolve) => { release = resolve; });
      try {
        await prior;
        let memberId = selfRoomMemberId;
        if (!memberId) {
          const joined = await joinEventRoom(eventId, userName || 'Participant');
          memberId = joined.id;
          if (selfWrite.current === write) setSelfRoomMemberId(memberId);
        }
        await setRoomOptIn(memberId, optedIn, null);
      } catch (err) {
        // Both ways (review round 38): a reload during a refused opt-in may have shown your card from the choice.
        if (latest()) {
          write.optedIn = wasIn;
          setOptedInIds((prev) => withMember(prev, userId, wasIn));
        }
        throw err;
      } finally {
        write.inFlight -= 1;
        release();
      }
      // Applied again on success, both ways: a reconnect reload that read the old row mid-write must not win.
      if (latest()) setOptedInIds((prev) => withMember(prev, userId, optedIn));
      return true;
    },
    [eventId, userId, userName, selfRoomMemberId, optedInIds],
  );

  return {
    hostId,
    isHost,
    optedInIds,
    selfOptedIn,
    rosterLoaded,
    selfRoomMemberId,
    optInFromCall,
    setOptInChoice,
  };
}

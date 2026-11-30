/**
 * @file use-direct-calls.ts
 * @description P1711 D20: every unended call in the person's chats, app-wide, so a direct call can ring on any page. Fed by
 * `chat_calls_mine()` (on subscribe, on each resync, and once for a call event the tab does not know, coalesced to one
 * read in flight) and by the chat channel's live call events. Merged by call id; an ended state always wins, and an
 * ended call leaves the map (its end is handed to `onEnd` once). A failed read is "unknown": the map is kept and the next
 * resync retries.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { whenVisible } from '@/lib/visible-poll';
import { withDeadline } from '@/lib/with-deadline';
import { POLL_READ_DEADLINE_MS } from '@/lib/one-read-at-a-time';
import {
  getCall,
  getMyCalls,
  onChatCall,
  onChatCallGone,
  onChatResync,
  type CallState,
  type ChatCall,
} from '@/app/data/chat-calls';

export interface KnownCall {
  call: ChatCall;
  /** Server time minus this tab's time (D19); 0 until a read with the server's clock arrived. */
  clockOffsetMs: number;
  /** Who is calling, for an incoming ringing call (D20); null otherwise or until the read arrives. */
  callerName: string | null;
  callerAvatarUrl: string | null;
}

/** The later of two copies of one call: fields only ever move forward (rang, answered, ended), so a stale copy cannot
 *  take back what a newer one said. */
export function mergeCall(had: KnownCall | undefined, next: KnownCall): KnownCall {
  if (!had) return next;
  const a = had.call;
  const b = next.call;
  return {
    call: {
      ...b,
      rangAt: b.rangAt ?? a.rangAt,
      answeredAt: b.answeredAt ?? a.answeredAt,
      endedAt: b.endedAt ?? a.endedAt,
      endReason: b.endedAt ? b.endReason : a.endReason,
      people: b.people ?? a.people,
    },
    clockOffsetMs: next.clockOffsetMs || had.clockOffsetMs,
    callerName: next.callerName ?? had.callerName,
    callerAvatarUrl: next.callerAvatarUrl ?? had.callerAvatarUrl,
  };
}

export interface DirectCalls {
  calls: ReadonlyMap<string, KnownCall>;
  /** The latest `calls`, for a handler that reads it after an await (review round 5k: one ref, shared with the flow). */
  callsRef: { readonly current: ReadonlyMap<string, KnownCall> };
  /** Merges a state a ring or respond request returned. */
  merge: (state: CallState) => void;
  /** Re-reads the person's calls now (coalesced). */
  resync: () => void;
  /** The final row of a call this tab saw end, even one it never knew while it ran (a decline that arrived before the
   *  ring's own answer, review round 1 Codex 7). Undefined when this tab saw no end. */
  endedCall: (callId: string) => ChatCall | undefined;
}

/**
 * @param account the signed-in person; another person (or signed out) clears everything and drops reads in flight.
 * @param onEnd called once per call this tab knew of when it ends (by row or because its chat was deleted).
 * @param needsReason whether this tab shows why this call ended (the call it is in, or its own ring): only such a call has
 *   its row read when a calls read no longer returns it (review round 67, Codex 3).
 */
export function useDirectCalls(
  account: string | null,
  onEnd: (call: ChatCall) => void,
  needsReason: (callId: string) => boolean,
): DirectCalls {
  const [calls, setCalls] = useState<ReadonlyMap<string, KnownCall>>(new Map());
  const callsRef = useRef(calls);
  callsRef.current = calls;
  // The calls this tab saw end, with their final row: an end always wins, so a later state for one is ignored.
  const ended = useRef(new Map<string, ChatCall>());
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const open = useRef<AbortController | null>(null);
  // A read asked for while one is out: 'now' when an incoming ring asked (it may read while hidden), 'shown' otherwise, which
  // a hidden tab defers until it is shown (D7, metered rule 3; review round 53, Codex 1).
  const again = useRef<false | 'now' | 'shown'>(false);
  // The incoming rings a queued 'now' read is for: once all have ended, a hidden tab waits for it like any other read (D7;
  // review round 55, Codex 3).
  const nowFor = useRef(new Set<string>());
  const readWhenShownRef = useRef<() => void>(() => undefined);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  const needsReasonRef = useRef(needsReason);
  needsReasonRef.current = needsReason;
  // The reason reads out, one per call (endUnseen, below).
  const reasonReads = useRef(new Map<string, AbortController>());

  const apply = useCallback((incoming: KnownCall) => {
    const id = incoming.call.id;
    if (ended.current.has(id)) return;
    if (incoming.call.endedAt) {
      // An end that came another way first cancels the reason read, so its request does not stay open (review round 67,
      // Gemini 2).
      reasonReads.current.get(id)?.abort();
      reasonReads.current.delete(id);
      const had = callsRef.current.get(id);
      const final = mergeCall(had, incoming).call;
      ended.current.set(id, final);
      setCalls((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      onEndRef.current(final);
      return;
    }
    setCalls((prev) => {
      const merged = mergeCall(prev.get(id), incoming);
      const had = prev.get(id);
      if (had && sameCall(had, merged)) return prev;
      return new Map(prev).set(id, merged);
    });
  }, []);

  // P1711 review round 66 (Codex 1): a call a read no longer returns has ended, but the read cannot say why. Its own row is
  // read first, so an end at the hour or at the month's limit still shows its message with OK (D8) when the row event that
  // carries the reason is late or was lost. One read per such call, deadlined and cancelled like the calls read, and only
  // for a call whose reason this tab shows: any other ends at once, so one read cannot fan out over every call that ended
  // in the person's chats (review round 67, Codex 3). A read already out is left to answer, even once the tab is hidden
  // (round 67, Codex 1). Otherwise a hidden tab (only an incoming ring reads while hidden, D7) ends it at once with no
  // reason: rule 3 allows no further read there.
  const endUnseen = useCallback((k: KnownCall) => {
    const id = k.call.id;
    const byAbsence = (): KnownCall => ({ ...k, call: { ...k.call, endedAt: k.call.endedAt ?? new Date().toISOString() } });
    if (reasonReads.current.has(id)) return;
    if (document.visibilityState === 'hidden' || !needsReasonRef.current(id)) {
      apply(byAbsence());
      return;
    }
    const ac = new AbortController();
    reasonReads.current.set(id, ac);
    // Started inside an async function, so a throw while the request is built is a failed read too.
    void withDeadline((async () => getCall(id, ac.signal))(), POLL_READ_DEADLINE_MS, 'the ended call read').catch(() => null).then((row) => {
      // Cancelled (an account change, or the call's end arrived another way): nothing of it applies.
      if (ac.signal.aborted) return;
      ac.abort();
      reasonReads.current.delete(id);
      apply(row?.endedAt ? { ...k, call: row } : byAbsence());
    });
  }, [apply]);

  const read = useCallback((evenHidden = false, ringId?: string) => {
    if (inFlight.current) {
      if (evenHidden || !again.current) again.current = evenHidden ? 'now' : 'shown';
      if (evenHidden && ringId) nowFor.current.add(ringId);
      return;
    }
    inFlight.current = true;
    const mine = epoch.current;
    // Only calls known before the read started can be judged ended by their absence: one that arrived while the read was
    // out (a ring's own answer) may be newer than the server's snapshot.
    const before = new Set(callsRef.current.keys());
    // A read that never answers is a failed read at its deadline, and is cancelled then, so it cannot hold the guard and
    // every ring behind it, and stalls do not gather open requests (review round 57, Codex 3, Gemini 3). An account switch
    // cancels it too.
    const ac = new AbortController();
    open.current = ac;
    void withDeadline(getMyCalls(ac.signal), POLL_READ_DEADLINE_MS, 'the calls read').catch(() => null).then((list) => {
      // Cancelled before its answer (unmounted, or the account changed): nothing of it applies and nothing queued reads.
      if (ac.signal.aborted) return;
      ac.abort();
      if (open.current === ac) open.current = null;
      // An earlier account's answer leaves the guard alone: the current account's own read may be out (review round 56,
      // Codex 2).
      if (epoch.current !== mine) return;
      inFlight.current = false;
      if (list) {
        const seen = new Set(list.map((c) => c.call.id));
        // A call this tab holds that the read no longer returns has ended (or its chat left my list): the read is the
        // whole set of unended calls I may see. Its reason is read from its own row (review round 66, Codex 1).
        for (const [id, k] of callsRef.current) {
          if (before.has(id) && !seen.has(id)) endUnseen(k);
        }
        list.forEach((c) => apply(c));
      }
      const rings = [...nowFor.current];
      nowFor.current.clear();
      const ringing = rings.length === 0 || rings.some((id) => stillRinging(id, ended.current, callsRef.current, list));
      const next = again.current === 'now' && !ringing ? 'shown' : again.current;
      again.current = false;
      if (next === 'now' || (next && document.visibilityState !== 'hidden')) read(next === 'now');
      else if (next) readWhenShownRef.current();
    });
  }, [apply, endUnseen]);

  useEffect(() => {
    ++epoch.current;
    ended.current.clear();
    open.current?.abort();
    open.current = null;
    // The map is never replaced, so the cleanup below cancels this account's reason reads through the same one.
    const reads = reasonReads.current;
    reads.forEach((ac) => ac.abort());
    reads.clear();
    inFlight.current = false;
    again.current = false;
    nowFor.current.clear();
    setCalls((prev) => (prev.size ? new Map() : prev));
    if (!account) return;
    // D7 (review round 1, Codex 10): a hidden tab reads only for an incoming call (the unknown ringing call below). The
    // first read and the resyncs wait until the tab is shown; several while hidden make one read.
    let waiting: (() => void) | null = null;
    const readWhenShown = () => {
      if (document.visibilityState !== 'hidden') {
        read();
        return;
      }
      if (waiting) return;
      waiting = whenVisible(() => {
        waiting = null;
        read();
      });
    };
    readWhenShownRef.current = readWhenShown;
    readWhenShown();
    // Review round 2 (Codex 7): the incoming rings already read for while hidden, so a ring delivered twice reads once.
    const readFor = new Set<string>();
    const offCall = onChatCall((call) => {
      const known = callsRef.current.get(call.id);
      apply({ call, clockOffsetMs: known?.clockOffsetMs ?? 0, callerName: null, callerAvatarUrl: null });
      if (known || call.endedAt || ended.current.has(call.id)) return;
      // An unknown call needs the caller's name and the server's clock: one read. While hidden, only a live, unanswered
      // direct ring from someone else is read at once (D7's incoming-call exception, metered rule 3); anything else (a
      // group call starting, an answered call, my own ring from another tab) waits until the tab is shown.
      // Classified first, so a ring that arrives while shown and queues behind a read keeps its right to read once the tab
      // is hidden (review round 54, Codex 2).
      const incoming = !!call.ringUntil && !call.answeredAt && call.startedBy !== account;
      if (document.visibilityState !== 'hidden') {
        read(incoming, call.id);
        return;
      }
      if (!incoming) {
        readWhenShown();
        return;
      }
      if (readFor.has(call.id)) return;
      readFor.add(call.id);
      read(true, call.id);
    });
    const offGone = onChatCallGone((id) => {
      const known = callsRef.current.get(id);
      if (known) apply({ ...known, call: { ...known.call, endedAt: new Date().toISOString(), endReason: null } });
    });
    const offResync = onChatResync(readWhenShown);
    return () => {
      // Gone, or about to read for another account: the open read is cancelled, and its answer and any read queued behind
      // it are dropped (review round 58, Codex 2, Gemini 1).
      open.current?.abort();
      open.current = null;
      reads.forEach((ac) => ac.abort());
      reads.clear();
      waiting?.();
      readWhenShownRef.current = () => undefined;
      offCall();
      offGone();
      offResync();
    };
  }, [account, apply, read]);

  // Review round 5f (Gemini NF1): a reply that comes back after the account changed belongs to the old account, so it never
  // enters the next one's calls. Each account gets its own merge, and the one held by a reply checks it is still current.
  const accountNow = useRef(account);
  accountNow.current = account;
  const merge = useCallback((state: CallState) => {
    if (accountNow.current !== account) return;
    apply({ ...state, callerName: null, callerAvatarUrl: null });
  }, [apply, account]);

  const endedCall = useCallback((callId: string) => ended.current.get(callId), []);

  const resync = useCallback(() => read(), [read]);
  return { calls, callsRef, merge, resync, endedCall };
}

/** A ring a queued read is for still rings: not ended, not answered elsewhere (review round 56, Codex 1), and not past
 *  its deadline (review round 57, Codex 2). The read just returned counts too, before its state reaches `known` (review
 *  round 57, Codex 1). A ring this tab cannot see yet is taken as ringing, and so is one whose deadline cannot be judged
 *  on the server's clock yet: a device clock that runs fast would otherwise put off the read for a live ring (review
 *  round 58, Codex 1). */
function stillRinging(
  id: string,
  ended: ReadonlyMap<string, ChatCall>,
  known: ReadonlyMap<string, KnownCall>,
  list: readonly KnownCall[] | null,
): boolean {
  if (ended.has(id)) return false;
  const had = known.get(id);
  const got = list?.find((c) => c.call.id === id);
  const k = got ? mergeCall(had, got) : had;
  const serverClock = !!got || (had?.clockOffsetMs ?? 0) !== 0;
  return !k || (!k.call.answeredAt && (!serverClock || (msUntilDeadline(k) ?? 1) > 0));
}

function sameCall(a: KnownCall, b: KnownCall): boolean {
  const x = a.call;
  const y = b.call;
  return x.rangAt === y.rangAt && x.answeredAt === y.answeredAt && x.people === y.people && x.endedAt === y.endedAt &&
    a.callerName === b.callerName && a.callerAvatarUrl === b.callerAvatarUrl && a.clockOffsetMs === b.clockOffsetMs;
}

/** Milliseconds from now until a call's answer deadline, on this tab's clock; null for a call with none. */
export function msUntilDeadline(k: KnownCall, now: number = Date.now()): number | null {
  if (!k.call.ringUntil) return null;
  return Date.parse(k.call.ringUntil) - (now + k.clockOffsetMs);
}

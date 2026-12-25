/**
 * @file use-incoming-call.ts
 * @description P1711 D21: the person called. The oldest ringing call for this account is the card; the first ringing tab
 * reports `ringing`; the card closes at the server's deadline. Accept takes the microphone first, then `accept`, then
 * connects; Decline sends `decline`. Split from use-direct-call-flow.ts (review round 4, quality ratchet); the effects run
 * in the same order as before.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { currentHandover, endHandover, handedOverCall, holdHandover, subscribeHandover } from '@/lib/store-app-calls';
import { useCallHandover } from './use-call-handover';
import { isIOSDevice } from '@/lib/device/is-ios';
import { primeCallSound } from '@/lib/calls/call-sounds';
import { whenVisible } from '@/lib/visible-poll';
import { getCall, respondCall, type CallState, type ChatCall, type RespondResult } from '@/app/data/chat-calls';
import { onBeforeSignOut, signOutUnderWay } from '@/app/data/before-sign-out';
import { msUntilDeadline, type KnownCall } from './use-direct-calls';
import {
  owe,
  ringLive,
  sendWithRetry,
  type Answering,
  type DirectFlowDeps,
  type InMedia,
  type Incoming,
  type IncomingClosed,
  type Outgoing,
  type Owed,
  type Ref,
} from './direct-call-shared';
import type { HeldMedia } from './use-held-media';

const CLOSED_NOTE_MS = 3000;
/** Review round 5h (Codex 1, Opus F2): how long an Accept still out waits past the deadline for its reply once the channel
 *  shows the call answered (the server may have taken it for this login), before it is given up and hung up. */
const ANSWERED_REPLY_GRACE_MS = 10_000;

type Timer = ReturnType<typeof setTimeout>;

/** An Accept's own deadline (review round 5g: Codex 2, Opus N1, N7). The card's timer stops once the call stops ringing here,
 *  which an answer on the channel does while the Accept's reply is still out; Call would then stay blocked. When it fires
 *  with the Accept still out (`stillOut`), it reads the call's current deadline and re-arms if that is still ahead; a call
 *  the channel shows answered and not ended gets one bounded wait for the reply (round 5h, Codex 1, Opus F2: a late reply
 *  for an Accept the server took is not hung up). Then `giveUp`. */
/** The note after an Accept the server refused as not this person's (CC020, an answered call). The call itself is read:
 *  the answer from the other device may not have reached this tab's list yet. The list is the fallback when that read
 *  fails. Split from accept (review round 5h, quality ratchet). */
async function refusedNote(id: string, callsRef: Ref<ReadonlyMap<string, KnownCall>>): Promise<IncomingClosed> {
  const fresh = await getCall(id);
  const answered = fresh ? !!fresh.answeredAt && !fresh.endedAt : !!callsRef.current.get(id)?.call.answeredAt;
  return answered ? 'elsewhere' : 'ended';
}

/** Settles once the tab is shown, at once if it is. The wait is kept in `waits`, so an account change or a sign-out cancels
 *  it. Review round 5j (Gemini F2): a cancelled wait settles too, so the send sees it is stale and its call is no longer
 *  owed; before, it waited for the tab to be shown. */
function untilShown(waits: Set<() => void>): Promise<void> {
  return new Promise((resolve) => {
    if (document.visibilityState !== 'hidden') return resolve();
    let stop: () => void = () => {};
    const cancel = () => {
      stop();
      resolve();
    };
    stop = whenVisible(() => {
      waits.delete(cancel);
      resolve();
    });
    waits.add(cancel);
  });
}

function watchAcceptDeadline(timers: Set<Timer>, k: KnownCall, callsRef: Ref<ReadonlyMap<string, KnownCall>>, stillOut: () => boolean, giveUp: () => void) {
  let waited = false;
  const arm = (ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!stillOut()) return;
      const live = callsRef.current.get(k.call.id) ?? k;
      const left = msUntilDeadline(live);
      if (left !== null && left > -250) return arm(left + 250);
      if (!waited && live.call.answeredAt && !live.call.endedAt) {
        waited = true;
        return arm(ANSWERED_REPLY_GRACE_MS);
      }
      giveUp();
    }, Math.max(0, ms));
    timers.add(timer);
  };
  arm((msUntilDeadline(k) ?? 0) + 250); // a ringing call always has its deadline (oldestRinging)
}

/** The incoming card's own state: Accept in flight (or the microphone refused), the calls put away, the closed note.
 *  Declared before the call list is read, since a call's end (onEnd) and an account change both clear it. */
export function useIncomingState() {
  const [answering, setAnswering] = useState<Answering | null>(null);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [incomingClosed, setIncomingClosed] = useState<IncomingClosed | null>(null);
  const hide = useCallback((callId: string) => {
    setGone((prev) => (prev.has(callId) ? prev : new Set(prev).add(callId)));
  }, []);
  /** The account changed: nothing of the old account's calls stays. */
  const reset = useCallback(() => {
    setAnswering(null);
    setGone(new Set());
    setIncomingClosed(null);
  }, []);
  // Review round 5 (Gemini 1): one function for the whole life of the hook, like the others here.
  const clearClosed = useCallback(() => setIncomingClosed(null), []);
  return { answering, setAnswering, gone, hide, incomingClosed, setIncomingClosed, clearClosed, reset };
}

export type IncomingState = ReturnType<typeof useIncomingState>;

interface Args {
  account: string | null;
  calls: ReadonlyMap<string, KnownCall>;
  callsRef: Ref<ReadonlyMap<string, KnownCall>>;
  state: IncomingState;
  merge: (state: CallState) => void;
  endedCall: (id: string) => ChatCall | undefined;
  dRef: Ref<DirectFlowDeps>;
  outRef: Ref<Outgoing | null>;
  inSeq: Ref<number>;
  inMedia: Ref<InMedia | null>;
  /** Whether the held media are a connecting direct call's (use-direct-call-flow): an Accept takes them over. */
  joinMedia: Ref<boolean>;
  media: Pick<HeldMedia, 'wantVideo' | 'setCameraRefused' | 'clearPreMute' | 'takeMedia'>;
  releaseForIncoming: () => void;
  connectTo: (callId: string, conversationId: string, video?: boolean) => void;
  /** Calls an Accept of mine may have answered while a request about them is out: page close and sign-out hang them up. */
  owed: Owed;
}

/** The oldest call ringing for this account that was not started by it, answered, ended, or put away. */
function oldestRinging(account: string | null, calls: ReadonlyMap<string, KnownCall>, gone: ReadonlySet<string>): KnownCall | undefined {
  if (!account) return undefined;
  let best: KnownCall | undefined;
  for (const k of calls.values()) {
    const c = k.call;
    if (!c.ringUntil || c.answeredAt || c.endedAt || c.startedBy === account || gone.has(c.id)) continue;
    if (!best || c.startedAt < best.call.startedAt) best = k;
  }
  return best;
}

/** P1918: the call the server shows answered while the reply to this tab's Accept is still out. Its card stays, still
 *  answering, until that reply opens the call, or the page under it would show in between. An Accept not sent yet (the
 *  browser still asks for the microphone) took nothing: the call was answered on another device, and the card closes. */
function takenCall(answering: Answering | null, accept: InMedia | null, calls: ReadonlyMap<string, KnownCall>, gone: ReadonlySet<string>): KnownCall | undefined {
  if (!answering || answering.micBlocked || gone.has(answering.callId)) return undefined;
  if (accept?.callId !== answering.callId || !accept.sent) return undefined;
  const k = calls.get(answering.callId);
  return k?.call.answeredAt && !k.call.endedAt ? k : undefined;
}

/** What the card shows of a call: ringing, or `answered` with this tab's Accept still out (takenCall). */
function incomingCard(k: KnownCall, answering: Answering | null, handedOver: string | null, answered: boolean, noticeOnly: boolean): Incoming {
  const { id, conversationId, video } = k.call;
  const mine = answering?.callId === id ? answering : null;
  return {
    callId: id,
    conversationId,
    video,
    callerName: k.callerName,
    callerAvatarUrl: k.callerAvatarUrl,
    noticeOnly,
    answering: (!!mine && !mine.micBlocked) || handedOver === id,
    ...(answered && { answered: true }),
    micBlocked: !!mine && mine.micBlocked,
  };
}

export function useIncomingCall(a: Args) {
  const { calls, merge, endedCall, dRef, inSeq, media } = a;
  const { gone, hide, answering, setAnswering, incomingClosed, setIncomingClosed } = a.state;
  const { callsRef, outRef, inMedia, joinMedia, releaseForIncoming, connectTo, owed } = a;
  // The held media's members are stable (refs and callbacks); the object holding them is new each render.
  const { wantVideo, setCameraRefused, clearPreMute, takeMedia } = media;
  const ringingIn = oldestRinging(a.account, calls, gone);
  const inId = ringingIn?.call.id ?? null;
  const ios = isIOSDevice();

  // The ringing report: once per call whose row has no rang_at (the server ignores the second).
  const reported = useRef(new Set<string>());
  const inRang = ringingIn?.call.rangAt ?? null;
  useEffect(() => {
    if (!inId || inRang || ios || reported.current.has(inId)) return;
    reported.current.add(inId);
    void respondCall(inId, 'ringing').then((r) => {
      if (r.ok) merge(r.state);
    });
  }, [inId, inRang, ios, merge]);

  // Review round 5g (Codex 3, Gemini 3, GLM 1, Opus N4): what an Accept sends later belongs to the account that pressed it.
  // An account change or this hook's unmount (sign-out remounts the provider) moves the epoch and clears the Accept timers,
  // so nothing of the old account's is sent in the next one's name.
  const epoch = useRef(0);
  const [timers] = useState(() => new Set<Timer>());
  const [waits] = useState(() => new Set<() => void>());
  /** P1921: the handed-over call this tab's Accept started for (use-call-handover.ts ends the hand-over when it resolves). */
  const handoverStarted = useRef<string | null>(null);
  const endAccount = useCallback(() => {
    // A counter, not a page element: bumping it here makes every Accept still out for this account stale.
    ++epoch.current;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    for (const stop of waits) stop();
    waits.clear();
  }, [timers, waits]);
  useEffect(() => endAccount, [a.account, endAccount]);
  // Review round 5i (Codex 3, Gemini F1): a sign-out from this tab ends my calls first (use-call-unload), so from that
  // moment an Accept's late reply or a hang-up's retry is stale too, rather than only once the account has changed.
  // Review round 5k (Codex 2, Gemini 4): an Accept the sign-out made stale no longer shows as answering, so if the
  // sign-out itself fails the still-ringing card can be accepted again.
  // P1921 review: a hand-over belongs to the account signing out; left in place it would show to the next one.
  useEffect(() => onBeforeSignOut(() => {
    endAccount();
    setAnswering(null);
    const h = currentHandover();
    if (h) endHandover(h.id);
  }), [endAccount, setAnswering]);
  /** Ends a call an Accept of mine may have answered, while its account is still the one here. The server ends it for the
   *  person called only from the login session that answered (review round 5g, Codex 1): an Accept that lost to another of
   *  their devices cannot end the call there. Review round 5h: in a hidden tab it waits to be shown (Codex 2, metered rule
   *  3), and until it settles the call is owed, so a page close or a sign-out meanwhile hangs it up (Gemini 2, GLM 2). */
  const hangUpMine = useCallback((id: string, e: number) => {
    // Review round 5j (Gemini F2): a reply after a sign-out ended my calls owes nothing (that step hung them up).
    if (epoch.current !== e) return;
    const release = owe(owed, id);
    // Review round 5i (Codex 2): its retry waits to be shown too.
    void sendWithRetry(id, 'hang_up', () => epoch.current === e, () => untilShown(waits)).finally(release);
  }, [owed, waits]);
  /** An Accept's reply that came after the Accept was dropped: a call the server took anyway is hung up. */
  const endIfTaken = useCallback((r: RespondResult, id: string, e: number) => {
    if (r.ok && r.status === 'answered') hangUpMine(id, e);
  }, [hangUpMine]);

  // Review round 5f (Codex 1, Gemini NF2): an Accept still waiting when its card closes at the deadline, or when the call
  // ends, is over. Its media go and Call works again at once, rather than when (or if) its reply comes. If the accept had
  // reached the server, which may have taken it, the call is hung up, so nobody is left connecting alone.
  const abandonAccept = useCallback((id: string, hangUp: boolean) => {
    const m = inMedia.current;
    if (m?.callId !== id) return false;
    ++inSeq.current;
    releaseForIncoming();
    setAnswering((s) => (s?.callId === id ? null : s));
    // In the Accept's own account: after a sign-out ended my calls (endAccount), it sends nothing (review round 5i).
    if (hangUp && m.sent) hangUpMine(id, m.epoch);
    return true;
  }, [inMedia, inSeq, releaseForIncoming, setAnswering, hangUpMine]);
  useEffect(() => {
    const id = inMedia.current?.callId;
    if (id && endedCall(id) && abandonAccept(id, false)) setIncomingClosed('ended');
  }, [calls, inMedia, endedCall, abandonAccept, setIncomingClosed]);

  // The callee's own deadline (D19): the card closes at ring_until, whatever it heard. An Accept still out has its own
  // deadline timer (accept, below), which outlives the card. Review round 5i (Codex 4): an Accept of it still out is given
  // up here as that timer would give it up (the call still shows ringing, so it gets no wait), since a correction may
  // have moved the deadline earlier than the one that timer is set for.
  const inDeadline = ringingIn ? msUntilDeadline(ringingIn) : null;
  useEffect(() => {
    if (!inId || inDeadline === null) return;
    const t = setTimeout(() => {
      hide(inId);
      setAnswering((s) => (s?.callId === inId ? null : s));
      if (abandonAccept(inId, true)) setIncomingClosed('ended');
    }, Math.max(0, inDeadline + 250));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inId, ringingIn?.clockOffsetMs, hide]);

  useEffect(() => {
    if (!incomingClosed) return;
    const t = setTimeout(() => setIncomingClosed(null), CLOSED_NOTE_MS);
    return () => clearTimeout(t);
  }, [incomingClosed, setIncomingClosed]);

  const accept = useCallback(() => {
    const k = ringingIn;
    // Review round 5m coverage (Gemini 5): an Accept during a sign-out would answer for a login about to be deleted.
    if (!k || signOutUnderWay() || (answering?.callId === k.call.id && !answering.micBlocked)) return;
    const { id, conversationId, video } = k.call;
    const wasBusy = dRef.current.busy;
    const mine = ++inSeq.current;
    // Review round 3 (Opus 4): with no ring of mine going out, a Mute from an earlier unanswered ring is not carried in
    // (the card has no mute control that would show it). With one going out, its Mute is on screen and stays.
    if (!ringLive(outRef.current)) clearPreMute();
    // Review round 3 (Opus 5), round 5d (Opus N4-N7): what this Accept takes is recorded (InMedia), so one that does not go
    // ahead gives back exactly that. A direct call still connecting hands its media over, as to a ring of mine, so its
    // failure meanwhile does not stop the media this call joins with.
    const prev = inMedia.current;
    const e = epoch.current;
    // Review round 5h (Gemini 1, Opus F4): an earlier Accept of another call that reached the server is dropped now and hung
    // up at once, since its reply may never come. Review round 5n: if the server never took that accept, the hang-up ends
    // the call still ringing as missed, which is what dropping it means (round 5m, migration 20261125234241).
    if (prev?.sent && prev.callId !== id) hangUpMine(prev.callId, e);
    const rec: InMedia = { callId: id, sent: false, opened: prev?.opened ?? null, joinOwned: joinMedia.current || !!prev?.joinOwned, epoch: e };
    inMedia.current = rec;
    joinMedia.current = false;
    primeCallSound();
    // P1921: a call the phone handed over stays shown as connecting until this Accept resolves (use-call-handover.ts).
    // Only once the app confirmed it: an unconfirmed hand-over keeps its timer, so it still ends by itself.
    const h = currentHandover();
    if (h?.id === id && h.confirmed) {
      holdHandover(id);
      handoverStarted.current = id;
    }
    setAnswering({ callId: id, micBlocked: false, busy: wasBusy });
    watchAcceptDeadline(timers, k, callsRef, () => inMedia.current === rec, () => {
      if (abandonAccept(id, true)) setIncomingClosed('ended');
    });
    void (async () => {
      const got = await takeMedia(video, false, () => inSeq.current === mine, true);
      if (inSeq.current !== mine) return;
      if (!got) {
        // Review round 5e (Gemini 1): nothing is in flight any more, so the Accept's record goes (Call is blocked while
        // it stands) and a call still connecting gets its media back. Another Accept starts a new record.
        releaseForIncoming();
        setAnswering({ callId: id, micBlocked: true, busy: wasBusy });
        return;
      }
      if (got.opened) rec.opened = got.opened;
      rec.sent = true;
      // Review round 5h (Gemini 2, GLM 2): owed until its reply is handled, so a page close or sign-out meanwhile hangs it up.
      const release = owe(owed, id);
      const r = await respondCall(id, 'accept');
      release();
      if (inSeq.current !== mine || inMedia.current !== rec) {
        // Review round 5g (Codex 1, Opus N5): an Accept dropped while out (its deadline, Decline, another Accept, an account
        // change) that the server took anyway is hung up, in its own account's name. A hang-up sent when it was dropped
        // may have reached the server before the accept did, and been refused then.
        endIfTaken(r, id, e);
        return;
      }
      // Review round 5h (Opus F4): a reply lost on the way may hide an accept the server took; it is hung up blind.
      if (!r.ok && r.reason === 'failed') hangUpMine(id, e);
      if (r.ok) merge(r.state);
      // Review round 2 (Codex 2): the caller hung up after the server took the Accept, and that end reached this tab before
      // the Accept's own answer. The call is over: the card says so, and a call this tab is in stays as it is.
      const endedMeanwhile = r.ok && r.status === 'answered' && !!endedCall(id);
      if (!r.ok || r.status !== 'answered' || endedMeanwhile) {
        releaseForIncoming();
        setAnswering(null);
        hide(id);
        const note = !r.ok && r.reason === 'not_yours' ? await refusedNote(id, callsRef) : 'ended';
        if (inSeq.current !== mine) return;
        setIncomingClosed(note);
        return;
      }
      hide(id);
      setAnswering(null);
      // The server took it: this call's video choice and camera note are now the ones shown (review round 5c, Opus L-1).
      wantVideo.current = got.video;
      setCameraRefused(got.refused);
      // "End and accept": the new call is accepted first; connectTo then ends the old one (hung up if it was direct).
      connectTo(id, conversationId, got.video);
    })();
  }, [ringingIn, answering, wantVideo, setCameraRefused, clearPreMute, takeMedia, merge, endedCall, releaseForIncoming, hide, setIncomingClosed, connectTo, dRef, inSeq, outRef, inMedia, joinMedia, callsRef, setAnswering, abandonAccept, endIfTaken, timers, hangUpMine, owed]);

  const taken = takenCall(answering, inMedia.current, calls, gone);
  const takenId = taken?.call.id ?? null;

  /** Declines one call by id: the card's Decline, and P1921's red button on a handed-over call, which may not be in the
   *  call list yet. */
  const declineCall = useCallback((id: string) => {
    // Review round 2 (Codex 3): the microphone and camera held for a call of mine still going out stay with it.
    // Review round 5g (Codex 1): an Accept of this call still out is dropped as at its deadline. The server refuses a decline
    // of a call it has answered, so one it took is hung up instead.
    // Review round 5h (Opus F5): an Accept of ANOTHER call still out is left alone, with its media: declining this one
    // must not end the call the person accepted.
    // Review round 5n (Opus 1): the decline goes first, and the hang-up only if it did not end the call (the server took
    // the Accept, or the decline failed). Sent first, the hang-up would end a call still ringing as missed, so the caller
    // would read "No answer" for a call the person declined.
    const m = inMedia.current;
    const sentEpoch = m?.callId === id && m.sent ? m.epoch : null;
    if (m?.callId === id) abandonAccept(id, false);
    else if (!m) {
      ++inSeq.current;
      releaseForIncoming();
    }
    hide(id);
    setAnswering((s) => (s?.callId === id ? null : s));
    // Review round 5o (Gemini 1): owed while the decline is out, as the Accept was, so a page close or a sign-out before its
    // reply still hangs up a call the server may have taken (the Accept's own hold ends with its reply).
    const release = sentEpoch !== null ? owe(owed, id) : null;
    // Review round 5o (Gemini 3): its retry belongs to the account that pressed Decline; an account change stops it.
    const e = epoch.current;
    void sendWithRetry(id, 'decline', () => epoch.current === e).then((r) => {
      if (r.ok) merge(r.state);
      if (sentEpoch !== null && !(r.ok && r.status === 'ended')) hangUpMine(id, sentEpoch);
    }).finally(() => release?.());
  }, [hide, merge, releaseForIncoming, inSeq, inMedia, setAnswering, abandonAccept, hangUpMine, owed]);

  const decline = useCallback(() => {
    // P1918: once the server has answered my Accept (its reply still out) the call no longer rings, but its card is up.
    const id = inId ?? takenId;
    if (id) declineCall(id);
  }, [inId, takenId, declineCall]);

  const dismissIncoming = useCallback(() => {
    if (inId) hide(inId);
  }, [inId, hide]);

  // P1738: accepted on the phone's own call screen and being answered here: shown as answering, never as a new ring.
  const handedOver = useSyncExternalStore(subscribeHandover, handedOverCall, () => null);
  const shown = ringingIn ?? taken; // a call ringing now is the one to answer
  const incoming = shown ? incomingCard(shown, answering, handedOver, shown === taken, ios) : null;
  // P1921: and drawn as connecting, with its own way out, until this tab's Accept hands it to the call screen.
  const { handover, handoverPending, giveUpHandover } = useCallHandover({
    calls, endedCall, answering, started: handoverStarted, setIncomingClosed, declineCall,
  });

  return { incoming, accept, decline, dismissIncoming, handover, handoverPending, giveUpHandover };
}

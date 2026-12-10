/**
 * @file use-call-unload.ts
 * @description P1711 D22: what page close and an account change end, with requests that outlive the page. Split from
 * use-direct-call-flow.ts (review round 5g, quality ratchet).
 */
import { useEffect, useRef, useState } from 'react';
import { respondCallOnUnload, type RingResult } from '@/app/data/chat-calls';
import { onBeforeSignOut } from '@/app/data/before-sign-out';
import { endOnUnload, takeOwed, type Ending, type LeftToRing, type Outgoing, type Owed, type Ref } from './direct-call-shared';

/** Review round 5d (Opus N8): a ring at No answer may still have its expire reply out. If the other person answered at the
 *  last moment, that reply's hang-up would come after the page or the account is gone, so the call is ended now (the
 *  server refuses a hang-up of a call that already ended). */
const lateAnswer = (out: Outgoing | null, ending: Ending) => (out?.phase === 'no_answer' && ending.has(out.callId) ? out.callId : null);

/** The call, unless its cancel is already out (endOnUnload sends that one again). */
const uncancelled = (ending: Ending, id: string | null | undefined) => (id && ending.get(id)?.action !== 'cancel' ? id : null);

/** Page close or an account change: a ring of mine the server already has (calling, ringing) is cancelled, then each call
 *  that may be answered (`ids`, a late answer at No answer) and each cancel or expiry still out are ended (endOnUnload).
 *  Settles once every request has. `left`: a call left to a new ring (a last-moment answer, or a call a stale ring of
 *  mine rang); one that may still be unanswered is cancelled too, since a hang-up of it is refused (review round 5l, Opus N3). */
export function endMineOnUnload(token: string | null, ending: Ending, out: Outgoing | null, left: LeftToRing | null, ...ids: (string | null | undefined)[]) {
  const sent: Promise<unknown>[] = [];
  // Review round 5f (Codex 2): a ring whose cancel is already recorded is cancelled once, by endOnUnload. Review round 5u
  // (Codex 2): an expiry recorded for it is not enough (one sent early changes nothing), so the ring is cancelled too.
  const ringId = token ? uncancelled(ending, out?.phase === 'calling' || out?.phase === 'ringing' ? out.callId : null) : null;
  if (token && ringId) sent.push(respondCallOnUnload(ringId, 'cancel', token));
  // Review round 5t (Codex 2): a hidden tab keeps a handed-on call recorded until shown, and the newer ring's reply can
  // name that same call; cancelled once above, it is not cancelled again here.
  // Review round 5v (Gemini 4, Codex 3): as for the ring above, only a cancel already out stops it, never an expiry.
  // Review round 5x (Codex 1): a handed-on call this tab has joined, before the effect that lets go of it has run, is
  // hung up below as the direct call; a cancel as well would be a second request for it.
  const leftId = token && left?.unanswered && left.id !== ringId && !ids.includes(left.id) ? uncancelled(ending, left.id) : null;
  if (token && leftId) sent.push(respondCallOnUnload(leftId, 'cancel', token));
  // Review round 5w (Codex 2): a call cancelled here needs nothing more, so its recorded expiry is neither sent again nor
  // hung up below: 1 request for it, not 3.
  [ringId, leftId].forEach((id) => id && ending.delete(id));
  // Review round 5n (Gemini 1): a left call that may be unanswered is my own ring, so the cancel above ends it either way
  // (a cancel that crossed the answer means hang up, L2). A hang-up as well is a second request for the same end; review
  // round 5u (Gemini 3, Codex 3): so is one for a late answer to that same call at No answer.
  // Review round 5x (Gemini 1): only while its expiry is still out. No answer shown after that reply (or after the call
  // ended as missed) has nothing to end, and a caller's hang-up of a call never answered is refused (an error line).
  const late = lateAnswer(out, ending);
  sent.push(endOnUnload(token, ending, ...ids, left?.unanswered ? null : left?.id, late === leftId ? null : late));
  return Promise.allSettled(sent);
}

/** Review round 5n (Codex 1): ring requests of mine still out are taken, and the call each reply names ended as a page
 *  close would. Both a sign-out and an account change run this, so a ring sent in the last account's name never rings on. */
export function endPendingRings(token: string | null, rings: PendingRings) {
  const taken = [...rings];
  rings.clear();
  return Promise.allSettled(taken.map((ring) => ring.then((r) => endRingReply(token, r))));
}

/** What page close and sign-out act on after the fact: the last access token (kept through a sign-out, so the old account's
 *  calls end in its own name), a last-moment answer left to a new ring, the cancels and expiries still out, and the calls
 *  an Accept of mine may have answered while a request about them is out (review round 5h: Owed). */
export function useUnloadState(accessToken: string | null, account: string | null) {
  const tokenRef = useRef(accessToken);
  // Review round 5f (Opus F4): signing straight into another account renders the new token before the old account's
  // cleanup runs, so the token moves to the new account only after that cleanup (effects end before new ones start).
  const owner = useRef(account);
  if (owner.current === account) tokenRef.current = accessToken ?? tokenRef.current;
  useEffect(() => {
    // Review round 5g (Gemini 2): a new account starts from its own token (none yet included), never the last one's.
    tokenRef.current = owner.current === account ? accessToken ?? tokenRef.current : accessToken;
    owner.current = account;
  }, [account, accessToken]);
  const leftToRing = useRef<LeftToRing | null>(null);
  const [ending] = useState<Ending>(() => new Map());
  const [owed] = useState<Owed>(() => new Map());
  const [pendingRings] = useState<PendingRings>(() => new Set());
  return { tokenRef, leftToRing, ending, owed, pendingRings };
}

/** The call a ring request's reply names, ended as a page close would: a ring still ringing is cancelled. */
function endRingReply(token: string | null, r: RingResult) {
  if (!token || !r.ok) return undefined;
  if (r.status === 'ringing') return respondCallOnUnload(r.state.call.id, 'cancel', token);
  // Review round 5j (Opus N2, Codex 3, Gemini F4): an answered reply is hung up only when this ring answered it (both
  // pressed Call, D17). A call answered before, on another device of mine (D8), goes on there.
  if (r.status === 'answered' && r.answeredHere) return respondCallOnUnload(r.state.call.id, 'hang_up', token);
  return undefined;
}

/** Review round 5i (Opus F3): a ring's request, kept in `pending` while out, so a sign-out meanwhile ends the call its
 *  reply names (useSignOutEnds). Null when a sign-out took it: it has ended that call, and the ring sends nothing more.
 *  Review round 5j (Opus N1, Codex 1): each request is kept on its own, so a second ring never hides the first one's
 *  reply; only a sign-out takes one out before its reply. */
export async function trackRing(pending: PendingRings, req: Promise<RingResult>): Promise<RingResult | null> {
  pending.add(req);
  const res = await req;
  return pending.delete(req) ? res : null;
}

/** Review round 5j (Opus F1, Gemini F1-B): the direct call to end. One this tab is still joining that was already
 *  answered on another device of mine (D8) is that device's call, so a page close or a sign-out here leaves it alone. */
function directToEnd(m: Pick<Mine, 'directRef' | 'rejoined'>) {
  const id = m.directRef.current;
  return id && id !== m.rejoined.current ? id : null;
}

/** Review round 5k (Codex 4, Gemini 1): the account cleanup takes the direct call by the same rule, so an account switch
 *  while a takeover is still connecting leaves the other device's call alone, as a page close and a sign-out do. */
export function takeDirectToEnd(directRef: Ref<string | null>, rejoined: Ref<string | null>) {
  const id = directToEnd({ directRef, rejoined });
  directRef.current = null;
  return id;
}

/** What is ended on page close, and before a sign-out: everything of mine the server may still have going. */
interface Mine {
  tokenRef: Ref<string | null>;
  outRef: Ref<Outgoing | null>;
  directRef: Ref<string | null>;
  /** The call this tab is joining as a takeover (D8) until it is in it; null otherwise. */
  rejoined: Ref<string | null>;
  /** P1793: this tab is in the direct call with the other person, so closing the page only leaves it. */
  leavesOnly: () => boolean;
  leftRef: Ref<LeftToRing | null>;
  owed: Owed;
  ending: Ending;
}
/** Ring requests of mine still out (review round 5i, Opus F3): a sign-out meanwhile waits for each and ends its call. */
export type PendingRings = Set<Promise<RingResult>>;

/** Page close (D22): cancel a call still ringing, hang up an answered one; keepalive, fire-and-forget. P1793: a page in
 *  the call with the other person only leaves it (the engine leaves with the page); the call goes on for them. */
export function usePageCloseEnds(m: Mine) {
  const { tokenRef, outRef, directRef, rejoined, leftRef, owed, ending, leavesOnly } = m;
  useEffect(() => {
    const onHide = (e: PageTransitionEvent) => {
      if (e.persisted) return; // kept in the back-forward cache: the page is not gone
      const token = tokenRef.current;
      if (!token) return;
      // Review round 5c (Gemini delta 2): with a last-moment answer still waiting on a new ring that never reached the server.
      // Review round 5e (Gemini 6, Opus N8 residual): and a cancel or an expiry whose reply is still out.
      // Review round 5h (Gemini 2, GLM 2, Opus F4): and every call an Accept of mine may have answered, not only the newest.
      void endMineOnUnload(token, ending, outRef.current, leftRef.current, leavesOnly() ? null : directToEnd({ directRef, rejoined }), ...takeOwed(owed));
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [tokenRef, outRef, directRef, rejoined, leftRef, owed, ending, leavesOnly]);
}

/** Review round 5h (Opus F3): a sign-out from this tab ends my calls first, while the login session they are sent from
 *  still exists (the sign-out deletes it on the server before the app hears of it, and the server refuses a request from
 *  a session that has gone). What is sent is taken, so the account cleanup after the sign-out sends none of it again.
 *  `bump` makes replies still in flight stale, as the account cleanup does, and clears the state the refs are read back
 *  from on each render. `rings`: ring requests still out (trackRing). */
export function useSignOutEnds(m: Mine, bump: () => void, rings: PendingRings) {
  const { tokenRef, outRef, directRef, rejoined, leftRef, owed, ending } = m;
  useEffect(
    () =>
      onBeforeSignOut(() => {
        const out = outRef.current;
        outRef.current = null;
        const direct = directToEnd({ directRef, rejoined });
        bump();
        directRef.current = null;
        const left = leftRef.current;
        leftRef.current = null;
        // Review round 5i (Opus F3): a ring whose request is still out has no call to cancel yet; its reply names it.
        // Taken here, so the ring itself sends nothing more for it.
        const token = tokenRef.current;
        return Promise.allSettled([endMineOnUnload(token, ending, out, left, direct, ...takeOwed(owed)), endPendingRings(token, rings)]);
      }),
    [tokenRef, outRef, directRef, rejoined, leftRef, owed, ending, rings, bump],
  );
}

/** Page close and a sign-out from this tab: each ends everything of mine the server may still have going. */
export function useCallEnds(m: Omit<Mine, 'leavesOnly'>, bump: () => void, rings: PendingRings, leavesOnly: () => boolean) {
  const mine = { ...m, leavesOnly };
  usePageCloseEnds(mine);
  useSignOutEnds(mine, bump, rings);
}

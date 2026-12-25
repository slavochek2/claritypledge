/**
 * @file direct-call-shared.ts
 * @description P1711 D16-D23: the direct call flow's types and its plain helpers (the replies with one retry, taking a
 * ring back, stopping a stream). Split from use-direct-call-flow.ts (review round 4, quality ratchet); that file
 * re-exports the types, so importers are unchanged.
 */
import { useCallback, useRef, useState, type MutableRefObject } from 'react';
import type { CallFailure, CallStatus, JoinOptions } from '@/lib/calls/use-call';
import type { DirectDeparture, DirectLeave } from './use-direct-leave';
import { respondCall, respondCallOnUnload, type CallState, type ChatCall, type RespondAction, type RespondResult, type RingRefusal, type RingResult } from '@/app/data/chat-calls';
import { signOutsStarted, signOutUnderWay } from '@/app/data/before-sign-out';
import { whenVisible } from '@/lib/visible-poll';
import type { KnownCall } from './use-direct-calls';
import type { HandoverView } from './use-call-handover';

export type OutgoingPhase = 'starting' | 'calling' | 'ringing' | 'declined' | 'busy' | 'no_answer' | 'refused';

export interface Outgoing {
  conversationId: string;
  video: boolean;
  callId: string | null;
  phase: OutgoingPhase;
  /** Why it was refused (phase `refused`): the ring's refusal, or the microphone. */
  refusal: RingRefusal | 'mic_refused' | null;
  /** P1805 S4: a `too_many` refusal's deadline on this tab's clock (ms), when the server named one; the screen counts
   *  down to it and then offers Call again. Absent: the refusal is final, Close only. */
  retryAt?: number;
  /** Phase `starting` only: the microphone is taken and the ring's request has gone to the server (review round 5k). */
  sent?: boolean;
}

export interface Incoming {
  callId: string;
  conversationId: string;
  video: boolean;
  callerName: string | null;
  callerAvatarUrl: string | null;
  /** iPhone or iPad (D13): a notice only, no sound, no ringing report. */
  noticeOnly: boolean;
  answering: boolean;
  /** P1918: the server has answered it for this Accept, whose own reply is still out: the card stays, the ring stops. */
  answered?: boolean;
  /** The microphone was refused on Accept: the card shows help and keeps ringing to the deadline. */
  micBlocked: boolean;
}

/** The outgoing state of a refused ring. P1805 S4: a `too_many` refusal's wait counts from when the reply arrived, on
 *  this tab's clock, so no server clock is involved. */
export function refusedRing(conversationId: string, video: boolean, res: Extract<RingResult, { ok: false }>): Outgoing {
  const retryAt = res.retryAfterS === undefined ? undefined : Date.now() + res.retryAfterS * 1000;
  return { conversationId, video, callId: null, phase: 'refused', refusal: res.reason, retryAt };
}

/** Why an incoming card closed without connecting, shown briefly (D21's refused accept). */
export type IncomingClosed = 'ended' | 'elsewhere';

export interface DirectFlow {
  calls: ReadonlyMap<string, KnownCall>;
  outgoing: Outgoing | null;
  incoming: Incoming | null;
  incomingClosed: IncomingClosed | null;
  /** The answered direct call this tab is connected to (or connecting to). */
  directCallId: string | null;
  /** The caller's own camera while ringing (video calls); null otherwise. */
  preview: MediaStream | null;
  /** The camera was refused for a video call: it goes on with the camera off, and the screen says so. */
  cameraRefused: boolean;
  /** `onStart`: runs once the ring goes ahead, before the microphone is asked for (D2: a dictation stops first). */
  ring: (conversationId: string, video: boolean, onStart?: () => void) => void;
  /** Cancel while ringing, or Close on an outcome. */
  closeOutgoing: () => void;
  accept: () => void;
  decline: () => void;
  dismissIncoming: () => void;
  /** P1921: a call accepted on the phone's own call screen, shown as connecting until this tab's Accept hands it to the
   *  call screen (use-call-handover.ts); null otherwise. */
  handover: HandoverView | null;
  /** P1921: the connecting screen's red button: declines the handed-over call, even before the call list has it. */
  /** The call whose hand-over the app has not confirmed yet: its ordinary card is not drawn meanwhile (P1921). */
  handoverPending: string | null;
  giveUpHandover: () => void;
  clearIncomingClosed: () => void;
  /** Ends the direct call for both (D23); a no-op when not in one. Returns once the request is sent. */
  hangUpDirect: () => void;
  /** Leaves the direct call by a named reason (P1920): a red-button press or a switch to another call ends it for both;
   *  a declined join notice keeps P1793's leave (only this tab goes while the other person is in the call). */
  leaveDirect: (departure: DirectDeparture) => DirectLeave;
  /** P1793: back into the direct call this tab left (by id), muted as it was. */
  rejoinDirect: (callId: string, conversationId: string, muted: boolean) => void;
  /** D24: Mute and Camera while ringing act on the held microphone and camera, and carry over to the call. */
  preMuted: boolean;
  togglePreMute: () => void;
  /** The caller's camera is on while ringing (a video call, or turned on while ringing). */
  preCameraOn: boolean;
  /** P1918: whether an answered call not connected yet will turn the camera on, and the press that changes it. */
  joinCameraOn: boolean;
  toggleJoinCamera: () => Promise<void>;
  togglePreCamera: () => void;
  /** P1777 D1: a camera chosen on the ringing screen. On: the preview moves to it (the old one stays if it fails). Off:
   *  remembered only, and it stays off. */
  switchPreCamera: (deviceId: string) => Promise<boolean>;
}

export interface DirectFlowDeps {
  account: string | null;
  accessToken: string | null;
  /** The tab is in (or joining, or leaving) an engine call. */
  busy: boolean;
  /** Joins this chat's call through the engine; leaves any other call first. */
  /** `muted`: a mute chosen while it rang goes out from the first publish. */
  connect: (conversationId: string, opts?: JoinOptions) => Promise<void>;
  leaveEngine: () => Promise<void>;
  /** Review round 2 (Codex 5): leaves the engine call as ended by the server, so the screen shows the end message, with OK.
   *  The call and its reason are known here, so the message needs no second read (review round 67, Codex 2), and the
   *  ended call leaves the chat's running calls (review round 68, Gemini 1). */
  endedByServer: (call: ChatCall, reason: 'hour' | 'budget') => Promise<void>;
  /** The engine call's status: held media is let go once a join this hook started is up or has given up. */
  engineStatus: CallStatus;
  /** P1793: why the engine call ended, when it failed: a lost connection lets go of the direct call without a hang-up. */
  engineFailure: CallFailure | null;
  /** P1793: someone else is in the engine call now, so a Leave or a page close leaves it to them. */
  othersHere: boolean;
  /** Turns the camera on once connected, for a video call. */
  turnCameraOn: () => Promise<void>;
  cameraOn: boolean;
  muted: boolean;
  toggleMute: () => Promise<void> | void;
  /** Any end of the call this tab is in other than the hour or the month's limit: the provider says it ("The call has
   *  ended."), leaves the engine and closes the end message (D23). The ended call goes with it, so it leaves its chat's
   *  running calls (review round 69, Codex 2, Gemini 1); a message the engine's own end already shows stays (round 70). */
  quietEnd: (ended: ChatCall) => void;
}

/** Where the person called is on Accept: answering (the microphone and the accept in flight), or refused the microphone. */
export interface Answering {
  callId: string;
  micBlocked: boolean;
  busy: boolean;
}

/** What an Accept in flight has taken, so one that does not go ahead gives back exactly that (Opus 5; review round 5d,
 *  Opus N4-N7). It borrows the held media and changes nothing shared (video choice, camera note) until the server takes it. */
export interface InMedia {
  /** The call this Accept answers, and whether the accept has gone to the server (review round 5f, Codex 1). */
  callId: string;
  sent: boolean;
  /** The camera this Accept opened itself; a camera my ring opened meanwhile is the ring's. */
  opened: MediaStream | null;
  /** It took over the media of a direct call still connecting, which gets them back if the Accept does not go ahead. */
  joinOwned: boolean;
  /** The account epoch it was pressed in: a hang-up for it after a sign-out ended my calls is stale (review round 5i). */
  epoch: number;
}

/** What takeMedia got: the video the call can have, whether the camera was refused, and a camera it opened itself. */
export interface Taken {
  video: boolean;
  refused: boolean;
  opened: MediaStream | null;
}

/** A last-moment answer left to a new ring in its chat (review round 5, Opus delta L2): that ring takes it, or it is ended.
 *  Review round 5l (Codex 1): also a call a stale ring of mine rang, left to the newer ring in its chat; `unanswered` says
 *  it may still be ringing, so it is taken back (cancel) rather than hung up, which the server refuses before an answer. */
export interface LeftToRing {
  id: string;
  conversationId: string;
  unanswered?: boolean;
  /** When the call started: of two handed on in one chat, the newer is kept (review round 5m, Codex 1, Opus R3). */
  startedAt: string;
}

export type Ref<T> = MutableRefObject<T>;

/** One retry, after a jittered pause (metered rule 4, review round 1 Codex 11): a wave of failures during an outage
 *  does not come straight back as a second wave. */
export const RETRY_MIN_MS = 500;
export const RETRY_SPREAD_MS = 1000;

/** Settles once the tab is shown (at once if it is). */
const shown = () => new Promise<void>((resolve) => void whenVisible(resolve));

/** `live`: false once the request no longer stands (a page close or a sign-out sent it again itself), so it is not sent a
 *  second time, nor in the next account's name (review round 5f, Codex on Gemini 6). Checked before the first send too:
 *  a follow-up started after an await may already belong to an account that has gone (review round 5g, Gemini 1b). */
/** `ready`: awaited before each send, the retry too (review round 5i, Codex 2: a hang-up waits until the tab is shown,
 *  metered rule 3, and its retry after the pause must not go out from a tab hidden meanwhile). */
/** Review round 5n (Codex 3, Gemini 2, 3): with no `ready`, the first try goes at once (a press, or a deadline the spec
 *  lets a hidden tab act on once), and the retry waits until the tab is shown, so a hidden tab sends no second request.
 *  Neither goes out while a sign-out is under way, nor after one began since this request did: the login it was meant
 *  for is gone, and the steps of that sign-out ended this person's calls already. */
export async function sendWithRetry(
  callId: string,
  action: RespondAction,
  live: () => boolean = () => true,
  ready?: () => Promise<void>,
): Promise<RespondResult> {
  const since = signOutsStarted();
  const stands = () => live() && !signOutUnderWay() && signOutsStarted() === since;
  // Review round 5j (Gemini F2): a request already stale waits for nothing.
  if (!stands()) return { ok: false, reason: 'failed' };
  if (ready) await ready();
  if (!stands()) return { ok: false, reason: 'failed' };
  const first = await respondCall(callId, action);
  if (first.ok || first.reason !== 'failed') return first;
  await new Promise((r) => setTimeout(r, RETRY_MIN_MS + Math.random() * RETRY_SPREAD_MS));
  // Review round 5k (Codex 3): a retry made stale during the backoff waits for nothing either.
  if (!stands()) return first;
  await (ready ?? shown)();
  if (!stands()) return first;
  return respondCall(callId, action);
}

/** Cancels and expiries of my rings whose reply is still out, by call (review round 5e, Gemini 6; Opus N8 residual). */
/** `replied`: its reply is in and a follow-up (a hang-up, the microphone for a late answer) is under way, so a page close
 *  ends the call without sending the cancel or the expiry again (review round 5f). */
export type Ending = Map<string, { action: 'cancel' | 'expire'; replied: boolean }>;

/** Sends a cancel or an expiry, recorded until its reply is in, so a page close or a sign-out meanwhile sends it again
 *  (the fetch itself does not outlive the page, and the other person could be answering at that moment). `after` runs
 *  with the reply while it is still recorded, so a hang-up it sends is covered too (review round 5f, GLM 1; Codex on the
 *  N8 residual). Null when a page close or a sign-out took it over meanwhile: that has ended the call in its own
 *  account's name, so nothing more is sent or merged here (review round 5f, Gemini NF1). */
export async function sendEnding(ending: Ending, id: string, action: 'cancel' | 'expire', after?: (r: RespondResult) => unknown) {
  const entry = { action, replied: false };
  ending.set(id, entry);
  const mine = () => ending.get(id) === entry;
  try {
    const r = await sendWithRetry(id, action, mine);
    if (!mine()) return null;
    entry.replied = true;
    await after?.(r);
    return r;
  } finally {
    if (mine()) ending.delete(id);
  }
}

/** Page close or an account change, with requests that outlive the page: a cancel or an expiry still out is sent again,
 *  and each call that may be answered (these ids, and those) is hung up once. The server ignores a hang-up of a call that
 *  has ended, and refuses the caller's of one never answered; but the person called hanging up a call still ringing ends
 *  it as missed (review round 5n), so a ringing incoming call goes in `ids` only for an Accept of mine that is out, never
 *  to be safe. A ring of mine left unanswered is cancelled, not hung up (endMineOnUnload). Settles once every request has (review
 *  round 5h: a sign-out waits for them, bounded, so they reach the server while its login session still exists). */
export function endOnUnload(token: string | null, ending: Ending, ...ids: (string | null | undefined)[]): Promise<unknown> {
  // Review round 5g (Gemini 1a): with no token nothing can be sent, but the records still go, so a reply that comes in
  // later runs no follow-up (a hang-up, the microphone for a late answer) in the next account's name.
  if (!token) {
    ending.clear();
    return Promise.resolve();
  }
  const sent: Promise<unknown>[] = [];
  for (const [id, e] of ending) if (!e.replied) sent.push(respondCallOnUnload(id, e.action, token));
  for (const id of new Set([...ending.keys(), ...ids])) if (id) sent.push(respondCallOnUnload(id, 'hang_up', token));
  ending.clear();
  return Promise.allSettled(sent);
}

/** Calls an Accept of mine may have answered, while a request about them is still out: the accept itself, or a hang-up
 *  waiting for its reply or for the tab to be shown. A page close or a sign-out hangs each one up (review round 5h:
 *  Gemini 1-2, GLM 2, Opus F4). Each request holds its own token, so one settling leaves the others recorded. */
export type Owed = Map<string, Set<object>>;

/** Records a request about `id` until the returned function runs. */
export function owe(owed: Owed, id: string): () => void {
  const mine = {};
  let held = owed.get(id);
  if (!held) owed.set(id, (held = new Set()));
  held.add(mine);
  return () => {
    const now = owed.get(id);
    if (!now?.delete(mine)) return;
    if (!now.size) owed.delete(id);
  };
}

/** Review round 5o (Codex 2): a hang-up of a call I am leaving (End call, a join that failed, a switch away), owed until
 *  its reply, so a page close, a sign-out or an account change during its backoff sends it in the old account's name
 *  (sendWithRetry no longer retries after a sign-out began). Taken by them, its own retry stops. */
export function hangUpOwed(owed: Owed, id: string): Promise<RespondResult> {
  const release = owe(owed, id);
  return sendWithRetry(id, 'hang_up', () => owed.has(id)).finally(release);
}

/** The owed calls, taken: a page close or a sign-out hangs them up once. */
export function takeOwed(owed: Owed): string[] {
  const ids = [...owed.keys()];
  owed.clear();
  return ids;
}

export function stopStream(s: MediaStream | null) {
  s?.getTracks().forEach((t) => t.stop());
}

export type SetOutgoing = (next: Outgoing | null | ((o: Outgoing | null) => Outgoing | null)) => void;

/** My ring on screen, and its ref. Every write reaches the ref at once, so a reply, a click or a page close before the
 *  next render reads the ring as it now is (review round 5, Gemini delta 1). Review round 5u (Gemini 2) wrote No answer
 *  and Close through; review round 5v (Gemini 3) found ten more writes that reached it only at the next render, so the
 *  setter itself writes through. Each render still sets the ref from the screen state. */
export function useOutgoingState() {
  const [outgoing, setState] = useState<Outgoing | null>(null);
  const outRef = useRef(outgoing);
  outRef.current = outgoing;
  const setOutgoing: SetOutgoing = useCallback((next) => {
    const o = typeof next === 'function' ? next(outRef.current) : next;
    outRef.current = o;
    setState(o);
  }, []);
  return [outgoing, setOutgoing, outRef] as const;
}

/** A ring of mine is still going out: starting (the microphone being taken), calling, or ringing. */
export function ringLive(out: Outgoing | null): out is Outgoing {
  return !!out && (out.phase === 'starting' || out.phase === 'calling' || out.phase === 'ringing');
}

/** The caller takes a call back. If the answer crossed the cancel, the server refuses the cancel on an answered call
 *  (CC020, `not_yours`) while the other person is connecting alone, so it is ended for both. A hang-up on a call that
 *  is not answered is refused for the caller, harmlessly (review round 5n: only the person called may end a ringing call
 *  that way, as missed). */
export async function withdraw(id: string, ending: Ending, merge?: (state: CallState) => void) {
  // Review round 5s (Codex 1): one call per chat, so stale ring replies of Call and Cancel pressed again can each name the
  // same call. A cancel of it already out ends this same ring, and its follow-up covers an answer: no second. Review round
  // 5t (Gemini 1): an expiry is not enough, since one sent early is a no-op on the server and the call would ring on.
  if (ending.get(id)?.action === 'cancel') return;
  await sendEnding(ending, id, 'cancel', async (r) => {
    if (r.ok) merge?.(r.state);
    if ((r.ok && r.status === 'answered') || (!r.ok && r.reason === 'not_yours')) {
      const h = await sendWithRetry(id, 'hang_up', () => ending.has(id));
      if (h.ok) merge?.(h.state);
    }
  });
}

/** The reply to a ring cancelled while its request was out: a call still ringing is taken back, and so is one this ring
 *  answered (both pressed Call; review round 3, Opus 7), unless it is the call this tab is in (`directId`): withdraw ends
 *  it for both. Review round 5j (Opus N2): a call answered on another device of mine (D8) goes on there. Review round 4
 *  (Gemini 5): the reply's state is applied too, so a ring of theirs answered for me closes here even if the channel never
 *  delivers its end. Review round 5k (Opus 3): a newer ring of mine in the same chat whose request is out, or that the
 *  server answered with this call, is handed this same call (one call per chat), so the stale reply leaves it to that
 *  ring. A newer ring still taking the microphone has sent nothing: the call is taken back, and its request makes a new one.
 *  Review round 5l: the reply proves my request rang or answered this call, and that is handed on too, since the newer
 *  ring's own reply may say only "answered" (Gemini 2, Codex 3). Left to a ring whose request is still out, the call is
 *  that ring's to take, or it is ended (Codex 1: the request fails). Already joined by the newer ring, it is kept, and
 *  is this tab's own call rather than another device's (Codex 2). */
export function withdrawStaleRing(
  res: RingResult,
  ending: Ending,
  merge: (state: CallState) => void,
  directRef: Ref<string | null>,
  rejoined: Ref<string | null>,
  outRef: Ref<Outgoing | null>,
  leftToRing: Ref<LeftToRing | null>,
) {
  if (!res.ok || (res.status !== 'ringing' && !(res.status === 'answered' && res.answeredHere))) return;
  const { id, conversationId, startedAt } = res.state.call;
  if (directRef.current === id) {
    if (rejoined.current === id) rejoined.current = null;
    return;
  }
  merge(res.state); // review round 5m (Opus R1): handed on too, so a ring of theirs answered here closes even if Realtime misses it
  const out = outRef.current;
  if (ringLive(out) && out.conversationId === conversationId) {
    if (out.callId === id) return;
    const held = leftToRing.current;
    // Review round 5m (Codex 1, Opus R3): one live call per chat, so of two calls handed on the older has ended. The newer
    // is kept; the older is withdrawn (the server answers "ended"), never left holding the newer one's place.
    if (out.sent && !(held && held.id !== id && Date.parse(held.startedAt) > Date.parse(startedAt))) {
      leftToRing.current = { id, conversationId, startedAt, unanswered: res.status === 'ringing' && (held?.id !== id || !!held.unanswered) };
      if (held && held.id !== id) void withdraw(held.id, ending, merge);
      return;
    }
  }
  void withdraw(id, ending, merge);
}

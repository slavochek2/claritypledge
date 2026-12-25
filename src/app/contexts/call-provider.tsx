/**
 * @file call-provider.tsx
 * @description P1711 D8: the tab's one room call, above the route table like room capture, so moving to another
 * chat or page keeps it running. Owns one `useCall` with the room-call limits (D7: 185 minutes behind the server's 180, P1787; no hidden-page leave),
 * the "a call holds the microphone" flag (D2), the chat's call rows (D1) and the call bar's transcribing line (D10).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { useAuth } from '@/auth';
import { isHeldSession } from '@/app/data/guest-account';
import { announceCallStarting, setCallHoldsMic } from '@/lib/audio/mic-owner';
import { EVEN_HIDDEN, requestCallPass } from '@/lib/calls/call-pass';
import { ROOM_CALL_MAX_MS, useCall, type JoinOptions, type UseCall, type UseCallDeps } from '@/lib/calls/use-call';
import { startVisiblePoll } from '@/lib/visible-poll';
import { oneReadAtATime } from '@/lib/one-read-at-a-time';
import { getRunningCall, onChatCall, type ChatCall, type ChatCallEndReason } from '@/app/data/chat-calls';
import { getChatLiveTranscription, type ChatLiveTranscription } from '@/app/data/chat-live-transcription';
import { primeCallSound } from '@/lib/calls/call-sounds';
import { isIOSDevice } from '@/lib/device/is-ios';
import { CallContext, callBusy, type CallContextValue } from './call-context';
import { useReportCallPresent, useReportCallShown } from './call-presence';
import { useServerEndReason } from './use-server-end-reason';
import { useConfirmRemoval } from './use-removed-by-host';
import { ringLive } from './direct-call-shared';
import { useCallSignals, useDirectWiring } from './use-direct-wiring';
import { useAfterLeave } from './use-after-leave';
import { useReportJoinFailure } from './use-report-join-failure';
import { useReportCallQuality } from './use-report-call-quality';
import { AloneCheckDialog } from '@/app/components/calls/AloneCheckDialog';
import { useCallRecording, useRecordingUploads } from './use-call-recording';
import type { RecordingTap } from '@/lib/recording/recording-tap';
import { useUploadView } from '@/app/components/calls/use-upload-view';
import { CallRecordingLayer } from '@/app/components/calls/CallRecordingLayer';
import { useStartRoom } from './use-start-room';

/** How often the call bar's transcribing line re-reads while visible (D10: the chat's own poll stops off screen). */
const LIVE_POLL_MS = 15_000;

/** The running calls this tab knows of, kept current from chat-open reads and the chat channel's events. Cleared whenever the
 *  account changes, signed out or another account signed in (review round 14, Opus M1). */
function useRunningCalls(account: string | null) {
  const [running, setRunning] = useState<ReadonlyMap<string, ChatCall>>(new Map());
  // Review round 10 (Codex 5): a read that answers after a newer read started, or after a call STARTED in that chat, is
  // older than what the tab knows and is dropped. Review round 11 (Codex 8): an END only drops a read that returns that
  // same call; an end for some other call says nothing about the read. One counter for all chats, so clearing the map
  // on sign-out drops every read still pending (none can refill the cleared list).
  const seq = useRef(0);
  const revs = useRef(new Map<string, number>());
  const ended = useRef(new Set<string>());
  const bumpRev = useCallback((id: string) => {
    const n = ++seq.current;
    revs.current.set(id, n);
    return n;
  }, []);
  const put = useCallback((conversationId: string, call: ChatCall | null) => {
    // Review round 12 (Codex 7): a call this tab has seen end never comes back as running, whichever read is late.
    if (call && !call.endedAt && ended.current.has(call.id)) return;
    if (call?.endedAt) ended.current.add(call.id);
    else bumpRev(conversationId);
    setRunning((prev) => {
      const had = prev.get(conversationId);
      if (!call || call.endedAt) {
        if (!had || (call && had.id !== call.id)) return prev;
        const next = new Map(prev);
        next.delete(conversationId);
        return next;
      }
      if (had?.id === call.id) return prev;
      return new Map(prev).set(conversationId, call);
    });
  }, [bumpRev]);
  useEffect(() => {
    // A read still pending for the previous account finds no matching revision and is dropped.
    revs.current.clear();
    ended.current.clear();
    setRunning((prev) => (prev.size ? new Map() : prev));
    if (!account) return;
    return onChatCall((call) => put(call.conversationId, call));
  }, [account, put]);
  const readChat = useCallback((conversationId: string) => {
    const rev = bumpRev(conversationId);
    void getRunningCall(conversationId).then((answer) => {
      if (revs.current.get(conversationId) !== rev || answer === undefined) return; // a failed read changes nothing
      // Review round 12 (Gemini 1): a call that ended while the read was out counts as no call, so it also clears a
      // stale entry the tab still had for this chat (one whose end event never arrived).
      const call = answer && ended.current.has(answer.id) ? null : answer;
      // A read with no running call clears what this tab had (ended, a block, access gone).
      setRunning((prev) => {
        if (!call) {
          if (!prev.has(conversationId)) return prev;
          const next = new Map(prev);
          next.delete(conversationId);
          return next;
        }
        return prev.get(conversationId)?.id === call.id ? prev : new Map(prev).set(conversationId, call);
      });
    });
  }, [bumpRev]);
  return { running, put, readChat };
}

/** P1857 (D70, D73): the call you are in is always known, with its start. Someone let in from a meeting link may have opened
 *  no chat that read it: one read per call, and none when the chat already had it. */
function useKnowOwnCall(own: string | null, known: boolean, readChat: (conversationId: string) => void) {
  useEffect(() => {
    if (own && !known) readChat(own);
  }, [own, known, readChat]);
}

/** D10: the call bar's own transcribing line, for the call's chat, while the call is up. `undefined` until this call's first
 *  read has answered, so the first answer can be told apart from a change seen later in the call (review, Codex 4). */
function useCallLive(conversationId: string | null, up: boolean, bump: number): ChatLiveTranscription | null | undefined {
  const key = conversationId && up ? conversationId : null;
  const [answer, setAnswer] = useState<{ key: string; live: ChatLiveTranscription | null } | null>(null);
  useEffect(() => {
    if (!key) {
      setAnswer(null); // the next call in the same chat starts unread again
      return;
    }
    // One request open at a time: a tick or a return to the tab while a read is open sends nothing, and a read with no
    // answer after its deadline is cancelled, so a stalled connection does not pile up requests (review round 33, Codex 1;
    // round 34, Codex 2). This replaces round 4's (Codex 3) newest-answer-wins order, since reads no longer overlap. A call
    // event (`bump`) or another chat re-runs this effect, which cancels the open read before the fresh one (round 34, Codex 1
    // and Gemini 3). A failed read changes nothing: the first answer stays unread, a later one keeps what was last seen
    // (review round 3, Codex 2).
    const reader = oneReadAtATime(
      (signal) => getChatLiveTranscription(key, { throwOnError: true, signal }),
      (l) => setAnswer({ key, live: l }),
      'the transcribing line read',
    );
    if (document.visibilityState !== 'hidden') reader.read(); // review round 10 (Codex 3): a hidden tab makes no requests
    const stop = startVisiblePoll(reader.read, LIVE_POLL_MS); // nothing while hidden; one read the moment it is visible
    return () => {
      reader.cancel();
      stop();
    };
  }, [key, bump]);
  if (!key) return null;
  return answer?.key === key ? answer.live : undefined;
}

/** Which chat shows its own call panel (the bar hides there), and how many call bar slots are mounted. Split out of
 *  CallProvider for the quality ratchet's function limit (review round 67). */
function usePanelAndBarSlots() {
  const [panelShown, setPanelShown] = useState<string | null>(null);
  const [barSlots, setBarSlots] = useState({ layout: 0, page: 0 });
  const registerBarSlot = useCallback((kind: 'layout' | 'page') => {
    setBarSlots((s) => ({ ...s, [kind]: s[kind] + 1 }));
    return () => setBarSlots((s) => ({ ...s, [kind]: s[kind] - 1 }));
  }, []);
  const showPanel = useCallback((id: string, shown: boolean) => {
    setPanelShown((p) => (shown ? id : p === id ? null : p));
  }, []);
  return { panelShown, showPanel, barSlots, registerBarSlot };
}

/** D27: browsers hold sound until a press on the page; the first press anywhere unlocks the ringtone for later. */
function usePrimeSoundOnFirstPress() {
  useEffect(() => {
    const unlock = () => primeCallSound();
    document.addEventListener('pointerdown', unlock, { once: true, capture: true });
    return () => document.removeEventListener('pointerdown', unlock, { capture: true });
  }, []);
}

/** Another account in the same tab cancels a pending switch, forgets the last call and its end message, and leaves the
 *  call (review round 15, Gemini 1, Codex 4). A layout effect, so it runs in the same commit as the account change. */
function useForgetOnAccountChange(account: string | null, leaveCall: () => Promise<unknown>, forget: () => void) {
  const lastAccount = useRef(account);
  const forgetRef = useRef(forget);
  // Kept current from a layout effect, never during render (review round 106, Gemini 1); it runs before the one below.
  useLayoutEffect(() => { forgetRef.current = forget; });
  useLayoutEffect(() => {
    const was = lastAccount.current;
    if (was === account) return;
    lastAccount.current = account;
    forgetRef.current();
    if (was !== null && account !== null) void leaveCall();
  }, [account, leaveCall]);
}

/** Call pressed in a direct chat: returns to a call or ring already open, otherwise rings (D16-D24). */
function useRing(
  busy: boolean, conversationId: string | null, status: UseCall['status'], outgoing: Parameters<typeof ringLive>[0],
  ringDirect: (id: string, video: boolean, onStart?: () => void) => void, setScreenOpen: (open: boolean) => void,
  attempt: MutableRefObject<number>,
) {
  return useCallback((id: string, video: boolean) => {
    // Review round 1 (Codex 12): every way to ring meets the same device rule as the header (D21: notice only on iOS).
    if (isIOSDevice()) return;
    // Review round 2 (Codex 6): Call pressed in the chat this tab is already in a call with (an old call line, the call
    // minimised) returns to that call: no microphone or camera is opened and no ring is sent.
    // Review round 3 (Opus 2): a call still leaving (End call just pressed) is not returned to: Call rings again.
    if (busy && conversationId === id && status !== 'leaving') {
      setScreenOpen(true);
      return;
    }
    // A ring of mine still going out (perhaps minimised) is returned to, as a call in it is above. Review round 5i (Opus
    // F2): in another chat too: a new ring waits until that one is cancelled, so Switch shows it, with its Cancel.
    if (ringLive(outgoing)) {
      setScreenOpen(true);
      return;
    }
    // D2: a dictation or voice note recording stops first, and D24: the call opens on the call screen. Review round 5g
    // (Gemini 5), round 5h (Gemini 3, Codex): both only once the ring goes ahead, so a press while an Accept waits on the
    // server stops nothing and does not reopen a minimised call's screen.
    ringDirect(id, video, () => {
      ++attempt.current; // an older Join still asking about a recording must not withdraw this ring
      setScreenOpen(true);
      announceCallStarting();
    });
  }, [busy, status, conversationId, ringDirect, outgoing, setScreenOpen, attempt]);
}

/** D2: the call holds the microphone while `holding`, and lets go when the provider goes. */
function useMicHold(holding: boolean) {
  useEffect(() => () => setCallHoldsMic(false), []);
  useEffect(() => {
    setCallHoldsMic(holding);
  }, [holding]);
}

/** The screen closes once nothing is open any more (`open` false). */
function useCloseScreenWhenShut(open: boolean, setScreenOpen: (open: boolean) => void) {
  useEffect(() => {
    if (!open) setScreenOpen(false);
  }, [open, setScreenOpen]);
}

/** D10: the call bar's transcribing line while the call is `up`. A call event for this call's chat re-reads it. Review round
 *  11 (Codex 4): while the call's chat shows its own panel the bar is hidden and the chat reads the same line itself, so
 *  the provider does not read it too; it reads once the panel goes. */
function useBarLive(conversationId: string | null, up: boolean, panelShown: string | null) {
  const [bump, setBump] = useState(0);
  useEffect(() => onChatCall((c) => {
    if (c.conversationId === conversationId) setBump((b) => b + 1);
  }), [conversationId]);
  return useCallLive(conversationId, up && panelShown !== conversationId, bump);
}

/** The call pass request, noting the call each pass is for (the server's end reason is read for it). */
function usePassRequest(onRemoved: () => void) {
  const callIdRef = useRef<string | null>(null);
  const requestPass = useCallback<UseCallDeps['requestPass']>(async (id, signal, evenHidden) => {
    const result = await requestCallPass(id, { signal, ...(evenHidden && EVEN_HIDDEN) });
    if (signal?.aborted) return result; // an abandoned attempt names no call and marks no removal for the next one
    if (result.ok) callIdRef.current = result.pass.callId ?? null;
    else if (result.reason === 'removed') onRemoved(); // P1865: the server itself says the host removed this person
    return result;
  }, [onRemoved]);
  return { callIdRef, requestPass };
}

/** The chat the last Call press was for. Signed out or another account: it is forgotten, so the next person never sees the
 *  previous person's end message (review round 14, Opus M1: an account change need not pass through signed out). */
function useTargetForAccount(account: string | null): [string | null, (id: string | null) => void] {
  const [target, setTarget] = useState<string | null>(null);
  const [targetAccount, setTargetAccount] = useState(account);
  if (account !== targetAccount) {
    setTargetAccount(account);
    if (target !== null) setTarget(null);
  }
  return [target, setTarget];
}

export function CallProvider({ children }: { children: ReactNode }) {
  // Review round 15 (Opus L1): the session's person, never the cached profile, which AuthContext keeps for the previous
  // person until the next one's arrives (chat-provider.tsx keys on the session the same way).
  const { session } = useAuth();
  const account = session?.user?.id ?? null;
  const [signedIn, held] = [account !== null, isHeldSession(session)];
  const [removedByHost, setRemovedByHost] = useState(false); // P1865
  const { callIdRef, requestPass } = usePassRequest(useCallback(() => setRemovedByHost(true), []));
  /** The direct call the last start was for (null for a group or event call): told apart from a new call in the same chat. */
  const targetCallRef = useRef<string | null>(null);
  // P1799: the recording tap is this device's recording controller while a call has one (useCallRecording sets it).
  const [recordingTap, setRecordingTap] = useState<RecordingTap | null>(null);
  const call = useReportCallQuality(useReportJoinFailure(useCall({ signedIn, maxCallMs: ROOM_CALL_MAX_MS, hiddenMaxMs: null, requestPass, recordingTap })));
  // The chat the last Call press was for. Read as "this call's chat" only while the call holds the microphone.
  const [target, setTarget] = useTargetForAccount(account);
  const [endReason, setEndReason] = useState<ChatCallEndReason | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const { panelShown, showPanel, barSlots, registerBarSlot } = usePanelAndBarSlots();
  const { running, put, readChat } = useRunningCalls(account);
  const busy = useReportCallPresent(callBusy(call.status));   // also keeps the chat list on over full-screen pages
  const conversationId = busy ? target : null;
  useKnowOwnCall(call.status === 'in-call' ? conversationId : null, !!conversationId && running.has(conversationId), readChat);
  const uploads = useRecordingUploads(account);
  const recording = useCallRecording({ account, held, conversationId, call, uploads, setTap: setRecordingTap });

  // D24: the call screen covers the window while a call is open; Minimise (or any navigation) shrinks it to the strip.
  const [screenOpen, setScreenOpen] = useState(false);


  const { join, leave: leaveCall } = call;
  // Review round 12 (Codex 8): two switches pressed while the old call is still leaving both wait on that leave. Only the
  // last press goes on to join, so the chat shown and the chat connected cannot differ.
  const attempt = useRef(0);
  // Review round 13 (Codex 5): signing out cancels a switch still waiting on the old call's leave, as Leave does. A layout
  // effect runs in the same commit as the sign-out, so a leave that resolves just after cannot slip in first (round 14,
  // Codex 5, GLM 1). Another account signing in does the same and leaves the call; signing out is left by useCall itself
  // (round 14, Opus M1).
  // In the app, sign-out and another account REMOUNT this provider (ChatProvider keys its subtree on the person), so this
  // effect sees only a profile or session change inside one person's tree; the unmount below is what cancels a switch
  // there (review round 15, Opus H1), and useCall refuses a join once unmounted. A layout effect for the same reason as
  // below: a passive cleanup runs after the commit, and a leave that settles in between still joined (round 16, Opus M1).
  // It also runs when a Suspense boundary above hides this tree (round 17, Opus L3): keep CallProvider outside any
  // boundary that can re-suspend (none above ChatLayer today).
  useLayoutEffect(() => () => { ++attempt.current; }, []);
  useForgetOnAccountChange(account, leaveCall, () => {
    ++attempt.current;
    callIdRef.current = null;
    setEndReason(null);
    setDismissed(false);
    setRemovedByHost(false);
  });
  const start = useCallback(async (id: string, opts?: JoinOptions) => {
    if (!account) return; // review round 15 (Gemini 2): nobody signed in has no call to start
    // Review round 3 (Opus 1): the call this chat is already in, or joining, is not joined twice. A call still leaving, or
    // a different direct call in the same chat (called back at once), is a new call: the old one is left first.
    const want = opts?.callId ?? null;
    if (busy && conversationId === id && call.status !== 'leaving' && targetCallRef.current === want) return;
    const mine = ++attempt.current;
    announceCallStarting(); // D2: a dictation or voice note recording stops first
    if (busy) await leaveCall(); // "switch to this call"
    if (attempt.current !== mine) return;
    // Review round 14 (Gemini 1): only a switch that goes ahead clears the last end message and its dismissal.
    setEndReason(null);
    setDismissed(false);
    setRemovedByHost(false);
    callIdRef.current = null;
    targetCallRef.current = want;
    setTarget(id);
    setScreenOpen(true); // D24: a call opens on the call screen
    await join(id, opts);
  }, [account, busy, call.status, conversationId, join, leaveCall, callIdRef, setTarget]);

  useConfirmRemoval(call.status, call.failure, callIdRef, setRemovedByHost); // P1865
  // D8: why the server ended the call, for the end message, and its dismissal (review rounds 67 and 69).
  const { endedByServer, quietEnd, dismiss } = useServerEndReason({ call, callIdRef, targetCallRef, account, setEndReason, setDismissed, put });

  // D16-D23: a direct call rings first and connects only after the answer.
  const { direct, askJoin, declineJoin, opening, shownCall } = useDirectWiring(call, start, setScreenOpen, attempt, { account, accessToken: session?.access_token ?? null, busy, endedByServer, quietEnd });
  useCallSignals(direct, call, conversationId, call.leave);
  const { ring: ringDirect, closeOutgoing, leaveDirect } = direct;
  const ring = useRing(busy, conversationId, call.status, direct.outgoing, ringDirect, setScreenOpen, attempt);

  const ringingOut = direct.outgoing !== null;
  // D2: the microphone is the call's from the press of Call (or Accept) until the call has let go of it.
  useMicHold(busy || ringingOut || direct.incoming?.answering === true);

  usePrimeSoundOnFirstPress();

  // Call, Join and Rejoin of a group, event or meeting call: ends a direct call first (P1920 D3), refuses during sign-out,
  // asks before joining a recording (use-start-room.ts). Leave in the recording notice of a direct call (Accept, Call or
  // Rejoin into a call already recording) keeps P1793's leave: the notice shows only for a call someone is recording, so
  // it goes on for them.
  const forgetWishRef = useRef<() => void>(() => {});
  const { startRoom, tryStartRoom, joinNotice } = useStartRoom(account, attempt, closeOutgoing, leaveDirect, start);
  useEffect(() => {
    askJoin.current = joinNotice.confirm;
    declineJoin.current = () => { forgetWishRef.current(); leaveDirect('decline'); }; // P1920: P1793's leave, unchanged
  }, [joinNotice.confirm, leaveDirect, askJoin, declineJoin]);

  // P1777 D3: a Leave pressed on the call screen keeps the screen, with Rejoin (use-after-leave.ts).
  const { left: leftCall, rejoin, closeLeft, leave, forgetWish } = useAfterLeave(call, running, readChat, tryStartRoom, screenOpen, account, conversationId, attempt, closeOutgoing, direct, dismiss);
  useEffect(() => { forgetWishRef.current = forgetWish; }, [forgetWish]);

  // The screen closes once nothing is open any more (ended, left, declined and closed).
  // D24: an abnormal end shows on the call screen with OK, so the screen stays open until it is dismissed.
  useReportCallShown(busy, ringingOut, direct.incoming !== null, opening !== null, screenOpen, leftCall !== null); // P1928
  useCloseScreenWhenShut(busy || ringingOut || (call.status === 'failed' && !!call.failure && !dismissed) || leftCall !== null, setScreenOpen);
  const live = useBarLive(conversationId, call.status === 'in-call' || call.status === 'reconnecting', panelShown);

  const upload = useUploadView(uploads.progress, busy, recording.snapshot.mine.kind === 'recording');
  const callId = busy ? callIdRef.current : null; // P1865: read at render (a status change re-renders this); null out of a call
  const value = useMemo<CallContextValue>(
    () => ({ call: shownCall, account, held, conversationId, lastConversationId: target, endReason, callId, removedByHost, running, readChat, start: startRoom, leave, left: leftCall, rejoin, closeLeft, panelShown, showPanel, barSlots, registerBarSlot, dismissed, dismiss, live, direct, ring, screenOpen: screenOpen || opening !== null, opening, setScreenOpen, recording, uploads: uploads.progress, upload }),
    [shownCall, account, held, conversationId, target, endReason, callId, removedByHost, running, readChat, startRoom, leave, leftCall, rejoin, closeLeft, panelShown, showPanel, barSlots, registerBarSlot, dismissed, dismiss, live, direct, ring, screenOpen, opening, recording, uploads.progress, upload],
  );
  return (
    <CallContext.Provider value={value}>
      {children}
      <CallRecordingLayer uploads={uploads.progress} joinNotice={joinNotice} onPhone={recording.onPhone} held={held} />
      <AloneCheckDialog call={call} conversationId={conversationId} onLeave={leave} />
    </CallContext.Provider>
  );
}

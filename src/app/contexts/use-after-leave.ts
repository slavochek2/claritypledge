/**
 * @file use-after-leave.ts
 * @description P1777 D3: the screen after pressing Leave on the call screen. It stays until the person acts (no
 * countdown), holds no connection, microphone or camera (the call itself has left), and offers Rejoin until this tab
 * knows the call has ended, from the chat's own live call state (`running`), or at the latest from Rejoin itself, whose
 * refusal lands on the existing end message.
 *
 * P1920 (after P1793): the red button in a one-on-one ends the call for both (the direct flow's leaveDirect, 'hang-up'),
 * so no leave screen shows after it. A lost connection in a one-on-one opens this screen, saying so, with Rejoin: the
 * call goes on for the other person. Rejoin goes back to that same call by id, so a new call in the chat reads as ended.
 *
 * It belongs to the call screen, not to the call's idle state: closing or minimising the screen (navigation does so),
 * another account, or starting any call forgets it, so signing out or leaving the page never shows it. One exception:
 * a connection lost while the screen is minimised is kept for the call bar, which offers Rejoin beside its end message.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { JoinOptions, UseCall } from '@/lib/calls/use-call';
import { getRunningCall, onChatResync, type ChatCall } from '@/app/data/chat-calls';
import { callBusy, type LeftCall } from './call-context';
import type { DirectDeparture, DirectLeave } from './use-direct-leave';

type Leaving = Omit<LeftCall, 'ended'>;

/** How a person leaves: `afterLeave`, the button shows the leave screen after it; `bySystem`, Android or a headset ended
 *  the call from outside the page (P1963). */
export interface LeaveOptions { afterLeave?: boolean; bySystem?: boolean }

/** The direct flow's part: the direct call this tab is in, its Leave and its Rejoin. */
export interface AfterLeaveDirect {
  directCallId: string | null;
  leaveDirect: (departure: DirectDeparture) => DirectLeave;
  rejoinDirect: (callId: string, conversationId: string, muted: boolean) => void;
  /** A ring of this tab's going out: starting one forgets the leave screen (review round 2, Gemini 2). */
  outgoing?: unknown;
}

/** Ended for the leave screen: no running call in the chat, or (a direct call) a different call there now. */
function leftEnded(l: Leaving, run: ChatCall | null | undefined): boolean {
  return !run || (l.directCallId !== null && run.id !== l.directCallId);
}

/** P1793: the direct call this tab is in, kept while it is up, so a lost connection can offer Rejoin to it. */
function useLostDirect(call: UseCall, conversationId: string | null, directCallId: string | null, screenOpen: boolean, setLeft: (l: Leaving) => void, dismiss: () => void) {
  const { status, failure, muted, cameraOn } = call;
  const last = useRef<Leaving | null>(null);
  useEffect(() => {
    if ((status === 'in-call' || status === 'reconnecting') && conversationId && directCallId) {
      last.current = { conversationId, muted, cameraOn, directCallId, lost: true };
    } else if (status === 'idle' || status === 'joining' || !directCallId) {
      // Review round 6 (Gemini 1): nor once this tab holds no direct call (a switch into a group call), so a group call's
      // lost connection never offers Rejoin to the one-on-one before it. On a loss the flow lets go of the call a render
      // after the failure, by which time the effect below has already read it.
      last.current = null;
    }
  }, [status, conversationId, directCallId, muted, cameraOn]);
  useEffect(() => {
    if (status !== 'failed') return;
    const l = last.current;
    last.current = null;
    if (!l || failure !== 'connection_lost') return;
    // The leave screen says the connection was lost; the end message it replaces is dismissed so Back closes the screen.
    // Review round 1 (Opus 4, Gemini 2): with the screen minimised the call bar keeps its end message and offers Rejoin.
    if (screenOpen) dismiss();
    setLeft(l);
  }, [status, failure, screenOpen, setLeft, dismiss]);
}

/** Positional (the provider's own values, in this order) so the call in CallProvider stays one statement. */
export function useAfterLeave(
  call: UseCall,
  running: ReadonlyMap<string, ChatCall>,
  readChat: (conversationId: string) => void,
  startRoom: (conversationId: string, opts?: JoinOptions) => Promise<boolean | undefined>,
  screenOpen: boolean,
  account: string | null,
  /** This tab's call's chat while it holds the microphone. */
  conversationId: string | null,
  /** The provider's switch counter: a Leave cancels a switch still waiting on the old call's leave. */
  attempt: MutableRefObject<number>,
  closeOutgoing: () => void,
  direct: AfterLeaveDirect,
  /** Dismisses the engine's end message (a lost connection shows this screen instead). */
  dismiss: () => void,
) {
  const { directCallId, leaveDirect, rejoinDirect } = direct;
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  /** The current leave screen, read after an await: a Back or close meanwhile cancels a Rejoin still checking. */
  const leavingRef = useRef<Leaving | null>(null);
  leavingRef.current = leaving;
  /** Rejoin found no running call: shown as ended whatever this tab's live state says. */
  const [endedOnRejoin, setEndedOnRejoin] = useState(false);
  /** Rejoin turns the camera back on once the call is up (a join always starts with it off). */
  const wantCamera = useRef(false);
  /** The rejoin's join got under way (left idle): an idle after that means it ended without the call. */
  const joinStarted = useRef(false);
  /** P1799 review r4 (Codex 4): a Rejoin that started nothing (Leave in the recording notice) forgets the camera wish. */
  const forgetWish = useCallback(() => {
    wantCamera.current = false;
    joinStarted.current = false;
  }, []);

  useEffect(() => {
    setLeaving(null);
    wantCamera.current = false;
  }, [account]);

  useEffect(() => {
    if (!screenOpen) setLeaving(null);
  }, [screenOpen]);

  // Review round 1 (Opus 6): starting any call forgets the leave screen, so the end of that call never returns to it.
  // (Rejoin clears it itself before its join.)
  useEffect(() => {
    if (call.status === 'joining') setLeaving(null);
  }, [call.status]);
  // Review round 2 (Gemini 2): so does a ring of this tab's starting, which a lost call kept for the minimised bar would
  // otherwise reappear behind once the ring is cancelled. Review round 4 (Gemini): only as the ring starts, never on a
  // later status change, and never for a ring coming in: that opens no screen, and declining it keeps the leave screen
  // (or the bar's Rejoin) as it was; accepting it joins, which clears it above.
  const ringingOut = !!direct.outgoing;
  useEffect(() => {
    if (ringingOut) setLeaving(null);
  }, [ringingOut]);

  const setLeft = useCallback((l: Leaving) => {
    setLeaving(l);
    readChat(l.conversationId); // whether the call is still running, fresh from the server's own row
  }, [readChat]);

  useLostDirect(call, conversationId, directCallId, screenOpen, setLeft, dismiss);

  // P1793: the chat channel came back (after a lost network, or the tab shown again): its call's end may have been
  // missed meanwhile, so the leave screen reads its chat again rather than offer Rejoin to a call that has ended.
  useEffect(() => onChatResync(() => {
    const l = leavingRef.current;
    if (l) readChat(l.conversationId);
  }), [readChat]);

  /** A second press before the screen re-renders would start a second join (two call passes). */
  const rejoining = useRef(false);
  const rejoin = useCallback(async () => {
    const l = leaving;
    if (!l || rejoining.current) return;
    rejoining.current = true;
    try {
      // A join with no running call starts a new one (chat_call_issue_pass), so Rejoin first checks the call is still
      // on (review: Codex 1). A failed read (undefined) joins as before; the server then answers as for any join.
      // P1793: a direct call is checked by id, so a new call in the chat is not joined in its place.
      const run = await getRunningCall(l.conversationId);
      if (run !== undefined && leftEnded(l, run)) {
        setEndedOnRejoin(true);
        rejoining.current = false;
        return;
      }
    } catch {
      // a read that throws joins as before
    }
    // Review round 5 (Gemini 7): the person pressed Back (or the screen closed) while the check was out: no join.
    if (leavingRef.current !== l) {
      rejoining.current = false;
      return;
    }
    setLeaving(null);
    wantCamera.current = l.cameraOn;
    joinStarted.current = false;
    try {
      // P1793: a direct call goes back through the direct flow, which joins only that call and never hangs it up.
      if (l.directCallId) rejoinDirect(l.directCallId, l.conversationId, l.muted);
      // P1799 review r4 (Codex 4): a Rejoin answered Leave in the recording notice starts nothing; the camera wish goes.
      else if ((await startRoom(l.conversationId, { muted: l.muted })) === false) forgetWish();
    } finally {
      rejoining.current = false;
    }
  }, [leaving, startRoom, rejoinDirect, forgetWish]);

  const closeLeft = useCallback(() => setLeaving(null), []);

  const { status, cameraOn, cameraPending, toggleCamera } = call;
  useEffect(() => {
    if (!wantCamera.current) return;
    if (status === 'failed' || (status === 'idle' && joinStarted.current)) {
      // Review round 2 (GLM 2): a join that ends without the call (Leave while connecting) forgets the wish, so a later
      // call never turns the camera on by itself.
      wantCamera.current = false;
      joinStarted.current = false;
      return;
    }
    if (status === 'idle') return;
    joinStarted.current = true;
    if (status !== 'in-call') return;
    joinStarted.current = false;
    wantCamera.current = false;
    if (!cameraOn && !cameraPending) void toggleCamera();
  }, [status, cameraOn, cameraPending, toggleCamera]);

  useEffect(() => { if (!leaving) setEndedOnRejoin(false); }, [leaving]);
  const ended = leaving ? endedOnRejoin || leftEnded(leaving, running.get(leaving.conversationId)) : false;
  const left = useMemo<LeftCall | null>(() => (leaving ? { ...leaving, ended } : null), [leaving, ended]);
  const { leave: leaveCall, muted } = call;
  const leave = useCallback(async (opts?: LeaveOptions) => {
    ++attempt.current; // review round 13 (Gemini 1): a switch still waiting on the old call's leave does not join after this
    // P1920: every other caller of this leave is a red button, which ends a direct call for both ('ended', with no leave
    // screen: there is nothing to rejoin). 'left' then remains only for a join into a call answered on another device (D8).
    // P1963: a hang-up from the phone or its headset takes only this person out.
    const was = directCallId;
    const kept = leaveDirect(opts?.bySystem ? 'system' : 'hang-up');
    if (opts?.afterLeave && conversationId && callBusy(status) && kept !== 'ended') {
      setLeft({ conversationId, muted, cameraOn, directCallId: kept === 'left' ? was : null, lost: false });
    }
    closeOutgoing();
    await leaveCall();
  }, [attempt, conversationId, status, muted, cameraOn, setLeft, closeOutgoing, directCallId, leaveDirect, leaveCall]);

  return { left, rejoin, closeLeft, leave, forgetWish };
}

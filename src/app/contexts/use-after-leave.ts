/**
 * @file use-after-leave.ts
 * @description P1777 D3: the screen after pressing Leave on the call screen. It stays until the person acts (no
 * countdown), holds no connection, microphone or camera (the call itself has left), and offers Rejoin until this tab
 * knows the call has ended, from the chat's own live call state (`running`), or at the latest from Rejoin itself, whose
 * refusal lands on the existing end message.
 *
 * It belongs to the call screen, not to the call's idle state: closing or minimising the screen (navigation does so),
 * another account, or starting any call forgets it, so signing out or leaving the page never shows it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { JoinOptions, UseCall } from '@/lib/calls/use-call';
import { getRunningCall, type ChatCall } from '@/app/data/chat-calls';
import { callBusy, type LeftCall } from './call-context';

type Leaving = Omit<LeftCall, 'ended'>;

/** Positional (the provider's own values, in this order) so the call in CallProvider stays one statement. */
export function useAfterLeave(
  call: UseCall,
  running: ReadonlyMap<string, ChatCall>,
  readChat: (conversationId: string) => void,
  startRoom: (conversationId: string, opts?: JoinOptions) => Promise<void>,
  screenOpen: boolean,
  account: string | null,
  /** This tab's call's chat while it holds the microphone. */
  conversationId: string | null,
  /** The provider's switch counter: a Leave cancels a switch still waiting on the old call's leave. */
  attempt: MutableRefObject<number>,
  closeOutgoing: () => void,
  hangUpDirect: () => void,
) {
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

  useEffect(() => {
    setLeaving(null);
    wantCamera.current = false;
  }, [account]);

  useEffect(() => {
    if (!screenOpen) setLeaving(null);
  }, [screenOpen]);

  const setLeft = useCallback((l: Leaving) => {
    setLeaving(l);
    readChat(l.conversationId); // whether the call is still running, fresh from the server's own row
  }, [readChat]);

  /** A second press before the screen re-renders would start a second join (two call passes). */
  const rejoining = useRef(false);
  const rejoin = useCallback(async () => {
    const l = leaving;
    if (!l || rejoining.current) return;
    rejoining.current = true;
    try {
      // A join with no running call starts a new one (chat_call_issue_pass), so Rejoin first checks the call is still
      // on (review: Codex 1). A failed read (undefined) joins as before; the server then answers as for any join.
      if ((await getRunningCall(l.conversationId)) === null) {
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
      await startRoom(l.conversationId, { muted: l.muted });
    } finally {
      rejoining.current = false;
    }
  }, [leaving, startRoom]);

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
  const ended = leaving ? endedOnRejoin || !running.has(leaving.conversationId) : false;
  const left = useMemo<LeftCall | null>(() => (leaving ? { ...leaving, ended } : null), [leaving, ended]);
  const { leave: leaveCall, muted } = call;
  const leave = useCallback(async (opts?: { afterLeave?: boolean }) => {
    ++attempt.current; // review round 13 (Gemini 1): a switch still waiting on the old call's leave does not join after this
    // A direct call has no Rejoin (End call ends it for both, P1711): the call screen does not ask for it there.
    if (opts?.afterLeave && conversationId && callBusy(status)) setLeft({ conversationId, muted, cameraOn });
    closeOutgoing();
    hangUpDirect(); // D23: End call ends a direct call for both; a no-op otherwise
    await leaveCall();
  }, [attempt, conversationId, status, muted, cameraOn, setLeft, closeOutgoing, hangUpDirect, leaveCall]);

  return { left, rejoin, closeLeft, leave };
}

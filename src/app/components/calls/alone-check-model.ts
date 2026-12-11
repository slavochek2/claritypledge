/**
 * @file alone-check-model.ts
 * @description P1787 Solution 6: a person alone in an online event meeting is asked, after 20 minutes, whether they are
 * still there. "Stay" keeps them in and starts the 20 minutes again; no answer within 60 seconds leaves the meeting.
 * Someone else joining resets the clock. The server ends the meeting by itself 21 minutes after the last company or
 * Stay (chat_call_sweep_call), so a closed laptop is ended too; this browser side only asks first.
 *
 * Covered: online event meetings and meeting chats (chat kind `circle`, P1825, founder decision 2026-12-10). Other chat
 * calls are not (a group or direct call ends after 5 minutes alone).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { UseCall } from '@/lib/calls/use-call';

/** After this long with nobody else in the meeting, the question is asked. */
export const ALONE_ASK_MS = 20 * 60 * 1000;
/** How long the person has to press Stay. */
export const ALONE_ANSWER_MS = 60 * 1000;

/** The meeting has nobody in it but this person. */
export function isAlone(call: Pick<UseCall, 'status' | 'eventMeeting' | 'tiles'>, meetingChat = false): boolean {
  return (call.eventMeeting || meetingChat) && call.status === 'in-call' && !call.tiles.some((t) => !t.isLocal);
}

export interface AloneCheck {
  /** Seconds left to answer while the question is shown; null while it is not. */
  secondsLeft: number | null;
  /** The last Stay did not reach the server; the question stays open. */
  stayFailed: boolean;
  stay: () => void;
}

/**
 * Times the question. `stillHere` tells the server; it resolves `false` or throws when the server did not record it.
 * It is also sent, best effort, when an alone stretch starts, so the server's 21 minutes never start before this
 * browser's 20 (a reload or rejoin restarts the browser's clock). Stay closes the question only once the server has it.
 * `leave` runs once when time is up.
 */
export function useAloneCheck(
  call: Pick<UseCall, 'status' | 'eventMeeting' | 'tiles'>,
  stillHere: () => Promise<unknown>,
  leave: () => Promise<unknown>,
  meetingChat = false,
): AloneCheck {
  const alone = isAlone(call, meetingChat);
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Bumped by Stay: restarts the 20 minutes while the person stays alone. */
  const [round, setRound] = useState(0);
  const [stayFailed, setStayFailed] = useState(false);
  const leaveRef = useRef(leave);
  const stillHereRef = useRef(stillHere);
  /** A Stay is on its way to the server; `timeUp` marks that the 60 seconds ran out meanwhile. */
  const staying = useRef<{ timeUp: boolean } | null>(null);
  useEffect(() => {
    leaveRef.current = leave;
    stillHereRef.current = stillHere;
  });

  // The 20 minutes, from when the person was first seen alone (or from the last Stay).
  useEffect(() => {
    setAskedAt(null);
    setStayFailed(false);
    staying.current = null; // a new stretch (or company) cancels a Stay still on its way
    if (!alone) return;
    // The still-here write goes from a visible tab only; a hidden one sends it when shown, if still alone (metered rule 3;
    // /finish round 5, Codex). The server's own rule counts from when it saw the person alone either way.
    const tell = () => void stillHereRef.current().catch(() => {});
    const onShow = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onShow);
      tell();
    };
    if (document.visibilityState === 'visible') tell();
    else document.addEventListener('visibilitychange', onShow);
    const id = setTimeout(() => {
      const t = Date.now();
      setNow(t);
      setAskedAt(t);
    }, ALONE_ASK_MS);
    return () => {
      clearTimeout(id);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [alone, round]);

  // The 60-second countdown, then the leave.
  useEffect(() => {
    if (askedAt === null) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const done = setTimeout(() => {
      if (staying.current) {
        staying.current.timeUp = true; // the Stay in flight decides
        return;
      }
      setAskedAt(null);
      void leaveRef.current();
    }, ALONE_ANSWER_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(done);
    };
  }, [askedAt]);

  useEffect(() => () => { staying.current = null; }, []);

  const stay = useCallback(() => {
    if (staying.current) return; // one Stay at a time (a click and an Escape together)
    const attempt = { timeUp: false };
    staying.current = attempt;
    setStayFailed(false);
    const failed = () => {
      if (staying.current !== attempt) return; // cancelled: someone joined, a new stretch began, or unmounted
      staying.current = null;
      if (!attempt.timeUp) return setStayFailed(true);
      setAskedAt(null);
      void leaveRef.current();
    };
    void stillHereRef.current().then((ok) => {
      if (ok === false) return failed();
      if (staying.current !== attempt) return;
      staying.current = null;
      setAskedAt(null);
      setRound((r) => r + 1);
    }, failed);
  }, []);

  const secondsLeft = askedAt === null ? null : Math.max(0, Math.ceil((askedAt + ALONE_ANSWER_MS - now) / 1000));
  return { secondsLeft, stayFailed, stay };
}

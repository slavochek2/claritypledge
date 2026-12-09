/**
 * @file alone-check-model.ts
 * @description P1787 Solution 6: a person alone in an online event meeting is asked, after 20 minutes, whether they are
 * still there. "Stay" keeps them in and starts the 20 minutes again; no answer within 60 seconds leaves the meeting.
 * Someone else joining resets the clock. The server ends the meeting by itself 21 minutes after the last company or
 * Stay (chat_call_sweep_call), so a closed laptop is ended too; this browser side only asks first.
 *
 * Chat calls are not covered: founder decision 2026-12-09, "event meetings only" (they already end after 5 minutes
 * alone, or 60 seconds in a direct call).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { UseCall } from '@/lib/calls/use-call';

/** After this long with nobody else in the meeting, the question is asked. */
export const ALONE_ASK_MS = 20 * 60 * 1000;
/** How long the person has to press Stay. */
export const ALONE_ANSWER_MS = 60 * 1000;

/** The meeting has nobody in it but this person. */
export function isAlone(call: Pick<UseCall, 'status' | 'eventMeeting' | 'tiles'>): boolean {
  return call.eventMeeting && call.status === 'in-call' && !call.tiles.some((t) => !t.isLocal);
}

export interface AloneCheck {
  /** Seconds left to answer while the question is shown; null while it is not. */
  secondsLeft: number | null;
  stay: () => void;
}

/**
 * Times the question. `stillHere` tells the server (its result is not awaited: a failed write only means the server's
 * own end may come sooner, and the person is still asked again in 20 minutes). `leave` runs once when time is up.
 */
export function useAloneCheck(
  call: Pick<UseCall, 'status' | 'eventMeeting' | 'tiles'>,
  stillHere: () => Promise<unknown>,
  leave: () => Promise<unknown>,
): AloneCheck {
  const alone = isAlone(call);
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Bumped by Stay: restarts the 20 minutes while the person stays alone. */
  const [round, setRound] = useState(0);
  const leaveRef = useRef(leave);
  const stillHereRef = useRef(stillHere);
  useEffect(() => {
    leaveRef.current = leave;
    stillHereRef.current = stillHere;
  });

  // The 20 minutes, from when the person was first seen alone (or from the last Stay).
  useEffect(() => {
    setAskedAt(null);
    if (!alone) return;
    const id = setTimeout(() => {
      const t = Date.now();
      setNow(t);
      setAskedAt(t);
    }, ALONE_ASK_MS);
    return () => clearTimeout(id);
  }, [alone, round]);

  // The 60-second countdown, then the leave.
  useEffect(() => {
    if (askedAt === null) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const done = setTimeout(() => {
      setAskedAt(null);
      void leaveRef.current();
    }, ALONE_ANSWER_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(done);
    };
  }, [askedAt]);

  const stay = useCallback(() => {
    void stillHereRef.current().catch(() => {});
    setAskedAt(null);
    setRound((r) => r + 1);
  }, []);

  const secondsLeft = askedAt === null ? null : Math.max(0, Math.ceil((askedAt + ALONE_ANSWER_MS - now) / 1000));
  return { secondsLeft, stay };
}

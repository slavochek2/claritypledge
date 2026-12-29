/**
 * @file alone-check-model.ts
 * @description P1787 Solution 6: a person alone in a meeting is asked, after 20 minutes, whether they are still there. "Stay"
 * keeps them in and starts the 20 minutes again; no answer within 2 minutes (P1965) leaves the meeting. The server ends the
 * meeting by itself 22 minutes after the last company or Stay (chat_call_sweep_call), so a closed laptop is ended too; this
 * browser side only asks first. What counts as alone, and since when, is alone-clock.ts.
 *
 * Covered: online event meetings and meeting chats (chat kind `circle`, P1825, founder decision 2026-12-10). Other chat
 * calls are not (a group or direct call ends after 5 minutes alone).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { UseCall } from '@/lib/calls/use-call';
import { afterVisit, ALONE_END_MS, CLOCK_OUT, look, reading, stayed, untold, type AloneClock, type Company } from './alone-clock';

export type AloneCall = Pick<UseCall, 'status' | 'eventMeeting' | 'tiles'>;

/** Who the page sees in the meeting. `elsewhere`: others are in the call's breakout rooms (P1908), which is company too. */
export function companyOf(call: AloneCall, meetingChat: boolean, elsewhere: boolean): Company {
  if (!call.eventMeeting && !meetingChat) return 'out';
  if (call.status !== 'in-call' && call.status !== 'reconnecting') return 'out';
  if (elsewhere) return 'company';
  if (call.status === 'reconnecting') return 'unknown';
  return call.tiles.some((t) => !t.isLocal) ? 'company' : 'alone';
}

export interface AloneCheck {
  /** Seconds left to answer while the question is shown; null while it is not. */
  secondsLeft: number | null;
  /** When the person is out, while the question is shown. */
  endsAt: number | null;
  /** The last Stay did not reach the server; the question stays open. */
  stayFailed: boolean;
  stay: () => void;
}

export interface AloneCheckOptions {
  meetingChat?: boolean;
  elsewhere?: boolean;
}

/** While waiting, the time is looked at this often: a page that slept does not count that sleep in one long timer. */
const LOOK_EVERY_MS = 30_000;
/** A look this late means the page slept (a hidden tab's timers are at most about a minute late). */
const SLEPT_MS = 2 * 60_000;
/** After such a sleep the call needs this long to notice that its connection was lost: until then "alone" is old news. */
export const WAKE_LOOK_MS = 15_000;

/**
 * Times the question. `stillHere` tells the server; it resolves `false` or throws when the server did not record it.
 * It is also sent, best effort, when an alone stretch starts, so the server's limit never starts before this browser's
 * 20 minutes (a reload or rejoin restarts the browser's clock). Stay closes the question only once the server has it.
 * `leave` runs once when time is up, without a question if the page wakes after the end. It waits while the page cannot know
 * who is there (reconnecting, or just awake), and does not run on the older start of a short visit (alone-clock.ts).
 */
export function useAloneCheck(
  call: AloneCall,
  stillHere: () => Promise<unknown>,
  leave: () => Promise<unknown>,
  { meetingChat = false, elsewhere = false }: AloneCheckOptions = {},
): AloneCheck {
  const seen = companyOf(call, meetingChat, elsewhere);
  const clock = useRef<AloneClock>(CLOCK_OUT);
  const [since, setSince] = useState<number | null>(null);
  /** The open question. Its end is kept with it: one state, so no render pairs a new start with the question before it. */
  const [question, setQuestion] = useState<{ secondsLeft: number; endsAt: number } | null>(null);
  const [stayFailed, setStayFailed] = useState(false);
  const leaveRef = useRef(leave);
  const stillHereRef = useRef(stillHere);
  /** A Stay is on its way to the server; `timeUp` marks that the time ran out meanwhile. */
  const staying = useRef<{ timeUp: boolean } | null>(null);
  const open = useRef(false);
  /** Kept over a new start: a page that just woke has not seen who is there, whichever stretch it then counts. */
  const wokeAt = useRef(-Infinity);
  useEffect(() => {
    leaveRef.current = leave;
    stillHereRef.current = stillHere;
  });

  const keep = useCallback((next: AloneClock) => {
    clock.current = next;
    setSince(next.since);
  }, []);
  const show = useCallback((leftMs: number | null) => {
    const from = clock.current.since;
    open.current = leftMs !== null;
    setQuestion(leftMs === null || from === null ? null : { secondsLeft: Math.ceil(leftMs / 1000), endsAt: from + ALONE_END_MS });
  }, []);
  /** From a visible tab only (metered rule 3; P1825 /finish rounds 5 and 6): a hidden one skips it and never sends it later. */
  const tellStart = useCallback((orElse: number | null) => {
    if (document.visibilityState !== 'visible') return;
    const started = clock.current.since;
    const failed = () => { if (started !== null && orElse !== null) keep(untold(clock.current, started, orElse)); };
    void stillHereRef.current().then((ok) => { if (ok === false) failed(); }, failed);
  }, [keep]);

  // Who is there changed.
  useEffect(() => {
    const step = look(clock.current, seen, Date.now(), document.visibilityState === 'visible');
    if (step.clock === clock.current) return;
    if (step.clock.since !== clock.current.since) {
      staying.current = null; // company, or a new stretch, cancels a Stay still on its way
      setStayFailed(false);
    }
    keep(step.clock);
    if (step.starts) tellStart(step.starts.orElse);
  }, [seen, keep, tellStart]);

  // The 20 minutes, the countdown, then the leave: one timer, which reads the clock each time it runs.
  useEffect(() => {
    if (since === null) {
      show(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lookedAt = Date.now();
    const run = () => {
      clearTimeout(timer);
      const at = Date.now();
      if (at - lookedAt > SLEPT_MS) wokeAt.current = at;
      lookedAt = at;
      const now = reading(clock.current, at);
      if (now === null) return;
      if (now === 'over') {
        const goesOn = afterVisit(clock.current);
        if (goesOn) {
          staying.current = null;
          setStayFailed(false);
          keep(goesOn); // a new start: this effect runs again
          return;
        }
        if (clock.current.seen === 'unknown' || at - wokeAt.current < WAKE_LOOK_MS) {
          show(open.current ? 0 : null);
          timer = setTimeout(run, 1000);
          return;
        }
        document.removeEventListener('visibilitychange', run);
        if (staying.current) {
          staying.current.timeUp = true; // the Stay in flight decides
          show(0);
          return;
        }
        show(null);
        void leaveRef.current();
        return;
      }
      if ('askIn' in now) {
        show(null);
        timer = setTimeout(run, Math.min(now.askIn, LOOK_EVERY_MS));
        return;
      }
      show(now.leftMs);
      timer = setTimeout(run, now.leftMs % 1000 || 1000);
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', run);
    };
  }, [since, keep, show]);

  useEffect(() => () => { staying.current = null; }, []);

  const stay = useCallback(() => {
    if (staying.current || !open.current) return; // one Stay at a time (a click and an Escape, the dialog and the small window)
    const attempt = { timeUp: false };
    const pressedAt = Date.now();
    staying.current = attempt;
    setStayFailed(false);
    const failed = () => {
      if (staying.current !== attempt) return; // cancelled: someone joined, a new stretch began, or unmounted
      staying.current = null;
      if (!attempt.timeUp) return setStayFailed(true);
      show(null);
      void leaveRef.current();
    };
    void stillHereRef.current().then((ok) => {
      if (ok === false) return failed();
      keep(stayed(clock.current, pressedAt)); // also after a visitor came meanwhile: the server has this Stay
      if (staying.current !== attempt) return;
      staying.current = null;
      tellStart(null);
    }, failed);
  }, [keep, show, tellStart]);

  return { secondsLeft: question?.secondsLeft ?? null, endsAt: question?.endsAt ?? null, stayFailed, stay };
}

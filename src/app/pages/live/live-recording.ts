/**
 * @file live-recording.ts
 * @description The live session page's own recording rules, moved out of clarity-live-page.tsx (over the size limit).
 * P566: flush the current chunk when the tab hides. P1711 D2 (review round 6, Opus M2): recording, and the event
 * collector that goes with it, does not start while a room call holds this tab's microphone; it starts when the call ends.
 */
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useCallHoldsMic } from '@/hooks/use-call-holds-mic';

/** True when the live page should start recording by itself (Gate C, P160: never for a private session). */
export function shouldAutoRecord(view: string, session: { isPrivate?: boolean } | null | undefined, isRecording: boolean, micStatus: string, callHoldsMic: boolean): boolean {
  return view === 'live' && !!session && !isRecording && micStatus === 'granted' && !session.isPrivate && !callHoldsMic;
}

/**
 * P160, P1477: whether the session is private (never recorded). The switch's choice counts only until a session exists;
 * from then on its stored setting does, also after a reload, where the page has forgotten the choice. The switch is then back at
 * private, so a next session started from this page is recorded only when the host opts in again (P1307 D12).
 */
export function usePrivateSetting(session: { isPrivate?: boolean } | null, byDefault: boolean): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [choice, setChoice] = useState(byDefault);
  const started = session !== null;
  useEffect(() => { if (started) setChoice(true); }, [started]);
  return [session?.isPrivate ?? choice, setChoice];
}

/** P28.1: starts the recorder after the page registered its event collector. A refused or failed start (a call took the
 *  microphone) unregisters the collector again (review rounds 7-8, Opus L2, Gemini 2). Settles either way, never rejects. */
export function startRecordingWithCollector(start: () => Promise<boolean>, unregisterCollector: () => void): Promise<void> {
  return start().then((started) => {
    if (!started) unregisterCollector();
  }, (err: unknown) => {
    unregisterCollector();
    console.error('[P28.1] Failed to start recording:', err);
  });
}

/** P566: flush the chunk in progress when the tab is hidden (tab switch, phone lock). */
export function useFlushWhenHidden(isRecording: boolean, flush: () => void): void {
  useEffect(() => {
    const onChange = () => {
      if (document.hidden && isRecording) flush();
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [isRecording, flush]);
}

/**
 * P28.1: starts the page's own recording when `shouldAutoRecord` allows it, checking again whenever an input changes. That
 * includes a call letting go of the microphone: re-running on `callHoldsMic` is what makes recording start after a call
 * (review round 7, Opus M1: kept here so a test pins it; dropped from the page's dependency list, a session that went live
 * during a call would never record). `begin` is read when it runs, so it may close over the page's current state.
 * Review round 9 (Gemini 2): when `begin` returns the start's promise, no second start runs until it settles. Two starts in
 * flight shared one event collector, and the first one's late refusal unregistered the second one's collector. A change
 * skipped while a start is pending is checked again once it settles (review round 10, Codex 7), so a call ending in that
 * window still starts the recording if the first start was refused.
 */
export function useAutoRecord(
  view: string,
  session: { id?: string; code?: string; isPrivate?: boolean } | null | undefined,
  isRecording: boolean,
  micStatus: string,
  callHoldsMic: boolean,
  begin: () => Promise<unknown> | undefined,
): void {
  const beginRef = useRef(begin);
  const starting = useRef(false);
  const missed = useRef(false);
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    beginRef.current = begin;
  });
  useEffect(() => {
    if (starting.current) {
      missed.current = true; // review round 10 (Codex 7): checked again once the pending start settles
      return;
    }
    if (!shouldAutoRecord(view, session, isRecording, micStatus, callHoldsMic)) return;
    const start = beginRef.current();
    if (!start) return;
    starting.current = true;
    missed.current = false;
    // Review round 11 (Codex 7, GLM 1): either outcome settles it, so a rejected start leaves no unhandled rejection behind.
    // (After the page has gone the state update is ignored and no effect runs again, so it needs no guard.)
    const settle = () => {
      starting.current = false;
      if (missed.current) setSettled((n) => n + 1);
    };
    void start.then(settle, settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the session's identity fields, not the object (it is re-created on every live update)
  }, [view, session?.id, session?.isPrivate, session?.code, micStatus, isRecording, callHoldsMic, settled]);
}

/**
 * The live page's recording rules in one call (the page is over the size limit, so it may not grow): flush when the tab
 * hides, and start by itself when `shouldAutoRecord` allows, re-checking when a call lets go of the microphone. Returns
 * whether a call holds the microphone, for the page's notice.
 * `over`: the partner has left, the session has ended, or this person is leaving. The page stops the recorder then while the
 * live view is still set, so without this the start rule began a new recording after every stop (P1976).
 */
export function useLiveRecording(
  view: string,
  session: { id?: string; code?: string; isPrivate?: boolean } | null | undefined,
  isRecording: boolean,
  micStatus: string,
  flush: () => void,
  begin: () => Promise<unknown> | undefined,
  over: readonly boolean[],
): boolean {
  const callHolds = useCallHoldsMic();
  useFlushWhenHidden(isRecording, flush);
  useAutoRecord(over.includes(true) ? 'over' : view, session, isRecording, micStatus, callHolds, begin);
  return callHolds;
}

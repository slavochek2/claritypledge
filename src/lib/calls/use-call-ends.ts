/**
 * @file use-call-ends.ts
 * @description A person's Leave and the server's end of the call, split from useCall (P1825, quality ratchet).
 */
import { useCallback, type MutableRefObject } from 'react';
import { takenOut, type CallFailure, type CallStatus, type Session } from './call-config';

export function useCallEnds(
  session: MutableRefObject<Session>,
  statusRef: MutableRefObject<CallStatus>,
  end: (to: 'idle' | CallFailure) => Promise<void>,
) {
  const leave = useCallback(async () => {
    const s = session.current;
    if (statusRef.current === 'idle' && !s.room && !s.micStream) return;
    await end('idle');
  }, [end, session, statusRef]);

  /** P1711 review round 2 (Codex 5): the server ended this call (the hour, the month's limit), and the page learned it
   *  first: leave as ended, so the end message shows with OK. Nothing open: nothing to end. */
  const endedByServer = useCallback(async () => {
    const s = session.current;
    if (statusRef.current === 'idle' && !s.room && !s.micStream) return;
    // Review round 73 (Codex 1): the server ends a call by removing its people before it deletes the room, so a release
    // already under way may be heading for "removed" or a lost connection. That end was this one, so it lands as ended;
    // a person's own Leave (idle) and any other failure keep where they were going.
    if (s.ending && (takenOut(s.target) || s.target === 'connection_lost')) s.target = 'ended';
    await end('ended');
  }, [end, session, statusRef]);
  return { leave, endedByServer };
}

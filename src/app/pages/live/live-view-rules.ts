/**
 * @file live-view-rules.ts
 * @description Small rules of the live session page, kept out of clarity-live-page.tsx (over the size limit): who is in the
 * session, what is drawn while the microphone is asked for, and how many rounds the closing screen counts.
 */
import { useEffect, useRef } from 'react';

/** Is there somebody else in this session? A guest is always with the host; a host is once a guest came (`seen` is known before the row is read again). */
export function partnerInSession(session: { joinerName?: string | null }, isCreator: boolean, seen: boolean): boolean {
  return !isCreator || seen || !!session.joinerName;
}

/**
 * P1477: somebody back in a session (a reload, Rejoin) is asked for the microphone before the live view shows. Until they answer
 * they see the page loader, and after a refusal the dialog; never the lobby or the join form, because they are already in a session.
 */
export function waitBeforeStart(isRestoring: boolean, atStart: boolean, hasSession: boolean, goingLive: boolean, micRefused: boolean): 'loader' | 'dialog' | null {
  if (isRestoring) return 'loader';
  if (!atStart || !hasSession) return null;
  if (goingLive) return 'loader';
  return micRefused ? 'dialog' : null;
}

/**
 * B48: runs the microphone gate when a move to the live view is pending (after a restore, or once the partner arrives).
 * P1477: one question at a time. The gate is rebuilt when the microphone's status changes, which happens while it is asking.
 */
export function useMicGate(pending: boolean, gate: () => Promise<unknown>, setPending: (pending: boolean) => void): void {
  const running = useRef(false);
  useEffect(() => {
    if (!pending || running.current) return;
    running.current = true;
    void gate().finally(() => {
      running.current = false;
      setPending(false);
    });
  }, [pending, gate, setPending]);
}

/** Finished rounds, skipped ones left out. Debug: `?debugRounds=N` stands in for them outside production. */
export function completedRoundCount(history: readonly { skipped?: boolean }[] | null | undefined): number {
  const debug = import.meta.env.PROD ? NaN : parseInt(new URLSearchParams(window.location.search).get('debugRounds') ?? '', 10);
  return isNaN(debug) ? (history ?? []).filter((round) => !round.skipped).length : debug;
}

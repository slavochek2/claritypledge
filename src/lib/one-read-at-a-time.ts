/**
 * @file one-read-at-a-time.ts
 * @description A polled read that never piles up (metered-services rule 4).
 *
 * P1711 review rounds 33 and 34 (Codex 1 and 2, Gemini 2 and 3): a 15-second poll and a read on each return to the tab
 * sent a new request whether or not the last had answered, so a stalled connection gathered open requests. A deadline
 * alone did not help, because `withDeadline` stops the wait and leaves the request open. Here the request itself is
 * cancelled: on its deadline, and when the reader is cancelled (the effect that owns it re-runs or unmounts). So at most
 * one request is ever open per reader, and a reader replaced by another cancels its own first.
 */
import { withDeadline } from './with-deadline';

/** A polled read with no answer after this is cancelled; shorter than any poll interval that uses it. */
export const POLL_READ_DEADLINE_MS = 10_000;

export interface OneReadAtATime {
  /** Sends a read unless one is still open. */
  read: () => void;
  /** Cancels the open read and drops any answer still to come. */
  cancel: () => void;
}

/**
 * `start` must pass the signal on to the request, so cancelling it closes the request. A read that fails, times out or
 * is cancelled applies nothing; the next `read` tries again.
 */
export function oneReadAtATime<T>(
  start: (signal: AbortSignal) => Promise<T>,
  apply: (value: T) => void,
  label: string,
  deadlineMs: number = POLL_READ_DEADLINE_MS,
): OneReadAtATime {
  let open: AbortController | null = null;
  let cancelled = false;
  const read = () => {
    if (cancelled || open) return;
    const ac = new AbortController();
    open = ac;
    // A `start` that throws before it returns a promise counts as a failed read, so it cannot leave the reader stuck as
    // open (review round 35, Gemini 1).
    let request: Promise<T>;
    try { request = start(ac.signal); } catch (err) { request = Promise.reject(err); }
    void withDeadline(request, deadlineMs, label)
      // An answer from a cancelled request is never applied, even one a `start` turned into a fallback value (round 36,
      // Gemini 3).
      .then((value) => { if (!cancelled && !ac.signal.aborted) apply(value); }, () => {})
      .finally(() => {
        ac.abort(); // a no-op once answered; closes the request when the deadline fired first
        if (open === ac) open = null;
      });
  };
  const cancel = () => {
    cancelled = true;
    open?.abort();
    open = null;
  };
  return { read, cancel };
}

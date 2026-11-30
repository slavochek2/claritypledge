/**
 * @file use-backoff-poll.ts
 * @description P1744: a poll that reads every `intervalMs` while `enabled`, one read at a time (the next is scheduled only after the previous one
 * settled), backing off after failed reads and stopping after `maxFailures` in a row (metered-services rule 4). A hidden tab is not read; a tick
 * that finds the tab hidden, or a poll stopped by failures, reads once when the tab is shown again. `recovered()` tells it a read made elsewhere
 * (an event, a tap) worked: the failures are forgotten and a stopped or backed-off poll goes back to `intervalMs`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export interface BackoffPollOptions {
  intervalMs: number;
  /** the f-th failed read in a row waits intervalMs · 2^(f−1), at most this long, before jitter */
  capMs: number;
  /** this many failed reads in a row stop the poll until a read works (recovered()) or the tab is shown again */
  maxFailures: number;
}

/** 'ignored': the read's answer was dropped (an older read, another thread, a cancelled request), so it counts neither way. */
export type PollResult = 'ok' | 'failed' | 'ignored';

/** The wait after the f-th failed read in a row (f ≥ 1): exponential, capped, then stretched by up to half again so tabs do not ask together. */
export function backoffDelay(failures: number, { intervalMs, capMs }: Pick<BackoffPollOptions, 'intervalMs' | 'capMs'>): number {
  return Math.min(capMs, intervalMs * 2 ** (failures - 1)) * (1 + Math.random() * 0.5);
}

/**
 * `read` never rejects, bounds its own wait, and sends its request with `signal`. The poll aborts that signal once the read is over (cancelling
 * a request that hung past its deadline) and when the poll stops or restarts, so no poll request outlives its turn.
 * `onShown(pollReads)` runs on every tab show from the poll's one visibility listener: `pollReads` says the poll is reading at once, so a
 * caller with its own catch-up read on show skips it (one read per show).
 */
export function useBackoffPoll(
  enabled: boolean,
  read: (signal: AbortSignal) => Promise<PollResult>,
  opts: BackoffPollOptions,
  onShown?: (pollReads: boolean) => void,
): { recovered: (readWorked: boolean) => void } {
  const { intervalMs, capMs, maxFailures } = opts;
  const failures = useRef(0);
  // why the chain is not running while enabled: the tab was hidden at a tick, or too many reads failed. Either way the tab being shown reads once.
  const waiting = useRef<'hidden' | 'failed' | null>(null);
  const now = useRef(false); // the next read is at once instead of after a wait; true until that read starts
  const [restart, setRestart] = useState(0);

  // another source (a new thread) starts with no failures behind it and owes no show read (it does its own first read); declared first, so
  // it runs before the chain below starts
  useEffect(() => {
    failures.current = 0;
    waiting.current = null;
    now.current = false;
  }, [read]);

  useEffect(() => {
    if (!enabled) {
      // a poll that is no longer needed forgets its failures and any read it owed a tab show: the next one starts fresh
      failures.current = 0;
      waiting.current = null;
      now.current = false;
      return;
    }
    waiting.current = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let open: AbortController | null = null;
    const tick = async () => {
      timer = null;
      now.current = false;
      if (document.visibilityState === 'hidden') { waiting.current = 'hidden'; return; }
      const request = new AbortController();
      open = request;
      const result = await read(request.signal);
      request.abort(); // an answered request has nothing left to cancel; one that hung past its deadline is cancelled here
      if (stopped) return;
      if (result === 'ok') failures.current = 0;
      else if (result === 'failed') failures.current += 1;
      if (failures.current >= maxFailures) { waiting.current = 'failed'; return; }
      timer = setTimeout(tick, failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs);
    };
    const first = now.current ? 0 : failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs;
    timer = setTimeout(tick, first);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      open?.abort(); // a restart or a stop never leaves this chain's request open beside the next chain's
    };
  }, [enabled, read, intervalMs, capMs, maxFailures, restart]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'hidden') return;
      // the poll reads at once when it owes the show a read, or when an earlier show already armed that read and it has not started yet
      const owed = waiting.current !== null;
      const pollReads = owed || now.current;
      if (owed) {
        waiting.current = null;
        now.current = true;
        setRestart((n) => n + 1);
      }
      onShown?.(pollReads);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [onShown]);

  // readWorked: a read of the source itself worked (an event, Retry). false: the server accepted something else (Try again) and nothing was read
  const recovered = useCallback((readWorked: boolean) => {
    const healthy = failures.current === 0 && waiting.current !== 'failed';
    if (healthy && !(readWorked && now.current)) return; // a healthy poll keeps its rhythm
    if (readWorked) now.current = false; // the read that just worked stands in for the one a tab show had armed: the poll waits its interval
    // nothing was read: a read a show armed stays armed, and a tick that fell hidden is owed again (the restarted chain starts at once, so a
    // hidden tab records it again without a request, and a tab already shown reads)
    else if (waiting.current === 'hidden') now.current = true;
    failures.current = 0;
    waiting.current = null;
    setRestart((n) => n + 1);
  }, []);

  return { recovered };
}

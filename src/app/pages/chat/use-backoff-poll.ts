/**
 * @file use-backoff-poll.ts
 * @description P1744: a poll that reads every `intervalMs` while `enabled`, one read at a time (the next is scheduled only after the previous one
 * settled), backing off after failed reads and stopping after `maxFailures` in a row (metered-services rule 4). A hidden tab is not read; a tick
 * that finds the tab hidden, a poll that starts while it is hidden, or a poll stopped by failures, reads once when the tab is shown again.
 * `recovered()` tells it a read made elsewhere (an event, a tap) worked, or a Try again was accepted: the failures are forgotten and a stopped
 * or backed-off poll goes back to `intervalMs`.
 */
import { useCallback, useEffect, useRef } from 'react';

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
): { recovered: () => void } {
  const { intervalMs, capMs, maxFailures } = opts;
  const failures = useRef(0);
  // why the chain is not running while enabled: the tab was hidden when a read was due, or too many reads failed. Either way a show reads once.
  const waiting = useRef<'hidden' | 'failed' | null>(null);
  const now = useRef(false); // a show armed a read at once; true until that read starts
  // the running chain's own scheduling, so a show or a recovery reschedules it directly instead of through a React restart (whose cleanup
  // could land after its timer had already fired). null while the poll is off.
  const chain = useRef<{ show: () => void; recovered: () => void } | null>(null);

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
    let schedule: (delay: number) => void = () => undefined; // assigned below, after tick (the two call each other)
    const tick = async () => {
      timer = null;
      now.current = false;
      if (document.visibilityState === 'hidden') { waiting.current = 'hidden'; return; }
      const request = new AbortController();
      open = request;
      const result = await read(request.signal);
      request.abort(); // an answered request has nothing left to cancel; one that hung past its deadline is cancelled here
      open = null;
      if (stopped) return;
      if (result === 'ok') failures.current = 0;
      else if (result === 'failed') failures.current += 1;
      if (failures.current >= maxFailures) { waiting.current = 'failed'; return; }
      schedule(failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs);
    };
    // the next read after `delay`; a hidden tab gets no request and no timer, only a read owed to the show (rule 3)
    schedule = (delay: number) => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (document.visibilityState === 'hidden') {
        now.current = false;
        waiting.current = 'hidden';
        return;
      }
      timer = setTimeout(tick, delay);
    };
    const control = {
      show: () => {
        waiting.current = null;
        now.current = true;
        schedule(0);
      },
      // the failures were just forgotten: a stopped or backed-off chain waits `intervalMs` again. A read in flight schedules the next one itself
      // (now with no failures behind it), a read a show armed stays armed, and a read owed to a hidden tab stays owed
      recovered: () => {
        if (open || now.current || waiting.current === 'hidden') return;
        waiting.current = null;
        schedule(intervalMs);
      },
    };
    chain.current = control;
    schedule(now.current ? 0 : failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs);
    return () => {
      stopped = true;
      if (chain.current === control) chain.current = null;
      if (timer) clearTimeout(timer);
      open?.abort(); // a restart or a stop never leaves this chain's request open beside the next chain's
    };
  }, [enabled, read, intervalMs, capMs, maxFailures]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'hidden') return;
      // the poll reads at once when it owes the show a read, or when an earlier show already armed that read and it has not started yet
      const owed = waiting.current !== null;
      const pollReads = owed || now.current;
      if (owed) chain.current?.show();
      onShown?.(pollReads);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [onShown]);

  // A read made elsewhere worked, or the server accepted a Try again. It never cancels a read a show armed: a read that answered after the show
  // may have been sent before it, so it cannot stand in for the catch-up (at most one extra read, when a read was in flight across the show).
  const recovered = useCallback(() => {
    if (failures.current === 0 && waiting.current !== 'failed') return; // a healthy poll keeps its rhythm
    failures.current = 0;
    chain.current?.recovered();
  }, []);

  return { recovered };
}

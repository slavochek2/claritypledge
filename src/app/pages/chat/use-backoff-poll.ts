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
 * `onShown()` runs on every tab show from the poll's one visibility listener, before the poll reads. It returns true when the caller made its
 * own catch-up read for this show; the poll then drops its own show read and keeps its rhythm (one read per show).
 */
export function useBackoffPoll(
  enabled: boolean,
  read: (signal: AbortSignal) => Promise<PollResult>,
  opts: BackoffPollOptions,
  onShown?: () => boolean,
): { recovered: () => void } {
  const { intervalMs, capMs, maxFailures } = opts;
  const failures = useRef(0);
  // why the chain is not running while enabled: the tab was hidden when a read was due, or too many reads failed. Either way a show reads once.
  const waiting = useRef<'hidden' | 'failed' | null>(null);
  const now = useRef(false); // a show armed a read at once; true until that read starts
  // the read a show owes was owed by a stopped poll: until a read actually starts (or one works elsewhere), dropping it stops the poll
  // again, whatever the threshold now says
  const afterStop = useRef(false);
  // the running chain's own scheduling, so a show or a recovery reschedules it directly instead of through a React restart (whose cleanup
  // could land after its timer had already fired). null while the poll is off.
  const chain = useRef<{ show: () => void; resume: () => void; recovered: () => void } | null>(null);

  // another source (a new thread) starts with no failures behind it and owes no show read (it does its own first read); declared first, so
  // it runs before the chain below starts
  useEffect(() => {
    failures.current = 0;
    waiting.current = null;
    now.current = false;
    afterStop.current = false;
  }, [read]);

  useEffect(() => {
    if (!enabled) {
      // a poll that is no longer needed forgets its failures and any read it owed a tab show: the next one starts fresh
      failures.current = 0;
      waiting.current = null;
      now.current = false;
      afterStop.current = false;
      return;
    }
    // a restart (new options) keeps a stop, whatever the new threshold, including a stop whose show read is still owed
    const wasStopped = waiting.current === 'failed' || (afterStop.current && !now.current);
    waiting.current = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let open: AbortController | null = null;
    let schedule: (delay: number) => void = () => undefined; // assigned below, after tick (the two call each other)
    const tick = async () => {
      timer = null;
      now.current = false;
      if (document.visibilityState === 'hidden') { waiting.current = 'hidden'; return; }
      afterStop.current = false; // the owed read is made now: its own result decides whether the poll stops again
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
        // set only from a stop, then kept through every state the owed read can pass through (armed, or re-owed because its tick found the
        // tab hidden) until that read starts, recovered() runs on a stopped or failing poll (it returns early on a healthy one, where the armed read's own tick clears the flag) or the poll turns off
        if (waiting.current === 'failed') afterStop.current = true;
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
      // the caller read for this show itself, a read sent after the show: the poll drops the show read it owed or armed and goes back to its
      // rhythm. A stopped poll stays stopped; that read restarts it if it works (recovered)
      resume: () => {
        if (waiting.current === 'failed' || (!now.current && waiting.current !== 'hidden')) return;
        now.current = false;
        if (afterStop.current || failures.current >= maxFailures) {
          afterStop.current = false;
          // the show read it drops was a stopped poll's: it is stopped again (the caller's read restarts it if it works)
          if (timer) clearTimeout(timer);
          timer = null;
          waiting.current = 'failed';
          return;
        }
        waiting.current = null;
        schedule(failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs);
      },
    };
    chain.current = control;
    // a show's read still owed is made at once; a poll stopped by failed reads stays stopped across a restart (new options); otherwise the
    // next read falls due as the failures say
    if (now.current) schedule(0);
    else if (wasStopped || failures.current >= maxFailures) waiting.current = 'failed';
    else schedule(failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs);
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
      // The caller reads first when it owes a catch-up (an event missed while hidden). Its read is sent now, after the show, so it stands in
      // for the poll's; a poll read could be cancelled before it starts (a stale answer ends the poll), so the catch-up is never left to it.
      if (onShown?.()) chain.current?.resume();
      else if (waiting.current !== null) chain.current?.show();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [onShown]);

  // A read made elsewhere worked, or the server accepted a Try again. It never cancels a read a show armed: a read that answered after the show
  // may have been sent before it, so it cannot stand in for the catch-up (at most one extra read, when a read was in flight across the show).
  const recovered = useCallback(() => {
    if (failures.current === 0 && waiting.current !== 'failed') return; // a healthy poll keeps its rhythm
    failures.current = 0;
    afterStop.current = false;
    chain.current?.recovered();
  }, []);

  return { recovered };
}

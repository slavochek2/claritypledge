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

/** The wait after the f-th failed read in a row (f ≥ 1): exponential, capped, then stretched by up to half again so tabs do not ask together. */
export function backoffDelay(failures: number, { intervalMs, capMs }: Pick<BackoffPollOptions, 'intervalMs' | 'capMs'>): number {
  return Math.min(capMs, intervalMs * 2 ** (failures - 1)) * (1 + Math.random() * 0.5);
}

/** `read` resolves true when the read worked and false when it failed (it never rejects); it must bound its own wait. */
export function useBackoffPoll(enabled: boolean, read: () => Promise<boolean>, opts: BackoffPollOptions): { recovered: () => void } {
  const { intervalMs, capMs, maxFailures } = opts;
  const failures = useRef(0);
  // why the chain is not running while enabled: the tab was hidden at a tick, or too many reads failed. Either way the tab being shown reads once.
  const waiting = useRef<'hidden' | 'failed' | null>(null);
  const now = useRef(false); // the next (re)start reads at once instead of after a wait
  const [restart, setRestart] = useState(0);

  // another source (a new thread) starts with no failures behind it; declared first, so it runs before the chain below starts
  useEffect(() => {
    failures.current = 0;
    waiting.current = null;
  }, [read]);

  useEffect(() => {
    if (!enabled) return;
    waiting.current = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      timer = null;
      if (document.visibilityState === 'hidden') { waiting.current = 'hidden'; return; }
      const ok = await read();
      if (stopped) return;
      if (ok) failures.current = 0;
      else failures.current += 1;
      if (failures.current >= maxFailures) { waiting.current = 'failed'; return; }
      timer = setTimeout(tick, failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs);
    };
    const first = now.current ? 0 : failures.current ? backoffDelay(failures.current, { intervalMs, capMs }) : intervalMs;
    now.current = false;
    timer = setTimeout(tick, first);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, read, intervalMs, capMs, maxFailures, restart]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'hidden' || !waiting.current) return;
      waiting.current = null;
      now.current = true;
      setRestart((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const recovered = useCallback(() => {
    if (failures.current === 0 && waiting.current !== 'failed') return; // a healthy poll keeps its rhythm
    failures.current = 0;
    waiting.current = null;
    setRestart((n) => n + 1);
  }, []);

  return { recovered };
}

/**
 * @file take-session.ts
 * @description One test take from Record to its end: what must be put back, and how a wait is cut short.
 */

/** Thrown into whatever the take is waiting for when it is cut short; the state was already set by `abort`. */
export class Cut extends Error {}

export interface Session {
  abort: (reason: string) => void;
  /** Wait for `p`, but not past a cut: throws Cut if the take was cut before or while waiting. */
  until: <T>(p: Promise<T>) => Promise<T>;
  sleep: (ms: number) => Promise<void>;
  onEnd: (fn: () => void) => void;
  teardown: () => void;
}

export function createSession(onCut: (reason: string) => void): Session {
  let cutReason: string | null = null;
  let torn = false;
  const cleanups: (() => void)[] = [];
  let rejectCut: (e: Cut) => void = () => undefined;
  const cutSignal = new Promise<never>((_, reject) => { rejectCut = reject; });
  cutSignal.catch(() => undefined);
  const teardown = () => {
    if (torn) return;
    torn = true;
    for (const fn of cleanups.reverse()) { try { fn(); } catch { /* one failing cleanup must not skip the rest */ } }
  };
  return {
    teardown,
    // Something that arrives after the end is put away at once.
    onEnd: (fn) => { if (torn) fn(); else cleanups.push(fn); },
    abort: (reason) => {
      if (cutReason !== null || torn) return;
      cutReason = reason;
      teardown();
      rejectCut(new Cut(reason));
      onCut(reason);
    },
    until: async (p) => {
      const v = await Promise.race([p, cutSignal]);
      // A promise that settled first wins the race even when the cut came earlier.
      if (cutReason !== null) throw new Cut(cutReason);
      return v;
    },
    sleep: (ms) => new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      cleanups.push(() => clearTimeout(t));
    }),
  };
}

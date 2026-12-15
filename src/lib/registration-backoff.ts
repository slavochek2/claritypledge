/**
 * @file registration-backoff.ts
 * @description The wait after a failed device registration, shared by the store app's phone registration
 * (push-registration.ts) and the browser's (web-push-registration.ts): doubling from five minutes, capped at six hours,
 * with a random part so many devices do not retry together.
 */

export const RETRY_AFTER_MS = 5 * 60 * 1000;
export const RETRY_MAX_MS = 6 * 60 * 60 * 1000;

export interface FailureMemory {
  failedAt: number;
  failures: number;
  waitMs: number;
}

/** In the wait after a failure. A failure time in the future (the clock was moved back) does not count. */
export function inFailureWait(m: FailureMemory, now: number): boolean {
  return m.failedAt <= now && now - m.failedAt < m.waitMs;
}

/** The wait plus a random part; near the six-hour cap the random part goes below it, so it can never pass the cap. */
function waitAfter(base: number): number {
  if (base * 1.2 >= RETRY_MAX_MS) return RETRY_MAX_MS - Math.floor(Math.random() * RETRY_MAX_MS / 5);
  return base + Math.floor(Math.random() * base / 5);
}

/** The memory fields to write after one more failure at `now`. */
export function afterFailure(m: FailureMemory, now: number): Pick<FailureMemory, 'failedAt' | 'failures' | 'waitMs'> {
  const failures = m.failures + 1;
  const base = Math.min(RETRY_AFTER_MS * 2 ** (failures - 1), RETRY_MAX_MS);
  return { failedAt: now, failures, waitMs: waitAfter(base) };
}

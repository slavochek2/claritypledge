/**
 * @file load-with-deadline.ts
 * @description P1587: a code file loaded after opening must not wait forever (P1848: no wait without a limit). A load
 * that has not answered by the deadline counts as failed, so the caller's own retry or "not working" path runs.
 */

export const LOAD_DEADLINE_MS = 15_000;

export function withDeadline<T>(load: Promise<T>, ms = LOAD_DEADLINE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`load did not answer within ${ms} ms`)), ms);
  });
  return Promise.race([load, late]).finally(() => clearTimeout(timer));
}

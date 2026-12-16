/**
 * @file guest-session-in-use.ts
 * @description P1809 D13: whether a tab of this browser is using the guest session: on a meeting's page (unless the meeting said no), or showing
 * the after-call sign-up offer, where signing up keeps the meeting. Every tab shares one login, so the home page must not end
 * it meanwhile: it ends the session only while holding the same lock alone. A shared browser lock: the browser frees it when the tab closes or crashes, so it never goes stale. A
 * browser without locks answers "no".
 */
import { useEffect } from 'react';

const LOCK = 'cp-guest-session';

const noLocks = () => typeof navigator === 'undefined' || !navigator.locks;

/** Asked for now and kept until `release` runs. `granted` settles once no other tab is ending the session. */
function hold(): { granted: Promise<void>; release: () => void } {
  if (noLocks()) return { granted: Promise.resolve(), release: () => {} };
  let release: () => void = () => {};
  const until = new Promise<void>((r) => { release = r; });
  const granted = new Promise<void>((go) => {
    navigator.locks.request(LOCK, { mode: 'shared' }, () => { go(); return until; }).catch(() => go());
  });
  return { granted, release };
}

/** Held from now until the returned function runs. */
export function holdGuestSession(): () => void {
  return hold().release;
}

/** Runs `work` with the session held, after any tab that is ending it has finished. */
export async function whileHoldingGuestSession<T>(work: () => Promise<T>): Promise<T> {
  const { granted, release } = hold();
  try {
    await granted;
    return await work();
  } finally {
    release();
  }
}

/** Runs `end` only if no tab uses the session, and lets none start before it is done. False when one does. */
export async function endUnusedGuestSession(end: () => Promise<unknown>): Promise<boolean> {
  const run = async () => { await end(); return true; };
  if (noLocks()) return run();
  return navigator.locks.request(LOCK, { mode: 'exclusive', ifAvailable: true }, (lock) => (lock ? run() : false));
}

/** Held while `using` is true and the component is on the page. */
export function useHoldGuestSession(using: boolean): void {
  useEffect(() => (using ? holdGuestSession() : undefined), [using]);
}

export async function isGuestSessionInUse(): Promise<boolean> {
  if (noLocks()) return false;
  const { held, pending } = await navigator.locks.query();
  return [...(held ?? []), ...(pending ?? [])].some((l) => l.name === LOCK);
}

/**
 * @file guest-session-in-use.ts
 * @description P1809 D13: whether a tab of this browser is using the guest session: on a meeting's page (unless the meeting said no), or showing
 * the after-call sign-up offer, where signing up keeps the meeting. Every tab shares one login, so the home page must not end
 * it meanwhile. A shared browser lock: the browser frees it when the tab closes or crashes, so it never goes stale. A
 * browser without locks answers "no".
 */
import { useEffect } from 'react';

const LOCK = 'cp-guest-session';

/** Held from now until the returned function runs. */
export function holdGuestSession(): () => void {
  if (typeof navigator === 'undefined' || !navigator.locks) return () => {};
  let release: () => void = () => {};
  const until = new Promise<void>((r) => { release = r; });
  void navigator.locks.request(LOCK, { mode: 'shared' }, () => until).catch(() => undefined);
  return release;
}

/** Held while `using` is true and the component is on the page. */
export function useHoldGuestSession(using: boolean): void {
  useEffect(() => (using ? holdGuestSession() : undefined), [using]);
}

export async function isGuestSessionInUse(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.locks) return false;
  const { held, pending } = await navigator.locks.query();
  return [...(held ?? []), ...(pending ?? [])].some((l) => l.name === LOCK);
}

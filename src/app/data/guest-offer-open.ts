/**
 * @file guest-offer-open.ts
 * @description P1809 D13: whether a tab of this browser shows the after-call sign-up offer. Signing up there keeps the meeting, so
 * the home page must not end the guest session meanwhile. A shared browser lock: the browser frees it when the tab
 * closes or crashes, so it never goes stale. A browser without locks answers "no".
 */
const LOCK = 'cp-guest-offer';

/** Held from now until the returned function runs. */
export function holdGuestOffer(): () => void {
  if (typeof navigator === 'undefined' || !navigator.locks) return () => {};
  let release: () => void = () => {};
  const until = new Promise<void>((r) => { release = r; });
  void navigator.locks.request(LOCK, { mode: 'shared' }, () => until).catch(() => undefined);
  return release;
}

export async function isGuestOfferOpen(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.locks) return false;
  const { held } = await navigator.locks.query();
  return held?.some((l) => l.name === LOCK) ?? false;
}

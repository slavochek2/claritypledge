/**
 * @file waitlist-intent.ts
 * @description P1927: a signed-out person tapped "Join the waiting list" on a full one-tap event (no questions), so sign-up
 * comes first. This browser keeps that intent, per event and briefly, like registration-draft.ts keeps answers. Coming back
 * signed in, the sign-in return registers them if a place is free, or else joins them to the list (only with this intent: a
 * person who tapped "Reserve a seat" and found it full is shown the list, never put on it unasked).
 * Holds no answers and nothing personal. Every storage access is guarded.
 */
import { DRAFT_TTL_MS } from './registration-draft';

const key = (slug: string) => `cp:waitlist-intent:${slug}`;

export function saveWaitlistIntent(slug: string, now = Date.now()): boolean {
  try {
    localStorage.setItem(key(slug), String(now));
    return true;
  } catch {
    return false;
  }
}

/** Read and clear: true when the intent was saved for this event within the expiry. */
export function takeWaitlistIntent(slug: string, now = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(key(slug));
    localStorage.removeItem(key(slug));
    const at = Number(raw);
    return raw !== null && Number.isFinite(at) && now - at >= 0 && now - at < DRAFT_TTL_MS;
  } catch {
    return false;
  }
}

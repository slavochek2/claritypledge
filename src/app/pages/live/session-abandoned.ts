/**
 * The `live_session_abandoned` event: the host left the waiting room before a partner joined.
 * Kept out of the page so the page does not grow and the wait arithmetic can be read on its own.
 */
import { analytics } from '@/lib/mixpanel';

/**
 * The `waited_seconds` part of the event: whole seconds from the room's creation to now.
 *
 * Returns an empty object, so the event carries no `waited_seconds` at all, when the creation time
 * is missing or cannot be read. That happens: the session-by-code read gives no creation time to a
 * caller who is not yet a participant, and `new Date(null)` is 1970, which would report about 1.8
 * billion seconds. A device clock behind the server gives 0, never a negative number.
 *
 * It is the room's age. For a host who reopens an old room link it is not the time spent waiting.
 */
export function waitedSecondsProp(
  createdAt: string | null | undefined,
  now: number = Date.now(),
): { waited_seconds?: number } {
  if (!createdAt) return {};
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created)) return {};
  return { waited_seconds: Math.max(0, Math.floor((now - created) / 1000)) };
}

export function trackSessionAbandoned(session: { id: string; createdAt: string | null | undefined }): void {
  analytics.track('live_session_abandoned', {
    session_id: session.id,
    ...waitedSecondsProp(session.createdAt),
  });
}

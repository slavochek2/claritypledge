/**
 * @file event-grace.ts
 * @description How long after its start an event still counts as live. Its own file because the
 * chat view model reads it, and importing it from events-service-real would pull that whole
 * service into the file every opening downloads (P1587).
 */
export const EVENT_GRACE_HOURS = 12;

/** Returns an ISO string for `now - EVENT_GRACE_HOURS`. */
export function graceCutoffIso(): string {
  return new Date(Date.now() - EVENT_GRACE_HOURS * 60 * 60 * 1000).toISOString();
}

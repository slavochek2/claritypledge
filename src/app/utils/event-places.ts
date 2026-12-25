/**
 * @file event-places.ts
 * @description P1927: places left on a limited event, by the server's own rule (the seat trigger and every registration RPC):
 * the limit minus registrations other than the host's, never below 0. The one helper behind the page's full state, so the
 * host registered for their own event never makes it full one place early.
 *
 * Where the count comes from: on the detail page the attendee rows are loaded, so the host is filtered out of them; on list
 * pages (`attendees: []`, count only) the list query records `hostHasRsvp`. With neither, the answer is 'unknown'.
 * A screen that reads the event with `attendees: false` gets `[]` and must not ask: the thank-you page, the room door, the
 * registration step's own read and confirm-missing do not.
 *
 * Distinct from event-going.ts, which is display only and ADDS the host to the "going" number.
 */
import type { EventWithHost } from '@/app/types';

/** A number of places left, null for an event without a limit, 'unknown' when the registrations were not read. */
export type PlacesLeft = number | null | 'unknown';

type PlacesEvent = Pick<EventWithHost, 'maxAttendees' | 'hostId' | 'attendeeCount' | 'attendees' | 'hostHasRsvp'>;

export function eventPlacesLeft(event: PlacesEvent): PlacesLeft {
  const limit = event.maxAttendees;
  if (!limit || limit <= 0) return null;
  let taken: number;
  if (event.hostHasRsvp !== undefined) {
    taken = (event.attendeeCount ?? 0) - (event.hostHasRsvp ? 1 : 0);
  } else if (Array.isArray(event.attendees)) {
    taken = event.attendees.filter((a) => a.profileId !== event.hostId).length;
  } else {
    return 'unknown';
  }
  return Math.max(0, limit - Math.max(0, taken));
}

/** True only when the event is known to be full. */
export const eventIsFull = (event: PlacesEvent): boolean => eventPlacesLeft(event) === 0;

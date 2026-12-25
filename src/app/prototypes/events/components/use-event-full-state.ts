/**
 * @file use-event-full-state.ts
 * @description P1927: whether the event page shows a limited event as full, for every flow.
 *
 * - The count is the server's rule (event-places.ts: registrations other than the host's against the limit).
 * - A hidden event's registrations are readable only by its host and the registered (P1603), so for anyone else the page
 *   asks the server for places left by the link (get_event_places_left), once per event, before any tap.
 * - A server 'full' refusal is held as its own state for this event until the page reads it again; it no longer fakes
 *   `attendeeCount` (which the host-excluding count would undo).
 * An event without a limit is never full, and makes no read here.
 */
import { useEffect, useState } from 'react';
import { eventsService } from '@/app/data/events-service';
import { getPlacesLeftBySlug } from '@/app/data/event-waitlist';
import type { EventWithHost } from '@/app/types';
import { eventPlacesLeft, type PlacesLeft } from '@/app/utils/event-places';

export function useEventFullState(event: EventWithHost | null | undefined, opts: { isRsvpd: boolean; isHostOfEvent: boolean }) {
  const limited = !!event && !!event.maxAttendees && event.maxAttendees > 0;
  const eventId = event?.id;
  const slug = event?.slug;
  const readsServerPlaces = limited && !!event?.isHidden && !opts.isRsvpd && !opts.isHostOfEvent;
  const [server, setServer] = useState<{ id: string; left: number | null } | null>(null);
  const [refusedFullOf, setRefusedFullOf] = useState<string | null>(null);

  useEffect(() => {
    if (!readsServerPlaces || !eventId || !slug) return;
    let live = true;
    void getPlacesLeftBySlug(slug).then((left) => { if (live) setServer({ id: eventId, left }); });
    return () => { live = false; };
  }, [readsServerPlaces, eventId, slug]);

  // A new read of the event (another event, or the same one re-read after an action) clears a held refusal.
  useEffect(() => { setRefusedFullOf(null); }, [event]);

  let placesLeft: PlacesLeft = null;
  if (event && limited) {
    if (!readsServerPlaces) placesLeft = eventPlacesLeft(event);
    else placesLeft = server?.id === event.id ? server.left : 'unknown';
  }
  const refusedFull = !!eventId && refusedFullOf === eventId;
  return {
    /** The event has a limit: it has a waiting list. */
    limited,
    /** Places left by the server's rule; null without a limit, 'unknown' while a hidden event's count is being read. */
    placesLeft,
    /** Known to be full now (any viewer; the page adds "and this person has no place"). Through the service, the one seam
     *  for "is this event full" (real: event-places.ts, the same rule as placesLeft). */
    full: limited && (refusedFull || (readsServerPlaces ? placesLeft === 0 : !!event && eventsService.isEventFull(event))),
    /** A registration was just refused as full: the page says "This event just filled up." */
    refusedFull,
    markRefusedFull: () => { if (eventId) setRefusedFullOf(eventId); },
  };
}

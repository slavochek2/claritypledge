import type { ListReadOptions, MyEvents } from './event-list-reads';
import type { RsvpResult } from './rsvp-result';
import type { EventWithHost, EventAttendee, EventPracticeRoom, SeriesContent, EventMeetingMode } from '@/app/types';

export interface EventsService {
  // Queries
  /**
   * P1060: `orgId` scopes the list to one Clarity Organization. Omitted (the
   * standalone /events list) the query is unfiltered and keeps showing every
   * event, org-scoped or not — that is its job (spec Non-Goals).
   */
  /** P1562: `throwOnError` makes a failed read throw (a page can say "could not load"); without it, [] as before. */
  getUpcomingEvents(orgId?: string, options?: ListReadOptions): Promise<EventWithHost[]>;
  /**
   * P1527: upcoming events of several orgs in ONE read, keyed by org id (every requested id is a
   * key; an org with none maps to []). Each list equals `getUpcomingEvents(thatOrgId)`.
   */
  getUpcomingEventsByOrg(orgIds: string[]): Promise<Record<string, EventWithHost[]>>;
  getPastEvents(orgId?: string, options?: ListReadOptions): Promise<EventWithHost[]>;
  /** `attendees: false` (P1542 round 10): a screen that shows no guest list skips that second read; `attendees` is then [].
   *  `throwOnError` (round 10b): a failed read throws instead of returning null, so "not found" stays distinct. */
  getEventBySlug(slug: string, options?: { attendees?: boolean; throwOnError?: boolean }): Promise<EventWithHost | null>;
  getEventAttendees(eventId: string): Promise<EventAttendee[]>;
  isUserRsvpd(eventId: string, profileId: string): Promise<boolean>;
  /**
   * P1586: which of `eventIds` the viewer is registered for, in ONE request (the events list's marks).
   * Rejects when the read fails, so a failure is never read as "not going".
   */
  /** `signal`: the caller gave up; a read still waiting for a visible tab is dropped. */
  getViewerRsvps(eventIds: string[], profileId: string, options?: { signal?: AbortSignal }): Promise<string[]>;
  /**
   * P1194: the event's group chat link. Returns null for anyone who is neither
   * the host nor a registered attendee — the gate is RLS on event_private_info,
   * not a caller-side check, so an unauthorized caller never receives the URL.
   */
  getEventGroupChatUrl(eventId: string): Promise<string | null>;
  /** P1264: the org's standing footer note for its event pages. Null when unset. P1603: `orgId` is the group the caller's event
   *  row already carries (null = none), so a hidden event not yet readable by id still gets its note. */
  getEventOrgFooterNote(eventId: string, orgId?: string | null): Promise<string | null>;
  /** P1403: the organising community's name + slug, for the hike page's "Organized by" line. */
  getEventOrganizer(eventId: string): Promise<{ id: string; name: string; slug: string } | null>;
  /** P1542 round 6c: as getEventOrganizer, but a failed read throws (null = the event has no group). */
  getEventOrganizerOrThrow(eventId: string): Promise<{ id: string; name: string; slug: string } | null>;
  /** P1542 round 10f: a group by id (the caller's event row carries org_id) — one read, no event read. Throws on failure. */
  getOrganizationByIdOrThrow(orgId: string): Promise<{ id: string; name: string; slug: string } | null>;
  /**
   * P1403: series-level reviews and photos (public). Empty lists on error or when the
   * series has none — each hike section hides on its own empty list.
   */
  getSeriesContent(seriesSlug: string): Promise<SeriesContent>;
  isEventFull(event: EventWithHost): boolean;
  getSpotsRemaining(event: EventWithHost): number | null;

  // P62: Dashboard queries
  getUserNextEvent(profileId: string): Promise<EventWithHost | null>;
  getPeopleFromEvent(eventId: string, excludeProfileId: string): Promise<EventAttendee[]>;
  /**
   * P1698: every event the person hosts or registered for, hidden ones included, split upcoming/past by the global
   * lists' grace rule, with going counts. Replaces the uncalled getUserRegisteredEvents/getUserHostedEvents.
   * `throwOnError`: a failed read throws instead of returning empty lists.
   */
  getMyEvents(profileId: string, options?: ListReadOptions): Promise<MyEvents>;
  getUpcomingPublicEvents(excludeProfileId: string, limit: number): Promise<EventWithHost[]>;

  // Mutations
  createEvent(data: CreateEventInput): Promise<EventWithHost | null>;
  updateEvent(eventId: string, data: UpdateEventInput): Promise<boolean>;
  cancelEvent(eventId: string): Promise<boolean>;
  uncancelEvent(eventId: string): Promise<boolean>;
  /** P1603: `slug` is the link the RSVP was offered on; it lets a link holder RSVP to a hidden event they cannot yet read by id. */
  /** P1927: the server's answer; 'ok' and 'already' mean the person holds a place. */
  rsvpToEvent(eventId: string, profileId: string, slug?: string): Promise<RsvpResult>;
  cancelRsvp(eventId: string, profileId: string): Promise<boolean>;

  // P406: Practice Rooms
  getPracticeRooms(eventId: string): Promise<EventPracticeRoom[]>;
  /** P1057: sessionCode is passed in — the room code is no longer readable back from the embed. */
  openPracticeRoom(eventId: string, creatorId: string, sessionId: string, sessionCode: string): Promise<EventPracticeRoom>;
  closePracticeRoom(roomId: string): Promise<void>;
  closePracticeRoomBySessionId(sessionId: string): Promise<void>;

}

/**
 * P1114: Event room presence + CMP opt-in — documentation-only signatures.
 * The actual implementation lives in `./event-room-service.ts` as a standalone module,
 * not as a second `EventsService` implementation — this feature is additive-only with
 * no mock-vs-real fork (every table/RPC is brand new, so there's nothing for a mock to
 * simulate). Kept here so the RPC contract is discoverable next to the rest of the
 * Events surface, per the Architect's Build Sequence step 3.
 */
export type EventRoomServiceContract = {
  joinEventRoom: (eventId: string, displayName: string) => Promise<import('@/app/types').EventRoomSelf>;
  setRoomOptIn: (memberId: string, optedIn: boolean, comprehension: number | null) => Promise<import('@/app/types').EventRoomSelf>;
  setRoomRating: (memberId: string, expectedOptedIn: boolean, comprehension: number) => Promise<import('@/app/types').EventRoomSelf>;
  setRoomReadiness: (memberId: string, value: number) => Promise<import('@/app/types').EventRoomSelf>;
  getMyRoomStatus: (eventId: string) => Promise<import('@/app/types').EventRoomSelf | null>;
  getRoomRoster: (eventId: string) => Promise<import('@/app/types').EventRoomMember[]>;
  subscribeToRoomRoster: (
    eventId: string,
    onUpdate: (roster: import('@/app/types').EventRoomMember[]) => void,
    onStatus?: (status: import('./event-room-service').RosterStatus) => void,
  ) => import('./event-room-service').RoomRosterSubscription;
};

export interface CreateEventInput {
  title: string;
  description: string;
  datetime: string;
  durationMinutes: number;
  timezone: string;
  location: string;
  maxAttendees?: number;
  /**
   * P1060: the organization this event belongs to, or null/undefined for a
   * standalone event. Setting it requires the host to be an ORGANIZER of that org —
   * enforced in the database by the events_org_requires_organizer trigger, not by
   * the caller. Omitting it is always allowed and is the standalone-hosting funnel.
   */
  orgId?: string | null;
  /** P1194: optional group chat invite, stored privately and shown only to registered attendees. */
  groupChatUrl?: string | null;
  /** P1336: preparation flow + room gate on/off. */
  preparationEnabled?: boolean;
  /** P1675 R18: what a hike asks before the seat (hikes only; default 'all'). */
  hikeRegistration?: 'optional' | 'when' | 'when_transport' | 'all';
  /** P1336: point tag for the positions step; '' clears it. */
  statementTag?: string;
  /** P1603: hidden = not listed, readable only with the link (plus its host and the registered). */
  isHidden?: boolean;
  /** P1529 E1: where the Clarity Canvas is made (sales mastermind). */
  canvasTiming?: import('@/app/types/event-fields').CanvasTiming;
  /** P1746: in_person | online_cp | online_external (default 'in_person'). */
  meetingMode?: EventMeetingMode;
  /** P1819: the event page's film, meeting-kinds block and registration questions. */
  demoFilm?: 'short' | 'full' | null;
  showsMeetingKinds?: boolean;
  asksMeetingQuestions?: boolean;
}

export interface UpdateEventInput extends Partial<Omit<CreateEventInput, 'maxAttendees'>> {
  /** P1529 UAT round 1: the limit on registrations; null removes it. */
  maxAttendees?: number | null;
  bannerUrl?: string | null;
}

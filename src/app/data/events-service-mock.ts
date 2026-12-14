import type { EventsService, CreateEventInput, UpdateEventInput } from './events-service.interface';
import type { MyEvents } from './event-list-reads';
import type { EventWithHost, EventAttendee, EventPracticeRoom, SeriesContent, EventMeetingMode } from '@/app/types';
import { hikeRegistrationOf, type HikeRegistration } from './hike-answer-model';
// Mock data archived after P61.1 production backend implementation
import {
  getUpcomingEvents as mockGetUpcoming,
  getPastEvents as mockGetPast,
  getEventBySlug as mockGetBySlug,
  isUserRsvpd as mockIsRsvpd,
  isEventFull as mockIsFull,
  getSpotsRemaining as mockGetSpots,
  cancelEvent as mockCancelEvent,
  cancelRsvp as mockCancelRsvp,
  mockCurrentUser,
  mockEvents,
  type MockEvent,
} from '@/app/prototypes/events/_archive/mock-data';

// P1194: the mock stand-in for event_private_info. A Map rather than a field on
// MockEvent so the archived mock-data shape stays untouched, and so "no row" and
// "empty value" collapse to the same absence the real service produces.
const mockGroupChatUrls = new Map<string, string>();

function setMockGroupChatUrl(eventId: string, url: string | null | undefined): void {
  const value = (url ?? '').trim();
  if (value) mockGroupChatUrls.set(eventId, value);
  else mockGroupChatUrls.delete(eventId);
}

/** Mirrors the events.has_group_chat trigger: existence is public, the URL is not. */
export function mockHasGroupChat(eventId: string): boolean {
  return mockGroupChatUrls.has(eventId);
}

// P1675 R6: the hike question settings an edit saved, per event (a Map for the same reason as the group chat link).
const mockHikeRegistrations = new Map<string, HikeRegistration>();
const mockRidesInChat = new Map<string, boolean>(); // P1811
// P1746: meeting mode stored per event (same pattern as hike registrations).
const mockMeetingModes = new Map<string, EventMeetingMode>();

// Transform MockEvent to EventWithHost (same shape, just type alignment)
function toEventWithHost(mock: MockEvent): EventWithHost {
  return {
    id: mock.id,
    slug: mock.slug,
    title: mock.title,
    description: mock.description,
    datetime: mock.datetime,
    durationMinutes: mock.durationMinutes,
    timezone: mock.timezone,
    location: mock.location,
    meetingMode: mockMeetingModes.get(mock.id) ?? 'in_person', // P1746
    hasGroupChat: mockGroupChatUrls.has(mock.id), // P1194
    hikeRegistration: hikeRegistrationOf({ hikeRegistration: mockHikeRegistrations.get(mock.id) }), // P1675 R18: absent means all
    ridesInChat: mockRidesInChat.get(mock.id) === true, // P1811
    hostId: mock.hostId,
    hostName: mock.hostName,
    hostSlug: mock.hostSlug,
    hostRole: mock.hostRole,
    hostAvatarColor: mock.hostAvatarColor,
    hostHasPledged: true, // P118: Mock assumes hosts have pledged
    maxAttendees: mock.maxAttendees,
    createdAt: mock.createdAt,
    status: mock.status,
    // Include attendees for display (mock-specific - real service would fetch separately)
    attendees: mock.attendees.map(a => ({
      profileId: a.id,
      name: a.name,
      slug: a.slug,
      avatarColor: a.avatarColor,
      hasPledged: false, // Mock data doesn't track pledge status
    })),
    attendeeCount: mock.attendees.length,
  };
}

export const mockEventsService: EventsService = {
  // Wrap sync as async to match interface.
  // P1060: deliberately org-UNAWARE. The mock fixture has no org_id field, and the
  // org-scoped surface (/groups/:slug Events) only ever runs against the real service.
  // Omitting the parameter is signature-compatible; accepting-and-ignoring it would
  // silently return another org's events, which is the exact defect P1060 exists to fix.
  async getUpcomingEvents(): Promise<EventWithHost[]> {
    return mockGetUpcoming().map(toEventWithHost);
  },

  // P1527: org-unaware like getUpcomingEvents above — every org gets the same fixture list, which
  // is what the old one-call-per-org fan-out returned against the mock.
  async getUpcomingEventsByOrg(orgIds: string[]): Promise<Record<string, EventWithHost[]>> {
    return Object.fromEntries(orgIds.map((id) => [id, mockGetUpcoming().map(toEventWithHost)]));
  },

  async getPastEvents(): Promise<EventWithHost[]> {
    return mockGetPast().map(toEventWithHost);
  },

  async getEventBySlug(slug: string): Promise<EventWithHost | null> {
    const event = mockGetBySlug(slug);
    return event ? toEventWithHost(event) : null;
  },

  async getEventAttendees(eventId: string): Promise<EventAttendee[]> {
    const event = mockEvents.find(e => e.id === eventId);
    if (!event) return [];
    return event.attendees.map(a => ({
      profileId: a.id,
      name: a.name,
      slug: a.slug,
      avatarColor: a.avatarColor,
      hasPledged: false, // Mock data doesn't track pledge status
    }));
  },

  async isUserRsvpd(eventId: string, _profileId: string): Promise<boolean> {
    // Mock ignores profileId, uses mockCurrentUser
    return mockIsRsvpd(eventId);
  },

  async getViewerRsvps(eventIds: string[], _profileId: string): Promise<string[]> {
    return eventIds.filter((id) => mockIsRsvpd(id));
  },

  isEventFull(event: EventWithHost): boolean {
    // Need to get the mock event to check attendees
    const mockEvent = mockEvents.find(e => e.id === event.id);
    if (!mockEvent) return false;
    return mockIsFull(mockEvent);
  },

  getSpotsRemaining(event: EventWithHost): number | null {
    const mockEvent = mockEvents.find(e => e.id === event.id);
    if (!mockEvent) return null;
    return mockGetSpots(mockEvent);
  },

  // P1194: private, registration-gated details. Keyed by event id, mirroring the
  // event_private_info table the real service reads through RLS.
  // P1264: the archived mock carries no org records, so there is no note to return.
  async getEventOrganizer(_eventId: string): Promise<{ id: string; name: string; slug: string } | null> {
    return null;
  },

  async getEventOrganizerOrThrow(_eventId: string): Promise<{ id: string; name: string; slug: string } | null> {
    return null;
  },

  async getOrganizationByIdOrThrow(_orgId: string): Promise<{ id: string; name: string; slug: string } | null> {
    return null;
  },

  async getEventOrgFooterNote(_eventId: string): Promise<string | null> {
    return null;
  },

  // P1403: the archived mock carries no series content.
  async getSeriesContent(_seriesSlug: string): Promise<SeriesContent> {
    return { reviews: [], photos: [] };
  },

  async getEventGroupChatUrl(eventId: string): Promise<string | null> {
    const event = mockEvents.find(e => e.id === eventId);
    if (!event) return null;
    const isHost = event.hostId === mockCurrentUser.id;
    // MockEvent attendees carry `id`, not `profileId` (see _archive/mock-data.ts).
    // Getting this wrong made every RSVP'd non-host see the locked state forever.
    const isRsvpd = (event.attendees ?? []).some(a => a.id === mockCurrentUser.id);
    if (!isHost && !isRsvpd) return null;
    return mockGroupChatUrls.get(eventId) ?? null;
  },

  async createEvent(data: CreateEventInput): Promise<EventWithHost | null> {
    // Mock implementation - create temporary event
    const slug = data.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    // Use timestamp + random suffix for unique IDs (avoids collisions in parallel tests)
    const uniqueId = `evt-new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // P1060: the mock stays org-UNAWARE on the write path too, matching the read-path
    // decision above. MockEvent has no org_id field and nothing in the mock reads one,
    // so storing it would be dead weight that makes the mock look org-capable when it
    // is not. Org association is a real-service concern, enforced in the database.
    const newEvent: MockEvent = {
      id: uniqueId,
      slug: `${slug}-${new Date().toISOString().split('T')[0]}-${Math.random().toString(36).slice(2, 6)}`,
      title: data.title,
      description: data.description,
      datetime: data.datetime,
      durationMinutes: data.durationMinutes,
      timezone: data.timezone,
      location: data.location,
      hostId: mockCurrentUser.id,
      hostName: mockCurrentUser.name,
      hostSlug: mockCurrentUser.slug,
      hostRole: 'Clarity Pledge Founder',
      hostAvatarColor: mockCurrentUser.avatarColor,
      maxAttendees: data.maxAttendees,
      attendees: [],
      status: 'upcoming',
      createdAt: new Date().toISOString(),
    };

    mockEvents.push(newEvent);
    setMockGroupChatUrl(uniqueId, data.groupChatUrl);
    if (data.meetingMode) mockMeetingModes.set(uniqueId, data.meetingMode);
    return toEventWithHost(newEvent);
  },

  async updateEvent(eventId: string, data: UpdateEventInput): Promise<boolean> {
    const event = mockEvents.find(e => e.id === eventId);
    if (!event || event.hostId !== mockCurrentUser.id) return false;

    if (data.title) event.title = data.title;
    if (data.description) event.description = data.description;
    if (data.datetime) event.datetime = data.datetime;
    if (data.durationMinutes) event.durationMinutes = data.durationMinutes;
    if (data.timezone) event.timezone = data.timezone;
    if (data.location) event.location = data.location;
    if (data.maxAttendees !== undefined) event.maxAttendees = data.maxAttendees ?? undefined;
    if (data.groupChatUrl !== undefined) setMockGroupChatUrl(eventId, data.groupChatUrl);
    if (data.hikeRegistration !== undefined) mockHikeRegistrations.set(eventId, data.hikeRegistration);
    if (data.ridesInChat !== undefined) mockRidesInChat.set(eventId, data.ridesInChat); // P1811
    if (data.meetingMode !== undefined) mockMeetingModes.set(eventId, data.meetingMode);

    return true;
  },

  async cancelEvent(eventId: string): Promise<boolean> {
    return mockCancelEvent(eventId);
  },

  async uncancelEvent(eventId: string): Promise<boolean> {
    const event = mockEvents.find(e => e.id === eventId);
    if (!event || event.hostId !== mockCurrentUser.id) return false;
    event.status = 'upcoming';
    return true;
  },

  async rsvpToEvent(eventId: string, _profileId: string): Promise<boolean> {
    const event = mockEvents.find(e => e.id === eventId);
    if (!event) return false;
    if (event.status === 'cancelled') return false;
    if (mockIsFull(event)) return false;
    if (mockIsRsvpd(eventId)) return false;

    mockCurrentUser.rsvpdEventIds.push(eventId);
    // Also add to attendees list
    event.attendees.push({
      id: mockCurrentUser.id,
      name: mockCurrentUser.name,
      slug: mockCurrentUser.slug,
      avatarColor: mockCurrentUser.avatarColor,
    });
    return true;
  },

  async cancelRsvp(eventId: string, _profileId: string): Promise<boolean> {
    const success = mockCancelRsvp(eventId);
    if (success) {
      // Also remove from event's attendees list
      const event = mockEvents.find(e => e.id === eventId);
      if (event) {
        const attendeeIndex = event.attendees.findIndex(a => a.id === mockCurrentUser.id);
        if (attendeeIndex > -1) {
          event.attendees.splice(attendeeIndex, 1);
        }
      }
    }
    return success;
  },

  // P62: Dashboard queries

  async getUserNextEvent(profileId: string): Promise<EventWithHost | null> {
    const now = new Date();
    // Find upcoming events where user is RSVP'd or is host
    const upcomingEvents = mockEvents
      .filter(e => {
        if (e.status !== 'upcoming') return false;
        if (new Date(e.datetime) <= now) return false;
        // User is attending or hosting
        const isAttending = e.attendees.some(a => a.id === profileId) || mockCurrentUser.rsvpdEventIds.includes(e.id);
        const isHosting = e.hostId === profileId;
        return isAttending || isHosting;
      })
      .sort((a, b) => new Date(a.datetime).getTime() - new Date(b.datetime).getTime());

    return upcomingEvents.length > 0 ? toEventWithHost(upcomingEvents[0]) : null;
  },

  async getPeopleFromEvent(eventId: string, excludeProfileId: string): Promise<EventAttendee[]> {
    const event = mockEvents.find(e => e.id === eventId);
    if (!event) return [];

    // Get attendees excluding the current user
    const attendees = event.attendees
      .filter(a => a.id !== excludeProfileId)
      .map(a => ({
        profileId: a.id,
        name: a.name,
        slug: a.slug,
        avatarColor: a.avatarColor,
        hasPledged: false, // Mock data doesn't track pledge status
      }));

    // Also include host if they're not the excluded user
    if (event.hostId !== excludeProfileId) {
      attendees.unshift({
        profileId: event.hostId,
        name: event.hostName,
        slug: event.hostSlug,
        avatarColor: event.hostAvatarColor,
        hasPledged: false, // Mock data doesn't track pledge status
      });
    }

    return attendees;
  },

  // P1698: the fixture has no hidden events; the split follows the real read's rule (status + grace cutoff).
  async getMyEvents(profileId: string): Promise<MyEvents> {
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;
    const registered = (e: MockEvent) => e.attendees.some(a => a.id === profileId) || mockCurrentUser.rsvpdEventIds.includes(e.id);
    const mine = mockEvents.filter(e => e.hostId === profileId || registered(e));
    const at = (e: MockEvent) => new Date(e.datetime).getTime();
    const isUpcoming = (e: MockEvent) => (e.status === 'upcoming' || e.status === 'cancelled') && at(e) >= cutoff;
    return {
      upcoming: mine.filter(isUpcoming).sort((a, b) => at(a) - at(b)).map(toEventWithHost),
      past: mine.filter(e => !isUpcoming(e)).sort((a, b) => at(b) - at(a)).map(toEventWithHost),
      registeredIds: mine.filter(registered).map(e => e.id),
    };
  },

  // P406: Practice Rooms (mock — returns empty, mutations are no-ops)

  async getPracticeRooms(_eventId: string): Promise<EventPracticeRoom[]> {
    return [];
  },

  async openPracticeRoom(eventId: string, creatorId: string, sessionId: string, sessionCode: string): Promise<EventPracticeRoom> {
    const now = new Date().toISOString();
    return {
      id: `mock-room-${Date.now()}`,
      eventId,
      creatorId,
      sessionId,
      sessionCode: sessionCode ?? null,
      status: 'waiting',
      createdAt: now,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      creatorName: 'Mock User',
      creatorSlug: '',
      creatorAvatarColor: '#3B82F6',
      creatorAvatarUrl: null,
    };
  },

  async closePracticeRoom(_roomId: string): Promise<void> {
    // no-op in mock
  },

  async closePracticeRoomBySessionId(_sessionId: string): Promise<void> {
    // no-op in mock
  },

  async getUpcomingPublicEvents(excludeProfileId: string, limit: number): Promise<EventWithHost[]> {
    const now = new Date();
    // Upcoming events user is NOT already registered for
    return mockEvents
      .filter(e => {
        if (e.status !== 'upcoming') return false;
        if (new Date(e.datetime) <= now) return false;
        // Exclude if user is already attending or hosting
        const isAttending = e.attendees.some(a => a.id === excludeProfileId) || mockCurrentUser.rsvpdEventIds.includes(e.id);
        const isHosting = e.hostId === excludeProfileId;
        return !isAttending && !isHosting;
      })
      .sort((a, b) => new Date(a.datetime).getTime() - new Date(b.datetime).getTime())
      .slice(0, limit)
      .map(toEventWithHost);
  },

};

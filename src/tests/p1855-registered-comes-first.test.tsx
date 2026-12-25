/**
 * P1855: every SUCCESSFUL registration lands on /events/:slug/confirm, and "You're registered" is first there.
 *
 * The real pages run in one router: the event page with its real forms, the sign-up callback and the confirmation. Only the
 * data layer is replaced, by `db`: one event, known by its exact slug, and whether this person has a place. The sign-up screen
 * is a stand-in that builds the callback address exactly as signInWithEmail does (redirect and action as query parameters).
 *
 * The matrix: each flow, each form answer, one tap and asking, meeting questions, preparation on and off, both canvas timings;
 * each signed in and signing up; each with and without the room's returnTo. Two exceptions stay out (the spec's Non-Goals):
 * the feedback page's next-event button, and a place the host gives from the waiting list.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React, { useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

const SLUG = 'test-event';
const ROOM = `/events/${SLUG}/room`;

const db = vi.hoisted(() => ({
  event: null as unknown as Record<string, unknown>,
  place: false,
  full: false,
  signedIn: false,
  refuse: null as string | null,
  hikeWhen: null as string | null,
  member: false,
  placeRead: null as null | (() => Promise<string[]>),
  prep: (async () => null) as () => Promise<unknown>,
  parts: [] as unknown[],
  saved: [] as Record<string, unknown>[],
  saveFails: false,
  eventReads: 0,
  eventStalls: false,
  ride: (async () => null) as () => Promise<unknown>,
  posts: [] as string[],
  ridePost: null as null | (() => Promise<string>),
  rideDismiss: null as null | (() => Promise<void>),
  offline: false,
  seat(): string { if (this.refuse) return this.refuse; this.place = true; return 'ok'; },
}));
const people = vi.hoisted(() => {
  const user = { id: 'user-id-1234', name: 'Test Person', slug: 'test-person', email: 'test@example.com', hasPledged: false };
  const session = { user: { id: 'user-id-1234', email: 'test@example.com', user_metadata: { name: 'Test Person' } } };
  const refreshProfile = async () => undefined;
  return {
    signedIn: { user, session, isLoading: false, sessionChecked: true, refreshProfile },
    signedOut: { user: null, session: null, isLoading: false, sessionChecked: true, refreshProfile },
  };
});

vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => (db.signedIn ? people.signedIn : people.signedOut),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/supabase', () => {
  const answer = Promise.resolve({ data: null, error: null, count: 0 });
  const chain: unknown = new Proxy(() => undefined, {
    get: (_t, k) => (k === 'then' ? answer.then.bind(answer) : k === 'catch' ? answer.catch.bind(answer) : k === 'finally' ? answer.finally.bind(answer) : chain),
    apply: () => chain,
  });
  return { supabase: chain };
});
vi.mock('@/app/data/api', async (orig) => ({
  ...(await orig<typeof import('@/app/data/api')>()),
  getProfile: async () => people.signedIn.user,
  markSelfVerified: async () => ({ verified: true, error: null }),
  setMyPledge: async () => ({ applied: true, error: null }),
  replayLetterPositions: async () => ({ replayed: 0, error: null }),
  getEventBySlug: async (slug: string) => (slug === db.event.slug ? db.event : null),
  isUserRsvpd: async () => db.place,
// P1927: rsvpToEvent returns a typed result (was boolean)
  rsvpToEvent: async () => db.seat(),
}));
vi.mock('@/app/data/events-service', () => {
  const org = { id: 'org-id-1234', name: 'Test Community', slug: 'test-community' };
  const known: Record<string, unknown> = {
    getEventBySlug: async (slug: string) => {
      db.eventReads += 1;
      if (db.eventStalls) return new Promise(() => {});
      return slug === db.event.slug ? { ...db.event } : null;
    },
    isUserRsvpd: async () => db.place,
    getViewerRsvps: async (ids: string[]) => (db.placeRead ? db.placeRead() : db.place ? ids : []),
    getEventGroupChatUrl: async () => 'https://chat.whatsapp.com/test',
    isEventFull: () => db.full,
    getSpotsRemaining: () => null,
    // P1927: rsvpToEvent returns a typed result (was boolean)
    rsvpToEvent: async () => db.seat(),
    getEventOrganizer: async () => org,
    getEventOrganizerOrThrow: async () => org,
    getOrganizationByIdOrThrow: async () => org,
  };
  return { eventsService: new Proxy(known, { get: (t, k: string) => t[k] ?? (async () => null) }) };
});
vi.mock('@/app/data/event-registration', async () => {
  const { eventAsksBeforeSeatSync } = await import('@/app/prototypes/events/form-first');
  return {
    registerForEvent: async () => db.seat(),
    eventAsksBeforeSeat: async (slug: string) => slug === db.event.slug && eventAsksBeforeSeatSync(db.event),
  };
});
vi.mock('@/app/data/hike-registration', () => ({
  registerForHike: async (_e: unknown, _p: string, a: { when: string }) => { db.hikeWhen = a.when; return db.seat(); },
}));
vi.mock('@/app/data/meeting-registration', async (orig) => ({
  ...(await orig<typeof import('@/app/data/meeting-registration')>()),
  registerWithMeetingAnswers: async () => db.seat(),
  myProfileHasLinkedin: async () => true,
}));
vi.mock('@/app/data/event-waitlist', () => ({
  joinWaitlist: async () => 'not_full', // a place opened between the page load and the request
  getMyWaitlistEntry: async () => null,
  leaveWaitlist: vi.fn(),
  getMyEventRemoval: async () => false,
  isRemovalRefusal: () => false,
}));
vi.mock('@/app/data/my-hike-when', async (orig) => ({
  ...(await orig<typeof import('@/app/data/my-hike-when')>()),
  getMyHikeWhen: async () => db.hikeWhen,
}));
vi.mock('@/app/data/my-registration-answers', async (orig) => ({
  ...(await orig<typeof import('@/app/data/my-registration-answers')>()),
  getMyRegistrationRole: async () => ({ participation: 'canvas_before', observerPrep: null }),
}));
vi.mock('@/app/data/event-prep-service', async (orig) => ({
  ...(await orig<typeof import('@/app/data/event-prep-service')>()),
  getMyPreparation: () => db.prep(),
  getMyPrepParts: async () => db.parts,
  savePreparation: async (_e: string, _p: string, patch: Record<string, unknown>) => {
    db.saved.push(patch);
    if (db.saveFails) throw new Error('offline');
    return { ...patch };
  },
  getPrepSocialProof: async () => ({ preparedPrevious: 0, preparedThis: 0, preparedPeople: [] }),
}));
vi.mock('@/app/data/ride-offer-service', () => ({
  getMyRideAnswers: () => db.ride(),
  postRideOffer: async (_e: string, _p: string, body: string) => { db.posts.push(body); return db.ridePost ? db.ridePost() : 'conv-1'; },
  dismissRideOffer: () => (db.rideDismiss ? db.rideDismiss() : Promise.resolve()),
}));
vi.mock('@/app/data/points-service', () => ({ pointsService: { getPublicPointsFeed: async () => [] } }));
vi.mock('@/app/data/organizations-service', () => ({ organizationsService: { getMyMembership: async () => (db.member ? { role: 'member' } : null) } }));
vi.mock('@/app/data/group-chat-opens-service', () => ({
  readGroupChatOpenedOnServer: async () => ({ ok: true, opened: false }),
  markGroupChatOpenedOnServer: async () => ({ ok: true, refused: false }),
}));
vi.mock('@/app/contexts/offline-status-context', async (orig) => ({
  ...(await orig<typeof import('@/app/contexts/offline-status-context')>()),
  useConnectivity: () => ({ offline: db.offline, reconnectTick: 0 }),
}));
vi.mock('@/app/hooks/use-online-write-guard', () => ({ useOnlineWriteGuard: () => () => true }));
vi.mock('@/hooks/use-nav-auth-state', () => ({ useNavAuthState: () => ({ showUserMenu: false }) }));
vi.mock('@/lib/mixpanel', () => ({
  analytics: { track: vi.fn(), identify: vi.fn(), setUserProperties: vi.fn(), reset: vi.fn() },
  isInternalAccount: async () => false,
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/app/pages/topics-page', () => ({ TopicsPage: () => null }));
vi.mock('@/app/components/shared/banner', () => ({
  BannerDisplay: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BannerControls: () => null,
  useBanner: () => ({ bannerUrl: null, isLoading: false, handleRegenerate: vi.fn(), handleRemove: vi.fn(), handleSearch: vi.fn(), showSearch: false, searchError: null }),
}));

import { AuthCallbackPage } from '@/auth/AuthCallbackPage';
import { rememberEmailIntent } from '@/auth/sign-in-intent';
import { EventDetail } from '@/app/prototypes/events/components/EventDetail';
import { RsvpConfirm } from '@/app/prototypes/events/components/RsvpConfirm';
import { learnCardCommunityKey } from '@/app/prototypes/events/prep/PrepRoom';
import { PART_VERSIONS } from '@/app/prototypes/events/prep/prep-plan';
import { signInAgainPath } from '@/lib/session-guard';
import { PLACE_READ_DEADLINE_MS } from '@/app/prototypes/events/components/use-confirmed-place';

// ── The journey ─────────────────────────────────────────────────────────────────────────────────

const trail: string[] = [];
function Trail() {
  const l = useLocation();
  useEffect(() => { trail.push(l.pathname + l.search); }, [l]);
  return null;
}
/** Signing up: the person comes back through the callback, signed in, with the link signInWithEmail would have built. */
function SignUp() {
  const { search } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const q = new URLSearchParams(search);
    const back = new URLSearchParams({ source: 'signup' });
    for (const k of ['redirect', 'action']) if (q.get(k)) back.set(k, q.get(k)!);
    db.signedIn = true;
    rememberEmailIntent(back, 'user-id-1234'); // what /auth/verify does with the link (P1923)
    navigate(`/auth/callback?${back.toString()}`, { replace: true });
  }, [search, navigate]);
  return null;
}
function open(path: string) {
  trail.length = 0;
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Trail />
      <Routes>
        <Route path="/events/:slug" element={<EventDetail />} />
        <Route path="/events/:slug/confirm" element={<RsvpConfirm />} />
        <Route path="/events/:slug/prepare" element={<p>preparation screen</p>} />
        <Route path="/events/:slug/room" element={<p>room screen</p>} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
      </Routes>
    </MemoryRouter>,
  );
}
const click = async (id: string) => { fireEvent.click((await screen.findAllByTestId(id))[0]!); };
const pathNow = () => trail.at(-1)?.split('?')[0];

// ── The kinds ───────────────────────────────────────────────────────────────────────────────────

const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const base = {
  id: 'event-id-1234', slug: SLUG, title: 'Test Event', description: 'A test event', datetime: inDays(7), durationMinutes: 120,
  timezone: 'Asia/Bangkok', location: 'Test place', hostId: 'host-id-1234', hostName: 'Host', hostSlug: 'host', hostAvatarColor: '#000',
  hostAvatarUrl: null, hostHasPledged: false, hostEarCount: 0, status: 'upcoming', createdAt: inDays(-1), attendees: [], attendeeCount: 0,
  preparationEnabled: false, statementTag: null, hasGroupChat: false, orgId: 'org-id-1234',
};
const HIKE = { ...base, seriesSlug: 'social-hike' };
const MASTERMIND = { ...base, flow: 'sales-mastermind' };
const NIGHT = { ...base, seriesSlug: 'clarity-night' };

const oneTap = () => click('rsvp-button');
const hikeForm = (when: 'now' | 'later' | 'event') => async () => {
  await click('rsvp-button');
  await click(`hike-when-${when}`);
  await click('hike-registration-submit');
};
const mastermindForm = (join: 'improve' | 'help', prep: 'now' | 'later' | 'home' | 'event') => async () => {
  await click('rsvp-button');
  await click(`join-${join}`);
  await click(`prep-${prep}`);
  fireEvent.click(screen.getByLabelText('USB-C'));
  await click('recording-accept');
  await click('registration-submit');
};
const meetingForm = async () => {
  await click('rsvp-button');
  await click('meeting-frequency-hs_weekly');
  await click('meeting-kind-kickoff');
  const linkedin = screen.queryByTestId('meeting-linkedin');
  if (linkedin) fireEvent.change(linkedin, { target: { value: 'https://www.linkedin.com/in/test-person' } });
  await click('meeting-registration-submit');
};

type Mark = 'required' | 'optional' | null;
interface Kind { name: string; event: Record<string, unknown>; register: () => Promise<void>; mark: Mark; full?: boolean }
const KINDS: Kind[] = [
  ...(['now', 'later', 'event'] as const).map((w): Kind => ({ name: `asking hike, "${w}"`, event: { ...HIKE, hikeRegistration: 'when' }, register: hikeForm(w), mark: 'required' })),
  { name: 'one-tap hike', event: { ...HIKE, hikeRegistration: 'optional' }, register: oneTap, mark: 'optional' },
  ...(['improve', 'help'] as const).flatMap((j) => [
    ...(['now', 'later', 'event'] as const).map((p): Kind => ({ name: `mastermind, canvas at the event, ${j}, "${p}"`, event: { ...MASTERMIND, canvasTiming: 'at_event' }, register: mastermindForm(j, p), mark: 'required' })),
    ...(['home', 'event'] as const).map((p): Kind => ({ name: `mastermind, canvas at home, ${j}, "${p}"`, event: { ...MASTERMIND, canvasTiming: 'before' }, register: mastermindForm(j, p), mark: 'required' })),
  ]),
  { name: 'Clarity Night, preparation on', event: { ...NIGHT, preparationEnabled: true }, register: oneTap, mark: 'required' },
  { name: 'event without preparation', event: NIGHT, register: oneTap, mark: null },
  { name: 'meeting questions, preparation off', event: { ...NIGHT, asksMeetingQuestions: true }, register: meetingForm, mark: null },
  { name: 'meeting questions, preparation on', event: { ...NIGHT, asksMeetingQuestions: true, preparationEnabled: true }, register: meetingForm, mark: 'required' },
];

const REQUIRED = /Required for this hike\.|Preparation is required|Do your \d+-minute preparation/;

/** The confirmation says it first: one h1, nothing about the preparation before it, and the preparation marked below. */
async function expectRegisteredFirst(mark: Mark) {
  const title = await screen.findByRole('heading', { level: 1, name: /^You.re registered$/ });
  expect(screen.getAllByRole('heading', { level: 1 })).toEqual([title]);
  const headings = screen.getAllByRole('heading');
  expect(headings[0], 'the first heading on the page').toBe(title);
  if (mark === null) {
    expect(document.body.textContent).not.toMatch(/prepar/i);
    return;
  }
  const below = await waitFor(() => {
    const el = document.querySelector('[data-testid="learn-card-cta"], [data-testid="confirm-actions"] button');
    if (!el) throw new Error('no preparation button');
    return el;
  });
  expect(title.compareDocumentPosition(below) & Node.DOCUMENT_POSITION_FOLLOWING, 'the preparation is below').toBeTruthy();
  if (mark === 'required') await waitFor(() => expect(document.body.textContent).toMatch(REQUIRED));
  else expect(document.body.textContent).toMatch(/Optional\./);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  Object.assign(db, { event: base, place: false, full: false, signedIn: false, refuse: null, hikeWhen: null, member: false, placeRead: null, prep: async () => null, parts: [], saved: [], saveFails: false, eventReads: 0, eventStalls: false, ride: async () => null, posts: [] });
});

describe('P1855: every successful registration lands on the confirmation, which says it first', () => {
  describe.each([['signed in', true], ['signing up', false]] as const)('%s', (_who, signedIn) => {
    describe.each([['from the event page', null], ['from the room', ROOM]] as const)('%s', (_from, returnTo) => {
      it.each(KINDS.map((k) => [k.name, k] as const))('%s', async (_name, kind) => {
        db.event = { ...kind.event, ...(returnTo ? { meetingMode: 'online_cp' } : {}) };
        db.signedIn = signedIn;
        open(`/events/${SLUG}${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`);
        await kind.register();
        await waitFor(() => expect(db.place, 'the person has a place').toBe(true));
        await waitFor(() => expect(trail.some((p) => /\/(confirm|prepare|room)(\?|$)/.test(p)), `left the event page: ${trail.join(' -> ')}`).toBe(true));
        expect(pathNow(), trail.join(' -> ')).toBe(`/events/${SLUG}/confirm`);
        await expectRegisteredFirst(kind.mark);
        // Nothing passed through the preparation or the room on the way.
        expect(trail.filter((p) => /\/(prepare|room)(\?|$)/.test(p))).toEqual([]);
        // The way to the room survives, so the confirmation can offer it.
        if (returnTo) expect(new URLSearchParams(trail.at(-1)!.split('?')[1]).get('returnTo')).toBe(returnTo);
      });
    });
  });

  it('a waiting-list request that turns into a place, answered "now"', async () => {
    db.event = { ...MASTERMIND, canvasTiming: 'at_event' };
    db.full = true;
    db.signedIn = true;
    open(`/events/${SLUG}`);
    await mastermindForm('improve', 'now')();
    await waitFor(() => expect(db.place).toBe(true));
    await waitFor(() => expect(pathNow()).toBe(`/events/${SLUG}/confirm`));
    await expectRegisteredFirst('required');
  });
});

describe('P1855: someone without a place never sees "You\'re registered"', () => {
  it.each([
    ['an event without preparation', NIGHT],
    ['a Clarity Night', { ...NIGHT, preparationEnabled: true }],
    ['a hike', { ...HIKE, hikeRegistration: 'when' }],
    ['a mastermind (its waiting list included)', MASTERMIND],
  ])('opening /confirm directly: %s', async (_name, event) => {
    db.event = event;
    db.signedIn = true;
    open(`/events/${SLUG}/confirm`);
    await waitFor(() => expect(pathNow()).toBe(`/events/${SLUG}`));
    expect(screen.queryByText(/You.re registered/i)).toBeNull();
  });

  it.each([['Clarity Night', { ...NIGHT, preparationEnabled: true }], ['no preparation', NIGHT], ['hike', HIKE]])(
    'the host cancelled the event afterwards, though the place is still on record: %s', async (_n, event) => {
      db.event = { ...event, status: 'cancelled' }; db.signedIn = true; db.place = true;
      open(`/events/${SLUG}/confirm`);
      await waitFor(() => expect(pathNow()).toBe(`/events/${SLUG}`));
      expect(screen.queryByText(/You.re registered/i)).toBeNull();
    });

  it('signed out, opening /confirm directly', async () => {
    db.event = NIGHT;
    open(`/events/${SLUG}/confirm`);
    await waitFor(() => expect(pathNow()).toBe(`/events/${SLUG}`));
  });

  it.each(['full', 'cancelled'])('refused: %s', async (why) => {
    db.event = { ...HIKE, hikeRegistration: 'when' };
    db.signedIn = true;
    db.refuse = why;
    open(`/events/${SLUG}`);
    await hikeForm('now')();
    await waitFor(() => expect(screen.queryByTestId('hike-registration-questions')).toBeNull());
    expect(pathNow()).toBe(`/events/${SLUG}`);
    expect(screen.queryByText(/You.re registered/i)).toBeNull();
  });
});

describe('P1855: the way on to the room', () => {
  const online = { ...NIGHT, meetingMode: 'online_cp' };
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const confirm = `/events/${SLUG}/confirm?returnTo=${encodeURIComponent(ROOM)}`;
  beforeEach(() => { db.signedIn = true; db.place = true; });

  it('open: "Join the room" is one tap, above the preparation', async () => {
    db.event = { ...online, datetime: at(10), preparationEnabled: true };
    open(confirm);
    const join = await screen.findByRole('link', { name: 'Join the room' });
    expect(join).toHaveAttribute('href', ROOM);
    const prepare = within(await screen.findByTestId('confirm-actions')).getByRole('button', { name: 'Prepare now' });
    expect(join.compareDocumentPosition(prepare) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(join);
    expect(await screen.findByText('room screen')).toBeInTheDocument();
  });

  it('not open yet: no button, and the page says when', async () => {
    db.event = { ...online, datetime: at(180) };
    open(confirm);
    expect(await screen.findByTestId('room-opens-line')).toHaveTextContent(/45 minutes before/);
    expect(screen.queryByRole('link', { name: 'Join the room' })).toBeNull();
  });

  it('the page is open when the room opens: the button comes by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      db.event = { ...online, datetime: at(46) }; // opens in one minute
      open(confirm);
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(screen.getByTestId('room-opens-line')).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
      expect(screen.getByRole('link', { name: 'Join the room' })).toBeInTheDocument();
      expect(pathNow()).toBe(`/events/${SLUG}/confirm`); // and it did not leave after its 10 seconds
    } finally { vi.useRealTimers(); }
  });

  it('an external meeting has no such window', async () => {
    db.event = { ...online, meetingMode: 'online_external', location: 'https://meet.example.com/x', datetime: at(180) };
    open(confirm);
    expect(await screen.findByRole('link', { name: 'Join the room' })).toHaveAttribute('href', ROOM);
  });

  it.each([['none', ''], ['another page of the event', `/events/${SLUG}/ready`], ['another event', '/events/other/room'], ['another site', '//evil.example/room']])(
    'no button for a returnTo that is not this room: %s', async (_n, returnTo) => {
      db.event = { ...online, datetime: at(10) };
      open(`/events/${SLUG}/confirm?returnTo=${encodeURIComponent(returnTo)}`);
      await screen.findByRole('heading', { level: 1 });
      expect(screen.queryByRole('link', { name: 'Join the room' })).toBeNull();
    });
});

/** Every step is done: the once-per-person parts elsewhere, and this event's own. */
const everyPart = () => Object.entries(PART_VERSIONS).map(([part, contentVersion]) => ({ part, contentVersion, completedAt: inDays(-30), skippedAt: null }));
const ownSteps = { completedAt: null, startedAt: null, stepsDone: ['principle'], prepChoice: null };

describe('P1855: a required preparation keeps its button unless the plan is known to be done', () => {
  const asking = { ...HIKE, hikeRegistration: 'when' };
  const confirm = `/events/${SLUG}/confirm`;
  beforeEach(() => { db.signedIn = true; db.place = true; });

  it('for a member of the organising group who answered "now", with no promise of a reminder', async () => {
    db.event = asking; db.member = true; db.hikeWhen = 'now';
    open(confirm);
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('learn-card-optional').textContent).toBe('Required for this hike.'));
    await new Promise((r) => setTimeout(r, 100)); // the membership read has answered by now
    expect(screen.getByTestId('learn-card-cta')).toBeInTheDocument();
  });

  it('an optional one still hides from a member', async () => {
    db.event = { ...HIKE, hikeRegistration: 'optional' }; db.member = true;
    open(confirm);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(screen.queryByTestId('learn-card-skeleton')).toBeNull());
    expect(screen.queryByTestId('learn-card-cta')).toBeNull();
  });

  it('when this browser remembers "hide"', async () => {
    db.event = asking; db.prep = () => new Promise(() => {});
    localStorage.setItem(learnCardCommunityKey('user-id-1234', 'org-id-1234', 'event-id-1234'), JSON.stringify({ show: false, community: 'Test Community' }));
    open(confirm);
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
  });

  it.each([['hike', asking, 'learn-card-cta'], ['Clarity Night', { ...NIGHT, preparationEnabled: true }, 'confirm-actions'], ['mastermind', MASTERMIND, 'confirm-actions']])(
    'while the progress is being read, and after the read failed: %s', async (_n, event, button) => {
      db.event = event; db.prep = () => new Promise(() => {});
      const pending = open(confirm);
      expect(await screen.findByTestId(button)).toBeInTheDocument();
      pending.unmount();
      db.prep = async () => { throw new Error('offline'); };
      open(confirm);
      expect(await screen.findByTestId(button)).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 100));
      expect(screen.getByTestId(button)).toBeInTheDocument();
    });

  it('a home-canvas mastermind names no minutes while the role is unread, then the role\'s own', async () => {
    db.event = { ...MASTERMIND, canvasTiming: 'before' };
    let answer: (v: null) => void = () => {};
    db.prep = () => new Promise((r) => { answer = r; });
    open(confirm);
    expect(await screen.findByTestId('prep-question')).toHaveTextContent(/^Do your preparation$/);
    await waitFor(() => { answer(null); expect(screen.getByTestId('prep-question')).toHaveTextContent(/^Do your 25-minute preparation$/); });
  });

  it('a Clarity Night keeps "Remind me by email" and shows no canvas words', async () => {
    db.event = { ...NIGHT, preparationEnabled: true };
    open(confirm);
    expect(await screen.findByRole('button', { name: 'Remind me by email' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Do your 15-minute preparation' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Clarity Canvas/);
  });

  it.each([['Clarity Night', { ...NIGHT, preparationEnabled: true }], ['mastermind, canvas at home', { ...MASTERMIND, canvasTiming: 'before' }]])(
    'partly done: still marked required, with how far it is: %s', async (_n, event) => {
      db.event = event;
      db.prep = async () => ({ completedAt: null, startedAt: inDays(-1), stepsDone: ['story'], prepChoice: 'now' });
      open(confirm);
      expect(await screen.findByTestId('prep-progress')).toHaveTextContent(/^1 of \d steps done$/);
      expect(screen.getByRole('heading', { level: 2, name: /^Do your (\d+-minute )?preparation$/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue your preparation' })).toBeInTheDocument();
    });

  it('a Clarity Night keeps its name, end time, map link and calendar, also after the start', async () => {
    db.event = { ...NIGHT, preparationEnabled: true, location: 'https://maps.google.com/?q=test', datetime: new Date(Date.now() - 600_000).toISOString() };
    open(confirm);
    const card = within(await screen.findByTestId('registered-card'));
    expect(card.getByText('Test Event')).toBeInTheDocument();
    expect(card.getByRole('link', { name: /Maps/ })).toHaveAttribute('href', 'https://maps.google.com/?q=test');
    expect(card.getByTestId('add-to-calendar-link')).toBeInTheDocument();
  });

  it('already prepared: the confirmation with no preparation button', async () => {
    db.event = { ...NIGHT, preparationEnabled: true };
    db.prep = async () => ({ completedAt: inDays(-1), startedAt: inDays(-2), stepsDone: [], prepChoice: 'now' });
    open(confirm);
    expect(await screen.findByTestId('prep-status')).toHaveTextContent('Prepared');
    expect(screen.queryByTestId('confirm-actions')).toBeNull();
  });

  // The principle step has no once-per-person record, so it is this event's own; every other step was done elsewhere.
  it('a hiker who did every step elsewhere is recorded as finished, once, without opening the preparation', async () => {
    db.event = asking; db.parts = everyPart(); db.prep = async () => ownSteps;
    open(confirm);
    await waitFor(() => expect(db.saved).toHaveLength(1));
    expect(db.saved[0]).toMatchObject({ completedAt: expect.any(String), startedAt: expect.any(String), currentStep: null });
    await waitFor(() => expect(screen.queryByTestId('learn-card-cta')).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(db.saved).toHaveLength(1);
    expect(trail.some((p) => p.includes('/prepare'))).toBe(false);
  });

  it('a hiker with a step still to do is not recorded', async () => {
    db.event = asking;
    open(confirm);
    await screen.findByTestId('learn-card-cta');
    await new Promise((r) => setTimeout(r, 100));
    expect(db.saved).toEqual([]);
  });

  it('when recording it fails, the button comes back', async () => {
    db.event = asking; db.parts = everyPart(); db.prep = async () => ownSteps; db.saveFails = true;
    open(confirm);
    await waitFor(() => expect(db.saved).toHaveLength(1));
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
  });
});

describe('P1855: the place check', () => {
  it('a read that failed is not "no place": it offers another try', async () => {
    db.event = NIGHT; db.signedIn = true; db.place = true;
    db.placeRead = async () => { throw new Error('offline'); };
    open(`/events/${SLUG}/confirm`);
    const retry = await screen.findByTestId('rsvp-confirm-retry');
    db.eventReads = 0;
    db.placeRead = null;
    fireEvent.click(retry);
    expect(await screen.findByRole('heading', { level: 1, name: /^You.re registered$/ })).toBeInTheDocument();
    expect(db.eventReads, 'only the place is read again').toBe(0);
  });

  it('a registration that has just succeeded is shown without waiting for the check', async () => {
    db.event = NIGHT; db.signedIn = true;
    db.placeRead = () => new Promise(() => {});
    open(`/events/${SLUG}`);
    await oneTap();
    expect(await screen.findByRole('heading', { level: 1, name: /^You.re registered$/ })).toBeInTheDocument();
  });

  it('a read that never answers ends in another try, not an endless loader', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      db.event = NIGHT; db.signedIn = true; db.place = true;
      db.placeRead = () => new Promise(() => {});
      open(`/events/${SLUG}/confirm`);
      await act(async () => { await vi.advanceTimersByTimeAsync(500); }); // the event is read, then the place read starts
      expect(screen.queryByTestId('rsvp-confirm-retry')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(PLACE_READ_DEADLINE_MS + 500); });
      expect(screen.getByTestId('rsvp-confirm-retry')).toBeInTheDocument();
      expect(screen.queryByText(/You.re registered/i)).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('an event read that never answers offers another try too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      db.event = NIGHT; db.signedIn = true; db.place = true; db.eventStalls = true;
      open(`/events/${SLUG}/confirm`);
      await act(async () => { await vi.advanceTimersByTimeAsync(PLACE_READ_DEADLINE_MS + 500); });
      db.eventStalls = false;
      fireEvent.click(screen.getByTestId('rsvp-confirm-retry'));
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(screen.getByRole('heading', { level: 1, name: /^You.re registered$/ })).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('a registration whose event details then stall still says "You\'re registered", with another try', async () => {
    db.event = NIGHT; db.signedIn = true;
    open(`/events/${SLUG}`);
    await screen.findAllByTestId('rsvp-button');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      db.eventStalls = true;
      await oneTap();
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(pathNow()).toBe(`/events/${SLUG}/confirm`);
      await act(async () => { await vi.advanceTimersByTimeAsync(PLACE_READ_DEADLINE_MS + 500); });
      expect(screen.getByRole('heading', { level: 1, name: /^You.re registered$/ })).toBeInTheDocument();
      expect(screen.getByTestId('rsvp-confirm-retry')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('a hidden tab does not read the place until it is seen', async () => {
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    db.event = NIGHT; db.signedIn = true; db.place = true;
    const read = vi.fn(async () => ['event-id-1234']);
    db.placeRead = read;
    open(`/events/${SLUG}/confirm`);
    await new Promise((r) => setTimeout(r, 100));
    expect(read).not.toHaveBeenCalled();
    visible.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByRole('heading', { level: 1, name: /^You.re registered$/ })).toBeInTheDocument();
    visible.mockRestore();
  });

  it('a lost session keeps the way to the room through signing in again', () => {
    const q = new URLSearchParams(signInAgainPath(SLUG, 'rsvp', ROOM).split('?')[1]);
    expect(q.get('redirect')).toBe(`/events/${SLUG}?returnTo=${encodeURIComponent(ROOM)}`);
    expect(q.get('action')).toBe('rsvp');
  });
});

// Founder, 2026-12-16, after trying it: "we have so many things competing". One step at a time under the confirmation.
describe('P1855: one step at a time under "You\'re registered"', () => {
  const confirm = `/events/${SLUG}/confirm`;
  const RIDE_HIKE = { ...HIKE, hikeRegistration: 'all', hasGroupChat: true };
  const driver = { transport: 'car', freeSeats: 2, help: null, rideOffer: null };
  const done = async () => ({ completedAt: inDays(-1), startedAt: inDays(-2), stepsDone: [], prepChoice: 'now' });
  const shareRow = () => screen.queryByTestId('registered-share-row');
  const cta = () => document.querySelector('[data-testid="learn-card-cta"], [data-testid="confirm-actions"] button');
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 100)); });
  beforeEach(() => { db.signedIn = true; db.place = true; db.ridePost = null; db.rideDismiss = null; db.offline = false; });

  it('a driver: the calendar, then the ride, and nothing else to press', async () => {
    db.event = RIDE_HIKE; db.ride = async () => driver;
    open(confirm);
    const ride = await screen.findByTestId('ride-offer');
    await settle();
    const calendar = screen.getByTestId('add-to-calendar-link');
    expect(calendar.compareDocumentPosition(ride) & Node.DOCUMENT_POSITION_FOLLOWING, 'the calendar is above the ride').toBeTruthy();
    expect(screen.getByTestId('ride-offer-post')).toHaveTextContent(/^Post in event chat$/);
    expect(cta(), 'the preparation waits').toBeNull();
    expect(shareRow()).toBeNull();
    expect(document.body.textContent).not.toMatch(/organised by|WhatsApp/);
    expect(screen.queryByTestId('registered-event-chat')).toBeNull();
    expect(screen.queryByTestId('registered-share')).toBeNull();
  });

  it('posting keeps the person here: it says so, links to the chat, and the preparation comes', async () => {
    db.event = RIDE_HIKE; db.ride = async () => driver;
    open(confirm);
    fireEvent.change(await screen.findByTestId('ride-offer-text'), { target: { value: 'Nimman, 13:30' } });
    await click('ride-offer-post');
    expect(await screen.findByTestId('ride-posted')).toHaveTextContent('Posted in the event chat');
    expect(within(screen.getByTestId('ride-posted')).getByRole('button', { name: 'event chat' })).toBeInTheDocument();
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('ride-offer')).toBeNull();
    expect(db.posts).toEqual(['Nimman, 13:30']);
    expect(pathNow()).toBe(confirm);
    expect(shareRow()).toBeNull();
  });

  it('"Not now" on the ride brings the preparation, and says nothing was posted', async () => {
    db.event = RIDE_HIKE; db.ride = async () => driver;
    open(confirm);
    await click('ride-offer-not-now');
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('ride-posted')).toBeNull();
    expect(db.posts).toEqual([]);
  });

  it('back on the page after posting: the line and the preparation, no ride card', async () => {
    db.event = RIDE_HIKE; db.ride = async () => ({ ...driver, rideOffer: 'posted' });
    open(confirm);
    expect(await screen.findByTestId('ride-posted')).toBeInTheDocument();
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('ride-offer')).toBeNull();
  });

  it.each([['on foot', { ...driver, transport: 'bike_or_foot', freeSeats: null }], ['no free seats', { ...driver, freeSeats: 0 }]])(
    'no ride to arrange (%s): the preparation straight away', async (_n, answers) => {
      db.event = RIDE_HIKE; db.ride = async () => answers;
      open(confirm);
      expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
      expect(screen.queryByTestId('ride-offer')).toBeNull();
      expect(shareRow()).toBeNull();
    });

  it('a ride read that fails never hides a required preparation', async () => {
    db.event = RIDE_HIKE; db.ride = async () => { throw new Error('offline'); };
    open(confirm);
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
  });

  it('nor does one that never answers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      db.event = RIDE_HIKE; db.ride = () => new Promise(() => {});
      open(confirm);
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      await act(async () => { await vi.advanceTimersByTimeAsync(PLACE_READ_DEADLINE_MS + 500); });
      expect(screen.getByTestId('learn-card-cta')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('while the ride answers are read, a placeholder says more is coming, and it lasts at most a few seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      db.event = RIDE_HIKE; db.ride = () => new Promise(() => {});
      open(confirm);
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(screen.getByTestId('learn-card-skeleton')).toBeInTheDocument();
      expect(cta()).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(screen.getByTestId('learn-card-cta')).toBeInTheDocument();
      expect(screen.queryByTestId('learn-card-skeleton')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('a post that never gets an answer says so, keeps the text, and "Not now" still brings the preparation', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      db.event = RIDE_HIKE; db.ride = async () => driver; db.ridePost = () => new Promise(() => {});
      open(confirm);
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      fireEvent.change(screen.getByTestId('ride-offer-text'), { target: { value: 'Nimman, 13:30' } });
      fireEvent.click(screen.getByTestId('ride-offer-post'));
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(screen.getByTestId('ride-offer-error')).toBeInTheDocument();
      expect(screen.getByTestId('ride-offer-text')).toHaveValue('Nimman, 13:30');
      fireEvent.click(screen.getByTestId('ride-offer-not-now'));
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.getByTestId('learn-card-cta')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('a post that went through but whose answer was lost: the page says posted, and offers no retry that would drop an edit', async () => {
    db.event = RIDE_HIKE;
    let sent = false;
    db.ride = async () => ({ ...driver, rideOffer: sent ? 'posted' : null });
    db.ridePost = () => { sent = true; return Promise.reject(new Error('the reply was lost')); };
    open(confirm);
    fireEvent.change(await screen.findByTestId('ride-offer-text'), { target: { value: 'Nimman, 13:30' } });
    await click('ride-offer-post');
    expect(await screen.findByTestId('ride-posted')).toBeInTheDocument();
    expect(screen.queryByTestId('ride-offer')).toBeNull();
    expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
  });

  it.each([['fails', () => Promise.reject(new Error('offline'))], ['never answers', () => new Promise<void>(() => {})]])(
    '"Not now" on the ride brings the preparation even when saving it %s', async (_n, save) => {
      db.event = RIDE_HIKE; db.ride = async () => driver; db.rideDismiss = save;
      open(confirm);
      await click('ride-offer-not-now');
      expect(await screen.findByTestId('learn-card-cta')).toBeInTheDocument();
      expect(screen.queryByTestId('ride-offer')).toBeNull();
    });

  it('someone who did the introduction before is recorded as finished while the ride card is open, so no reminder asks for it', async () => {
    db.event = RIDE_HIKE; db.ride = async () => driver; db.parts = everyPart(); db.prep = async () => ownSteps;
    open(confirm);
    await screen.findByTestId('ride-offer');
    await waitFor(() => expect(db.saved.at(-1)?.completedAt).toBeTruthy());
    expect(screen.getByTestId('ride-offer')).toBeInTheDocument();
    expect(screen.queryByTestId('learn-card-organiser'), 'nothing else is drawn beside the ride').toBeNull();
    expect(shareRow()).toBeNull();
  });

  it('"Not now" hands the keyboard on to the next step: ride and optional preparation', async () => {
    db.event = RIDE_HIKE; db.ride = async () => driver;
    const ride = open(confirm);
    const notNow = await screen.findByTestId('ride-offer-not-now');
    notNow.focus(); fireEvent.click(notNow);
    const next = await screen.findByTestId('learn-card-cta');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(next)).toBe(true);
    ride.unmount();
    db.event = { ...HIKE, hikeRegistration: 'optional' };
    open(confirm);
    const later = await screen.findByTestId('learn-card-not-now');
    later.focus(); fireEvent.click(later);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByTestId('registered-share-row'))).toBe(true);
  });

  it('offline, an optional preparation is not replaced by the share icons', async () => {
    db.event = { ...HIKE, hikeRegistration: 'optional' }; db.offline = true;
    open(confirm);
    await screen.findByTestId('registered-when');
    await settle();
    expect(shareRow()).toBeNull();
  });

  it('the room is open and a ride is to arrange: one filled button, Join the room', async () => {
    db.event = { ...RIDE_HIKE, meetingMode: 'online_cp', datetime: new Date(Date.now() + 600_000).toISOString() }; db.ride = async () => driver;
    open(`${confirm}?returnTo=${encodeURIComponent(ROOM)}`);
    await screen.findByRole('link', { name: 'Join the room' });
    expect((await screen.findByTestId('ride-offer-post')).className).not.toMatch(/(^| )bg-blue-600( |$)/);
  });

  it.each([['hike', RIDE_HIKE], ['Clarity Night', { ...NIGHT, preparationEnabled: true }], ['mastermind', MASTERMIND]])(
    'nothing left to do: the share icons: %s', async (_n, event) => {
      db.event = event; db.prep = done;
      open(confirm);
      const row = within(await screen.findByTestId('registered-share-row'));
      for (const app of ['whatsapp', 'telegram', 'facebook']) expect(row.getByTestId(`share-${app}`)).toBeInTheDocument();
      expect(cta()).toBeNull();
    });

  it.each([['Clarity Night', { ...NIGHT, preparationEnabled: true }], ['mastermind', MASTERMIND], ['asking hike', { ...HIKE, hikeRegistration: 'when' }]])(
    'a required preparation to do: no share row beside it, and no "Not now": %s', async (_n, event) => {
      db.event = event;
      open(confirm);
      await waitFor(() => expect(cta()).not.toBeNull());
      await settle();
      expect(shareRow()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    });

  it('an optional preparation can be put off; then the share icons come', async () => {
    db.event = { ...HIKE, hikeRegistration: 'optional' };
    open(confirm);
    await screen.findByTestId('learn-card-cta');
    expect(shareRow()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.getByTestId('registered-share-row')).toBeInTheDocument();
    expect(cta()).toBeNull();
  });

  it('a member, who is offered no optional preparation, gets the share icons', async () => {
    db.event = { ...HIKE, hikeRegistration: 'optional' }; db.member = true;
    open(confirm);
    expect(await screen.findByTestId('registered-share-row')).toBeInTheDocument();
  });

  it('the community is named with a link; with none, the sentence is left out', async () => {
    db.event = { ...HIKE, hikeRegistration: 'when' };
    const named = open(confirm);
    expect(await screen.findByTestId('learn-card-community-link')).toHaveAttribute('href', '/groups/test-community');
    named.unmount();
    db.event = { ...HIKE, hikeRegistration: 'when', orgId: null };
    open(confirm);
    await screen.findByTestId('learn-card-cta');
    expect(document.body.textContent).not.toMatch(/organised by|this community/);
  });

  it('a hiker who does it at the meeting point: no arrival time is worked out, and the calendar starts with the hike', async () => {
    db.event = { ...HIKE, hikeRegistration: 'when' }; db.hikeWhen = 'event';
    open(confirm);
    fireEvent.click(await screen.findByTestId('add-to-calendar-link'));
    await settle();
    expect(document.body.textContent).not.toMatch(/Please come at/);
    const start = new Date(db.event.datetime as string).toISOString().slice(0, 16).replace(/[-:]/g, '');
    expect(screen.getByRole('link', { name: 'Google Calendar' }).getAttribute('href')).toContain(start);
  });

  it('no preparation: the details, the calendar and the share icons, with no group chat', async () => {
    db.event = { ...NIGHT, hasGroupChat: true };
    open(confirm);
    await screen.findByTestId('rsvp-confirm-share');
    await settle();
    expect(screen.getByRole('button', { name: 'Add to Calendar' })).toBeInTheDocument();
    expect(screen.queryByTestId('group-chat-link')).toBeNull();
  });

  it('the room is open: joining it is the step, so no share row', async () => {
    db.event = { ...NIGHT, meetingMode: 'online_cp', datetime: new Date(Date.now() + 600_000).toISOString() };
    open(`${confirm}?returnTo=${encodeURIComponent(ROOM)}`);
    await screen.findByRole('link', { name: 'Join the room' });
    expect(screen.queryByTestId('rsvp-confirm-share')).toBeNull();
  });
});

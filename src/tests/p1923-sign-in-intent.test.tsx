/**
 * P1923: the sign-in callback finishes what a person asked for before signing in (the pledge, a group join, an event
 * registration, a position) only for the sign-in that asked for it: Google pressed in this browser, or an emailed link
 * redeemed a moment ago. Otherwise it opens the page its address names, where the ordinary button is.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const USER = 'aaaaaaaa-1923-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER = 'bbbbbbbb-1923-4bbb-8bbb-bbbbbbbbbbbb';
const POINT = 'cccccccc-1923-4ccc-8ccc-cccccccccccc';
const OTHER_POINT = 'dddddddd-1923-4ddd-8ddd-dddddddddddd';

const h = vi.hoisted(() => ({
  setMyPledge: vi.fn(), rsvp: vi.fn(), join: vi.fn(), setPosition: vi.fn(),
  verifyOtp: vi.fn(), oauth: vi.fn(), leave: vi.fn(),
  eventRead: null as Promise<void> | null, hasPledged: false, signedInAs: 'aaaaaaaa-1923-4aaa-8aaa-aaaaaaaaaaaa', amr: [] as { method: string; timestamp: number }[],
}));

const session = () => ({ access_token: `h.${btoa(JSON.stringify({ amr: h.amr }))}.s`, user: { id: h.signedInAs, email: 'member@example.com', user_metadata: { name: 'Member' } } });

vi.mock('@/lib/supabase', () => {
  const none = { data: null, error: null };
  return {
    supabase: {
      auth: {
        getSession: async () => ({ data: { session: session() }, error: null }),
        verifyOtp: (...args: unknown[]) => h.verifyOtp(...args),
        signInWithOAuth: (...args: unknown[]) => h.oauth(...args),
        onAuthStateChange: (cb: (event: string, s: unknown) => void) => {
          setTimeout(() => cb('INITIAL_SESSION', session()), 0);
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        },
      },
      rpc: () => none,
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => none, single: async () => none }) }) }),
    },
  };
});
vi.mock('@/app/data/api', () => {
  const profile = () => ({ id: h.signedInAs, slug: 'member', name: 'Member', hasPledged: h.hasPledged });
  return {
    getProfile: async () => profile(),
    getProfileResult: async () => ({ success: true, data: profile() }),
    signOut: vi.fn(),
    slugifyName: async () => 'member',
    markSelfVerified: async () => ({ verified: true, error: null }),
    setMyPledge: (v: boolean) => { h.setMyPledge(v); return Promise.resolve({ applied: true, error: null }); },
    replayLetterPositions: async () => ({ replayed: 0, error: null }),
    consumePendingTermsAcceptance: async () => {},
    getEventBySlug: async (slug: string) => { await h.eventRead; return { id: `id-${slug}`, slug }; },
    rsvpToEvent: async (id: string) => { h.rsvp(id); return true; },
  };
});
vi.mock('@/app/data/event-registration', () => ({ eventAsksBeforeSeat: async () => false, registerForEvent: vi.fn() }));
vi.mock('@/app/data/organizations-service', () => ({
  organizationsService: {
    getOrganizationBySlug: async (slug: string) => ({ id: `org-${slug}`, slug }),
    joinOrganization: async (id: string) => { h.join(id); return { joined: true, termsVersion: 'v1' }; },
  },
}));
vi.mock('@/auth/org-auto-join', () => ({ prepareOrgAutoJoin: async () => undefined }));
vi.mock('@/app/data/load-on-demand', async (original) => ({
  ...(await original<object>()),
  loadPointsService: async () => ({ setPosition: async (...args: unknown[]) => { h.setPosition(...args); } }),
}));
vi.mock('@/lib/mixpanel', () => ({
  analytics: { track: vi.fn(), identify: vi.fn(), setUserProperties: vi.fn(), reset: vi.fn() },
  isInternalAccount: async () => false,
}));
vi.mock('@/lib/google-return', () => ({ leaveForGoogle: h.leave }));

import { AuthCallbackPage, AuthProvider, AuthVerifyPage } from '@/auth';
import { signInWithGoogle } from '@/app/data/google-sign-in';

const ACTIONS = [
  { name: 'the pledge', query: 'source=pledge', did: () => h.setMyPledge.mock.calls.some(([v]) => v === true), lands: '/chats' },
  { name: 'an event registration', query: 'source=login&redirect=%2Fevents%2Fhike-1&action=rsvp', did: () => h.rsvp.mock.calls.length > 0, lands: '/events/hike-1' },
  { name: 'a group join', query: 'source=login&redirect=%2Fgroups%2Fcm%2Fjoin&action=join-org', did: () => h.join.mock.calls.length > 0, lands: '/groups/cm/join' },
  {
    name: 'a position',
    query: `source=login&redirect=%2Fpoint%2F${POINT}&action=set-position&pointId=${POINT}&position=agree`,
    did: () => h.setPosition.mock.calls.length > 0, lands: `/point/${POINT}`,
  },
] as const;

function Landed() {
  const { pathname, search } = useLocation();
  return <div data-testid="landed">{pathname + search}</div>;
}

/** Opens an address of the app and waits until the person has landed somewhere. */
async function open(address: string): Promise<string> {
  cleanup();
  window.history.replaceState(null, '', address); // the verify page reads the real address
  render(
    <MemoryRouter initialEntries={[address]}>
      <AuthProvider>
        <Routes>
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/auth/verify" element={<AuthVerifyPage />} />
          <Route path="*" element={<Landed />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByTestId('landed')).toBeInTheDocument(), { timeout: 4000 });
  return screen.getByTestId('landed').textContent ?? '';
}

/** Presses Continue with Google for this callback query, as the button does. */
async function pressGoogle(query: string): Promise<void> {
  const { source, redirect, action, ...extraParams } = Object.fromEntries(new URLSearchParams(query));
  await signInWithGoogle(source as 'login', { redirect, action, extraParams });
}

/** The session a Google sign-in opened, this many minutes from now. */
const googleSession = (minutes = 0) => { h.amr = [{ method: 'oauth', timestamp: Math.floor(Date.now() / 1000) + minutes * 60 }]; };

/** The address an email of today's shape carries. */
const mailed = (query: string) =>
  `/auth/verify?token_hash=t1&type=email&redirect_to=${encodeURIComponent(`${window.location.origin}/auth/callback?${query}`)}`;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  h.hasPledged = false;
  h.eventRead = null;
  h.signedInAs = USER;
  h.amr = [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) - 86400 }];
  h.verifyOtp.mockImplementation(async () => ({ data: { user: { id: h.signedInAs } }, error: null }));
  h.oauth.mockResolvedValue({ data: { url: 'https://accounts.example/o' }, error: null });
});

describe('P1923: an address alone does nothing in a signed-in person\'s name', () => {
  it.each(ACTIONS)('$name', async ({ query, did, lands }) => {
    expect(await open(`/auth/callback?${query}`)).toBe(lands);
    expect(did()).toBe(false);
  });

  it('someone who has pledged stays pledged', async () => {
    h.hasPledged = true;
    await open('/auth/callback?source=pledge');
    expect(h.setMyPledge).not.toHaveBeenCalledWith(false);
  });

  it('a position refused on the way to the feed still opens its point', async () => {
    const { query } = ACTIONS[3];
    expect(await open(`/auth/callback?${query.replace(/redirect=[^&]*/, 'redirect=%2Ffeed')}`)).toBe(`/point/${POINT}`);
    expect(h.setPosition).not.toHaveBeenCalled();
  });

  it('a used or expired emailed link performs nothing', async () => {
    h.verifyOtp.mockResolvedValue({ data: { user: null }, error: { name: 'AuthApiError', status: 403, message: 'expired' } });
    expect(await open(mailed(ACTIONS[1].query))).toBe('/events/hike-1');
    await open(`/auth/callback?${ACTIONS[1].query}`);
    expect(h.rsvp).not.toHaveBeenCalled();
  });
});

describe('P1923: the sign-in a person started finishes what they asked for', () => {
  it.each(ACTIONS)('Google: $name, once', async ({ query, did }) => {
    await pressGoogle(query);
    googleSession();
    await open(`/auth/callback?${query}&code=abc`);
    expect(did()).toBe(true);
    vi.clearAllMocks();
    await open(`/auth/callback?${query}`);
    expect(did()).toBe(false);
  });

  it.each(ACTIONS)('an emailed link, in a browser that has seen nothing: $name, once', async ({ query, did }) => {
    await open(mailed(query));
    expect(did()).toBe(true);
    vi.clearAllMocks();
    await open(`/auth/callback?${query}`);
    expect(did()).toBe(false);
  });

  it('an emailed link still finishes after a reload half way', async () => {
    const { query } = ACTIONS[1];
    h.eventRead = new Promise(() => {}); // the callback has begun its work and is waiting
    await expect(open(mailed(query))).rejects.toThrow();
    expect(h.rsvp).not.toHaveBeenCalled();
    h.eventRead = null;

    // A reload empties the memory and keeps the browser's storage.
    vi.resetModules();
    const reloaded = await import('@/auth/sign-in-intent');
    expect(reloaded.startedByThisPerson(new URLSearchParams(query), session() as never)).toBe(true);
    await open(`/auth/callback?${query}`);
    expect(h.rsvp).toHaveBeenCalledTimes(1);
  });

  it('an emailed link works with browser storage off', async () => {
    const off = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('off'); });
    try {
      await open(mailed('source=pledge'));
    } finally {
      off.mockRestore();
    }
    expect(h.setMyPledge).toHaveBeenCalledWith(true);
  });
});

describe('P1923: a started sign-in permits only itself', () => {
  const position = ACTIONS[3];

  it.each([
    ['another action', ACTIONS[1].query, 'source=pledge', () => ACTIONS[0].did()],
    ['another event', ACTIONS[1].query, ACTIONS[1].query.replace('hike-1', 'hike-2'), () => ACTIONS[1].did()],
    ['another point', position.query, position.query.replaceAll(POINT, OTHER_POINT), () => position.did()],
    ['another position', position.query, position.query.replace('position=agree', 'position=disagree'), () => position.did()],
  ])('not %s', async (_name, asked, opened, did) => {
    await pressGoogle(asked);
    googleSession();
    await open(`/auth/callback?${opened}`);
    expect(did()).toBe(false);
  });

  it('not after an hour', async () => {
    await pressGoogle('source=pledge');
    googleSession(61);
    const later = Date.now() + 61 * 60 * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      await open('/auth/callback?source=pledge');
    } finally {
      clock.mockRestore();
    }
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
  });

  it('not for another account than the one the emailed link signed in', async () => {
    h.verifyOtp.mockResolvedValue({ data: { user: { id: OTHER_USER } }, error: null });
    await open(mailed('source=pledge'));
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
  });

  it.each([-60, -1])('not when Google was left without signing in (%s minutes after an earlier Google sign-in)', async (minutes) => {
    googleSession(minutes); // the session this browser already had
    await pressGoogle('source=pledge');
    await open('/auth/callback?source=pledge');
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
  });

  it('not when Google was left and the person then signed in another way', async () => {
    await pressGoogle('source=pledge');
    h.amr = [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) + 60 }];
    await open('/auth/callback?source=pledge');
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
  });

  it('not from an earlier press, once Google was used just to log in', async () => {
    await pressGoogle('source=pledge');
    await pressGoogle('source=login');
    googleSession();
    await open('/auth/callback?source=pledge');
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
  });

  it('a registration does not permit a pledge named beside it', async () => {
    const asked = ACTIONS[1].query;
    await pressGoogle(asked);
    googleSession();
    await open(`/auth/callback?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(asked)), source: 'pledge' })}`);
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
    expect(h.rsvp).not.toHaveBeenCalled();
  });

  it('a wrong device clock does not lose it', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60 * 1000);
    try {
      await pressGoogle('source=pledge');
      googleSession(-10); // the server's time
      await open('/auth/callback?source=pledge');
    } finally {
      clock.mockRestore();
    }
    expect(h.setMyPledge).toHaveBeenCalledWith(true);
  });

  it('opening its address early, before Google is finished, does not use it up', async () => {
    googleSession(-1);
    await pressGoogle('source=pledge');
    await open('/auth/callback?source=pledge');
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
    googleSession();
    await open('/auth/callback?source=pledge');
    expect(h.setMyPledge).toHaveBeenCalledWith(true);
  });

  it('a different address does not use it up', async () => {
    await pressGoogle('source=pledge');
    googleSession();
    await open(`/auth/callback?${ACTIONS[1].query}`);
    await open('/auth/callback?source=pledge');
    expect(h.rsvp).not.toHaveBeenCalled();
    expect(h.setMyPledge).toHaveBeenCalledWith(true);
  });

  it('not when Google could not be opened', async () => {
    h.oauth.mockResolvedValue({ data: { url: null }, error: { message: 'down' } });
    await pressGoogle('source=pledge');
    googleSession();
    await open('/auth/callback?source=pledge');
    expect(h.setMyPledge).not.toHaveBeenCalledWith(true);
  });
});

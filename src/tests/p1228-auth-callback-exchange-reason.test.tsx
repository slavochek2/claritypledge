/**
 * P1228: a rejected PKCE code exchange on /auth/callback was reported to Sentry as
 * "Auth callback: no session, unexplained" (JAVASCRIPT-REACT-31, 13 events by 2026-12-10).
 *
 * Mechanism: auth-js exchanges `?code=` during client construction; when GoTrue rejects it
 * (HTTP 400/422 — code already used, flow state expired, verifier mismatch) auth-js removes the
 * session and RETURNS the error from initialize() — it never reaches the URL. The page only read
 * the URL, so supabaseError was null and every such case was "unexplained".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, screen } from '@testing-library/react';
import { AuthCallbackPage, AuthProvider } from '@/auth';
import { MemoryRouter } from 'react-router-dom';

const mockCaptureMessage = vi.fn();
vi.mock('@sentry/react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@sentry/react');
  return { ...actual, captureMessage: (...a: unknown[]) => mockCaptureMessage(...a) };
});

// -----------------------------------------------------------------------------
// MOCKS (mirrors critical-auth-flow.test.tsx harness)
// -----------------------------------------------------------------------------

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const mockGetSession = vi.fn();
const mockInitialize = vi.fn();
const mockUpsert = vi.fn();
const mockProfileByEmail = vi.fn();    // /live migration lookup (get_my_profile_by_email RPC)

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
      // P1228: the PKCE exchange result auth-js caches from its constructor-time initialize().
      initialize: () => mockInitialize(),
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        setTimeout(() => {
          mockGetSession().then((result: { data?: { session?: unknown } }) => {
            cb('INITIAL_SESSION', result.data?.session ?? null);
          });
        }, 0);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    rpc: (fn: string, params: { p_data?: unknown }) => {
      if (fn === 'upsert_my_profile') {
        mockUpsert(params?.p_data, undefined);
        return mockUpsert.mock.results[mockUpsert.mock.calls.length - 1]?.value ?? { error: null };
      }
      if (fn === 'get_my_profile_by_email') {
        return mockProfileByEmail();
      }
      return { data: null, error: null };
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => ({ data: null, error: null }),
          maybeSingle: () => ({ data: null, error: null }),
          // /live migration path checks witnesses: .eq('profile_id', id).limit(1)
          limit: () => ({ data: [], error: null }),
        }),
        or: () => ({ data: [], error: null }),
      }),
      update: () => ({ eq: () => ({ select: () => ({ data: [{ id: 'test' }], error: null }) }) }),
      delete: () => ({ eq: () => ({ error: null }) }),
    }),
  },
}));

// Context (getProfileResult) and page (getProfile) are mocked SEPARATELY —
// the bug lives exactly in their divergence: context fetch fails, page fetch succeeds.
const mockGetProfile = vi.fn();        // page-level fallback (AuthCallbackPage.tsx:110)
const mockGetProfileResult = vi.fn();  // context fetch (AuthContext fetchProfileForUser)
const mockMarkSelfVerified = vi.fn().mockResolvedValue({ verified: true, error: null });
const mockSetMyPledge = vi.fn().mockResolvedValue({ applied: true, error: null });
// P1093: AuthCallbackPage replays staged letter positions once the caller is verified.
const mockReplayLetterPositions = vi.fn().mockResolvedValue({ replayed: 0, error: null });
const mockGetEventBySlug = vi.fn();
const mockApiSignOut = vi.fn().mockResolvedValue(undefined);
const mockRsvpToEvent = vi.fn();
vi.mock('@/app/data/api', () => ({
  getProfile: (id: string) => mockGetProfile(id),
  getProfileResult: (id: string) => mockGetProfileResult(id),
  signOut: (opts?: unknown) => mockApiSignOut(opts),
  // P985: AuthCallbackPage romanizes the slug via slugifyName (async, lazy transliteration).
  slugifyName: async (name: string) => name.toLowerCase().replace(/\s+/g, '-'),
  markSelfVerified: () => mockMarkSelfVerified(),
  setMyPledge: (pledged: boolean) => mockSetMyPledge(pledged),
  replayLetterPositions: () => mockReplayLetterPositions(),
  consumePendingTermsAcceptance: () => Promise.resolve(),
  getEventBySlug: (slug: string) => mockGetEventBySlug(slug),
  rsvpToEvent: (eventId: string, profileId: string) => mockRsvpToEvent(eventId, profileId),
}));

const mockToastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: (m: string) => mockToastError(m), success: vi.fn() } }));

// Spy on analytics — the assertion target. AuthContext also imports identify/reset.
const mockTrack = vi.fn();
const mockSetUserProperties = vi.fn();
vi.mock('@/lib/mixpanel', () => ({
  analytics: {
    track: (event: string, props?: unknown) => mockTrack(event, props),
    identify: vi.fn(),
    setUserProperties: (props?: unknown) => mockSetUserProperties(props),
    reset: vi.fn(),
  },
  // P1133: AuthCallbackPage also imports isInternalAccount — stub it so the
  // module shape matches. Real setUserProperties({is_internal}) wiring (not
  // isInternalAccount's own internal logic, covered elsewhere) is asserted
  // below via mockSetUserProperties.
  isInternalAccount: vi.fn(() => false),
}));

function renderCallback(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AuthProvider>
        <AuthCallbackPage />
      </AuthProvider>
    </MemoryRouter>
  );
}

function apiError(code: string, status: number) {
  return Object.assign(new Error(code), { name: 'AuthApiError', code, status });
}

describe('P1228: sign in again goes where the email-link page sends a failure', () => {
  it('signup → /signup, pledge → /sign-pledge, login → /login; allowlisted redirect + action kept', async () => {
    const { recoveryHref } = await import('@/auth/recovery-href');
    const q = (s: string) => recoveryHref(new URLSearchParams(s));
    expect(q('?source=login&redirect=%2Fevents%2Fhike-1&action=rsvp')).toBe('/login?redirect=%2Fevents%2Fhike-1&action=rsvp');
    expect(q('?source=signup&redirect=%2Fevents%2Fhike-1&action=rsvp')).toBe('/signup?redirect=%2Fevents%2Fhike-1&action=rsvp');
    expect(q('?source=pledge')).toBe('/sign-pledge');
    expect(q('?redirect=https%3A%2F%2Fevil.example')).toBe('/login');
  });
});

describe('P1228: rejected code exchange is classified', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    mockGetProfileResult.mockResolvedValue({ success: false, error: 'not_found' });
    // The classifier reads window.location (the real redirect URL), not the router's.
    window.history.replaceState(null, '', '/auth/callback?code=abc&source=login');
  });

  const reasons = () =>
    mockTrack.mock.calls.filter(([e]) => e === 'auth_callback_failed').map(([, p]) => (p as { reason: string }).reason);

  it.each([
    ['flow_state_not_found', 400],
    ['flow_state_expired', 422],
  ])('%s: tracked under its own reason, not reported as unexplained', async (code, status) => {
    mockInitialize.mockResolvedValue({ error: apiError(code, status) });
    renderCallback('/auth/callback?source=login');
    await waitFor(() =>
      expect(mockTrack).toHaveBeenCalledWith('auth_callback_failed', expect.objectContaining({ reason: code })),
    );
    expect(mockCaptureMessage).not.toHaveBeenCalledWith('Auth callback: no session, unexplained', expect.anything());
    expect(await screen.findByText(/Sign-in didn't finish/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in again' }).getAttribute('href')).toBe('/login');
  });

  it.each([['bad_code_verifier'], ['something_new']])('%s is still reported, carrying its code', async (code) => {
    mockInitialize.mockResolvedValue({ error: apiError(code, 400) });
    renderCallback('/auth/callback?source=login');
    await waitFor(() => expect(mockCaptureMessage).toHaveBeenCalled());
    const call = mockCaptureMessage.mock.calls.find(([m]) => m === 'Auth callback: no session, unexplained');
    expect(call?.[1].tags).toMatchObject({ reason: code });
    expect(reasons()).toEqual([code]);
  });

  it('an error with no GoTrue code (network/5xx) is named by its class, not no_session', async () => {
    mockInitialize.mockResolvedValue({ error: Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError', code: undefined, status: 0 }) });
    renderCallback('/auth/callback?source=login');
    await waitFor(() => expect(reasons()).toEqual(['AuthRetryableFetchError']));
    expect(mockCaptureMessage).toHaveBeenCalled();
  });

  it('without ?code= in the URL a cached exchange error is ignored', async () => {
    window.history.replaceState(null, '', '/auth/callback?source=login');
    mockInitialize.mockResolvedValue({ error: apiError('flow_state_not_found', 400) });
    renderCallback('/auth/callback?source=login');
    await waitFor(() => expect(reasons()).toEqual(['no_session']));
    expect(mockInitialize).not.toHaveBeenCalled();
  });

  it('a bare hash fragment does not hide a query-string error', async () => {
    window.history.replaceState(null, '', '/auth/callback?error=access_denied&error_code=signups_not_allowed#_=_');
    renderCallback('/auth/callback');
    await waitFor(() => expect(reasons()).toEqual(['signups_not_allowed']));
  });

  it('a URL error wins and initialize() is not consulted', async () => {
    window.history.replaceState(null, '', '/auth/callback?code=abc&error=access_denied&error_code=signups_not_allowed&error_description=Signups+not+allowed');
    mockInitialize.mockResolvedValue({ error: apiError('flow_state_not_found', 400) });
    renderCallback('/auth/callback');
    await waitFor(() => expect(reasons()).toEqual(['signups_not_allowed']));
    expect(mockInitialize).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith('auth_callback_failed', expect.objectContaining({ description: 'Signups not allowed' }));
  });

  it('no exchange error and no URL error: still reported as unexplained', async () => {
    window.history.replaceState(null, '', '/auth/callback?source=login');
    mockInitialize.mockResolvedValue({ error: null });
    renderCallback('/auth/callback?source=login');
    await waitFor(() =>
      expect(mockCaptureMessage).toHaveBeenCalledWith('Auth callback: no session, unexplained', expect.anything()),
    );
    expect(mockTrack).toHaveBeenCalledWith('auth_callback_failed', expect.objectContaining({ reason: 'no_session' }));
  });
});

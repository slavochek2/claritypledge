/**
 * P1768: a new account is never marked as having accepted terms nobody asked about.
 *
 * Drives the real sign-in callback for each way in and checks the version it saves.
 * A returning person keeps the version they accepted (P832).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { AuthCallbackPage, AuthProvider } from '@/auth';
import { MemoryRouter } from 'react-router-dom';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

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
const mockUpsert = vi.fn();
const mockTermsRow = vi.fn();
const mockProfileByEmail = vi.fn();    // /live migration lookup (get_my_profile_by_email RPC)

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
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
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          single: () => ({ data: null, error: null }),
          // Only this table: another test's event sign-up may still be reading its own.
          maybeSingle: () => (table === 'profiles' ? mockTermsRow() : { data: null, error: null }),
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
const mockConsume = vi.fn();
const mockRecord = vi.fn();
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
  consumePendingTermsAcceptance: (n: string) => mockConsume(n),
  recordTermsAcceptance: (id: string) => mockRecord(id),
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

const NEW_ID = 'new-user-id-1768';
const newProfile = { id: NEW_ID, slug: 'new-person', name: 'New Person', hasPledged: false };

function renderCallback(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AuthProvider>
        <AuthCallbackPage />
      </AuthProvider>
    </MemoryRouter>
  );
}

const googleSession = {
  user: {
    id: NEW_ID,
    email: 'new1768@example.com',
    app_metadata: { provider: 'google' },
    user_metadata: { full_name: 'New Person', picture: 'https://example.com/p.png', iss: 'https://accounts.google.com' },
  },
};

const savedVersion = () => (mockUpsert.mock.calls[0]?.[0] as { accepted_terms_version?: string | null }).accepted_terms_version ?? null;

describe('P1768: terms version on a new account', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMarkSelfVerified.mockResolvedValue({ verified: true, error: null });
    mockSetMyPledge.mockResolvedValue({ applied: true, error: null });
    mockReplayLetterPositions.mockResolvedValue({ replayed: 0, error: null });
    mockProfileByEmail.mockReturnValue({ data: null, error: null });
    mockConsume.mockResolvedValue(undefined);
    mockRecord.mockResolvedValue(undefined);
    mockRsvpToEvent.mockResolvedValue(true);
    mockGetEventBySlug.mockResolvedValue({ id: 'evt-1', slug: 'hike-1' });
    mockTermsRow.mockReturnValue({ data: null, error: null });
    mockGetSession.mockResolvedValue({ data: { session: googleSession }, error: null });
    mockGetProfileResult
      .mockResolvedValueOnce({ success: false, error: 'not_found' })
      .mockResolvedValue({ success: true, data: newProfile });
    mockGetProfile.mockResolvedValue(null);
    sessionStorage.clear();
  });

  it.each([
    ['Google on /signup', '/auth/callback?source=signup'],
    ['Google on /login', '/auth/callback?source=login'],
    ['Google on /live', '/auth/callback?source=login&redirect=%2Flive'],
    ['Google from an event', '/auth/callback?source=signup&redirect=%2Fevents%2Fhike-1&action=rsvp'],
    ['the pledge', '/auth/callback?source=pledge'],
    ['a resent link with no source', '/auth/callback'],
  ])('%s: nobody asked, so no version is saved', async (_name, url) => {
    renderCallback(url);
    await waitFor(() => expect(mockUpsert).toHaveBeenCalled());
    expect(savedVersion()).toBeNull();
  });

  it('a returning person keeps the version they accepted', async () => {
    mockTermsRow.mockReturnValue({ data: { accepted_terms_version: 'v1.6' }, error: null });
    mockGetProfile.mockResolvedValue(newProfile);
    renderCallback('/auth/callback?source=login');
    await waitFor(() => expect(mockUpsert).toHaveBeenCalled());
    expect(savedVersion()).toBe('v1.6');
  });

  // --- anyone can fill in an account's metadata or an address ---
  const emailSession = (meta: Record<string, unknown>) => ({
    data: { session: { user: { id: NEW_ID, email: 'new1768@example.com', user_metadata: { name: 'New Person', ...meta } } } },
    error: null,
  });
  const finished = () => waitFor(() => expect(mockNavigate).toHaveBeenCalled());

  it.each([
    ['a version stored on the account', { signup_terms_version: CURRENT_TERMS_VERSION }, '/auth/callback?source=signup'],
    ['a version in the address', {}, `/auth/callback?source=signup&signup_terms_version=${CURRENT_TERMS_VERSION}`],
  ])('%s is never an answer: nothing is saved', async (_name, meta, url) => {
    mockGetSession.mockResolvedValue(emailSession(meta));
    renderCallback(url);
    await finished();
    expect(savedVersion()).toBeNull();
    expect(mockRecord).not.toHaveBeenCalled();
  });

  // --- a failed read must never wipe a stored version ---
  it('a failed read is tried once more, and the stored version is kept', async () => {
    mockTermsRow
      .mockReturnValueOnce({ data: null, error: { message: 'timeout' } })
      .mockReturnValue({ data: { accepted_terms_version: 'v1.6' }, error: null });
    mockGetProfile.mockResolvedValue(newProfile);
    renderCallback('/auth/callback?source=login');
    await waitFor(() => expect(mockUpsert).toHaveBeenCalled(), { timeout: 4000 });
    expect(savedVersion()).toBe('v1.6');
    expect(mockTermsRow).toHaveBeenCalledTimes(2);
  });

  it('a hidden tab waits until it is shown for the second read', async () => {
    const hidden = vi.spyOn(document, 'visibilityState', 'get');
    try {
      mockTermsRow
        .mockImplementationOnce(() => {
          hidden.mockReturnValue('hidden'); // they leave the tab while the first read fails
          return { data: null, error: { message: 'timeout' } };
        })
        .mockReturnValue({ data: { accepted_terms_version: 'v1.6' }, error: null });
      mockGetProfile.mockResolvedValue(newProfile);
      renderCallback('/auth/callback?source=login');
      await waitFor(() => expect(mockTermsRow).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 1300)); // longer than the longest wait
      expect(mockTermsRow).toHaveBeenCalledTimes(1);
      hidden.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => expect(mockUpsert).toHaveBeenCalled(), { timeout: 4000 });
      expect(savedVersion()).toBe('v1.6');
    } finally {
      hidden.mockRestore();
    }
  });

  it('two failed reads: the profile is not written at all', async () => {
    mockTermsRow.mockReturnValue({ data: null, error: { message: 'timeout' } });
    renderCallback('/auth/callback?source=login');
    await waitFor(() => expect(mockTrack).toHaveBeenCalledWith('auth_callback_failed', { reason: 'terms_read_failed' }), { timeout: 4000 });
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockTermsRow).toHaveBeenCalledTimes(2); // bounded: never a third request
  });
});

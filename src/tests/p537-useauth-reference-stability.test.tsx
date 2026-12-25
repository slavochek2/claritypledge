import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { ReactNode } from 'react';

const mockGetSession = vi.fn();

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => ({ data: null, error: null }),
        }),
      }),
    }),
  },
}));

vi.mock('@/app/data/api', () => ({
  getProfileResult: vi.fn().mockResolvedValue({ success: false, error: 'not_found' }),
  signOut: vi.fn().mockResolvedValue(undefined),
  patchClaritySessionLiveState: vi.fn(),
  clearSessionJoiner: vi.fn(),
}));

vi.mock('@/lib/mixpanel', () => ({
  analytics: { identify: vi.fn(), reset: vi.fn() },
}));

import { useAuth, AuthProvider } from '@/auth';
import { getProfileResult } from '@/app/data/api';

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

// These were written before P537's implementation and left turned off after it landed; P1916 turned them on.
// What each one catches, measured by breaking AuthContext.tsx:
//   - refreshProfile, signOut: fail when the function is made new on every render.
//   - user, session: run signed in (see signIn below), and fail when the provider hands out a copy of
//     the object on every render. Signed out they compared null with null and could not fail.
//   - none of the four notices the context value's own useMemo being removed.
describe('P537: useAuth() reference stability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    vi.mocked(getProfileResult).mockResolvedValue({ success: false, error: 'not_found' } as never);
  });

  it('refreshProfile should be the same reference across re-renders', async () => {
    const { result, rerender } = renderHook(() => useAuth(), { wrapper });
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    const firstRef = result.current.refreshProfile;
    rerender();
    expect(result.current.refreshProfile).toBe(firstRef);
  });

  it('signOut should be the same reference across re-renders', async () => {
    const { result, rerender } = renderHook(() => useAuth(), { wrapper });
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    const firstRef = result.current.signOut;
    rerender();
    expect(result.current.signOut).toBe(firstRef);
  });

  // The next two need a person signed in: signed out, `user` and `session` are both null, and
  // null is the same reference as null whatever the provider does.
  function signIn() {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-id-1234' } } }, error: null });
    vi.mocked(getProfileResult).mockResolvedValue({
      success: true,
      data: { id: 'user-id-1234', email: 'test@example.com', name: 'Test Person' },
    } as never);
  }

  it('user should remain the same reference when value unchanged', async () => {
    signIn();
    const { result, rerender } = renderHook(() => useAuth(), { wrapper });
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    const firstUser = result.current.user;
    expect(firstUser).not.toBeNull(); // the fixture did sign someone in
    rerender();
    expect(result.current.user).toBe(firstUser);
  });

  it('session should remain the same reference when value unchanged', async () => {
    signIn();
    const { result, rerender } = renderHook(() => useAuth(), { wrapper });
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    const firstSession = result.current.session;
    expect(firstSession).not.toBeNull(); // the fixture did sign someone in
    rerender();
    expect(result.current.session).toBe(firstSession);
  });
});

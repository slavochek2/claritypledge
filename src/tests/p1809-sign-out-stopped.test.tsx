/** P1809 review round 11: a sign-out stopped because its tab was hidden leaves the person signed in, with no mark of a sign-out. */
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/mixpanel', () => ({
  analytics: { track: vi.fn(), reset: vi.fn(), identify: vi.fn() },
  isInternalAccount: vi.fn().mockResolvedValue(false),
}));
const SESSION = { user: { id: 'u1', email: 'u@example.com' }, expires_at: 1 };
const boot = vi.hoisted(() => ({ event: null as ((e: string, s: unknown) => void) | null }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: SESSION }, error: null }),
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
        boot.event = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
    from: vi.fn(),
  },
}));
const api = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock('@/app/data/api', () => ({
  getProfileResult: vi.fn().mockResolvedValue({ success: true, data: { id: 'u1', name: 'T', isVerified: true } }),
  signOut: api.signOut,
  patchClaritySessionLiveState: vi.fn(),
  clearSessionJoiner: vi.fn(),
}));
vi.mock('@/app/contexts/live-session-context', () => ({ clearActiveSessionFromStorage: vi.fn() }));

import { AuthProvider, useAuth } from '@/auth/AuthContext';
import { recentDeliberateSignOut } from '@/auth/stored-session';

let auth: ReturnType<typeof useAuth>;
function Read() {
  auth = useAuth();
  return <p data-testid="who">{auth.session?.user.id ?? 'nobody'}</p>;
}

beforeEach(async () => {
  localStorage.clear();
  render(<AuthProvider><Read /></AuthProvider>);
  await waitFor(() => expect(boot.event).not.toBeNull());
  await act(async () => boot.event!('INITIAL_SESSION', SESSION));
  await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('u1'));
});

it('stopped: still signed in, and a session lost right after it is not taken for a sign-out', async () => {
  api.signOut.mockResolvedValue(false);
  await act(() => auth.signOut({ scope: 'local', whileVisible: new AbortController().signal }));
  expect(screen.getByTestId('who').textContent).toBe('u1');
  expect(recentDeliberateSignOut()).toBe(false);
});

it('control: a sign-out that went through signs out and leaves the mark', async () => {
  api.signOut.mockResolvedValue(true);
  await act(() => auth.signOut());
  expect(screen.getByTestId('who').textContent).toBe('nobody');
  expect(recentDeliberateSignOut()).toBe(true);
});

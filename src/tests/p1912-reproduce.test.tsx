/**
 * P1912: "Log out" ends the session on this device only, and the session-loss recorder counts only real losses, with
 * their reason. Confirmed on TEST 2026-12-24: signOut() with no scope got a second session's refresh refused
 * (400 refresh_token_not_found); scope 'local' did not.
 */
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '@/auth/useAuth';
import { AuthProvider } from '@/auth/AuthContext';
import { authStorageKey, markDeliberateSignOut } from '@/auth/stored-session';
import { SIGN_OUT_ANSWER_BOUND_MS } from '@/app/data/sign-out';
import { REFUSAL_EXPLAINS_MS, _resetAuthRefreshLimitForTesting, withAuthRefreshLimit } from '@/lib/auth-refresh-limit';

const h = vi.hoisted(() => ({
  signOut: vi.fn(),
  getSession: vi.fn(),
  endRoom: vi.fn(),
  track: vi.fn(),
  emit: null as ((e: string, s: unknown) => void) | null,
}));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: h.track, reset: vi.fn(), identify: vi.fn() } }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signOut: h.signOut,
      getSession: h.getSession,
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
        h.emit = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
  },
}));
vi.mock('@/app/data/api', async () => ({
  signOut: (await vi.importActual<typeof import('@/app/data/sign-out')>('@/app/data/sign-out')).signOut,
  getProfileResult: vi.fn().mockResolvedValue({ success: true, data: { id: 'u1', name: 'T' } }),
  patchClaritySessionLiveState: h.endRoom,
  clearSessionJoiner: vi.fn(),
}));

let auth: ReturnType<typeof useAuth>;
const Probe = () => { auth = useAuth(); return null; };
async function mountSignedIn() {
  render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(auth.user?.id).toBe('u1'));
}
const losses = () => h.track.mock.calls.filter(([e]) => e === 'session_lost_unexplained').map(([, p]) => p);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.track.mockClear();
  h.signOut.mockReset().mockResolvedValue({ error: null });
  h.getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null });
  h.endRoom.mockReset().mockResolvedValue(undefined);
  _resetAuthRefreshLimitForTesting();
});

describe('P1912 log out', () => {
  it('ends the session on this device only', async () => {
    await mountSignedIn();
    await auth.signOut();
    expect(h.signOut.mock.calls).toEqual([[{ scope: 'local' }]]);
  });

  it('removes the login from this device even when auth-js never gets that far', async () => {
    await mountSignedIn();
    localStorage.setItem(authStorageKey()!, '{"access_token":"x"}');
    h.signOut.mockReturnValue(new Promise(() => {})); // waiting for a refresh on a dead connection
    vi.useFakeTimers();
    const done = auth.signOut();
    await vi.advanceTimersByTimeAsync(SIGN_OUT_ANSWER_BOUND_MS + 1);
    await done;
    vi.useRealTimers();
    expect(localStorage.getItem(authStorageKey()!)).toBeNull();
  });
});

describe('P1912 a log-out that meets trouble still logs out', () => {
  it('a live room whose cleanup never gets an answer does not hold it', async () => {
    await mountSignedIn();
    sessionStorage.setItem('clarity_live_session_id', 's1');
    sessionStorage.setItem('clarity_live_is_creator', 'true');
    h.endRoom.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers();
    void auth.signOut();
    await vi.advanceTimersByTimeAsync(SIGN_OUT_ANSWER_BOUND_MS);
    vi.useRealTimers();
    expect(h.endRoom).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });
});

describe('P1912 an automatic sign-out that was stopped', () => {
  it('leaves the live room alone', async () => {
    await mountSignedIn();
    sessionStorage.setItem('clarity_live_session_id', 's1');
    sessionStorage.setItem('clarity_live_is_creator', 'true');
    await auth.signOut({ whileVisible: AbortSignal.abort() });
    expect(h.endRoom).not.toHaveBeenCalled();
    expect(h.signOut).not.toHaveBeenCalled();
  });
});

describe('P1912 a login made in another tab during the wait', () => {
  it('is not removed with the one being logged out', async () => {
    await mountSignedIn();
    localStorage.setItem(authStorageKey()!, '{"access_token":"x","user":{"id":"u1"}}');
    h.signOut.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers();
    const done = auth.signOut();
    await vi.advanceTimersByTimeAsync(SIGN_OUT_ANSWER_BOUND_MS - 100);
    localStorage.setItem(authStorageKey()!, '{"access_token":"y","user":{"id":"u2"}}');
    await vi.advanceTimersByTimeAsync(200);
    await done;
    vi.useRealTimers();
    expect(localStorage.getItem(authStorageKey()!)).toContain('u2');
  });
});

describe('P1912 another tab of this browser', () => {
  const key = authStorageKey()!;
  it('is logged out when the stored login goes, although auth-js says nothing', async () => {
    localStorage.setItem(key, '{"access_token":"x"}');
    await mountSignedIn();
    markDeliberateSignOut();
    localStorage.removeItem(key);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key, newValue: null })); });
    await waitFor(() => expect(auth.user).toBeNull());
    expect(auth.session).toBeNull();
    expect(losses()).toEqual([]);
  });
  it('is logged out too while it is still restoring its login on a weak connection', async () => {
    localStorage.setItem(key, '{"access_token":"x"}');
    h.getSession.mockResolvedValue({ data: { session: null }, error: Object.assign(new Error('offline'), { name: 'AuthRetryableFetchError', __isAuthError: true, status: 0 }) });
    render(<AuthProvider><Probe /></AuthProvider>);
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(auth.sessionChecked).toBe(false);
    markDeliberateSignOut();
    localStorage.removeItem(key);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key, newValue: null })); });
    expect(auth.sessionChecked).toBe(true);
    expect(losses()).toEqual([]);
  });
  it('control: other storage changes, and a login that is still stored, end nothing', async () => {
    localStorage.setItem(key, '{"access_token":"x"}');
    await mountSignedIn();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'something-else', newValue: null }));
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: '{"access_token":"y"}' }));
    });
    expect(auth.user?.id).toBe('u1');
  });
});

describe('P1912 session-loss recorder', () => {
  it('stays silent when another tab of this browser logged out', async () => {
    await mountSignedIn();
    markDeliberateSignOut(); // what the other tab writes to shared storage
    h.emit!('SIGNED_OUT', null);
    expect(losses()).toEqual([]);
  });

  it('stays silent when this tab was frozen and hears of that log-out much later', async () => {
    await mountSignedIn();
    const now = Date.now();
    markDeliberateSignOut();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000);
    h.emit!('SIGNED_OUT', null);
    clock.mockRestore();
    expect(losses()).toEqual([]);
    expect(sessionStorage.getItem('p1297-session-expired')).toBeNull(); // nor is the person told it expired
  });

  it('control: a log-out from before the session this tab holds does not silence its loss', async () => {
    localStorage.setItem('p1297-deliberate-sign-out-at', String(Date.now() - 10 * 60_000));
    await mountSignedIn();
    h.emit!('SIGNED_OUT', null);
    expect(losses()).toHaveLength(1);
  });

  it('does not name a refusal from an earlier session, and does not take "busy" for one', async () => {
    await mountSignedIn();
    const f = withAuthRefreshLimit(() => Promise.resolve(new Response('{}', { status: 400 })));
    await f('https://x.supabase.co/auth/v1/token?grant_type=refresh_token');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + REFUSAL_EXPLAINS_MS + 1);
    h.emit!('SIGNED_OUT', null);
    clock.mockRestore();
    expect(losses()[0]).toMatchObject({ reason: 'token_gone', refresh_status: null });
  });

  it('records a refusal that comes after a start on a weak connection', async () => {
    localStorage.setItem('p1297-deliberate-sign-out-at', String(Date.now() - 3 * 86_400_000)); // an old log-out is not this one
    localStorage.setItem(authStorageKey()!, '{"access_token":"x"}');
    h.getSession.mockResolvedValue({ data: { session: null }, error: Object.assign(new Error('offline'), { name: 'AuthRetryableFetchError', __isAuthError: true, status: 0 }) });
    render(<AuthProvider><Probe /></AuthProvider>);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(losses()).toEqual([]);
    const f = withAuthRefreshLimit(() => Promise.resolve(new Response('{"error_code":"refresh_token_not_found"}', { status: 400 })));
    await f('https://x.supabase.co/auth/v1/token?grant_type=refresh_token');
    localStorage.removeItem(authStorageKey()!);
    act(() => { h.emit!('SIGNED_OUT', null); });
    expect(losses()).toHaveLength(1);
    expect(losses()[0]).toMatchObject({ reason: 'refresh_refused', refresh_status: 400 });
    expect(sessionStorage.getItem('p1297-session-expired')).toBe('1');
  });

  it('control: still records a loss nobody chose', async () => {
    await mountSignedIn();
    h.emit!('SIGNED_OUT', null);
    expect(losses()).toHaveLength(1);
  });

  it('names a refused refresh and why, although auth-js has already removed the token', async () => {
    await mountSignedIn();
    const refused = withAuthRefreshLimit(() => Promise.resolve(
      new Response(JSON.stringify({ code: 'refresh_token_not_found' }), { status: 400 })));
    await refused('https://x.supabase.co/auth/v1/token?grant_type=refresh_token');
    h.emit!('SIGNED_OUT', null);
    expect(losses()[0]).toMatchObject({ reason: 'refresh_refused', refresh_status: 400, refresh_code: 'refresh_token_not_found' });
  });

  it('does not blame a refusal that a later refresh recovered from', async () => {
    await mountSignedIn();
    const answers = [new Response('{}', { status: 400 }), new Response('{}', { status: 200 })];
    const f = withAuthRefreshLimit(() => Promise.resolve(answers.shift()!));
    await f('https://x.supabase.co/auth/v1/token?grant_type=refresh_token');
    await f('https://x.supabase.co/auth/v1/token?grant_type=refresh_token');
    h.emit!('SIGNED_OUT', null);
    expect(losses()[0]).toMatchObject({ reason: 'token_gone' });
  });
});

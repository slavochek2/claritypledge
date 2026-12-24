/** P1912: ending the other sessions counts as done only when the server says so. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ getSession: vi.fn(), adminSignOut: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: h.getSession, admin: { signOut: h.adminSignOut } } } }));
import { endOtherSessions, SIGN_OUT_ANSWER_BOUND_MS } from '@/app/data/sign-out';

beforeEach(() => {
  h.getSession.mockReset().mockResolvedValue({ data: { session: { access_token: 'jwt', user: { id: 'u1' } } }, error: null });
  h.adminSignOut.mockReset().mockResolvedValue({ data: null, error: null });
});
describe('P1912 endOtherSessions', () => {
  it('confirmed by the server', async () => {
    expect(await endOtherSessions('u1')).toBe(true);
    expect(h.adminSignOut).toHaveBeenCalledWith('jwt', 'others');
  });
  it('a 403 for a session that no longer exists is not a confirmation', async () => {
    h.adminSignOut.mockResolvedValue({ data: null, error: { status: 403, code: 'session_not_found' } });
    expect(await endOtherSessions('u1')).toBe(false);
  });
  it('no session, a failed read and a thrown error are not confirmations', async () => {
    h.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    expect(await endOtherSessions('u1')).toBe(false);
    h.getSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('offline') });
    expect(await endOtherSessions('u1')).toBe(false);
    h.adminSignOut.mockRejectedValueOnce(new Error('network'));
    expect(await endOtherSessions('u1')).toBe(false);
  });
  it('does not end the sessions of an account that signed in meanwhile', async () => {
    h.getSession.mockResolvedValue({ data: { session: { access_token: 'jwt', user: { id: 'u2' } } }, error: null });
    expect(await endOtherSessions('u1')).toBe(false);
    expect(h.adminSignOut).not.toHaveBeenCalled();
  });
  it('sends nothing once it has given up', async () => {
    vi.useFakeTimers();
    let slow: (v: unknown) => void = () => {};
    h.getSession.mockReturnValue(new Promise((r) => { slow = r; }));
    const done = endOtherSessions('u1');
    await vi.advanceTimersByTimeAsync(SIGN_OUT_ANSWER_BOUND_MS);
    expect(await done).toBe(false);
    slow({ data: { session: { access_token: 'jwt', user: { id: 'u1' } } }, error: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(h.adminSignOut).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
  it('a server that never answers is not a confirmation, and the wait is bounded', async () => {
    vi.useFakeTimers();
    h.adminSignOut.mockReturnValue(new Promise(() => {}));
    const done = endOtherSessions('u1');
    await vi.advanceTimersByTimeAsync(SIGN_OUT_ANSWER_BOUND_MS);
    expect(await done).toBe(false);
    vi.useRealTimers();
  });
});

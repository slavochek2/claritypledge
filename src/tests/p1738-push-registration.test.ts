/**
 * @file p1738-push-registration.test.ts
 * @description P1738 Solution 3: a signed-in store app registers its push token at most once a day per
 * account, never from a hidden page, one call at a time; with notifications off it unregisters instead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

import { __resetStoreAppForTests } from '@/lib/store-app';
import { REREGISTER_AFTER_MS, RETRY_AFTER_MS,
  RETRY_MAX_MS, __resetPushRegistrationForTests, __resetPushRegistrationKeepStorageForTests, registerThisPhone } from '@/lib/push-registration';

type W = { Capacitor?: unknown };
function app(info: Record<string, unknown> | Error, delay = 0) {
  const getInfo = vi.fn(async () => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (info instanceof Error) throw info;
    return info;
  });
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: { getInfo } } };
  __resetStoreAppForTests();
  return getInfo;
}
const ON = { version: '1.0', notificationsEnabled: true, token: 'tok-1' };
const register = ['register_push_token', { p_token: 'tok-1', p_shell: 'capacitor', p_app_version: '1.0' }];
function setHidden(v: boolean) { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); }

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ error: null }); __resetPushRegistrationForTests(); setHidden(false); });
afterEach(() => { delete (window as unknown as W).Capacitor; sessionStorage.clear(); localStorage.clear(); __resetStoreAppForTests(); setHidden(false); vi.useRealTimers(); });

describe('registerThisPhone', () => {
  it('registers the token with the shell and version', async () => {
    const getInfo = app(ON);
    expect(await registerThisPhone('user-1')).toBe('registered');
    expect(getInfo).toHaveBeenCalledWith({ token: true });
    expect(rpc).toHaveBeenCalledWith(...register);
  });

  it('once a day per account; another account, or the same one after a sign-out, registers again', async () => {
    app(ON);
    await registerThisPhone('user-1', 1000);
    expect(await registerThisPhone('user-1', 2000)).toBe('already');
    expect(await registerThisPhone('user-1', 1000 + REREGISTER_AFTER_MS)).toBe('registered');
    expect(await registerThisPhone('user-2')).toBe('registered');
    await registerThisPhone(null);
    expect(await registerThisPhone('user-2')).toBe('registered');
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it('two calls at once make one registration', async () => {
    app(ON, 20);
    const [a, b] = await Promise.all([registerThisPhone('user-1'), registerThisPhone('user-1')]);
    expect([a, b].sort()).toEqual(['already', 'registered']);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('a lookup that finishes after a sign-out sends nothing', async () => {
    app(ON, 20);
    const pending = registerThisPhone('user-1');
    await registerThisPhone(null);
    expect(await pending).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('never from a hidden page', async () => {
    app(ON);
    setHidden(true);
    expect(await registerThisPhone('user-1')).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('with notifications off, unregisters the token instead', async () => {
    app({ ...ON, notificationsEnabled: false });
    expect(await registerThisPhone('user-1', 1000)).toBe('unregistered');
    expect(rpc).toHaveBeenCalledWith('unregister_push_token', { p_token: 'tok-1' });
    expect(await registerThisPhone('user-1', 2000)).toBe('already');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('does nothing in a browser, signed out, without a token, or when the app refuses', async () => {
    expect(await registerThisPhone('user-1')).toBe('skipped');
    app(ON);
    expect(await registerThisPhone(null)).toBe('skipped');
    // No token (Firebase unreachable, or the app refuses) counts as a failure: the wait starts, no server call.
    app({ version: '1.0', notificationsEnabled: true, tokenError: 'no Firebase config' });
    expect(await registerThisPhone('user-1', 0)).toBe('failed');
    expect(await registerThisPhone('user-1', 1000)).toBe('skipped');
    __resetPushRegistrationForTests();
    app(new Error('origin'));
    expect(await registerThisPhone('user-1', 0)).toBe('failed');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('with storage unavailable, the wait after a failure still holds', async () => {
    app(ON);
    const set = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    rpc.mockResolvedValueOnce({ error: { message: 'down' } });
    expect(await registerThisPhone('user-1', 0)).toBe('failed');
    expect(await registerThisPhone('user-1', 1000)).toBe('skipped');
    expect(rpc).toHaveBeenCalledTimes(1);
    set.mockRestore();
  });

  it('once storage works again, its record is used, not the stale in-memory one', async () => {
    app(ON);
    const set = vi.spyOn(window.localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    expect(await registerThisPhone('user-1', 0)).toBe('registered');
    set.mockRestore();
    expect(await registerThisPhone('user-1', 1000 + REREGISTER_AFTER_MS)).toBe('registered');
    expect(await registerThisPhone('user-1', 2000 + REREGISTER_AFTER_MS)).toBe('already');
  });

  it('a failed token lookup still starts the wait when the app was put away during it', async () => {
    app({ version: '1.0', notificationsEnabled: true, tokenError: 'offline' }, 20);
    const p = registerThisPhone('user-1', 0);
    setHidden(true);
    expect(await p).toBe('failed');
    setHidden(false);
    expect(await registerThisPhone('user-1', 1000)).toBe('skipped');
  });

  it('a failure still starts the wait when the account changed meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0); // the queued attempt reads the clock itself
    const getInfo = app({ version: '1.0', notificationsEnabled: true, tokenError: 'offline' }, 20);
    const p = registerThisPhone('user-1', 0);
    const q = registerThisPhone('user-2', 0); // queued behind the first, for the new account
    await p; await q;
    expect(getInfo).toHaveBeenCalledTimes(1); // the queued attempt waits instead of asking again
    vi.useRealTimers();
  });

  it('after a reload during a token lookup, the new page does not ask again for a minute', async () => {
    const getInfo = app(ON, 50);
    const oldPage = registerThisPhone('user-1', 0); // the lookup is running...
    await new Promise((ok) => setTimeout(ok, 5));
    __resetPushRegistrationKeepStorageForTests(); // ...when the page reloads
    expect(await registerThisPhone('user-1', 1000)).toBe('skipped');
    expect(getInfo).toHaveBeenCalledTimes(1);
    await oldPage; // a real reload ends it; here it would answer in the middle of a later test
  });

  it('a slow failure is recorded when it happened, so its wait is not already used up', async () => {
    app(ON);
    vi.useFakeTimers({ toFake: ['Date'] });
    rpc.mockImplementationOnce(async () => { vi.setSystemTime(Date.now() + 6 * 60 * 1000); return { error: { message: 'down' } }; });
    expect(await registerThisPhone('user-1', 0)).toBe('failed');
    expect(await registerThisPhone('user-1', 7 * 60 * 1000)).toBe('skipped');
    vi.useRealTimers();
  });

  it('a registration time in the future (clock moved back) does not stop the refresh', async () => {
    app(ON);
    expect(await registerThisPhone('user-1', 7 * 24 * 60 * 60 * 1000)).toBe('registered');
    expect(await registerThisPhone('user-1', 1000)).toBe('registered');
  });

  it('a failure time in the future (clock moved back) does not block registration', async () => {
    app(ON);
    rpc.mockResolvedValueOnce({ error: { message: 'down' } });
    expect(await registerThisPhone('user-1', 10 * RETRY_MAX_MS)).toBe('failed');
    expect(await registerThisPhone('user-1', 1000)).toBe('registered');
  });

  it('after failures, the wait starts at five minutes, doubles each time, and stops at six hours', async () => {
    app(ON);
    // Frozen clock: a failure is stamped with the time the attempt took, which a loaded machine makes non-zero.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    rpc.mockResolvedValue({ error: { message: 'down' } });
    expect(await registerThisPhone('user-1', 0)).toBe('failed');
    expect(await registerThisPhone('user-1', RETRY_AFTER_MS - 1)).toBe('skipped');
    expect(await registerThisPhone('user-1', RETRY_AFTER_MS)).toBe('failed');
    expect(await registerThisPhone('user-1', 3 * RETRY_AFTER_MS - 1)).toBe('skipped');
    let at = 3 * RETRY_AFTER_MS;
    for (let i = 0; i < 10; i++) { expect(await registerThisPhone('user-1', at)).toBe('failed'); at += RETRY_MAX_MS; }
    expect(await registerThisPhone('user-1', at - RETRY_MAX_MS + RETRY_MAX_MS - 1)).toBe('skipped');
    rpc.mockResolvedValue({ error: null });
    expect(await registerThisPhone('user-1', at)).toBe('registered');
    expect(rpc).toHaveBeenCalledTimes(13);
    vi.mocked(Math.random).mockRestore();
  });

  it('the random extra never takes the wait past six hours', async () => {
    app(ON);
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    rpc.mockResolvedValue({ error: { message: 'down' } });
    let at = 0;
    for (let i = 0; i < 12; i++) { await registerThisPhone('user-1', at); at += 2 * RETRY_MAX_MS; }
    expect(await registerThisPhone('user-1', at - 2 * RETRY_MAX_MS + RETRY_MAX_MS)).toBe('failed');
    vi.mocked(Math.random).mockRestore();
  });

  it('no wait passes six hours, even with the largest random part', async () => {
    app(ON);
    rpc.mockResolvedValue({ error: { message: 'down' } });
    const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    let at = 0;
    for (let i = 0; i < 12; i++) {
      expect(await registerThisPhone('user-1', at)).toBe('failed');
      at += RETRY_MAX_MS; // every wait must already be over by the six-hour mark
    }
    rnd.mockRestore();
  });

  it('at the six-hour cap, waits still differ from phone to phone', async () => {
    app(ON);
    rpc.mockResolvedValue({ error: { message: 'down' } });
    const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    let at = 0;
    for (let i = 0; i < 10; i++) { await registerThisPhone('user-1', at); at += 2 * RETRY_MAX_MS; }
    const last = at - 2 * RETRY_MAX_MS;
    expect(await registerThisPhone('user-1', last + RETRY_MAX_MS * 0.85)).toBe('failed');
    rnd.mockRestore();
  });

  it('during the wait after a failure, the app is not even asked for its token', async () => {
    const getInfo = app(ON);
    rpc.mockResolvedValueOnce({ error: { message: 'down' } });
    expect(await registerThisPhone('user-1', 0)).toBe('failed');
    const asked = getInfo.mock.calls.length;
    expect(await registerThisPhone('user-1', 1000)).toBe('skipped');
    expect(getInfo.mock.calls.length).toBe(asked);
  });

  it('notifications turned off or on in Android settings take effect at the next open, not a day later', async () => {
    const info = { ...ON };
    app(info);
    expect(await registerThisPhone('user-1', 1000)).toBe('registered');
    info.notificationsEnabled = false;
    expect(await registerThisPhone('user-1', 2000)).toBe('unregistered');
    info.notificationsEnabled = true;
    expect(await registerThisPhone('user-1', 3000)).toBe('registered');
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it('a call queued behind another does not undo a sign-out that came after it', async () => {
    app(ON, 20);
    const first = registerThisPhone('user-1');
    const queued = registerThisPhone('user-1');
    await registerThisPhone(null);
    expect(await first).toBe('skipped');
    expect(await queued).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('a reload does not send again, and keeps the five-minute wait after a failure', async () => {
    app(ON);
    expect(await registerThisPhone('user-1', 1000)).toBe('registered');
    vi.resetModules();
    const fresh = await import('@/lib/push-registration');
    expect(await fresh.registerThisPhone('user-1', 2000)).toBe('already');
    expect(rpc).toHaveBeenCalledTimes(1);
    await fresh.registerThisPhone(null);
    rpc.mockResolvedValueOnce({ error: { message: 'down' } });
    expect(await fresh.registerThisPhone('user-1', 3000)).toBe('failed');
    vi.resetModules();
    const again = await import('@/lib/push-registration');
    expect(await again.registerThisPhone('user-1', 4000)).toBe('skipped');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('a new token from Firebase is registered at once; with notifications off, the old one is removed', async () => {
    const info = { ...ON };
    app(info);
    await registerThisPhone('user-1', 1000);
    info.token = 'tok-2';
    expect(await registerThisPhone('user-1', 2000)).toBe('registered');
    expect(rpc).toHaveBeenLastCalledWith('register_push_token', { p_token: 'tok-2', p_shell: 'capacitor', p_app_version: '1.0' });
    info.token = 'tok-3';
    info.notificationsEnabled = false;
    expect(await registerThisPhone('user-1', 3000)).toBe('unregistered');
    expect(rpc).toHaveBeenLastCalledWith('unregister_push_token', { p_token: 'tok-2' });
  });

  it('a page hidden while the app answered sends nothing', async () => {
    app(ON, 20);
    const pending = registerThisPhone('user-1');
    setHidden(true);
    expect(await pending).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
  });
});

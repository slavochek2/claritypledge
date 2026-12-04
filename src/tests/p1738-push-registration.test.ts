/**
 * @file p1738-push-registration.test.ts
 * @description P1738 Solution 3: a signed-in store app registers its push token, once per account per page load,
 * and only with notifications allowed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

import { __resetStoreAppForTests } from '@/lib/store-app';
import { __resetPushRegistrationForTests, registerThisPhone } from '@/lib/push-registration';

type W = { Capacitor?: unknown };
function app(info: Record<string, unknown> | Error) {
  const getInfo = vi.fn(async () => { if (info instanceof Error) throw info; return info; });
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: { getInfo } } };
  __resetStoreAppForTests();
  return getInfo;
}

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ error: null }); __resetPushRegistrationForTests(); });
afterEach(() => { delete (window as unknown as W).Capacitor; sessionStorage.clear(); __resetStoreAppForTests(); });

describe('registerThisPhone', () => {
  it('registers the token with the shell and version', async () => {
    const getInfo = app({ version: '1.0', notificationsEnabled: true, token: 'tok-1' });
    expect(await registerThisPhone('user-1')).toBe('registered');
    expect(getInfo).toHaveBeenCalledWith({ token: true });
    expect(rpc).toHaveBeenCalledWith('register_push_token', { p_token: 'tok-1', p_shell: 'capacitor', p_app_version: '1.0' });
  });

  it('registers once per account per page load', async () => {
    app({ version: '1.0', notificationsEnabled: true, token: 'tok-1' });
    await registerThisPhone('user-1');
    expect(await registerThisPhone('user-1')).toBe('already');
    expect(await registerThisPhone('user-2')).toBe('registered');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('does nothing in a browser, signed out, without notifications, without a token, or when the app refuses', async () => {
    expect(await registerThisPhone('user-1')).toBe('skipped');
    app({ version: '1.0', notificationsEnabled: true, token: 'tok-1' });
    expect(await registerThisPhone(null)).toBe('skipped');
    app({ version: '1.0', notificationsEnabled: false, token: 'tok-1' });
    expect(await registerThisPhone('user-1')).toBe('skipped');
    app({ version: '1.0', notificationsEnabled: true, tokenError: 'no Firebase config' });
    expect(await registerThisPhone('user-1')).toBe('skipped');
    app(new Error('origin'));
    expect(await registerThisPhone('user-1')).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('a failed registration is tried again on the next call', async () => {
    app({ version: '1.0', notificationsEnabled: true, token: 'tok-1' });
    rpc.mockResolvedValueOnce({ error: { message: 'down' } });
    expect(await registerThisPhone('user-1')).toBe('failed');
    expect(await registerThisPhone('user-1')).toBe('registered');
  });
});

/**
 * @file p1738-store-app-version.test.ts
 * @description P1738 Solution 7: inside the Capacitor app the site asks the app for its version, so a
 * shell that is too old can be told to update.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { __resetStoreAppForTests, getStoreAppInfo, refreshStoreAppVersion } from '@/lib/store-app';

type W = { Capacitor?: unknown };
const setCap = (getInfo?: () => Promise<unknown>) => {
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: getInfo ? { StoreShell: { getInfo } } : {} };
};

afterEach(() => { delete (window as unknown as W).Capacitor; sessionStorage.clear(); __resetStoreAppForTests(); });

describe('refreshStoreAppVersion', () => {
  it('stores the version the app reports', async () => {
    setCap(async () => ({ shell: 'capacitor', version: '1.0.3' }));
    expect(await refreshStoreAppVersion()).toEqual({ shell: 'capacitor', version: '1.0.3' });
    expect(getStoreAppInfo()).toEqual({ shell: 'capacitor', version: '1.0.3' });
    expect(JSON.parse(sessionStorage.getItem('cp_store_app')!)).toEqual({ shell: 'capacitor', version: '1.0.3' });
  });

  it('ignores a malformed version, a failing call and a missing plugin', async () => {
    setCap(async () => ({ version: '1.0; x' }));
    expect((await refreshStoreAppVersion())?.version).toBeNull();
    __resetStoreAppForTests(); sessionStorage.clear();
    setCap(() => Promise.reject(new Error('origin')));
    expect((await refreshStoreAppVersion())?.version).toBeNull();
    __resetStoreAppForTests(); sessionStorage.clear();
    setCap();
    expect((await refreshStoreAppVersion())?.version).toBeNull();
  });

  it('does nothing outside the Capacitor app', async () => {
    expect(await refreshStoreAppVersion()).toBeNull();
  });
});


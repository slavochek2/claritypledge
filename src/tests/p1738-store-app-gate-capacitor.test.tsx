/**
 * @file p1738-store-app-gate-capacitor.test.tsx
 * @description P1738 Solution 7: in the Capacitor app the "please update" screen appears once the app
 * reports a version that is too old (the app only answers when asked).
 */
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { __resetStoreAppForTests, MIN_STORE_APP_VERSION } from '@/lib/store-app';
import { StoreAppUpdateGate } from '@/app/components/pwa/store-app-update-gate';

type W = { Capacitor?: unknown };
afterEach(() => { cleanup(); delete (window as unknown as W).Capacitor; sessionStorage.clear(); __resetStoreAppForTests(); });

function app(version: string) {
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: { getInfo: async () => ({ version }) } } };
  __resetStoreAppForTests();
}

describe('StoreAppUpdateGate in the Capacitor app', () => {
  it('shows "Update the app" once the app reports a too-old version', async () => {
    app('0.5');
    render(<StoreAppUpdateGate />, { wrapper: MemoryRouter });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
  it('stays hidden for a current version', async () => {
    app(MIN_STORE_APP_VERSION);
    const { container } = render(<StoreAppUpdateGate />, { wrapper: MemoryRouter });
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });
});

/**
 * @file p1738-store-app-update.test.tsx
 * @description P1738 Solution 7: the too-old-shell gate and the quiet-during-a-call rules.
 */
import { render, screen, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import {
  compareVersions,
  isStoreAppTooOld,
  storeListingUrl,
  MIN_STORE_APP_VERSION,
  __resetStoreAppForTests,
} from '@/lib/store-app';
import { StoreAppUpdateGate } from '@/app/components/pwa/store-app-update-gate';
import { AppUpdatePrompt, APP_UPDATE_OFFER_DELAY_MS } from '@/app/components/pwa/app-update-prompt';
import { APP_UPDATE_MESSAGE } from '@/app/components/pwa/app-update-copy';
import { setCallPresent } from '@/app/contexts/call-presence';

function setReferrer(value: string) {
  Object.defineProperty(document, 'referrer', { value, configurable: true });
}
function stageTwa(version: string) {
  setReferrer('android-app://com.claritypledge.app/');
  window.history.replaceState({}, '', `/?app_version=${version}`);
  __resetStoreAppForTests();
}

beforeEach(() => {
  sessionStorage.clear();
  setReferrer('');
  window.history.replaceState({}, '', '/');
  __resetStoreAppForTests();
  setCallPresent(false);
});
afterEach(() => {
  cleanup();
  setCallPresent(false);
});

describe('compareVersions', () => {
  it('compares numerically per part, missing parts are 0', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1.10', '1.9')).toBe(1);
    expect(compareVersions('1', '2')).toBe(-1);
    expect(compareVersions('1.2.3.4', '1.2.3')).toBe(1);
  });
});

describe('isStoreAppTooOld', () => {
  it('is false in a browser and for a null version', () => {
    expect(isStoreAppTooOld(null, '5')).toBe(false);
    expect(isStoreAppTooOld({ shell: 'twa', version: null }, '5')).toBe(false);
  });
  it('is true only below the minimum', () => {
    expect(isStoreAppTooOld({ shell: 'twa', version: '2' }, '3')).toBe(true);
    expect(isStoreAppTooOld({ shell: 'twa', version: '3.0' }, '3')).toBe(false);
    expect(isStoreAppTooOld({ shell: 'capacitor', version: '4' }, '3')).toBe(false);
  });
  // Test changed (P1928, review round 3): the minimum is raised for real now, so "current" is whatever the site asks for.
  it('uses the minimum of the build', () => {
    expect(isStoreAppTooOld({ shell: 'twa', version: '0.9' })).toBe(true);
    expect(isStoreAppTooOld({ shell: 'twa', version: MIN_STORE_APP_VERSION })).toBe(false);
  });
  it('builds the Play listing url', () => {
    expect(storeListingUrl()).toBe('https://play.google.com/store/apps/details?id=com.claritypledge.app');
  });
});

describe('StoreAppUpdateGate', () => {
  it('shows in an old TWA with the Play link', () => {
    stageTwa('0.5');
    render(<StoreAppUpdateGate />, { wrapper: MemoryRouter });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Update in Google Play' })).toHaveAttribute('href', storeListingUrl());
  });
  it('is absent in a browser and when the version is current', () => {
    const { container, rerender } = render(<StoreAppUpdateGate />, { wrapper: MemoryRouter });
    expect(container).toBeEmptyDOMElement();
    stageTwa(MIN_STORE_APP_VERSION);
    rerender(<StoreAppUpdateGate />, { wrapper: MemoryRouter });
    expect(container).toBeEmptyDOMElement();
  });
  it('hides while a call is present and returns after', () => {
    stageTwa('0.5');
    render(<StoreAppUpdateGate />, { wrapper: MemoryRouter });
    act(() => setCallPresent(true));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => setCallPresent(false));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('AppUpdatePrompt during a call', () => {
  const shellHtml = (entry: string) =>
    `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body></body></html>`;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const s = document.createElement('script');
    s.type = 'module';
    s.setAttribute('src', '/assets/index-OLD.js');
    s.setAttribute('data-p1738', '');
    document.head.appendChild(s);
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {},
        getRegistration: vi.fn().mockResolvedValue({ update: vi.fn().mockResolvedValue(undefined) }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(shellHtml('/assets/index-NEW.js'), { status: 200, headers: { 'content-type': 'text/html' } })),
    );
  });
  afterEach(() => {
    document.head.querySelectorAll('script[data-p1738]').forEach((s) => s.remove());
    toast.dismiss();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const advance = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  async function resume() {
    for (const v of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: v, writable: true, configurable: true });
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    }
    await advance(50);
    await advance(APP_UPDATE_OFFER_DELAY_MS);
  }
  const mount = () =>
    render(
      <MemoryRouter initialEntries={['/feed']}>
        <AppUpdatePrompt enabled />
        <Toaster />
      </MemoryRouter>,
    );

  it('is not shown while a call is present, and is offered after the call', async () => {
    mount();
    act(() => setCallPresent(true));
    await resume();
    expect(screen.queryByText(APP_UPDATE_MESSAGE)).not.toBeInTheDocument();
    await act(async () => setCallPresent(false));
    await advance(APP_UPDATE_OFFER_DELAY_MS + 100);
    expect(await screen.findByText(APP_UPDATE_MESSAGE)).toBeInTheDocument();
  });

  it('dismisses an open toast when a call starts', async () => {
    mount();
    await resume();
    await screen.findByText(APP_UPDATE_MESSAGE);
    await act(async () => setCallPresent(true));
    for (let i = 0; i < 6; i++) await advance(150);
    expect(screen.queryByText(APP_UPDATE_MESSAGE)).not.toBeInTheDocument();
  });
});

/**
 * @file p1901-get-the-app.test.tsx
 * @description P1901: where the install offers lead. The real provider runs; the platform, the build setting and the
 * browser's list of installed apps are staged.
 */
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));

import { PwaInstallProvider, useInstallNudgeVisible } from '@/hooks/use-pwa-install';
import { InstallNudge } from '@/app/components/pwa/install-nudge';
import { AppPage, APP_PAGE_COPY as C } from '@/app/pages/app-page';
import { storeListingUrl } from '@/lib/store-app';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS) Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120';
const nav = navigator as unknown as { getInstalledRelatedApps?: () => Promise<unknown[]> };

const device = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
const appPublic = (on: boolean) => vi.stubEnv('VITE_ANDROID_APP_PUBLIC', on ? 'true' : '');

function Strip() {
  return useInstallNudgeVisible() ? <InstallNudge /> : null;
}
const show = (ui: React.ReactNode, at = '/feed') => act(async () => {
  render(<MemoryRouter initialEntries={[at]}><PwaInstallProvider>{ui}</PwaInstallProvider></MemoryRouter>);
});
async function browserOffersInstall(outcome: 'accepted' | 'dismissed' = 'dismissed') {
  const e = Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn().mockResolvedValue(undefined), userChoice: Promise.resolve({ outcome }) });
  await act(async () => { window.dispatchEvent(e); });
  return e;
}

beforeEach(() => {
  track.mockClear();
  localStorage.clear();
  localStorage.setItem('pwa_visit_count', '1');
  localStorage.setItem('pwa_last_activity_at', String(Date.now() - 24 * 60 * 60 * 1000));
  window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
});
afterEach(() => { vi.unstubAllEnvs(); delete nav.getInstalledRelatedApps; localStorage.clear(); });

const strip = () => screen.queryByTestId('install-nudge');

describe('P1901 phone strip', () => {
  it('Android, app public: "Get the app" opens Google Play', async () => {
    device(ANDROID); appPublic(true);
    await show(<Strip />);
    const link = screen.getByRole('link', { name: 'Get the app' });
    expect(link).toHaveAttribute('href', storeListingUrl());
    fireEvent.click(link);
    expect(track).toHaveBeenCalledWith('pwa_install_prompted', { source: 'return_nudge', via: 'google_play' });
  });

  it('Android, app public, still dismissible', async () => {
    device(ANDROID); appPublic(true);
    await show(<Strip />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(strip()).toBeNull();
  });

  it.each([[ANDROID, false], [IPHONE, true], [IPHONE, false]])('%s, public=%s: the old strip, no Play link', async (ua, on) => {
    device(ua); appPublic(on);
    await show(<Strip />);
    expect(screen.getByRole('button', { name: /home screen/i })).toBeInTheDocument();
    expect(document.querySelector('a[href*="play.google.com"]')).toBeNull();
  });

  it('hidden until the browser has answered; another app does not count', async () => {
    device(ANDROID); appPublic(true);
    let answer: (apps: unknown[]) => void = () => {};
    nav.getInstalledRelatedApps = () => new Promise((r) => { answer = r; });
    await show(<Strip />);
    expect(strip()).toBeNull();
    await act(async () => { answer([{ platform: 'play', id: 'com.other.app' }]); });
    expect(strip()).toBeInTheDocument();
  });

  it('installed from Google Play, then back to the open tab: the strip goes', async () => {
    device(ANDROID); appPublic(true);
    let apps: unknown[] = [];
    nav.getInstalledRelatedApps = async () => apps;
    await show(<Strip />);
    expect(strip()).toBeInTheDocument();
    apps = [{ platform: 'play', id: 'com.claritypledge.app' }];
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(strip()).toBeNull();
  });

  it('an iPad that presents as a Mac keeps the old strip', async () => {
    device('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.0 Safari/605.1.15'); appPublic(true);
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    await show(<Strip />);
    expect(screen.getByRole('button', { name: /home screen/i })).toBeInTheDocument();
    Reflect.deleteProperty(navigator, 'maxTouchPoints');
  });

  it('not on /app itself', async () => {
    device(ANDROID); appPublic(true);
    await show(<Strip />, '/app');
    expect(strip()).toBeNull();
  });

  it('our app installed: no strip', async () => {
    device(ANDROID); appPublic(true);
    nav.getInstalledRelatedApps = async () => [{ platform: 'play', id: 'com.claritypledge.app' }];
    await show(<Strip />);
    expect(strip()).toBeNull();
  });
});

describe('P1901 /app Computer card', () => {
  const install = () => screen.queryByRole('button', { name: new RegExp(C.computerInstall) });
  const open = () => screen.queryByRole('link', { name: new RegExp(C.computerAction) });

  it('no offer from the browser: opens the site', async () => {
    device(DESKTOP);
    await show(<AppPage />);
    expect(install()).toBeNull();
    expect(open()).toHaveAttribute('href', '/');
  });

  it('browser offers an install: starts it, then goes back to opening the site', async () => {
    device(DESKTOP);
    await show(<AppPage />);
    const e = await browserOffersInstall();
    expect(open()).toBeNull();
    await act(async () => { fireEvent.click(install()!); });
    expect(e.prompt).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('pwa_install_prompted', { source: 'app_page', via: 'browser' });
    expect(install()).toBeNull();
    expect(open()).toBeInTheDocument();
  });

  it('the card stays put until the browser prompt is answered, and a second press does nothing', async () => {
    device(DESKTOP);
    await show(<AppPage />);
    let answer: (v: { outcome: string }) => void = () => {};
    const e = Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn().mockResolvedValue(undefined), userChoice: new Promise((r) => { answer = r; }) });
    await act(async () => { window.dispatchEvent(e); });
    await act(async () => { fireEvent.click(install()!); });
    expect(install()).toBeInTheDocument();
    await act(async () => { fireEvent.click(install()!); });
    expect(e.prompt).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ outcome: 'dismissed' }); });
    expect(open()).toBeInTheDocument();
  });

  it('a phone whose browser offers an install keeps "Use it in your browser"', async () => {
    device(ANDROID);
    await show(<AppPage />);
    await browserOffersInstall();
    expect(install()).toBeNull();
    expect(open()).toBeInTheDocument();
  });
});

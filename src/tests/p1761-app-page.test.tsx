/**
 * @file p1761-app-page.test.tsx
 * @description P1761: /app shows every option to everyone; only the Android card depends on the build setting.
 */
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));
vi.mock('@/app/components/pwa/ios-install-drawer', () => ({
  IosInstallDrawer: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    (open ? <button type="button" data-testid="ios-steps" onClick={onClose} /> : null),
}));

import { PwaInstallProvider } from '@/hooks/use-pwa-install';
import { AppPage, APP_PAGE_COPY as C } from '@/app/pages/app-page';
import { storeListingUrl } from '@/lib/store-app';

const show = () => render(<MemoryRouter><PwaInstallProvider><AppPage /></PwaInstallProvider></MemoryRouter>);
const setting = (v: string) => vi.stubEnv('VITE_ANDROID_APP_PUBLIC', v);
afterEach(() => { vi.unstubAllEnvs(); track.mockClear(); });

describe('P1761 /app', () => {
  it('setting on: the Android card links to the store page, tracked on tap', () => {
    setting('true');
    const { container } = show();
    const link = screen.getByRole('link', { name: new RegExp(C.androidAction) });
    expect(screen.queryByTestId('app-coming-soon')).toBeNull();
    expect(link.getAttribute('href')).toBe(storeListingUrl());
    expect(link.getAttribute('href')).toContain('id=com.claritypledge.app');
    expect(container.querySelectorAll('a[href*="play.google.com"]')).toHaveLength(1);
    fireEvent.click(link);
    expect(track).toHaveBeenCalledWith('pwa_install_prompted', { source: 'app_page', via: 'google_play' });
  });

  it.each(['', 'false', 'TRUE'])('setting %j: coming-soon card, not tappable, no Play link', (v) => {
    setting(v);
    const { container } = show();
    const card = screen.getByTestId('app-coming-soon');
    expect(card.textContent).toBe(C.androidName + C.comingSoon);
    expect(card.closest('a, button')).toBeNull();
    expect(container.querySelectorAll('[href*="play.google.com"]')).toHaveLength(0);
  });

  it.each(['true', ''])('setting %j: iPhone and browser options are always shown', (v) => {
    setting(v);
    show();
    expect(screen.getByRole('link', { name: new RegExp(C.computerAction) }).getAttribute('href')).toBe('/');
    expect(screen.queryByTestId('ios-steps')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(C.iosAction) }));
    fireEvent.click(screen.getByTestId('ios-steps'));
    expect(screen.queryByTestId('ios-steps')).toBeNull();
    expect(track).toHaveBeenCalledWith('pwa_ios_instructions_shown', { source: 'app_page' });
  });

  it.each(['true', ''])('setting %j: Android, iPhone, computer sit in one group, each with an icon', (v) => {
    setting(v);
    show();
    const names = [C.androidName, C.iosName, C.computerName].map((n) => screen.getByText(n));
    const cards = names.map((n) => n.closest('a, button, [data-testid="app-coming-soon"]')!);
    expect([...cards[0]!.parentElement!.children]).toEqual(cards);
    cards.forEach((c) => expect(c.querySelectorAll('svg')).toHaveLength(1));
    expect(document.body.textContent).not.toMatch(/trademark/i);
  });
});

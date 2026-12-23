/**
 * @file p1903-public-menu-get-app.test.tsx
 * @description P1903: the public menu (logged out, or a member reading the website) offers "Get the app".
 */
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));
const auth = vi.hoisted(() => ({ showUserMenu: false, showPublicCTAs: true }));
vi.mock('@/hooks/use-nav-auth-state', () => ({ useNavAuthState: () => auth }));

import { PwaInstallProvider } from '@/hooks/use-pwa-install';
import { NavigationMenuItems } from '@/app/components/layout/navigation-menu-items';
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu';

const standalone = (on: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: on && q.includes('standalone'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};
const show = (ui: React.ReactNode) => act(async () => {
  render(<MemoryRouter initialEntries={['/feed']}><PwaInstallProvider>{ui}</PwaInstallProvider></MemoryRouter>);
});
const rows = () => screen.queryAllByText('Get the app');

const VARIANTS = ['mobile', 'dropdown'] as const;
const menu = (variant: (typeof VARIANTS)[number], omitAccountGroup = false) => {
  const items = <NavigationMenuItems onSignOut={vi.fn()} variant={variant} omitAccountGroup={omitAccountGroup} />;
  return variant === 'mobile' ? items : <DropdownMenu open><DropdownMenuContent>{items}</DropdownMenuContent></DropdownMenu>;
};

beforeEach(() => { track.mockClear(); auth.showUserMenu = false; auth.showPublicCTAs = true; standalone(false); localStorage.clear(); });

describe.each(VARIANTS)('P1903 public menu, %s', (variant) => {
  it('logged out: one row, to /app', async () => {
    await show(menu(variant));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].closest('a')).toHaveAttribute('href', '/app');
  });

  it('member on the public website: exactly once', async () => {
    Object.assign(auth, { showUserMenu: true, showPublicCTAs: false });
    await show(menu(variant, true));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].closest('a')).toHaveAttribute('href', '/app');
  });

  it('signed-in account menu: still exactly once', async () => {
    Object.assign(auth, { showUserMenu: true, showPublicCTAs: false });
    await show(menu(variant));
    expect(rows()).toHaveLength(1);
  });

  it('home-screen web app: no row', async () => {
    standalone(true);
    await show(menu(variant));
    expect(rows()).toHaveLength(0);
  });

  it.each([false, true])('home-screen web app leaves no divider behind (member=%s)', async (member) => {
    if (member) Object.assign(auth, { showUserMenu: true, showPublicCTAs: false });
    standalone(true);
    await show(menu(variant, member));
    // Only the signed-out account actions keep their own divider.
    expect(document.querySelectorAll(variant === 'mobile' ? '.border-t' : '[role="separator"]')).toHaveLength(member ? 0 : 1);
  });

  it('reports which menu was used', async () => {
    await show(menu(variant));
    fireEvent.click(rows()[0]);
    expect(track).toHaveBeenCalledWith('pwa_install_prompted', { source: 'public_menu', via: 'app_page' });
  });
});

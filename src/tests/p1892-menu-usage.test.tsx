/**
 * @file p1892-menu-usage.test.tsx
 * @description P1892 (founder, 2026-12-24): Usage is its own row in the signed-in menu, on the desktop and on a phone, with how
 * much is used and when it renews.
 */
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fetchMyPlan: vi.fn(), signedIn: true }));
vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: null, isLoading: false }) }));
vi.mock('@/hooks/use-nav-auth-state', () => ({ useNavAuthState: () => ({ showUserMenu: h.signedIn, showPublicCTAs: !h.signedIn, user: null }) }));
vi.mock('@/app/components/layout/app-shell/help-entry', () => ({ useHelpVisible: () => false }));
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => h.fetchMyPlan() }));

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NavigationMenuItems } from '@/app/components/layout/navigation-menu-items';

const PLAN = { plan: 'free', mirror_used: 5, mirror_limit: 50, mirror_unlimited: false, meeting_minutes_used: 290, meeting_minutes_limit: 300, meeting_unlimited: false, renews_at: '2027-01-01T00:00:00Z' };

async function open(variant: 'dropdown' | 'sheet', shellMenu = true) {
  const items = <NavigationMenuItems variant={variant} shellMenu={shellMenu} flat onSignOut={() => undefined} />;
  await act(async () => {
    render(
      <MemoryRouter>
        {variant === 'sheet' ? items : <DropdownMenu open><DropdownMenuTrigger>me</DropdownMenuTrigger><DropdownMenuContent>{items}</DropdownMenuContent></DropdownMenu>}
      </MemoryRouter>,
    );
  });
}

beforeEach(() => { h.signedIn = true; h.fetchMyPlan.mockReset().mockResolvedValue(PLAN); });

describe.each(['dropdown', 'sheet'] as const)('the %s menu', (variant) => {
  it('has Usage above Settings, with the share used and the renewal day, read once', async () => {
    await open(variant);
    const row = screen.getByTestId('menu-usage');
    expect(row.getAttribute('href')).toBe('/settings/usage');
    expect(row.textContent).toBe('Usage 96% · renews Jan 1');
    const settings = screen.getByText('Settings');
    expect(row.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(h.fetchMyPlan).toHaveBeenCalledTimes(1);
  });

  it('keeps the row, without numbers, when the plan cannot be read', async () => {
    h.fetchMyPlan.mockRejectedValue(new Error('down'));
    await open(variant);
    expect(screen.getByTestId('menu-usage').textContent).toBe('Usage');
  });
});

it('the public website\'s menu has no Usage row and reads no plan', async () => {
  await open('sheet', false);
  expect(screen.queryByTestId('menu-usage')).toBeNull();
  expect(h.fetchMyPlan).not.toHaveBeenCalled();
});

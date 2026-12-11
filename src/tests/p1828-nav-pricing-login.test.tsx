/**
 * @file p1828-nav-pricing-login.test.tsx
 * @description P1828 — Pricing under Product in the public menu, and a visible Log in in the
 * phone header for logged-out visitors (no duplicate inside the opened menu).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SimpleNavigation } from '@/app/components/layout/simple-navigation';
import { NavigationMenuItems } from '@/app/components/layout/navigation-menu-items';
import { PUBLIC_NAV_GROUPS } from '@/app/components/layout/nav-links';

const authState = vi.hoisted(() => ({
  current: {
    showUserMenu: false,
    showPublicCTAs: true,
    user: null as null | { name: string; avatarColor: string; avatarUrl?: string },
    hasPledged: false,
    slug: null as string | null,
    signOut: vi.fn(),
    isLoading: false,
    sessionChecked: true,
    hasSession: false,
    isProfilePending: false,
  },
}));

vi.mock('@/hooks/use-nav-auth-state', () => ({ useNavAuthState: () => authState.current }));
vi.mock('@/auth', () => ({
  useAuth: () => ({ session: null, user: null, isLoading: false, sessionChecked: true, signOut: vi.fn() }),
}));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

function signedOut() {
  authState.current = { ...authState.current, showUserMenu: false, showPublicCTAs: true, user: null, hasSession: false, isProfilePending: false, isLoading: false };
}
function signedIn() {
  authState.current = {
    ...authState.current,
    showUserMenu: true,
    showPublicCTAs: false,
    user: { name: 'Test Person', avatarColor: 'blue' },
    slug: 'test-person',
    hasSession: true,
  };
}

const renderNav = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <SimpleNavigation />
    </MemoryRouter>
  );

beforeEach(() => signedOut());

describe('P1828 — Pricing in the menu', () => {
  it('is the last item of the Product group', () => {
    const product = PUBLIC_NAV_GROUPS.find((g) => g.label === 'Product')!;
    const last = product.items[product.items.length - 1];
    expect(last.to).toBe('/pricing');
    expect(last.label).toBe('Pricing');
  });

  it.each([
    ['signed out', signedOut],
    ['signed in', signedIn],
  ])('mobile menu links Pricing to /pricing, %s', (_name, setup) => {
    setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <NavigationMenuItems variant="mobile" onSignOut={vi.fn()} />
      </MemoryRouter>
    );
    const product = screen.getByRole('group', { name: 'Product' });
    expect(within(product).getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/pricing');
  });
});

describe('P1828 — Log in in the phone header', () => {
  it('shows a Log in link in the header, signed out, pointing at /login', () => {
    renderNav();
    const link = screen.getByTestId('mobile-header-login');
    expect(link).toHaveTextContent('Log in');
    expect(link).toHaveAttribute('href', '/login');
    expect(link.className).toContain('min-h-10');
  });

  it('shows none while the profile is still loading (no flash of Log in)', () => {
    authState.current = { ...authState.current, hasSession: true, isProfilePending: true };
    renderNav();
    expect(screen.queryByTestId('mobile-header-login')).toBeNull();
  });

  it('shows none while a session is still loading its profile without a cached hint', () => {
    authState.current = { ...authState.current, hasSession: true, isLoading: true, isProfilePending: false };
    renderNav();
    expect(screen.queryByTestId('mobile-header-login')).toBeNull();
  });

  it('shows none on compact pages', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <SimpleNavigation compact />
      </MemoryRouter>
    );
    expect(screen.queryByTestId('mobile-header-login')).toBeNull();
  });

  it('shows none signed in', () => {
    signedIn();
    renderNav();
    expect(screen.queryByTestId('mobile-header-login')).toBeNull();
  });

  it('the opened mobile menu has no second Log in, but keeps Create Account and the pledge', async () => {
    renderNav();
    await userEvent.click(screen.getByRole('button', { name: /open menu/i }));
    const panel = screen.getByRole('navigation').querySelector('#mobile-navigation-menu') as HTMLElement;
    expect(within(panel).queryByText(/^log in$/i)).toBeNull();
    expect(within(panel).getByText('Create Account')).toBeInTheDocument();
    expect(within(panel).getByText('Take the Pledge')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Pricing' })).toBeInTheDocument();
  });
});

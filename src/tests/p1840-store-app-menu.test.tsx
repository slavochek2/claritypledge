// P1840: the menus carry no Pricing link inside the Android store app (P1738 D7, D20); browsers keep it (P1828).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NavigationMenuItems } from '@/app/components/layout/navigation-menu-items';
import { PRICING_PATHS } from '@/app/components/layout/nav-links';

const store = vi.hoisted(() => ({ inApp: false }));
const auth = vi.hoisted(() => ({ signedIn: false }));
vi.mock('@/lib/store-app', async (orig) => ({ ...(await orig<typeof import('@/lib/store-app')>()), isStoreApp: () => store.inApp }));
vi.mock('@/hooks/use-nav-auth-state', () => ({
  useNavAuthState: () => ({
    showUserMenu: auth.signedIn, showPublicCTAs: !auth.signedIn, user: auth.signedIn ? { name: 'Test Person', avatarColor: 'blue' } : null,
    hasPledged: false, slug: auth.signedIn ? 'test-person' : null, signOut: vi.fn(), isLoading: false, sessionChecked: true,
    hasSession: auth.signedIn, isProfilePending: false,
  }),
}));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null, user: null, isLoading: false, sessionChecked: true, signOut: vi.fn() }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

function menuLinks(variant: 'mobile' | 'sheet' | 'dropdown', flat: boolean): string[] {
  const items = <NavigationMenuItems onSignOut={vi.fn()} variant={variant} flat={flat} />;
  render(
    <MemoryRouter>
      {variant === 'dropdown'
        ? <DropdownMenu open><DropdownMenuTrigger>Menu</DropdownMenuTrigger><DropdownMenuContent>{items}</DropdownMenuContent></DropdownMenu>
        : items}
    </MemoryRouter>,
  );
  return [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
}

afterEach(() => { store.inApp = false; auth.signedIn = false; });

describe.each([
  ['mobile', false], ['sheet', true], ['dropdown', false], ['dropdown', true],
] as const)('%s menu, flat %s', (variant, flat) => {
  it.each([false, true])('store app, signed in %s: no payment page, the rest stays', (signedIn) => {
    store.inApp = true;
    auth.signedIn = signedIn;
    const links = menuLinks(variant, flat);
    expect(links).toContain('/groups');
    expect(links.filter((l) => PRICING_PATHS.includes(l))).toEqual([]);
  });
  it('browser: Pricing is there', () => {
    expect(menuLinks(variant, flat)).toContain('/pricing');
  });
});

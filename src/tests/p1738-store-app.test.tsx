/**
 * @file p1738-store-app.test.tsx
 * @description P1738: the store-app check is true only inside the Android store app (TWA or Capacitor),
 * and inside it there is no install offer and no Stripe purchase or donation (D7). Browsers are unchanged.
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@sentry/react', () => ({ captureMessage: vi.fn() }));
vi.mock('@/hooks/use-nav-auth-state', () => ({
  useNavAuthState: () => ({ showUserMenu: true, slug: 'test-user' }),
}));
vi.mock('@/app/contexts/live-session-context', () => ({ useLiveSession: () => ({ isLive: false }) }));
vi.mock('@/app/hooks/useUnreadLetterCount', () => ({ useUnreadLetterCount: () => ({ count: 0 }) }));
vi.mock('@/app/hooks/useUnreadSharedCount', () => ({ useUnreadSharedCount: () => ({ count: 0 }) }));
vi.mock('@/app/hooks/useOpenLiveInvite', () => ({ useOpenLiveInvite: () => ({ invite: null }) }));
vi.mock('@/app/hooks/usePendingPartnerInvitationCount', () => ({
  usePendingPartnerInvitationCount: () => ({ count: 0 }),
}));
vi.mock('@/app/components/layout/app-shell/shell-nav', async () => ({
  ...(await vi.importActual<object>('@/app/components/layout/app-shell/shell-nav')),
  useShellTodaysEvent: () => null,
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ user: null, session: null, isLoading: false, signOut: vi.fn(), refreshProfile: vi.fn() }),
}));

import { detectStoreApp, getStoreAppInfo, isStoreApp, __resetStoreAppForTests } from '@/lib/store-app';
import { OffersSection, ChampionsCloseCta } from '@/app/components/landing/offers-section';
import { MeSheet } from '@/app/components/layout/app-shell/me-sheet';
import { NavigationMenuItems } from '@/app/components/layout/navigation-menu-items';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { DonatePage } from '@/app/pages/donate-page';
import { PricingPage } from '@/app/pages/pricing-page';
import { OffersPage } from '@/app/pages/offers-page';
import { STORE_APP_PLAN_LINE } from '../../supabase/functions/_shared/store-app-plan-line';
import { BottomNav } from '@/app/components/layout/bottom-nav';
import { PwaInstallProvider } from '@/hooks/use-pwa-install';

const DAY = 24 * 60 * 60 * 1000;

function setReferrer(value: string) {
  Object.defineProperty(document, 'referrer', { value, configurable: true });
}
function setCapacitor(native: boolean | null) {
  if (native === null) delete (window as unknown as Record<string, unknown>).Capacitor;
  else (window as unknown as Record<string, unknown>).Capacitor = { isNativePlatform: () => native };
}
function stageTwa() {
  setReferrer('android-app://com.claritypledge.app/');
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  setReferrer('');
  setCapacitor(null);
  window.history.replaceState({}, '', '/');
  __resetStoreAppForTests();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setCapacitor(null);
  setReferrer('');
  sessionStorage.clear();
  __resetStoreAppForTests();
});

describe('P1738 detectStoreApp', () => {
  it('no referrer: null', () => {
    expect(detectStoreApp()).toBeNull();
    expect(isStoreApp()).toBe(false);
  });

  it('exact package referrer: twa', () => {
    stageTwa();
    expect(detectStoreApp()).toEqual({ shell: 'twa', version: null });
  });

  it('package referrer without a trailing path: twa', () => {
    setReferrer('android-app://com.claritypledge.app');
    expect(detectStoreApp()?.shell).toBe('twa');
  });

  it('a different package that extends ours with a dot suffix: null', () => {
    setReferrer('android-app://com.claritypledge.app.proof.twa');
    expect(detectStoreApp()).toBeNull();
  });

  it('a different package that extends ours without a dot: null', () => {
    setReferrer('android-app://com.claritypledge.appx');
    expect(detectStoreApp()).toBeNull();
  });

  it('Capacitor native: capacitor', () => {
    setCapacitor(true);
    expect(detectStoreApp()).toEqual({ shell: 'capacitor', version: null });
  });

  it('Capacitor present but not native: null', () => {
    setCapacitor(false);
    expect(detectStoreApp()).toBeNull();
  });

  it('a persisted value is returned after the referrer is gone', () => {
    stageTwa();
    expect(detectStoreApp()).not.toBeNull();
    setReferrer('');
    expect(detectStoreApp()).toEqual({ shell: 'twa', version: null });
  });

  it('an invalid persisted value is ignored', () => {
    sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'ios', version: null }));
    expect(detectStoreApp()).toBeNull();
    sessionStorage.setItem('cp_store_app', 'not json');
    expect(detectStoreApp()).toBeNull();
  });

  it('a persisted value with a malformed version is rejected', () => {
    sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'twa', version: '1.0; x' }));
    expect(detectStoreApp()).toBeNull();
  });

  it('a persisted value with a valid version is accepted', () => {
    sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'twa', version: '1.0.2' }));
    expect(detectStoreApp()).toEqual({ shell: 'twa', version: '1.0.2' });
  });

  it('storage that throws does not throw, and detection still works', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    stageTwa();
    expect(() => detectStoreApp()).not.toThrow();
    expect(detectStoreApp()?.shell).toBe('twa');
  });

  it('a valid app_version is kept', () => {
    stageTwa();
    window.history.replaceState({}, '', '/?app_version=1.2.3');
    expect(detectStoreApp()).toEqual({ shell: 'twa', version: '1.2.3' });
  });

  it('an invalid app_version is dropped', () => {
    stageTwa();
    window.history.replaceState({}, '', '/?app_version=1.2.3-<script>');
    expect(detectStoreApp()).toEqual({ shell: 'twa', version: null });
  });

  it('getStoreAppInfo memoizes for the page load', () => {
    stageTwa();
    expect(getStoreAppInfo()).not.toBeNull();
    sessionStorage.clear();
    setReferrer('');
    expect(getStoreAppInfo()).not.toBeNull();
  });
});

describe('P1738 offers section', () => {
  const renderOffers = () => render(<MemoryRouter><OffersSection /></MemoryRouter>);

  it('browser: both Stripe buttons are present', () => {
    renderOffers();
    expect(screen.getByText('Start at €295/month')).toBeInTheDocument();
    expect(screen.getByText('Buy for €1,450')).toBeInTheDocument();
  });

  it('store app: neither Stripe button is rendered, the cards remain', () => {
    stageTwa();
    renderOffers();
    expect(screen.queryByText('Start at €295/month')).toBeNull();
    expect(screen.queryByText('Buy for €1,450')).toBeNull();
    expect(screen.getByText('Clarity Champions Program')).toBeInTheDocument();
    expect(screen.getByText('Partnership Clarity Package')).toBeInTheDocument();
  });
});

describe('P1738 closing CTA', () => {
  const renderClose = () => render(<MemoryRouter><ChampionsCloseCta /></MemoryRouter>);

  it('browser: the Stripe link is present', () => {
    renderClose();
    expect(screen.getByRole('link', { name: /start at €295\/month/i })).toBeInTheDocument();
  });

  it('store app: no Stripe link', () => {
    stageTwa();
    renderClose();
    expect(screen.queryByRole('link', { name: /start at €295\/month/i })).toBeNull();
    expect(document.querySelector('a[href*="stripe.com"]')).toBeNull();
  });
});

describe('P1738 donate page', () => {
  const replace = vi.fn();
  const renderDonate = () =>
    render(
      <MemoryRouter initialEntries={['/donate']}>
        <Routes>
          <Route path="/donate" element={<DonatePage />} />
          <Route path="/" element={<div>home</div>} />
        </Routes>
      </MemoryRouter>,
    );

  beforeEach(() => {
    replace.mockReset();
    vi.stubGlobal('location', { replace, search: '' });
    vi.stubEnv('VITE_STRIPE_DONATE_URL', 'https://buy.stripe.com/base');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('browser: goes to Stripe', () => {
    renderDonate();
    expect(replace).toHaveBeenCalledExactlyOnceWith('https://buy.stripe.com/base');
  });

  it('store app: never goes to Stripe, lands on the home route', () => {
    stageTwa();
    renderDonate();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText('home')).toBeInTheDocument();
  });
});

describe('P1738 pricing page (D15)', () => {
  // The file-level afterEach's vi.unstubAllGlobals() also removes the shared setup's IntersectionObserver
  // stub after the first test, and the page's scroll-in animations need one to mount, so this block adds
  // its own (removed again by that same afterEach).
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return []; }
    });
  });

  const renderPricing = () =>
    render(
      <MemoryRouter initialEntries={['/pricing']}>
        <Routes>
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/" element={<div>home</div>} />
        </Routes>
      </MemoryRouter>,
    );

  it('browser: the pricing page renders', () => {
    renderPricing();
    expect(screen.queryByText('home')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: "Keep your high-stakes meetings from getting stuck" })).toBeInTheDocument();
  });

  it('store app: the pricing page says only where plans are managed (P1899, was: goes home)', () => {
    stageTwa();
    const { container } = renderPricing();
    expect(screen.queryByText('home')).toBeNull();
    expect(container.textContent).toBe(`Pricing${STORE_APP_PLAN_LINE}`);
    expect(container.querySelectorAll('a, button')).toHaveLength(0);
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '').not.toMatch(/\$|\d/);
    expect(screen.queryByRole('heading', { level: 1, name: "Keep your high-stakes meetings from getting stuck" })).toBeNull();
  });

  // The older offer page is still mounted at its dev-only /tree route; it keeps its own store-app guard.
  const renderOffers = () =>
    render(
      <MemoryRouter initialEntries={['/tree/pricing-champions-program']}>
        <Routes>
          <Route path="/tree/pricing-champions-program" element={<OffersPage />} />
          <Route path="/" element={<div>home</div>} />
        </Routes>
      </MemoryRouter>,
    );

  it('browser: the older offer page renders', () => {
    renderOffers();
    expect(screen.queryByText('home')).toBeNull();
    expect(screen.getByRole('heading', { name: /join the clarity champions program/i })).toBeInTheDocument();
  });

  it('store app: the older offer page goes to the home route', () => {
    stageTwa();
    renderOffers();
    expect(screen.getByText('home')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /join the clarity champions program/i })).toBeNull();
  });
});

describe('P1738 install offer', () => {
  const renderBar = () =>
    render(
      <MemoryRouter initialEntries={['/feed']}>
        <PwaInstallProvider>
          <BottomNav />
        </PwaInstallProvider>
      </MemoryRouter>,
    );
  const stageMobile = () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile',
      configurable: true,
    });
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    localStorage.setItem('pwa_visit_count', '1');
    localStorage.setItem('pwa_last_activity_at', String(Date.now() - DAY));
  };

  it('browser on a return visit: the nudge shows', () => {
    stageMobile();
    renderBar();
    expect(screen.getByTestId('install-nudge')).toBeInTheDocument();
  });

  it('store app on a return visit: no nudge', () => {
    stageMobile();
    stageTwa();
    renderBar();
    expect(screen.queryByTestId('install-nudge')).toBeNull();
  });

  it('Capacitor with display-mode standalone false: no nudge', () => {
    stageMobile(); // matchMedia reports standalone false
    setCapacitor(true);
    renderBar();
    expect(screen.queryByTestId('install-nudge')).toBeNull();
  });

  const row = () => screen.queryByText('Get the app');
  const renderSheet = () =>
    render(
      <MemoryRouter>
        <PwaInstallProvider>
          <MeSheet open onOpenChange={vi.fn()} />
        </PwaInstallProvider>
      </MemoryRouter>,
    );
  const renderDropdown = () =>
    render(
      <MemoryRouter>
        <PwaInstallProvider>
          <DropdownMenu open>
            <DropdownMenuTrigger>menu</DropdownMenuTrigger>
            <DropdownMenuContent>
              <NavigationMenuItems onSignOut={vi.fn()} />
            </DropdownMenuContent>
          </DropdownMenu>
        </PwaInstallProvider>
      </MemoryRouter>,
    );
  const renderMobileMenu = () =>
    render(
      <MemoryRouter>
        <PwaInstallProvider>
          <NavigationMenuItems variant="mobile" onSignOut={vi.fn()} />
        </PwaInstallProvider>
      </MemoryRouter>,
    );

  it.each([
    ['Me sheet', renderSheet],
    ['account dropdown', renderDropdown],
    ['mobile menu', renderMobileMenu],
  ])('%s: the install row shows in a browser and is hidden in the store app', (_n, renderIt) => {
    stageMobile();
    const first = renderIt();
    expect(row()).toBeInTheDocument();
    first.unmount();
    stageTwa();
    __resetStoreAppForTests();
    renderIt();
    expect(row()).toBeNull();
  });
});

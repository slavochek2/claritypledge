/**
 * @file p1593-install-placement.test.tsx
 * @description P1593: visibility rules for the avatar-menu item ("Install as app") and the
 * return-visit nudge in the mobile bottom bar. The real provider runs; only the platform
 * (user agent, standalone, beforeinstallprompt, localStorage) and the today's-event hook are staged.
 */
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockTodays = vi.fn();
vi.mock('@/app/components/layout/app-shell/shell-nav', async () => ({
  ...(await vi.importActual<object>('@/app/components/layout/app-shell/shell-nav')),
  useShellTodaysEvent: () => mockTodays(),
}));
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
const track = vi.fn();
vi.mock('@/auth', () => ({
  useAuth: () => ({ user: null, session: null, isLoading: false, signOut: vi.fn(), refreshProfile: vi.fn() }),
}));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: (...a: unknown[]) => track(...a) } }));

import { BottomNav } from '@/app/components/layout/bottom-nav';
import { MeSheet } from '@/app/components/layout/app-shell/me-sheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NavigationMenuItems } from '@/app/components/layout/navigation-menu-items';
import { PwaInstallProvider, recordActivity } from '@/hooks/use-pwa-install';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS) Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120';
const DAY = 24 * 60 * 60 * 1000;

function stage({ ua, standalone = false }: { ua: string; standalone?: boolean }) {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: standalone && q.includes('standalone'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function nativePrompt() {
  const e = new Event('beforeinstallprompt') as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  e.prompt = vi.fn().mockResolvedValue(undefined);
  e.userChoice = Promise.resolve({ outcome: 'dismissed' });
  act(() => { window.dispatchEvent(e); });
  return e;
}

/** Two visits on this device: the earlier one was a day ago. */
function seedReturnVisit() {
  localStorage.setItem('pwa_visit_count', '1');
  localStorage.setItem('pwa_last_activity_at', String(Date.now() - DAY));
}

function renderBar() {
  return render(
    <MemoryRouter initialEntries={['/feed']}>
      <PwaInstallProvider>
        <BottomNav />
      </PwaInstallProvider>
    </MemoryRouter>,
  );
}

/** openInstall resolves a microtask later (it awaits the native prompt first), so clicks run inside async act. */
const click = (el: Element) => act(async () => { fireEvent.click(el); });

const nudge = () => screen.queryByTestId('install-nudge');

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockTodays.mockReturnValue(null);
});
afterEach(() => localStorage.clear());

describe('P1593 return-visit nudge', () => {
  it('first visit: no nudge', () => {
    stage({ ua: ANDROID });
    renderBar();
    nativePrompt();
    expect(nudge()).toBeNull();
  });

  it('2nd visit, Android with a captured prompt: shows, and tapping prompts natively', async () => {
    stage({ ua: ANDROID });
    seedReturnVisit();
    renderBar();
    const e = nativePrompt();
    expect(nudge()).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /add clarity pledge to your home screen/i })); });
    expect(e.prompt).toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith('pwa_install_prompted', { source: 'return_nudge' });
  });

  it('2nd visit, iPhone: shows without a prompt, and tapping opens the iOS drawer', async () => {
    stage({ ua: IPHONE });
    seedReturnVisit();
    renderBar();
    expect(nudge()).toBeInTheDocument();
    await click(screen.getByRole('button', { name: /add clarity pledge to your home screen/i }));
    expect(await screen.findByText(/Add ClarityPledge to your Home Screen/)).toBeInTheDocument(); // P1587: the steps load after the app opens
  });

  it('installed (standalone): no nudge', () => {
    stage({ ua: IPHONE, standalone: true });
    seedReturnVisit();
    renderBar();
    expect(nudge()).toBeNull();
  });

  it('2nd visit, Android without a captured prompt: shows, tapping opens the generic instructions', async () => {
    stage({ ua: ANDROID });
    seedReturnVisit();
    renderBar();
    expect(nudge()).toBeInTheDocument();
    await click(screen.getByRole('button', { name: /add clarity pledge to your home screen/i }));
    expect(await screen.findByText(/Open your browser menu/)).toBeInTheDocument(); // P1587: the steps load after the app opens
    expect(track).toHaveBeenCalledWith('pwa_install_instructions_shown', { source: 'return_nudge' });
  });

  it('desktop without a prompt: no nudge (mobile only)', () => {
    stage({ ua: DESKTOP });
    seedReturnVisit();
    renderBar();
    expect(nudge()).toBeNull();
  });

  it('desktop Chrome with a captured prompt on a return visit: no nudge (mobile only)', () => {
    stage({ ua: DESKTOP });
    seedReturnVisit();
    renderBar();
    nativePrompt();
    expect(nudge()).toBeNull();
  });

  it("today's event wins: the strip shows and the nudge does not", () => {
    stage({ ua: IPHONE });
    seedReturnVisit();
    mockTodays.mockReturnValue({ href: '/events/x', event: { title: 'Tonight', registered: false } });
    renderBar();
    expect(screen.getByTestId('tonights-event-cta')).toBeInTheDocument();
    expect(nudge()).toBeNull();
  });

  it('dismissed: closing hides it, and it stays hidden after a reload', () => {
    stage({ ua: IPHONE });
    seedReturnVisit();
    const first = renderBar();
    const close = screen.getByRole('button', { name: 'Dismiss' });
    expect(close.className).toContain('w-10');
    fireEvent.click(close);
    expect(nudge()).toBeNull();
    expect(track).toHaveBeenCalledWith('pwa_install_dismissed', { source: 'return_nudge' });
    first.unmount();
    renderBar();
    expect(nudge()).toBeNull();
  });

  it('the two controls are siblings, not nested buttons', () => {
    stage({ ua: IPHONE });
    seedReturnVisit();
    renderBar();
    expect(nudge()!.querySelectorAll('button button')).toHaveLength(0);
    expect(nudge()!.querySelectorAll(':scope > button')).toHaveLength(2);
  });
});

describe('P1593 visit counting', () => {
  it('reloads inside a visit do not add a visit; a 30+ minute gap does', () => {
    const t0 = 1_000_000_000_000;
    expect(recordActivity(t0)).toBe(1);
    expect(recordActivity(t0 + 60_000)).toBe(1);
    expect(recordActivity(t0 + 29 * 60_000)).toBe(1);
    expect(recordActivity(t0 + 29 * 60_000 + 31 * 60_000)).toBe(2);
  });
});

describe('P1593 visit counting across tab switches', () => {
  const setVisibility = (state: 'hidden' | 'visible') => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('a 35-minute first visit kept alive by interaction, then a tab switch, is still visit 1', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    stage({ ua: IPHONE });
    renderBar();
    vi.setSystemTime(new Date('2026-01-01T10:29:00Z'));
    fireEvent.pointerDown(document.body);
    vi.setSystemTime(new Date('2026-01-01T10:35:00Z'));
    fireEvent.pointerDown(document.body);
    setVisibility('hidden');
    vi.setSystemTime(new Date('2026-01-01T10:35:05Z'));
    setVisibility('visible');
    expect(localStorage.getItem('pwa_visit_count')).toBe('1');
    expect(nudge()).toBeNull();
  });

  it('idle 45 minutes, then a tap: visit 2 and the nudge shows', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    stage({ ua: IPHONE });
    renderBar();
    vi.setSystemTime(new Date('2026-01-01T10:45:00Z'));
    fireEvent.pointerDown(document.body);
    expect(localStorage.getItem('pwa_visit_count')).toBe('2');
    expect(nudge()).toBeInTheDocument();
  });

  it('idle 2 hours, then a reload with no interaction: visit 2', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    stage({ ua: IPHONE });
    const first = renderBar();
    first.unmount(); // leaving stamps nothing
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    renderBar();
    expect(localStorage.getItem('pwa_visit_count')).toBe('2');
  });

  it('hidden at t0, back 31 minutes later: visit 2, nudge shows', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    stage({ ua: IPHONE });
    renderBar();
    setVisibility('hidden');
    vi.setSystemTime(new Date('2026-01-01T10:31:00Z'));
    setVisibility('visible');
    expect(localStorage.getItem('pwa_visit_count')).toBe('2');
    expect(nudge()).toBeInTheDocument();
  });
});

describe('P1593 prompt failures and long visits', () => {
  it('prompt() rejecting falls back to the generic drawer, with no unhandled rejection', async () => {
    stage({ ua: ANDROID });
    seedReturnVisit();
    renderBar();
    const e = nativePrompt();
    (e.prompt as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('NotAllowedError'));
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /add clarity pledge to your home screen/i })); });
    process.off('unhandledRejection', unhandled);
    expect(await screen.findByText(/Open your browser menu/)).toBeInTheDocument(); // P1587: the steps load after the app opens
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('continuous use (taps at 29 and 35 minutes) then a reload at 36 is still visit 1', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    stage({ ua: IPHONE });
    const first = renderBar();
    vi.setSystemTime(new Date('2026-01-01T10:29:00Z'));
    fireEvent.pointerDown(document.body);
    vi.setSystemTime(new Date('2026-01-01T10:35:00Z'));
    fireEvent.keyDown(document.body, { key: 'a' });
    first.unmount();
    vi.setSystemTime(new Date('2026-01-01T10:36:00Z'));
    renderBar(); // the reload
    expect(localStorage.getItem('pwa_visit_count')).toBe('1');
    expect(nudge()).toBeNull();
    vi.useRealTimers();
  });
});

describe('P1593 install row call sites', () => {
  const row = () => screen.queryByText('Install as app');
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

  it.each([['Me sheet', renderSheet], ['dropdown', renderDropdown]])('%s: shown when not installed, opens the drawer on click', async (_n, renderIt) => {
    stage({ ua: IPHONE });
    renderIt();
    await click(row()!);
    expect(await screen.findByText(/Add ClarityPledge to your Home Screen/)).toBeInTheDocument(); // P1587: the steps load after the app opens
    expect(track).toHaveBeenCalledWith('pwa_install_prompted', { source: 'avatar_menu' });
  });

  it.each([['Me sheet', renderSheet], ['dropdown', renderDropdown]])('%s: hidden when installed', (_n, renderIt) => {
    stage({ ua: IPHONE, standalone: true });
    renderIt();
    expect(row()).toBeNull();
  });
});

describe('P1593 avatar menu item', () => {
  const renderMenu = () =>
    render(
      <MemoryRouter>
        <PwaInstallProvider>
          <NavigationMenuItems variant="mobile" onSignOut={vi.fn()} />
        </PwaInstallProvider>
      </MemoryRouter>,
    );
  const item = () => screen.queryByRole('button', { name: 'Install as app' });

  it('iPhone: shown, opens the drawer', async () => {
    stage({ ua: IPHONE });
    renderMenu();
    await click(item()!);
    expect(await screen.findByText(/Add ClarityPledge to your Home Screen/)).toBeInTheDocument(); // P1587: the steps load after the app opens
    expect(track).toHaveBeenCalledWith('pwa_install_prompted', { source: 'avatar_menu' });
  });

  it('Android: shown without a prompt (generic instructions); fires the native prompt once captured', async () => {
    stage({ ua: ANDROID });
    renderMenu();
    await click(item()!);
    expect(await screen.findByText(/Open your browser menu/)).toBeInTheDocument(); // P1587: the steps load after the app opens
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    const e = nativePrompt();
    // The closing drawer still marks the page aria-hidden while it animates out: find the row by text.
    await act(async () => { fireEvent.click(screen.getByText('Install as app')); });
    expect(e.prompt).toHaveBeenCalled();
  });

  it('desktop without a prompt: shown, opens the generic instructions', async () => {
    stage({ ua: DESKTOP });
    renderMenu();
    await click(item()!);
    expect(await screen.findByText(/Open your browser menu/)).toBeInTheDocument(); // P1587: the steps load after the app opens
  });

  it('installed: absent', () => {
    stage({ ua: IPHONE, standalone: true });
    renderMenu();
    expect(item()).toBeNull();
  });

  it('shown on a first visit and when the nudge was dismissed (not gated by either)', () => {
    stage({ ua: IPHONE });
    localStorage.setItem('pwa_install_dismissed_at', String(Date.now()));
    renderMenu();
    expect(item()).toBeInTheDocument();
  });
});

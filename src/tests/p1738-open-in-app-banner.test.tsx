/**
 * P1738 Solution 11 (D19): when the "open the app" banner shows, and when it does not.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';

const auth = vi.hoisted(() => ({ session: null as unknown, sessionChecked: true }));
const pwa = vi.hoisted(() => ({ isInstalled: false }));
const store = vi.hoisted(() => ({ inApp: false }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-pwa-install', () => ({ usePwaInstall: () => pwa }));
vi.mock('@/lib/store-app', () => ({ isStoreApp: () => store.inApp, STORE_APP_PACKAGE: 'com.claritypledge.app' }));

import { OpenInAppBanner } from '@/app/components/pwa/open-in-app-banner';
import { __resetFirstAddressForTests, captureFirstAddress } from '@/lib/app-link-rules';

function setRelated(apps: Array<{ platform: string; id?: string }> | null) {
  const nav = navigator as Navigator & { getInstalledRelatedApps?: unknown };
  if (apps === null) delete nav.getInstalledRelatedApps;
  else nav.getInstalledRelatedApps = vi.fn().mockResolvedValue(apps);
}

async function renderAt(first: string, routes?: React.ReactNode) {
  __resetFirstAddressForTests();
  captureFirstAddress({ host: 'claritypledge.com', pathname: first, search: '' });
  render(
    <MemoryRouter initialEntries={[first]}>
      <OpenInAppBanner />
      <Routes>
        {routes}
        <Route path="*" element={<Link to="/about">About</Link>} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {});
}

function GoReplace() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate('/about', { replace: true })}>Go</button>;
}

function TouchThenForward() {
  const navigate = useNavigate();
  useEffect(() => {
    fireEvent.pointerDown(window);
    navigate('/login', { replace: true });
  }, [navigate]);
  return null;
}

const TEXT = "You're signed in in the app. Open there.";

describe('OpenInAppBanner', () => {
  beforeEach(() => {
    auth.session = null;
    auth.sessionChecked = true;
    pwa.isInstalled = false;
    store.inApp = false;
    sessionStorage.clear();
    setRelated([{ platform: 'play', id: 'com.claritypledge.app' }]);
  });

  it('shows on a signed-out room page with the app installed, and its button opens the app there', async () => {
    await renderAt('/events/x/room');
    expect(screen.getByText(TEXT)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open the app' });
    expect(link.getAttribute('href')).toMatch(/^intent:\/\/claritypledge\.com\/events\/x\/room#Intent;scheme=https;package=com\.claritypledge\.app;/);
  });

  it('does not show when signed in', async () => {
    auth.session = { user: { id: 'user-id-1234' } };
    await renderAt('/events/x/room');
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('does not show before the session check finishes', async () => {
    auth.sessionChecked = false;
    await renderAt('/events/x/room');
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('does not show inside the store app', async () => {
    store.inApp = true;
    await renderAt('/events/x/room');
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('does not show in the home-screen web app', async () => {
    pwa.isInstalled = true;
    await renderAt('/events/x/room');
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('does not show when the browser cannot report, or reports no store app', async () => {
    setRelated(null);
    await renderAt('/events/x/room');
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('does not show when another app is reported', async () => {
    setRelated([{ platform: 'play', id: 'com.other.app' }]);
    await renderAt('/events/x/room');
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it.each(['/login', '/pricing', '/auth/callback'])('does not show when first opened at %s', async (p) => {
    await renderAt(p);
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('shows on /login when /me forwarded there, and opens the app at /me', async () => {
    await renderAt('/me', <Route path="/me" element={<Navigate to="/login" replace />} />);
    expect(screen.getByText(TEXT)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the app' }).getAttribute('href')).toMatch(/^intent:\/\/claritypledge\.com\/me#/);
  });

  it('is gone after the person follows a link inside the site', async () => {
    await renderAt('/events/x/room');
    fireEvent.click(screen.getByRole('link', { name: 'About' }));
    await act(async () => {});
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('stays when only the query changes on the same page', async () => {
    await renderAt('/events/x/room', <Route path="/events/x/room" element={<Link to="/events/x/room?tab=chat">Chat tab</Link>} />);
    fireEvent.click(screen.getByRole('link', { name: 'Chat tab' }));
    await act(async () => {});
    expect(screen.getByText(TEXT)).toBeTruthy();
  });

  it('is gone after a navigation with replace once the person has clicked', async () => {
    await renderAt('/events/x/room', <Route path="/events/x/room" element={<GoReplace />} />);
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await act(async () => {});
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('a touch alone (a scroll) does not turn the site\'s own forwarding into a move', async () => {
    await renderAt('/me', <Route path="/me" element={<TouchThenForward />} />);
    await act(async () => {});
    expect(screen.getByText(TEXT)).toBeTruthy();
  });

  it('stays hidden after a close, for the rest of the tab', async () => {
    sessionStorage.setItem('p1738.openInAppDismissed', '1');
    await renderAt('/events/x/room');
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('the close button hides it', async () => {
    await renderAt('/events/x/room');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(sessionStorage.getItem('p1738.openInAppDismissed')).toBe('1');
  });
});

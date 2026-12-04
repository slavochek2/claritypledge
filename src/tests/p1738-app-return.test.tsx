/**
 * @file p1738-app-return.test.tsx
 * @description P1738: Google sign-in started inside the store app returns to /auth/app-return. In Chrome that
 * page shows only "Back to the app" (a tap is what lets Android hand the link to the app); inside the app it
 * passes the sign-in on to /auth/callback. On the website nothing changes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const signInWithOAuth = vi.hoisted(() => vi.fn(async (_opts: { options: { redirectTo: string } }) => ({ error: null })));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signInWithOAuth } } }));

import { __resetStoreAppForTests } from '@/lib/store-app';
import { AppReturnPage } from '@/auth/AppReturnPage';
import { signInWithGoogle } from '@/app/data/api';

type W = { Capacitor?: unknown };
function inApp() {
  (window as unknown as W).Capacitor = { isNativePlatform: () => true };
  __resetStoreAppForTests();
}
afterEach(() => { delete (window as unknown as W).Capacitor; sessionStorage.clear(); __resetStoreAppForTests(); signInWithOAuth.mockClear(); });

function Where() { const l = useLocation(); return <p>at {l.pathname}{l.search}</p>; }

describe('Google sign-in from the store app', () => {
  it('Google returns to the given page; without one, to /auth/callback', async () => {
    await signInWithGoogle('login', { redirect: '/me' });
    expect(signInWithOAuth.mock.calls[0]![0].options.redirectTo).toBe(`${window.location.origin}/auth/callback?source=login&redirect=%2Fme`);
    await signInWithGoogle('login', { redirect: '/me', to: '/auth/app-return' });
    expect(signInWithOAuth.mock.calls[1]![0].options.redirectTo).toBe(`${window.location.origin}/auth/app-return?source=login&redirect=%2Fme`);
  });

  it('the Google button asks for /auth/app-return only inside the app', async () => {
    const { GoogleAuthButton } = await import('@/app/components/auth/google-auth-button');
    const { fireEvent } = await import('@testing-library/react');
    const press = async () => {
      const r = render(<MemoryRouter><GoogleAuthButton context="login" source="login" /></MemoryRouter>);
      fireEvent.click(screen.getByRole('button'));
      await new Promise((ok) => setTimeout(ok, 0));
      r.unmount();
    };
    await press();
    inApp();
    await press();
    expect(signInWithOAuth.mock.calls.map((c) => new URL(c[0].options.redirectTo).pathname)).toEqual(['/auth/callback', '/auth/app-return']);
  });

  it('in Chrome, the return page shows only "Back to the app", linking to the same address', () => {
    render(<MemoryRouter initialEntries={['/auth/app-return?code=abc']}><Routes><Route path="/auth/app-return" element={<AppReturnPage />} /></Routes></MemoryRouter>);
    const link = screen.getByRole('link', { name: 'Back to the app' });
    expect(link.getAttribute('href')).toBe(window.location.href);
  });

  it('inside the app, the return page passes the sign-in on to /auth/callback', () => {
    inApp();
    window.history.replaceState(null, '', '/auth/app-return?code=abc&redirect=%2Fme');
    render(<MemoryRouter initialEntries={['/auth/app-return?code=abc&redirect=%2Fme']}><Routes>
      <Route path="/auth/app-return" element={<AppReturnPage />} />
      <Route path="/auth/callback" element={<Where />} />
    </Routes></MemoryRouter>);
    expect(screen.getByText('at /auth/callback?code=abc&redirect=%2Fme')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Back to the app' })).toBeNull();
    window.history.replaceState(null, '', '/');
  });
});

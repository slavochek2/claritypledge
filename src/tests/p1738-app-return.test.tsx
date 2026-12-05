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
import { backToAppHref } from '@/auth/app-return-link';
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

  it('in Chrome, the return page says the sign-in worked and offers one button to the app', () => {
    render(<MemoryRouter initialEntries={['/auth/app-return?code=abc']}><Routes><Route path="/auth/app-return" element={<AppReturnPage />} /></Routes></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Signed in with Google' })).toBeTruthy();
    expect(screen.getByText('Open Clarity Pledge')).toBeTruthy(); // the test page is http, so it carries no intent link
  });

  it('the button names the app, because Chrome keeps a plain link to the same site in Chrome (seen on the phone)', () => {
    expect(backToAppHref('https://app-test.claritypledge.com/auth/app-return?code=abc'))
      .toBe('intent://app-test.claritypledge.com/auth/app-return?code=abc#Intent;scheme=https;package=com.claritypledge.app.test;end');
    expect(backToAppHref('https://claritypledge.com/auth/app-return?code=abc'))
      .toBe('intent://claritypledge.com/auth/app-return?code=abc#Intent;scheme=https;package=com.claritypledge.app;end');
    expect(backToAppHref('javascript:alert(1)')).toBeUndefined();
    expect(backToAppHref('https://claritypledge.com/auth/app-return#error=access_denied'))
      .toBe('intent://claritypledge.com/auth/app-return?error=access_denied#Intent;scheme=https;package=com.claritypledge.app;end');
    expect(backToAppHref('/auth/app-return?code=abc')).toBeUndefined();
  });

  it('an error from Google shows "Sign-in did not finish"', () => {
    window.history.replaceState(null, '', '/auth/app-return#error=access_denied');
    render(<MemoryRouter initialEntries={['/auth/app-return']}><Routes><Route path="/auth/app-return" element={<AppReturnPage />} /></Routes></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Sign-in did not finish' })).toBeTruthy();
    window.history.replaceState(null, '', '/');
  });

  it('inside the app, the return page passes the sign-in on to /auth/callback', () => {
    inApp();
    window.history.replaceState(null, '', '/auth/app-return?code=abc&redirect=%2Fme');
    render(<MemoryRouter initialEntries={['/auth/app-return?code=abc&redirect=%2Fme']}><Routes>
      <Route path="/auth/app-return" element={<AppReturnPage />} />
      <Route path="/auth/callback" element={<Where />} />
    </Routes></MemoryRouter>);
    expect(screen.getByText('at /auth/callback?code=abc&redirect=%2Fme')).toBeTruthy();
    expect(screen.queryByText('Open Clarity Pledge')).toBeNull();
    window.history.replaceState(null, '', '/');
  });
});

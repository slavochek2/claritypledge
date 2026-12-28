/**
 * @file p1946-login-loop.test.tsx
 * @description P1946: the chat routes send a logged-out visitor to the login page, and the login page sends anyone who has
 * an account loaded back to where they came from. The two must agree on who is logged out, or they bounce a person forever.
 * Real route guard, real login page, real readiness; only the session is a stand-in.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown>, loginViews: 0 }));
vi.mock('@/auth', async (orig) => ({ ...(await orig<object>()), useAuth: () => auth.value }));
vi.mock('@/auth/AuthContext', async (orig) => ({ ...(await orig<object>()), useAuth: () => auth.value }));
vi.mock('@/app/components/pledge/login-form', () => ({
  LoginForm: ({ redirect }: { redirect?: string }) => { auth.loginViews += 1; return <p data-testid="login-form">{redirect}</p>; },
}));

import { HomeRoute } from '@/app/routes/home-redirect';
import { LoginPage } from '@/app/pages/login-page';

function Where() {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
}

const session = { user: { id: 'user-id-1234', email: 'test@example.com' } };
const base = { sessionChecked: true, isLoading: false, refreshProfile: async () => {}, signOut: async () => {} };

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/chats/*" element={<HomeRoute><Where /></HomeRoute>} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => { auth.loginViews = 0; });

describe('P1946 the chat routes and the login page agree on who is logged out', () => {
  it('nobody logged in: the login page, with the way back', async () => {
    auth.value = { ...base, session: null, user: null };
    open('/chats/c/abc?m=1');
    expect(await screen.findByTestId('login-form')).toHaveTextContent('/chats/c/abc?m=1');
  });

  it('an account that is loaded but not verified goes to the feed, never round and round with the login page', async () => {
    auth.value = { ...base, session, user: { id: 'user-id-1234', name: 'Test Person', slug: 'test-person', isVerified: false } };
    open('/chats/c/abc');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/feed'));
    expect(auth.loginViews).toBe(0);
  });
});

/**
 * @file p1809-held-scope.test.tsx
 * @description P1809 D4: the central gate lets a held account see only its meeting and the sign-in pages; a registered person and a
 * signed-out visitor pass through untouched. Plus the redirect the sign-up uses is one the callback accepts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const failure = vi.hoisted(() => ({ code: null as string | null }));
vi.mock('@/auth/callback-failure', () => ({ classifyCallbackFailure: async () => ({ supabaseError: failure.code }) }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

import { HeldSessionGate } from '@/app/components/guest/HeldSessionGate';
import { GUEST_REFUSED_EVENT, withGuestRefusal } from '@/lib/guest-refusal';
import { heldReturnPath, isHeldAllowedPath, chatIdOfPath, lastGuestChat, rememberGuestChat, rememberGuestCode } from '@/app/data/guest-scope';
import { isSafeRedirectPath } from '@/auth/redirect-allowlist';
import { chatPath } from '@/app/pages/chat/chat-view-model';

const held = { user: { id: 'h', is_anonymous: true } };
const registered = { user: { id: 'r', is_anonymous: false } };

function at(path: string, state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <HeldSessionGate>
        <div data-testid="page">page</div>
      </HeldSessionGate>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

describe('isHeldAllowedPath', () => {
  it.each(['/m/AAAAAAAAAAAAAAAAAAAAAA', '/chats/c/abc', '/chats/c/abc/t/def', '/terms-of-service', '/privacy-policy', '/login', '/signup', '/auth/callback'])('allows %s', (p) => {
    expect(isHeldAllowedPath(p)).toBe(true);
  });
  it.each(['/', '/feed', '/chats', '/chats/', '/me', '/p/ana', '/events', '/agreements/new/create', '/groups', '/chat', '/letter/1', '/m/', '/live'])('denies %s', (p) => {
    expect(isHeldAllowedPath(p)).toBe(false);
  });
  it('the chat route of a meeting is allowed', () => {
    expect(isHeldAllowedPath(chatPath('conv-1'))).toBe(true);
    expect(chatIdOfPath(chatPath('conv-1'))).toBe('conv-1');
  });
  it('the sign-up return path is a redirect the callback accepts', () => {
    expect(isSafeRedirectPath(chatPath('0b0f4f1e-4c0e-4f4b-9a5e-3c8f2a1d9e10'))).toBe(true);
  });
});

describe('HeldSessionGate', () => {
  it('a held session outside the meeting sees "Sign up to continue", not the page', () => {
    auth.value = { session: held };
    at('/feed');
    expect(screen.getByText('Sign up to continue')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeTruthy();
    expect(screen.queryByTestId('page')).toBeNull();
  });

  it.each(['/me', '/p/ana', '/chats', '/agreements/new/create'])('a held session on %s sees the prompt', (p) => {
    auth.value = { session: held };
    at(p);
    expect(screen.getByTestId('sign-up-to-continue')).toBeTruthy();
  });

  it('a held session in its meeting sees the page, and the chat is remembered for sign-up', () => {
    auth.value = { session: held };
    at('/chats/c/conv-9');
    expect(screen.getByTestId('page')).toBeTruthy();
    expect(lastGuestChat()).toBe('conv-9');
  });

  it('a held session on the meeting link and the legal pages sees the page', () => {
    auth.value = { session: held };
    for (const p of ['/m/AAAAAAAAAAAAAAAAAAAAAA', '/terms-of-service', '/privacy-policy', '/login']) {
      const { unmount } = at(p);
      expect(screen.getByTestId('page')).toBeTruthy();
      unmount();
    }
  });

  it('a registered person is unaffected everywhere', () => {
    auth.value = { session: registered };
    for (const p of ['/feed', '/me', '/chats']) {
      const { unmount } = at(p);
      expect(screen.getByTestId('page')).toBeTruthy();
      unmount();
    }
  });

  it('a signed-out visitor is unaffected', () => {
    auth.value = { session: null };
    at('/feed');
    expect(screen.getByTestId('page')).toBeTruthy();
  });
});

describe('the way back and the refusal pop-up', () => {
  it('returns to the chat, else to the meeting link, else to the feed', () => {
    expect(heldReturnPath()).toBe('/feed');
    rememberGuestCode('CODE');
    expect(heldReturnPath()).toBe('/m/CODE');
    rememberGuestChat('conv-9');
    expect(heldReturnPath()).toBe('/chats/c/conv-9');
  });

  it('"Sign up to continue" offers the way back to the meeting', () => {
    auth.value = { session: held };
    rememberGuestChat('conv-9');
    at('/feed');
    expect(screen.getByRole('link', { name: 'Back to chat' }).getAttribute('href')).toBe('/chats/c/conv-9');
  });

  it('a refused press opens the pop-up for a guest, never for a registered person', () => {
    auth.value = { session: registered };
    const { unmount } = at('/chats/c/conv-9');
    act(() => void window.dispatchEvent(new Event(GUEST_REFUSED_EVENT)));
    expect(screen.queryByTestId('guest-refused')).toBeNull();
    unmount();
    auth.value = { session: held };
    at('/chats/c/conv-9');
    expect(screen.queryByTestId('guest-refused')).toBeNull();
    act(() => void window.dispatchEvent(new Event(GUEST_REFUSED_EVENT)));
    expect(screen.getByTestId('guest-refused')).toBeTruthy();
  });

  it('back from Google with a login that belongs to another account: says so and offers Sign in', () => {
    auth.value = { session: held };
    at('/chats/c/conv-9', { heldTaken: true });
    expect(screen.getByTestId('held-sign-up-taken')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it.each([['identity_already_exists', true], ['access_denied', false]])('still a guest on the return page (%s): back in the meeting', async (code, says) => {
    failure.code = code;
    rememberGuestChat('conv-9');
    auth.value = { session: held };
    at('/auth/callback');
    expect(await screen.findByTestId('page')).toBeTruthy();
    expect(screen.queryByTestId('held-sign-up-taken') !== null).toBe(says);
  });

  it.each([
    ['a pressed call', 'https://x.test/rest/v1/rpc/start_dm', 'POST', 'p1809_guest', 1],
    ['a direct write', 'https://x.test/rest/v1/point_positions', 'POST', 'p1809_guest', 1],
    ['a background read', 'https://x.test/rest/v1/events', 'GET', 'p1809_guest', 0],
    ['a background call', 'https://x.test/rest/v1/rpc/note_clarity_visit', 'POST', 'p1809_guest', 0],
    ['another refusal', 'https://x.test/rest/v1/rpc/start_dm', 'POST', 'blocked', 0],
  ])('%s: %s', async (_label, url, method, hint, times) => {
    const heard = vi.fn();
    window.addEventListener(GUEST_REFUSED_EVENT, heard);
    const f = withGuestRefusal(async () => new Response(JSON.stringify({ hint }), { status: 403 }));
    const res = await f(url, { method });
    expect(await res.json()).toEqual({ hint }); // the caller still reads its own answer
    await new Promise((r) => setTimeout(r, 20));
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(times));
    window.removeEventListener(GUEST_REFUSED_EVENT, heard);
  });
});

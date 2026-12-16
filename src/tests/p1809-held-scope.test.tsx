/**
 * @file p1809-held-scope.test.tsx
 * @description P1809 D4: the central gate lets a held account see only its meeting and the sign-in pages; a registered person and a
 * signed-out visitor pass through untouched. Plus the redirect the sign-up uses is one the callback accepts.
 */
// Changed (founder, 2026-12-15, D11): a guest has no chat page; the meeting link is their only page inside the meeting.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const failure = vi.hoisted(() => ({ code: null as string | null }));
vi.mock('@/auth/callback-failure', () => ({ classifyCallbackFailure: async () => ({ supabaseError: failure.code }) }));
const link = vi.hoisted(() => vi.fn(async (_: { options: { redirectTo: string } }) => ({ data: {}, error: null })));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { linkIdentity: link } } }));
const askedToReturnTo = () => new URL(link.mock.calls[0]![0].options.redirectTo).searchParams.get('redirect');
const call = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/app/contexts/call-context', async (o) => ({ ...(await o<object>()), useRoomCall: () => call.value }));

import { HeldSessionGate } from '@/app/components/guest/HeldSessionGate';
import { GUEST_REFUSED_EVENT, withGuestRefusal } from '@/lib/guest-refusal';
import { forgetGuestCode, heldReturnPath, isHeldAllowedPath, meetingCodeOfPath, rememberGuestCode } from '@/app/data/guest-scope';
import { isSafeRedirectPath } from '@/auth/redirect-allowlist';
import { chatPath } from '@/app/pages/chat/chat-view-model';

const held = { user: { id: 'h', is_anonymous: true } };
const LINK = '/m/AAAAAAAAAAAAAAAAAAAAAA';
const registered = { user: { id: 'r', is_anonymous: false } };

function at(url: string, state?: unknown) {
  const [path, search = ''] = url.split('?');
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, search: search && `?${search}`, state }]}>
      <HeldSessionGate>
        <div data-testid="page">page</div>
      </HeldSessionGate>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  link.mockClear();
  forgetGuestCode();
  call.value = null;
  failure.code = null;
});

describe('isHeldAllowedPath', () => {
  it.each(['/m/AAAAAAAAAAAAAAAAAAAAAA', '/terms-of-service', '/privacy-policy', '/login', '/signup', '/auth/callback'])('allows %s', (p) => {
    expect(isHeldAllowedPath(p)).toBe(true);
  });
  it.each(['/', '/feed', '/chats', '/chats/', '/chats/c/abc', '/chats/c/abc/t/def', '/me', '/p/ana', '/events', '/agreements/new/create', '/groups', '/chat', '/letter/1', '/m/', '/live'])('denies %s', (p) => {
    expect(isHeldAllowedPath(p)).toBe(false);
  });
  it('the chat page of their own meeting is not a guest\'s route', () => {
    expect(isHeldAllowedPath(chatPath('conv-1'))).toBe(false);
  });
  it('a broken code in an address (typed in a chat message) is no code, not a crash', () => {
    expect(meetingCodeOfPath('/m/%')).toBeNull();
    expect(meetingCodeOfPath('/m/CODE/extra')).toBeNull(); // not the meeting's page
    expect(meetingCodeOfPath('/m/CODE/')).toBe('CODE');
  });

  it('reads the meeting code of a link, and nothing from any other page', () => {
    expect(meetingCodeOfPath(LINK)).toBe('A'.repeat(22));
    expect(meetingCodeOfPath('/feed')).toBeNull();
  });
  it('the sign-up return path is a redirect the callback accepts', () => {
    expect(isSafeRedirectPath(LINK)).toBe(true);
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

  it('a held session on a chat page sees the prompt, with the way back to the meeting link', () => {
    auth.value = { session: held };
    rememberGuestCode('CODE');
    at('/chats/c/conv-9');
    expect(screen.queryByTestId('page')).toBeNull();
    expect(screen.getByTestId('held-back-to-meeting').getAttribute('href')).toBe('/m/CODE');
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
  it('returns to the meeting link, else to the feed', () => {
    expect(heldReturnPath()).toBe('/feed');
    rememberGuestCode('CODE');
    expect(heldReturnPath()).toBe('/m/CODE');
  });

  it('with browser storage off, the way back is still the meeting link in this tab', () => {
    const off = () => { throw new Error('off'); };
    vi.stubGlobal('localStorage', { setItem: off, getItem: off, removeItem: off });
    rememberGuestCode('CODE');
    const back = heldReturnPath();
    vi.unstubAllGlobals();
    expect(back).toBe('/m/CODE');
  });

  it('another tab opening another meeting does not move this tab\'s way back', () => {
    rememberGuestCode('MINE');
    localStorage.setItem('cp-guest-meeting-code', 'OTHER');
    expect(heldReturnPath()).toBe('/m/MINE');
  });

  it('a refused press opens the pop-up for a guest, never for a registered person', () => {
    auth.value = { session: registered };
    const { unmount } = at(LINK);
    act(() => void window.dispatchEvent(new Event(GUEST_REFUSED_EVENT)));
    expect(screen.queryByTestId('guest-refused')).toBeNull();
    unmount();
    auth.value = { session: held };
    at(LINK);
    expect(screen.queryByTestId('guest-refused')).toBeNull();
    act(() => void window.dispatchEvent(new Event(GUEST_REFUSED_EVENT)));
    expect(screen.getByTestId('guest-refused')).toBeTruthy();
  });

  it('back from Google with a login that belongs to another account: says so and offers Sign in', () => {
    auth.value = { session: held };
    at(LINK, { heldTaken: true });
    expect(screen.getByTestId('held-sign-up-taken')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('a login that was taken, then another try: still lands where the first one would have, not in the meeting', async () => {
    failure.code = 'identity_already_exists';
    rememberGuestCode('A'.repeat(22));
    auth.value = { session: held };
    at('/auth/callback?source=signup&redirect=%2Fchats');
    fireEvent.click(await screen.findByTestId('held-sign-up-google'));
    await waitFor(() => expect(link).toHaveBeenCalledTimes(1));
    expect(askedToReturnTo()).toBe('/chats');
  });

  it('a return address from outside the site is not followed', async () => {
    failure.code = 'identity_already_exists';
    rememberGuestCode('A'.repeat(22));
    auth.value = { session: held };
    at('/auth/callback?source=signup&redirect=%2F%2Fevil.test');
    fireEvent.click(await screen.findByTestId('held-sign-up-google'));
    await waitFor(() => expect(link).toHaveBeenCalledTimes(1));
    expect(askedToReturnTo()).toBe(`/m/${'A'.repeat(22)}`);
  });

  it.each([['identity_already_exists', true], ['access_denied', false]])('still a guest on the return page (%s): back in the meeting', async (code, says) => {
    failure.code = code;
    rememberGuestCode('A'.repeat(22));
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
    ['the recording\'s own record, written when the guest leaves', 'https://x.test/rest/v1/ml_training_sessions', 'POST', 'p1809_guest', 0],
    ['a Mirror answer', 'https://x.test/functions/v1/mirror-reply', 'POST', 'guest_not_allowed', 1],
    ['another function', 'https://x.test/functions/v1/call-pass', 'POST', 'guest_not_allowed', 0],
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

describe('during the call (D11): the call goes on over the meeting link', () => {
  let nav: NavigateFunction = () => undefined;
  function Probe() {
    nav = useNavigate();
    return <output data-testid="where">{useLocation().pathname}</output>;
  }
  const inCall = (status: string) => {
    auth.value = { session: held };
    rememberGuestCode('A'.repeat(22));
    call.value = { call: { status }, conversationId: 'conv-9' };
    render(
      <MemoryRouter initialEntries={['/feed', LINK]} initialIndex={1}>
        <Probe />
        <HeldSessionGate><div data-testid="page">page</div></HeldSessionGate>
      </MemoryRouter>,
    );
  };
  const go = (to: string | number) => act(async () => { await nav(to as string); });

  it('a press that leads outside: back on the link, with "Sign up to continue" over the call', async () => {
    inCall('in-call');
    await go('/p/ana');
    expect(screen.getByTestId('where').textContent).toBe(LINK);
    expect(screen.getByTestId('guest-refused')).toBeTruthy();
  });

  it.each([`${chatPath('conv-9')}?m=1`, `${chatPath('conv-9')}/t/root-1`])('a press that leads to this meeting\'s own chat (%s): back on the link, no pop-up', async (to) => {
    inCall('in-call');
    await go(to);
    expect(screen.getByTestId('where').textContent).toBe(LINK);
    expect(screen.queryByTestId('guest-refused')).toBeNull();
  });

  it('the browser\'s Back: back on the link, no pop-up', async () => {
    inCall('reconnecting');
    await go(-1);
    expect(screen.getByTestId('where').textContent).toBe(LINK);
    expect(screen.queryByTestId('guest-refused')).toBeNull();
  });

  it('control: with no call, the same press shows the sign-up page', async () => {
    inCall('idle');
    await go('/p/ana');
    expect(screen.getByTestId('where').textContent).toBe('/p/ana');
    expect(screen.getByTestId('sign-up-to-continue')).toBeTruthy();
  });
});

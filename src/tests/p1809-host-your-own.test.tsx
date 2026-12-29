/**
 * @file p1809-host-your-own.test.tsx
 * @description P1809 (founder, 2026-12-15): the join screens (who invites, the person's own tile and choices from the first screen,
 * one sign-in choice), the after-call offer "Host your own meetings" also when the call ends by itself, and a guest's own way
 * to sign in from any page outside the meeting.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn(), peekDoor: vi.fn(), leaveMeeting: vi.fn(async () => undefined) }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
const entry = vi.hoisted(() => ({ enterAsGuest: vi.fn(), addEmailToHeld: vi.fn(), linkGoogleToHeld: vi.fn() }));
vi.mock('@/app/data/guest-account', async (orig) => ({ ...(await orig<object>()), ...entry }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn() } }));
const room = vi.hoisted(() => ({ value: { start: vi.fn(() => Promise.resolve()), screenOpen: false } as Record<string, unknown> }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => room.value }));

const bar = vi.hoisted(() => ({ claims: 0 }));
vi.mock('@/app/components/session/room-capture-bar-slot', async (orig) => ({ ...(await orig<object>()), RoomCaptureBarClaimSilent: () => { bar.claims += 1; return null; } }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { SignUpToContinue } from '@/app/components/guest/SignUpToContinue';
import { AfterEndOffer, AfterLeaveActions } from '@/app/components/calls/AfterLeaveActions';
import { forgetGuestCode, rememberGuestCode } from '@/app/data/guest-scope';
import { allowMicrophone } from '@/tests/helpers/p1857-mic-allowed';

const CODE = 'A'.repeat(22);
const HELD = { user: { id: 'held-1', is_anonymous: true } };
const host = { name: 'Hana', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string, conversationId: string | null = null) => ({ state, conversationId, host });
const signOut = vi.fn(async () => undefined);
const getUserMedia = vi.fn();
const stop = vi.fn();
function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
const link = () => render(
  <MemoryRouter initialEntries={[`/m/${CODE}`]}>
    <Routes>
      <Route path="/m/:code" element={<MeetingLinkPage />} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>,
);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

let restoreMic = () => {};
afterEach(() => restoreMic());
beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  restoreMic = allowMicrophone();
  forgetGuestCode();
  svc.peekDoor.mockResolvedValue({ state: 'open', hostName: 'Hana' });
  svc.peekMeeting.mockResolvedValue(peek('can_ask'));
  svc.askToJoin.mockResolvedValue(peek('waiting'));
  svc.cancelAsk.mockResolvedValue(undefined);
  entry.enterAsGuest.mockResolvedValue(undefined);
  auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, signOut, refreshProfile: vi.fn(async () => { auth.value = { ...auth.value, session: HELD, user: { id: 'held-1', name: 'Gina' } }; }) };
  room.value = { start: vi.fn(() => Promise.resolve()), screenOpen: false };
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop }] });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput' }] } });
});

describe('the first screen', () => {
  it('says who invites, and asks the server once', async () => {
    link();
    expect(await screen.findByRole('heading', { name: 'Hana invited you to a meeting' })).toBeTruthy();
    expect(svc.peekDoor).toHaveBeenCalledTimes(1);
    expect(svc.peekDoor).toHaveBeenCalledWith(CODE);
  });

  it('a link that no longer works says so at once, before a name is asked', async () => {
    svc.peekDoor.mockResolvedValue({ state: 'gone', hostName: null });
    link();
    expect(await screen.findByText('This meeting link no longer works')).toBeTruthy();
    expect(screen.queryByText('Join as guest')).toBeNull();
  });

  it.each([['the lookup failed', () => svc.peekDoor.mockRejectedValue(new Error('net'))], ['the host has no name', () => svc.peekDoor.mockResolvedValue({ state: 'open', hostName: null })]])('%s: the door still works, without a name', async (_l, arrange) => {
    arrange();
    link();
    expect(await screen.findByRole('heading', { name: 'Join the meeting' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Join as guest' })).toBeTruthy();
  });

  // Changed (P1955, founder 2026-12-29): Google and email replace the one "Sign in"; email is asked on the same page.
  it('has one email choice, asked on the same page', async () => {
    link();
    expect(screen.queryByRole('button', { name: 'Create an account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    press('Continue with email');
    expect(await screen.findByLabelText('Enter your email')).toBeTruthy();
    expect(screen.queryByTestId('where')).toBeNull();
  });

  // Changed (P1857 round 8, D105): where the browser already allows it the microphone is heard; the camera still waits for a press.
  it('shows the person\'s own tile, and opens no camera until they turn it on', async () => {
    link();
    expect(screen.getByTestId('guest-tile')).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(getUserMedia).not.toHaveBeenCalledWith({ video: true });
    press('Turn on camera');
    expect(await screen.findByTestId('guest-preview')).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledWith({ video: true });
  });

  it('the camera and microphone chosen there hold to the call: one camera request, stopped before the call', async () => {
    link();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off microphone' })); // D105: on once sound comes in
    expect(stop).toHaveBeenCalledTimes(1); // the microphone's own track
    stop.mockClear();
    getUserMedia.mockClear();
    press('Turn on camera');
    await screen.findByTestId('guest-preview');
    press('Join as guest');
    expect(screen.getByTestId('guest-preview')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Enter your name'), { target: { value: 'Gina' } });
    svc.askToJoin.mockResolvedValue(peek('member', 'conv-1'));
    press('Ask to join');
    await waitFor(() => expect(room.value.start).toHaveBeenCalledWith('conv-1', { muted: true, camera: true, micOptional: true }));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('a Cancel while waiting turns the camera off and keeps the tile', async () => {
    auth.value = { ...auth.value, session: HELD, user: { id: 'held-1', name: 'Gina' } };
    link();
    fireEvent.click(await screen.findByRole('button', { name: 'Ask to join' }));
    await screen.findByRole('button', { name: 'Cancel' });
    press('Turn on camera');
    await screen.findByTestId('guest-preview');
    press('Cancel');
    await screen.findByRole('button', { name: 'Ask to join' });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('guest-tile')).toBeTruthy();
    expect(screen.queryByTestId('guest-preview')).toBeNull();
  });
});

// The live test: with no site header, the recording bar's fallback was drawn behind the call screen, wider than a phone.
it.each([[true, true], [false, false]])('call screen open %s: the page keeps the second recording bar away %s', async (open, claims) => {
  bar.claims = 0;
  auth.value = { ...auth.value, session: HELD, user: { id: 'held-1', name: 'Gina' } };
  svc.peekMeeting.mockResolvedValue(peek('member', 'conv-1'));
  room.value = { ...room.value, screenOpen: open };
  link();
  await screen.findByTestId('meeting-link-member');
  expect(bar.claims > 0).toBe(claims);
});

describe('after the call', () => {
  const ctx = (over: object) => ({ held: true, call: { status: 'failed', failure: 'ended' }, left: null, rejoin: vi.fn(), closeLeft: vi.fn(), ...over }) as never;
  const model = { mode: 'left', conversationId: 'conv-1', chat: null } as never;
  const at = (ui: React.ReactNode) => render(<MemoryRouter initialEntries={[`/m/${CODE}`]}>{ui}</MemoryRouter>);

  it('a guest who leaves is offered "Host your own meetings"', () => {
    at(<AfterLeaveActions ctx={ctx({ left: { ended: false } })} model={model} goToChat={vi.fn()} />);
    expect(screen.getByText('Host your own meetings')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeTruthy();
    expect(screen.queryByText('Sign up to keep this')).toBeNull();
  });

  it('signing up there opens Chats, where New meeting is', async () => {
    entry.linkGoogleToHeld.mockResolvedValue({ kind: 'redirecting' });
    at(<AfterLeaveActions ctx={ctx({ left: { ended: false } })} model={model} goToChat={vi.fn()} />);
    press('Sign up');
    press('Continue with Google');
    await waitFor(() => expect(entry.linkGoogleToHeld).toHaveBeenCalledWith('/chats'));
  });

  it.each([['ended', true, true], ['removed', true, true], ['own_time_over', true, true], ['time_limit', true, true], ['mic_refused', true, false], ['connection_lost', true, false], ['ended', false, false]])('the call stopped by itself (%s, guest %s): offered %s', (failure, held, offered) => {
    at(<AfterEndOffer ctx={ctx({ held, call: { status: 'failed', failure } })} />);
    expect(screen.queryByText('Host your own meetings') !== null).toBe(offered);
  });
});

describe('a guest on a page outside the meeting', () => {
  it('signs in with one press, and lands on the page they opened', async () => {
    rememberGuestCode(CODE);
    auth.value = { ...auth.value, session: HELD, user: { id: 'held-1' } };
    render(
      <MemoryRouter initialEntries={['/events?tab=mine']}>
        <Routes>
          <Route path="/login" element={<Where />} />
          <Route path="*" element={<SignUpToContinue />} />
        </Routes>
      </MemoryRouter>,
    );
    press('Sign in');
    expect((await screen.findByTestId('where')).textContent).toBe(`/login?redirect=${encodeURIComponent('/events?tab=mine')}`);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});

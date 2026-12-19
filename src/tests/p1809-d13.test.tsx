/** P1809 D13 (founder, 2026-12-16) and review round 9: the link is checked before an account is made, a leftover guest's home page, the time-limit words. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const CODE = 'A'.repeat(22);
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn(), peekDoor: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
const entry = vi.hoisted(() => ({ enterAsGuest: vi.fn() }));
vi.mock('@/app/data/guest-account', async (orig) => ({ ...(await orig<object>()), ...entry }));
const call = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => call.value }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn() } }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { HeldSessionGate } from '@/app/components/guest/HeldSessionGate';
import { AfterEndOffer } from '@/app/components/calls/AfterLeaveActions';
import { forgetGuestCode, rememberGuestCode } from '@/app/data/guest-scope';
import { holdGuestSession, isGuestSessionInUse } from '@/app/data/guest-session-in-use';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { allowMicrophone } from '@/tests/helpers/p1857-mic-allowed';

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const visibility = (v: string) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
const show = () => act(() => { visibility('visible'); document.dispatchEvent(new Event('visibilitychange')); });
const signOut = vi.fn(async () => undefined as unknown);
const HOST = { name: 'Hana', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string) => ({ state, conversationId: null, host: HOST });

/** navigator.locks as the browser has it: every tab shares it; an exclusive holder is alone, the rest wait their turn. */
type LockOptions = { mode?: 'shared' | 'exclusive'; ifAvailable?: boolean };
let holders: { name: string; mode: string }[] = [];
let queue: { name: string; mode: string; go: () => void }[] = [];
const free = (name: string, mode: string) => !holders.some((h) => h.name === name && (mode === 'exclusive' || h.mode === 'exclusive'));
const next = () => {
  while (queue[0] && free(queue[0].name, queue[0].mode)) queue.shift()!.go();
};
const locks = {
  request: async (name: string, { mode = 'exclusive', ifAvailable }: LockOptions, run: (lock: object | null) => unknown) => {
    const me = { name, mode };
    if (ifAvailable && !(queue.length === 0 && free(name, mode))) return run(null);
    await new Promise<void>((go) => {
      queue.push({ ...me, go: () => { holders.push(me); go(); } });
      next();
    });
    try { return await run(me); } finally { holders = holders.filter((h) => h !== me); next(); }
  },
  query: async () => ({ held: holders, pending: queue }),
};

let restoreMic = () => {};
afterEach(() => restoreMic());
beforeEach(() => {
  vi.clearAllMocks();
  restoreMic = allowMicrophone();
  holders = [];
  queue = [];
  forgetGuestCode();
  visibility('visible');
  call.value = null;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
  entry.enterAsGuest.mockResolvedValue(undefined);
  svc.askToJoin.mockResolvedValue(peek('waiting'));
  signOut.mockResolvedValue(undefined);
});

describe('the link is checked before an account is made', () => {
  const toName = () => {
    auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, signOut, refreshProfile: vi.fn(async () => undefined) };
    render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><Routes><Route path="/m/:code" element={<MeetingLinkPage />} /></Routes></MemoryRouter>);
    press('Continue as guest');
    fireEvent.change(screen.getByTestId('door-name-input'), { target: { value: 'Gina' } });
  };

  it('pressed while the link is still being read: waits, and a dead link makes no account', async () => {
    let answer!: (d: unknown) => void;
    svc.peekDoor.mockReturnValue(new Promise((r) => { answer = r; }));
    toName();
    press('Ask to join');
    await settle();
    expect(entry.enterAsGuest).not.toHaveBeenCalled();
    await act(async () => answer({ state: 'gone', hostName: null }));
    expect(await screen.findByText('This meeting link no longer works')).toBeTruthy();
    expect(entry.enterAsGuest).not.toHaveBeenCalled();
    expect(svc.peekDoor).toHaveBeenCalledTimes(1); // the press waits for the look already on its way
  });

  it('the link could not be read: the press reads it, says so when that fails too, and the next press goes on', async () => {
    svc.peekDoor.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ state: 'open', hostName: 'Hana' });
    toName();
    await settle();
    press('Ask to join');
    expect((await screen.findByTestId('door-error')).textContent).toMatch(/couldn't reach the meeting/i);
    expect(entry.enterAsGuest).not.toHaveBeenCalled();
    press('Ask to join');
    await waitFor(() => expect(entry.enterAsGuest).toHaveBeenCalledTimes(1));
    expect(svc.peekDoor).toHaveBeenCalledTimes(3);
  });

  it('the host replaced the link while the door was open: the press reads it again and makes no account', async () => {
    svc.peekDoor.mockResolvedValueOnce({ state: 'open', hostName: 'Hana' }).mockResolvedValue({ state: 'gone', hostName: null });
    toName();
    await settle();
    press('Ask to join');
    expect(await screen.findByText('This meeting link no longer works')).toBeTruthy();
    expect(entry.enterAsGuest).not.toHaveBeenCalled();
  });

  it('control: a link that still works is read once more, and the press goes on', async () => {
    svc.peekDoor.mockResolvedValue({ state: 'open', hostName: 'Hana' });
    toName();
    await settle();
    press('Ask to join');
    await waitFor(() => expect(entry.enterAsGuest).toHaveBeenCalledTimes(1));
    expect(svc.peekDoor).toHaveBeenCalledTimes(2);
  });

  it('"Enter your name to join." goes once they type', async () => {
    svc.peekDoor.mockResolvedValue({ state: 'open', hostName: 'Hana' });
    toName();
    await settle();
    fireEvent.change(screen.getByTestId('door-name-input'), { target: { value: '' } });
    press('Ask to join');
    expect(screen.getByTestId('door-error')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Enter your name'), { target: { value: 'G' } });
    expect(screen.queryByTestId('door-error')).toBeNull();
  });
});

describe('a leftover guest on the home page', () => {
  const guest = (extra: object = {}) => { auth.value = { session: { user: { id: 'h', is_anonymous: true, ...extra } }, signOut }; };
  const at = (path = '/') => render(<MemoryRouter initialEntries={[path]}><HeldSessionGate><div data-testid="page" /></HeldSessionGate></MemoryRouter>);

  it.each(['can_ask', 'gone', 'declined', 'full'])('out of the meeting (%s): the guest session ends in this browser and the page shows', async (state) => {
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockResolvedValue(peek(state));
    signOut.mockImplementation(async () => { auth.value = { session: null, signOut }; });
    const view = at();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(signOut).toHaveBeenCalledWith(expect.objectContaining({ scope: 'local' }));
    view.rerender(<MemoryRouter initialEntries={['/']}><HeldSessionGate><div data-testid="page" /></HeldSessionGate></MemoryRouter>);
    expect(await screen.findByTestId('page')).toBeTruthy();
  });

  it('no meeting remembered: there is nothing to keep', async () => {
    guest();
    at();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  it.each(['member', 'waiting'])('still %s: kept, with the sign-up screen', async (state) => {
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockResolvedValue(peek(state));
    at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('the meeting could not be read, or the sign-out failed: kept', async () => {
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockRejectedValueOnce(new Error('offline'));
    const first = at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
    first.unmount();
    svc.peekMeeting.mockResolvedValue(peek('can_ask'));
    signOut.mockRejectedValue(new Error('lock'));
    at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
  });

  it('the after-call offer is open in another tab: kept, and ends once that screen is gone', async () => {
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockResolvedValue(peek('can_ask'));
    const offer = render(<MemoryRouter><AfterEndOffer ctx={{ held: true, call: { status: 'failed', failure: 'ended' } } as never} /></MemoryRouter>);
    const home = at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
    home.unmount();
    offer.unmount();
    await settle();
    at();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it('another tab uses the guest session at another meeting: kept, whatever this tab remembers', async () => {
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockResolvedValue(peek('gone'));
    const release = holdGuestSession();
    at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
    release();
  });

  it.each([['waiting', true], ['member', true], ['can_ask', true], ['declined', false], ['full', false], ['gone', false]])('a meeting page where the guest is %s: the session is in use = %s, until the page goes', async (state, used) => {
    auth.value = { user: { id: 'h', name: 'Gina' }, session: { user: { id: 'h', is_anonymous: true } }, isLoading: false, sessionChecked: true, signOut, refreshProfile: vi.fn(async () => undefined) };
    svc.peekMeeting.mockResolvedValue({ ...peek(state), conversationId: state === 'member' ? 'c' : null });
    const page = render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><Routes><Route path="/m/:code" element={<MeetingLinkPage />} /></Routes></MemoryRouter>);
    await screen.findByTestId(`meeting-link-${state.replace('_', '-')}`);
    await waitFor(async () => expect(await isGuestSessionInUse()).toBe(used)); // a held lock is freed just after the screen shows
    page.unmount();
    await settle();
    expect(await isGuestSessionInUse()).toBe(false);
  });

  it.each(['pending', 'failed'])('a meeting page that has no answer yet (%s) uses the session too', async (how) => {
    auth.value = { user: { id: 'h', name: 'Gina' }, session: { user: { id: 'h', is_anonymous: true } }, isLoading: false, sessionChecked: true, signOut, refreshProfile: vi.fn(async () => undefined) };
    svc.peekMeeting.mockReturnValue(how === 'pending' ? new Promise(() => undefined) : Promise.reject(new Error('offline')));
    const page = render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><Routes><Route path="/m/:code" element={<MeetingLinkPage />} /></Routes></MemoryRouter>);
    await screen.findByTestId(how === 'pending' ? 'meeting-link-loading' : 'meeting-link-offline');
    expect(await isGuestSessionInUse()).toBe(true);
    page.unmount();
  });

  it('a link that cannot be one does not use the session', async () => {
    auth.value = { user: { id: 'h', name: 'Gina' }, session: { user: { id: 'h', is_anonymous: true } }, isLoading: false, sessionChecked: true, signOut, refreshProfile: vi.fn(async () => undefined) };
    const page = render(<MemoryRouter initialEntries={['/m/bad-code']}><Routes><Route path="/m/:code" element={<MeetingLinkPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('This meeting link no longer works')).toBeTruthy();
    expect(await isGuestSessionInUse()).toBe(false);
    page.unmount();
  });

  it('another tab starts using the session at the last moment, after the look and before the sign-out: kept', async () => {
    guest();
    let release: () => void = () => undefined;
    const asked = vi.spyOn(locks, 'request');
    const query = vi.spyOn(locks, 'query').mockImplementation(async () => {
      const seen = { held: [...holders], pending: [...queue] };
      release = holdGuestSession(); // right after this tab looked
      return seen;
    });
    at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
    expect(asked.mock.calls.filter(([, o]) => o.mode === 'exclusive')).toEqual([['cp-guest-session', { mode: 'exclusive', ifAvailable: true }, expect.any(Function)]]); // it did get as far as the sign-out
    query.mockRestore();
    asked.mockRestore();
    release();
  });

  it('the tab is hidden just as the lock is granted: nothing is signed out until it is shown, and then it looks again', async () => {
    guest();
    const request = locks.request;
    const asked = vi.spyOn(locks, 'request').mockImplementation(async (name, o, run) => {
      if (o.mode === 'exclusive') visibility('hidden');
      return request(name, o, run);
    });
    at();
    await settle();
    expect(asked).toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.queryByTestId('sign-up-to-continue')).toBeNull();
    asked.mockRestore();
    show();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it('the tab is hidden while the browser answers about its locks: the meeting is not read until it is shown', async () => {
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockResolvedValue(peek('gone'));
    const query = vi.spyOn(locks, 'query').mockImplementationOnce(async () => {
      visibility('hidden');
      return { held: [], pending: [] };
    });
    at();
    await settle();
    expect(query).toHaveBeenCalled();
    expect(svc.peekMeeting).not.toHaveBeenCalled();
    show();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(svc.peekMeeting).toHaveBeenCalledTimes(1);
    query.mockRestore();
  });

  it('the meeting read fails because the tab was hidden: it looks again when the tab is shown, no sign-up screen', async () => {
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockImplementationOnce(async () => {
      visibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      throw new Error('Load failed');
    }).mockResolvedValue(peek('gone'));
    at();
    await settle();
    expect(screen.queryByTestId('sign-up-to-continue')).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
    show();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it('the person leaves the home page while the sign-out prepares: it is told to stop', async () => {
    guest();
    const signals: AbortSignal[] = [];
    signOut.mockImplementationOnce((async (o: { whileVisible: AbortSignal }) => {
      signals.push(o.whileVisible);
      await new Promise<void>(() => {});
    }) as never);
    const page = at();
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]!.aborted).toBe(false);
    page.unmount();
    expect(signals[0]!.aborted).toBe(true);
  });

  it('the tab is hidden while the sign-out prepares: it is told to stop, and it starts again when the tab is shown', async () => {
    guest();
    const signals: AbortSignal[] = [];
    let prepared!: () => void;
    signOut.mockImplementationOnce((async (o: { whileVisible: AbortSignal }) => {
      signals.push(o.whileVisible);
      await new Promise<void>((r) => { prepared = r; });
    }) as never);
    at();
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]!.aborted).toBe(false);
    visibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(signals[0]!.aborted).toBe(true);
    show(); // back before the preparation is over: still looked at again, not left on the sign-up screen
    await act(async () => prepared());
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(2));
  });

  it('they left the door while its press waited for another tab: nothing is read and no account is made', async () => {
    let ended: () => void = () => undefined;
    void locks.request('cp-guest-session', { mode: 'exclusive' }, () => new Promise<void>((done) => { ended = done; }));
    auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, signOut, refreshProfile: vi.fn(async () => undefined) };
    svc.peekDoor.mockResolvedValue({ state: 'open', hostName: 'Hana' });
    const door = render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><Routes><Route path="/m/:code" element={<MeetingLinkPage />} /></Routes></MemoryRouter>);
    press('Continue as guest');
    fireEvent.change(screen.getByTestId('door-name-input'), { target: { value: 'Gina' } });
    press('Ask to join');
    await settle();
    const before = svc.peekDoor.mock.calls.length;
    door.unmount();
    ended();
    await settle();
    expect(svc.peekDoor).toHaveBeenCalledTimes(before);
    expect(entry.enterAsGuest).not.toHaveBeenCalled();
  });

  it('the door pressed while the home page is signing out: waits for it, then makes its own account', async () => {
    let ended: () => void = () => undefined;
    guest();
    signOut.mockReturnValue(new Promise<void>((done) => { ended = done; }));
    const home = at();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, signOut, refreshProfile: vi.fn(async () => undefined) };
    svc.peekDoor.mockResolvedValue({ state: 'open', hostName: 'Hana' });
    render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><Routes><Route path="/m/:code" element={<MeetingLinkPage />} /></Routes></MemoryRouter>);
    press('Continue as guest');
    fireEvent.change(screen.getByTestId('door-name-input'), { target: { value: 'Gina' } });
    press('Ask to join');
    await settle();
    expect(entry.enterAsGuest).not.toHaveBeenCalled();
    entry.enterAsGuest.mockImplementation(async () => { expect(await isGuestSessionInUse()).toBe(true); });
    await act(async () => ended());
    await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(1));
    home.unmount();
  });

  it('the tab is hidden while the meeting is read: nothing is signed out until it is shown, and then it looks again', async () => {
    guest();
    rememberGuestCode(CODE);
    let answer: (p: unknown) => void = () => undefined;
    svc.peekMeeting.mockReturnValueOnce(new Promise((done) => { answer = done; })).mockResolvedValue(peek('gone'));
    at();
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledTimes(1));
    visibility('hidden');
    await act(async () => answer(peek('gone')));
    await settle();
    expect(signOut).not.toHaveBeenCalled();
    visibility('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(svc.peekMeeting).toHaveBeenCalledTimes(2);
  });

  it('the sign-out ended nothing: the sign-up screen shows, not an endless loader', async () => {
    guest();
    signOut.mockResolvedValue(undefined);
    at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('a lock still being granted counts; a browser without locks answers no', async () => {
    const { locks } = navigator;
    try {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: { query: async () => ({ held: [], pending: [{ name: 'cp-guest-session' }] }) } });
      expect(await isGuestSessionInUse()).toBe(true);
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      expect(await isGuestSessionInUse()).toBe(false);
      expect(() => holdGuestSession()()).not.toThrow();
    } finally {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
    }
  });

  it('a sign-up email is on its way: kept, the mailed link finishes in this browser', async () => {
    guest({ new_email: 'gina@example.com' });
    at();
    expect(await screen.findByTestId('sign-up-to-continue')).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('a hidden tab asks nothing until it is looked at', async () => {
    visibility('hidden');
    guest();
    rememberGuestCode(CODE);
    svc.peekMeeting.mockResolvedValue(peek('can_ask'));
    at();
    await settle();
    expect(svc.peekMeeting).not.toHaveBeenCalled();
    await act(async () => { visibility('visible'); document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledTimes(1));
  });

  it('control: any other page keeps "Sign up to continue" and asks nothing', async () => {
    guest();
    rememberGuestCode(CODE);
    at('/feed');
    await settle();
    expect(screen.getByTestId('sign-up-to-continue')).toBeTruthy();
    expect(svc.peekMeeting).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });
});

it('a call at its time limit says so without a wrong number', () => {
  expect(ROOM_CALL_COPY.ends.time_limit).toBe('The call ended: it reached its time limit.');
  expect(ROOM_CALL_COPY.serverEnds.hour).toBe('The call ended: it reached its time limit.');
});

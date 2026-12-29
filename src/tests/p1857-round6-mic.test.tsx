/**
 * @file p1857-round6-mic.test.tsx
 * @description P1857 round 6, D84, the page: before the browser asks about the microphone, the meeting-link page asks, as Google
 * Meet does. The engine side (a join without a microphone) is p1857-round6-mic.test.ts.
 * Changed (round 8, D105): the question opens with the ask and the wait step instead of at the press of "Ask to join" (the
 * signed-out door keeps the press), so its answer no longer asks to join; blocked or not asked, the microphone reads "Allow
 * microphone", not "Blocked"; and an allowed one is opened, so its button is on only while sound comes in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn(), peekDoor: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
const sb = vi.hoisted(() => ({
  session: null as null | { user: { id: string; is_anonymous: boolean } },
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: sb.getSession, signInAnonymously: sb.signInAnonymously }, rpc: sb.rpc } }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn() } }));
const callMock = vi.hoisted(() => ({ start: vi.fn(() => Promise.resolve()), screenOpen: false }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => callMock }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { forgetGuestCode } from '@/app/data/guest-scope';

const CODE = 'A'.repeat(22);
const host = { name: 'Ada Lovelace', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string) => ({ state, conversationId: null, host });
const WAIT = 'Please wait until a meeting host brings you into the call';

/** What the browser says about the microphone, and the listeners a change is told to. */
const perm = { state: 'prompt' as 'prompt' | 'granted' | 'denied', listeners: new Set<() => void>() };
const stops: ReturnType<typeof vi.fn>[] = [];
const getUserMedia = vi.fn();
const fakeStream = () => {
  const stop = vi.fn();
  stops.push(stop);
  return { getTracks: () => [{ stop }], getVideoTracks: () => [{ stop }], getAudioTracks: () => [{ stop }] } as unknown as MediaStream;
};
const blocked = () => Object.assign(new Error('x'), { name: 'NotAllowedError' });
const setNav = (key: string, value: unknown) => Object.defineProperty(navigator, key, { value, configurable: true });
const changePermission = (to: typeof perm.state) => act(() => { perm.state = to; perm.listeners.forEach((fn) => fn()); });

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/m/${CODE}`]}>
      <Routes>
        <Route path="/m/:code" element={<MeetingLinkPage />} />
        <Route path="*" element={<div data-testid="elsewhere" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const camera = () => screen.getByRole('button', { name: /^turn (on|off) camera$/i });
const mic = () => screen.getByRole('button', { name: /^(turn (on|off)|allow) microphone$/i });
const askButton = () => screen.queryByRole('button', { name: 'Ask to join' });
const allow = () => screen.getByTestId('mic-question-allow');
const without = () => screen.getByTestId('mic-question-without');
const signedIn = async () => {
  auth.value = { user: { id: 'u1', name: 'Grace Hopper' }, isLoading: false, sessionChecked: true };
  renderPage();
  await screen.findByText('Ada Lovelace invited you to a meeting');
};
/** D105: it opens by itself, in the place of "Ask to join". */
const question = () => screen.findByTestId('mic-question');
const micIs = (on: boolean) => waitFor(() => expect(mic().getAttribute('aria-pressed')).toBe(String(on)));
const press = async () => { fireEvent.click(askButton()!); await act(async () => {}); };

beforeEach(() => {
  vi.clearAllMocks();
  stops.length = 0;
  perm.state = 'prompt';
  perm.listeners.clear();
  forgetGuestCode();
  setNav('permissions', {
    query: async () => ({
      get state() { return perm.state; },
      addEventListener: (_t: string, fn: () => void) => perm.listeners.add(fn),
      removeEventListener: (_t: string, fn: () => void) => perm.listeners.delete(fn),
    }),
  });
  setNav('mediaDevices', { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput', label: '' }, { kind: 'videoinput', label: '' }] });
  getUserMedia.mockReset();
  svc.askToJoin.mockReset();
  getUserMedia.mockImplementation(async () => fakeStream());
  svc.peekMeeting.mockResolvedValue(peek('can_ask'));
  svc.askToJoin.mockResolvedValue(peek('waiting'));
  svc.cancelAsk.mockResolvedValue(undefined);
  svc.peekDoor.mockResolvedValue({ state: 'open', hostName: 'Ada' });
  sb.session = null;
  sb.getSession.mockImplementation(async () => ({ data: { session: sb.session } }));
  sb.signInAnonymously.mockImplementation(async () => { sb.session = { user: { id: 'held-1', is_anonymous: true } }; return { data: {}, error: null }; });
  sb.rpc.mockResolvedValue({ data: { id: 'held-1' }, error: null });
});
afterEach(() => { cleanup(); delete (navigator as unknown as Record<string, unknown>).permissions; });

describe('D84: the question before the browser\'s own', () => {
  it('not asked yet: one question stands in the button\'s place as soon as the step opens, with one filled button, and asks nobody yet', async () => {
    await signedIn();
    expect(await question()).toBeInTheDocument();
    expect(askButton()).toBeNull();
    expect(allow()).toHaveTextContent('Allow microphone and camera');
    expect(without()).toHaveTextContent('Continue without');
    // One filled button: Allow is filled, Continue without is bordered.
    expect(allow().className).toMatch(/bg-/);
    expect(without().className).not.toBe(allow().className);
    expect(svc.askToJoin).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    // D105: not allowed yet is never shown as on.
    expect(mic().getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('guest-hint')).toHaveTextContent('Allow microphone');
  });

  it('already allowed or already blocked: no question, the press asks to join', async () => {
    for (const state of ['granted', 'denied'] as const) {
      perm.state = state;
      svc.askToJoin.mockClear();
      await signedIn();
      await press();
      expect(screen.queryByTestId('mic-question')).toBeNull();
      await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(1));
      cleanup();
    }
  });

  // Changed (P1955, founder 2026-12-29): the answer is the press that asks to join; "Ask to join" came back for a second one.
  it('Allow asks for both, stops what it opened, never turns the camera on, and asks to join', async () => {
    await signedIn();
    await question();
    await act(async () => { fireEvent.click(allow()); });
    expect(getUserMedia.mock.calls).toEqual([[{ audio: true, video: true }], [{ audio: true }]]); // the second hears it (D105)
    expect(stops[0]).toHaveBeenCalled();
    expect(stops[1]).not.toHaveBeenCalled();
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    expect(svc.askToJoin.mock.calls).toEqual([[CODE]]);
    expect(screen.queryByTestId('guest-preview')).toBeNull();
    expect(camera().getAttribute('aria-pressed')).toBe('false');
    await micIs(true);
  });

  it('Allow falls back to the microphone alone when the camera cannot be had', async () => {
    getUserMedia.mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { name: 'NotFoundError' }); });
    await signedIn();
    await question();
    await act(async () => { fireEvent.click(allow()); });
    expect(getUserMedia).toHaveBeenNthCalledWith(1, { audio: true, video: true });
    expect(getUserMedia).toHaveBeenNthCalledWith(2, { audio: true });
    await micIs(true);
    expect(stops[0]).toHaveBeenCalled(); // the question's own; the one that hears stays open
  });

  it('Continue without, pressed while the browser asks for both: a refusal after it brings no second question', async () => {
    let refuse: () => void = () => undefined;
    getUserMedia.mockImplementationOnce(() => new Promise((_, reject) => { refuse = () => reject(blocked()); }));
    await signedIn();
    await question();
    fireEvent.click(allow());
    await act(async () => {});
    fireEvent.click(without());
    await act(async () => { refuse(); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    expect(svc.askToJoin).toHaveBeenCalledTimes(1);
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('Back while the browser asks: the press goes nowhere, makes no guest account and asks nothing more', async () => {
    auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, refreshProfile: vi.fn(async () => undefined) };
    renderPage();
    fireEvent.click(await screen.findByTestId('door-continue-guest'));
    fireEvent.change(screen.getByTestId('door-name-input'), { target: { value: 'Grace' } });
    let refuse: () => void = () => undefined;
    getUserMedia.mockImplementationOnce(() => new Promise((_, reject) => { refuse = () => reject(blocked()); }));
    fireEvent.click(screen.getByTestId('door-ask'));
    fireEvent.click(await screen.findByTestId('mic-question-allow'));
    const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 360)); }); // P1955: a quicker press is a double click
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Other ways to join' }));
    await act(async () => { refuse(); });
    expect(screen.getByTestId('door-continue-guest')).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
    expect(svc.askToJoin).not.toHaveBeenCalled();
    // The next press starts over, with the question.
    await settled();
    fireEvent.click(screen.getByTestId('door-continue-guest'));
    expect(screen.queryByTestId('mic-question')).toBeNull();
    fireEvent.click(screen.getByTestId('door-ask'));
    expect(await screen.findByTestId('mic-question')).toBeInTheDocument();
  });

  it('Continue without stays: a microphone blocked meanwhile and allowed again does not come on by itself', async () => {
    await signedIn();
    await question();
    await changePermission('denied');
    fireEvent.click(without());
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    await changePermission('granted');
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('the browser\'s yes lapsed while they waited: the tile shows the microphone off, so being let in does not make the browser ask; without a lapse it stays on', async () => {
    for (const lapses of [true, false]) {
      callMock.start.mockClear();
      perm.state = 'granted';
      let letIn: (p: object) => void = () => undefined;
      svc.askToJoin.mockImplementationOnce(() => new Promise((resolve) => { letIn = resolve; }));
      await signedIn();
      await press();
      if (lapses) await changePermission('prompt');
      await micIs(!lapses);
      await act(async () => { letIn({ ...peek('member'), conversationId: 'conv-1' }); });
      expect(callMock.start).toHaveBeenCalledTimes(1);
      expect(callMock.start).toHaveBeenCalledWith('conv-1', { muted: lapses, camera: false, micOptional: true, ...(lapses && { unpressed: true }) });
      cleanup();
    }
  });

  it('the waiting page opened again in a browser that was never asked: being let in does not make the browser ask', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      auth.value = { user: { id: 'u1', name: 'Grace Hopper' }, isLoading: false, sessionChecked: true };
      svc.peekMeeting.mockResolvedValue(peek('waiting'));
      renderPage();
      expect(await screen.findByText(WAIT)).toBeInTheDocument();
      await waitFor(() => expect(mic().getAttribute('aria-pressed')).toBe('false'));
      expect(getUserMedia).not.toHaveBeenCalled();
      svc.peekMeeting.mockResolvedValue({ ...peek('member'), conversationId: 'conv-1' });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(callMock.start).toHaveBeenCalledWith('conv-1', { muted: true, camera: false, micOptional: true, unpressed: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('let in on a page opened again before the browser\'s setting was read: the join may not make the browser ask', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const permissions = navigator.permissions;
    setNav('permissions', { query: () => new Promise(() => undefined) }); // the browser has not answered yet
    try {
      auth.value = { user: { id: 'u1', name: 'Grace Hopper' }, isLoading: false, sessionChecked: true };
      svc.peekMeeting.mockResolvedValue(peek('waiting'));
      renderPage();
      expect(await screen.findByText(WAIT)).toBeInTheDocument();
      svc.peekMeeting.mockResolvedValue({ ...peek('member'), conversationId: 'conv-1' });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(callMock.start).toHaveBeenCalledWith('conv-1', expect.objectContaining({ micOptional: true, unpressed: true }));
    } finally {
      setNav('permissions', permissions);
      vi.useRealTimers();
    }
  });

  it('blocked, then reset to "ask" while they wait: the microphone stays off', async () => {
    perm.state = 'denied';
    await signedIn();
    await waitFor(() => expect(screen.getByTestId('guest-hint')).toHaveTextContent('Allow microphone'));
    await press();
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    await changePermission('prompt');
    expect(screen.queryByTestId('guest-unblock')).toBeNull();
    expect(screen.getByTestId('guest-hint')).toHaveTextContent('Allow microphone');
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('the tile\'s own microphone answers the question and asks nobody to be let in: "Ask to join" is still theirs to press (P1955)', async () => {
    getUserMedia.mockImplementation(async () => { perm.state = 'granted'; return fakeStream(); });
    await signedIn();
    await question();
    await act(async () => { fireEvent.click(mic()); });
    await micIs(true);
    expect(screen.queryByTestId('mic-question')).toBeNull();
    expect(svc.askToJoin).not.toHaveBeenCalled();
    await press();
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    expect(svc.askToJoin).toHaveBeenCalledTimes(1);
  });

  it('the yes was taken back after the question, with the microphone off: turning it on in the tile asks the browser again', async () => {
    getUserMedia.mockImplementation(async () => { perm.state = 'granted'; return fakeStream(); });
    await signedIn();
    await question();
    await act(async () => { fireEvent.click(allow()); });
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    await micIs(true);
    fireEvent.click(mic());
    expect(mic().getAttribute('aria-pressed')).toBe('false');
    await changePermission('prompt');
    getUserMedia.mockClear();
    await act(async () => { fireEvent.click(mic()); });
    expect(getUserMedia.mock.calls).toEqual([[{ audio: true }], [{ audio: true }]]); // the asking, then the hearing (D105)
    await micIs(true);
  });

  it('a yes got by a press here stands: being let in is a plain join, also in a browser that still answers "not asked"', async () => {
    let letIn: (p: object) => void = () => undefined;
    svc.askToJoin.mockImplementationOnce(() => new Promise((resolve) => { letIn = resolve; }));
    await signedIn();
    await question();
    await act(async () => { fireEvent.click(allow()); });
    await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(1));
    await act(async () => { letIn({ ...peek('member'), conversationId: 'conv-1' }); });
    expect(callMock.start).toHaveBeenCalledWith('conv-1', { muted: false, camera: false, micOptional: true });
  });

  it('refused in the browser: they can still ask to join, the microphone is off, "Allow microphone" and the line on how to undo it show', async () => {
    getUserMedia.mockImplementation(async () => { perm.state = 'denied'; throw blocked(); });
    await signedIn();
    await question();
    await act(async () => { fireEvent.click(allow()); });
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    expect(svc.askToJoin).toHaveBeenCalledTimes(1);
    expect(mic().getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => expect(screen.getByTestId('guest-hint')).toHaveTextContent('Allow microphone'));
    expect(screen.getByTestId('guest-unblock')).toHaveTextContent('To undo it');
  });

  it('Continue without: the microphone and the camera are off, and stops a camera that was on', async () => {
    await signedIn();
    fireEvent.click(camera());
    await screen.findByTestId('guest-preview');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const cameraStop = stops[0]!;
    expect(cameraStop).not.toHaveBeenCalled();
    await question();
    fireEvent.click(without());
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(cameraStop).toHaveBeenCalled();
    expect(screen.queryByTestId('guest-preview')).toBeNull();
    expect(camera().getAttribute('aria-pressed')).toBe('false');
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('a second press in the same visit asks nothing, from the other "Ask to join" button too', async () => {
    await signedIn();
    await question();
    fireEvent.click(without());
    await screen.findByText(WAIT);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(askButton()).not.toBeNull());
    await press();
    expect(screen.queryByTestId('mic-question')).toBeNull();
    await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(2));
  });

  it('after "Continue without" the tile\'s microphone asks the browser at the press; a yes turns it on, a refusal leaves it off', async () => {
    await signedIn();
    await question();
    fireEvent.click(without());
    await screen.findByText(WAIT);
    expect(mic().getAttribute('aria-pressed')).toBe('false');
    expect(getUserMedia).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(mic()); });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    await micIs(true);
    const asked = getUserMedia.mock.calls.length;
    fireEvent.click(mic()); // off again by hand, which asks nothing
    expect(getUserMedia).toHaveBeenCalledTimes(asked);
    expect(stops.every((s) => s.mock.calls.length > 0)).toBe(true); // and nothing stays open
  });

  it('the tile\'s microphone press refused after "Continue without" leaves it off', async () => {
    await signedIn();
    await question();
    fireEvent.click(without());
    await screen.findByText(WAIT);
    getUserMedia.mockImplementationOnce(async () => { perm.state = 'denied'; throw blocked(); });
    await act(async () => { fireEvent.click(mic()); });
    await waitFor(() => expect(screen.getByTestId('guest-unblock')).toHaveTextContent('To undo it'));
    expect(screen.getByTestId('guest-hint')).toHaveTextContent('Allow microphone');
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('"Allow microphone" follows the browser\'s setting while the page is open: a change to blocked sets it, a change back clears it', async () => {
    perm.state = 'granted';
    await signedIn();
    expect(screen.queryByTestId('guest-hint')).toBeNull();
    await waitFor(() => expect(perm.listeners.size).toBe(1));
    changePermission('denied');
    await waitFor(() => expect(screen.getByTestId('guest-hint')).toHaveTextContent('Allow microphone'));
    expect(mic().getAttribute('aria-pressed')).toBe('false');
    changePermission('granted');
    await waitFor(() => expect(screen.queryByTestId('guest-hint')).toBeNull());
    await micIs(true);
  });

  it('a browser that cannot say counts as not asked', async () => {
    delete (navigator as unknown as Record<string, unknown>).permissions;
    setNav('mediaDevices', { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput', label: '' }] });
    await signedIn();
    expect(await question()).toBeInTheDocument();
  });
});

describe('D84: the door checks the name first', () => {
  const door = () => {
    auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, refreshProfile: vi.fn(async () => { auth.value = { ...auth.value, session: sb.session, user: { id: 'held-1', name: 'Gina' } }; }) };
    renderPage();
  };

  it('a blank name is refused in place with no question; a name opens the question, and nothing is made before the answer', async () => {
    door();
    fireEvent.click(await screen.findByRole('button', { name: 'Join as guest' }));
    fireEvent.change(screen.getByLabelText('Enter your name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByTestId('door-error')).toHaveTextContent('Enter your name to join.');
    expect(screen.queryByTestId('mic-question')).toBeNull();
    fireEvent.change(screen.getByLabelText('Enter your name'), { target: { value: 'Gina' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByTestId('mic-question')).toBeInTheDocument();
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
    fireEvent.click(without());
    await waitFor(() => expect(sb.signInAnonymously).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(WAIT)).toBeInTheDocument();
  });
});

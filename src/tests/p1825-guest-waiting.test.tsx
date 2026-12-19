/**
 * @file p1825-guest-waiting.test.tsx
 * @description P1825 section 2: the guest waits like in Meet (own tile, mic and camera choices, the waiting line, Cancel), the page
 * opens only the camera and only when turned on, every track it opened is stopped when waiting ends, and a guest who is
 * let in joins with the two choices after the tracks are stopped.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn() } }));
const callMock = vi.hoisted(() => ({
  start: vi.fn((..._a: unknown[]) => Promise.resolve()),
}));
// A NEW context object on every call, as the real provider hands out on every render.
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => ({ ...callMock }) }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div data-testid="focus-header" /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { allowMicrophone } from '@/tests/helpers/p1857-mic-allowed';

const CODE = 'A'.repeat(22);
const WAIT = 'Please wait until a meeting host brings you into the call';
const host = { name: 'Ada Lovelace', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string, extra: Record<string, unknown> = {}) => ({ state, conversationId: null, host, ...extra });

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
const tree = () => (
  <MemoryRouter initialEntries={[`/m/${CODE}`]}>
    <Routes>
      <Route path="/m/:code" element={<MeetingLinkPage />} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>
);
function renderAt() {
  return render(tree());
}

let view: ReturnType<typeof render> | null = null;
function cleanupRender() {
  view?.unmount();
}
const stops: ReturnType<typeof vi.fn>[] = [];
const getUserMedia = vi.fn();
function fakeStream() {
  const stop = vi.fn();
  stops.push(stop);
  return { getTracks: () => [{ stop }], getVideoTracks: () => [{ stop }] } as unknown as MediaStream;
}
const stopped = () => stops.filter((s) => s.mock.calls.length > 0).length;

function setNav(key: string, value: unknown) {
  Object.defineProperty(navigator, key, { value, configurable: true });
}

let restoreMic = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  restoreMic = allowMicrophone();
  Object.values(svc).forEach((m) => m.mockReset());
  callMock.start.mockReset();
  callMock.start.mockResolvedValue(undefined);
  stops.length = 0;
  auth.value = { user: { id: 'u1', name: 'Grace Hopper' }, isLoading: false, sessionChecked: true };
  getUserMedia.mockImplementation(async () => fakeStream());
  setNav('mediaDevices', { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput' }, { kind: 'videoinput' }] });
});
afterEach(() => { vi.useRealTimers(); restoreMic(); });

async function waitingScreen() {
  vi.useFakeTimers({ shouldAdvanceTime: true }); // before render, so the 4 s poll runs on the fake clock
  svc.peekMeeting.mockResolvedValueOnce(peek('waiting'));
  view = renderAt();
  await screen.findByText(WAIT);
  await act(async () => {}); // passive effects flushed, as before any real press
}
// P1857 D59: the tile also carries the device menus ("Camera", "Microphone and speaker"), so the toggles are matched by their full names.
const camera = () => screen.getByRole('button', { name: /^turn (on|off) camera$/i });
const mic = () => screen.getByRole('button', { name: /^turn (on|off) microphone$/i });
async function cameraOn() {
  fireEvent.click(camera());
  await screen.findByTestId('guest-preview');
}
/** The next poll answers `next`; advances the 4 s poll. */
async function poll(next: unknown) {
  svc.peekMeeting.mockResolvedValue(next);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4100);
  });
}

describe('P1825 guest waiting screen', () => {
  it('shows the own tile (initials), mic on, camera off, the exact line and Cancel', async () => {
    await waitingScreen();
    expect(screen.getByTestId('guest-tile').textContent).toContain('GH');
    expect(screen.queryByTestId('guest-preview')).toBeNull();
    expect(mic().getAttribute('aria-pressed')).toBe('true');
    expect(camera().getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('status').textContent).toBe(WAIT);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(getUserMedia).not.toHaveBeenCalled(); // waiting alone opens no device
  });

  it('camera on asks for the video only and shows the preview', async () => {
    await waitingScreen();
    await cameraOn();
    expect(getUserMedia).toHaveBeenCalledWith({ video: true });
    expect(camera().getAttribute('aria-pressed')).toBe('true');
  });

  it('a second camera press while the first is still opening cancels it: no preview, toggle off, late stream stopped', async () => {
    let resolveMedia: (s: MediaStream) => void = () => undefined;
    getUserMedia.mockImplementationOnce(() => new Promise<MediaStream>((r) => { resolveMedia = r; }));
    await waitingScreen();
    fireEvent.click(camera());
    fireEvent.click(camera());
    await act(async () => { resolveMedia(fakeStream()); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('guest-preview')).toBeNull();
    expect(camera().getAttribute('aria-pressed')).toBe('false');
    expect(stopped()).toBe(1);
  });

  it('the blocked microphone toggle is marked aria-disabled', async () => {
    setNav('permissions', { query: async () => ({ state: 'denied' }) });
    await waitingScreen();
    await waitFor(() => expect(mic().getAttribute('aria-disabled')).toBe('true'));
  });

  it('camera refused shows Blocked and the toggle stays off', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    await waitingScreen();
    fireEvent.click(camera());
    expect((await screen.findByTestId('guest-hint')).textContent).toBe('Blocked');
    expect(camera().getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText(WAIT)).toBeTruthy();
  });

  it('no camera shows "No camera"', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotFoundError' }));
    await waitingScreen();
    fireEvent.click(camera());
    expect((await screen.findByTestId('guest-hint')).textContent).toBe('No camera');
  });

  it('a microphone the browser reports denied shows off with Blocked, and never opens the microphone', async () => {
    setNav('permissions', { query: async () => ({ state: 'denied' }) });
    await waitingScreen();
    await waitFor(() => expect(mic().getAttribute('aria-pressed')).toBe('false'));
    expect(screen.getByTestId('guest-hint').textContent).toBe('Blocked');
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('no audio input shows off with "No microphone"', async () => {
    setNav('mediaDevices', { getUserMedia, enumerateDevices: async () => [{ kind: 'videoinput' }] });
    await waitingScreen();
    await waitFor(() => expect(screen.getByTestId('guest-hint').textContent).toBe('No microphone'));
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('tracks are stopped after Cancel succeeds', async () => {
    svc.cancelAsk.mockResolvedValue(undefined);
    await waitingScreen();
    svc.peekMeeting.mockResolvedValue(peek('can_ask'));
    await cameraOn();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('button', { name: 'Ask to join' });
    await act(async () => {}); // the unmount's cleanup effect
    expect(stopped()).toBe(1);
  });

  it('a failed Cancel keeps the screen and its tracks', async () => {
    svc.cancelAsk.mockRejectedValue(new Error('x'));
    await waitingScreen();
    await cameraOn();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByTestId('meeting-link-error');
    expect(screen.getByTestId('guest-preview')).toBeTruthy();
    expect(stopped()).toBe(0);
  });

  it.each([
    ['declined', 'meeting-link-declined'],
    ['full', 'meeting-link-full'],
    ['gone', 'meeting-link-gone'],
  ])('tracks are stopped when a poll returns %s', async (state, testId) => {
    await waitingScreen();
    await cameraOn();
    await poll(peek(state));
    await screen.findByTestId(testId);
    expect(stopped()).toBe(1);
  });

  it('tracks are stopped on unmount', async () => {
    await waitingScreen();
    await cameraOn();
    cleanupRender();
    expect(stopped()).toBe(1);
  });

  it('a camera that opens after the guest left is stopped at once', async () => {
    let resolve!: (s: MediaStream) => void;
    getUserMedia.mockImplementation(() => new Promise<MediaStream>((r) => (resolve = r)));
    await waitingScreen();
    fireEvent.click(camera());
    cleanupRender();
    await act(async () => resolve(fakeStream()));
    expect(stopped()).toBe(1);
  });

  it('let in: the tracks are stopped BEFORE the call starts, which gets the two choices', async () => {
    let stoppedAtStart = -1;
    callMock.start.mockImplementation(() => {
      stoppedAtStart = stopped();
      return Promise.resolve();
    });
    await waitingScreen();
    await cameraOn();
    await poll(peek('member', { conversationId: 'conv-9' }));
    await waitFor(() => expect(callMock.start).toHaveBeenCalled());
    expect(stoppedAtStart).toBe(1);
    expect(callMock.start).toHaveBeenCalledWith('conv-9', { muted: false, camera: true, micOptional: true });
  });

  it('let in with the mic turned off joins muted, camera off', async () => {
    await waitingScreen();
    fireEvent.click(mic());
    await poll(peek('member', { conversationId: 'conv-9' }));
    await waitFor(() => expect(callMock.start).toHaveBeenCalledWith('conv-9', { muted: true, camera: false, micOptional: true }));
  });

  it('Cancel racing the admit: the follow-up look says member, and the guest still joins with the mic off', async () => {
    svc.cancelAsk.mockResolvedValue(undefined);
    await waitingScreen();
    fireEvent.click(mic());
    let answer!: (p: unknown) => void;
    svc.peekMeeting.mockImplementation(() => new Promise((r) => (answer = r))); // the follow-up look, answered late
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('button', { name: 'Ask to join' }); // the waiting screen is gone
    await act(async () => {});
    expect(callMock.start).not.toHaveBeenCalled();
    await act(async () => answer(peek('member', { conversationId: 'conv-9' })));
    await waitFor(() => expect(callMock.start).toHaveBeenCalledWith('conv-9', { muted: true, camera: false, micOptional: true }));
  });

  it('a guest who never waited joins with a plain start', async () => {
    svc.peekMeeting.mockResolvedValueOnce(peek('member', { conversationId: 'conv-9' }));
    renderAt();
    await waitFor(() => expect(callMock.start).toHaveBeenCalled());
    expect(callMock.start).toHaveBeenCalledWith('conv-9', { micOptional: true, unpressed: true }); // P1857 D84: no device choice of theirs, and a refusal keeps nobody out
  });

  it('following an in-app link to another meeting starts a fresh screen: the first meeting\'s camera and mic choices never carry over', async () => {
    const { Link } = await import('react-router-dom');
    const CODE_B = 'B'.repeat(22);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    svc.peekMeeting.mockResolvedValueOnce(peek('waiting'));
    view = render(
      <MemoryRouter initialEntries={[`/m/${CODE}`]}>
        <Link to={`/m/${CODE_B}`}>go to B</Link>
        <Routes>
          <Route path="/m/:code" element={<MeetingLinkPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(WAIT);
    await act(async () => {});
    await cameraOn();
    fireEvent.click(mic());
    svc.peekMeeting.mockReset();
    svc.peekMeeting.mockResolvedValue(peek('member', { conversationId: 'conv-B' }));
    fireEvent.click(screen.getByText('go to B'));
    await waitFor(() => expect(callMock.start).toHaveBeenCalledWith('conv-B', { micOptional: true, unpressed: true }));
    expect(callMock.start).not.toHaveBeenCalledWith('conv-B', expect.objectContaining({ muted: expect.anything() }));
  });

  it('a look at meeting A answered after the guest followed a link to B is ignored: A is never started and the page stays on B', async () => {
    const { Link } = await import('react-router-dom');
    const CODE_B = 'B'.repeat(22);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    svc.peekMeeting.mockResolvedValueOnce(peek('waiting'));
    view = render(
      <MemoryRouter initialEntries={[`/m/${CODE}`]}>
        <Link to={`/m/${CODE_B}`}>go to B</Link>
        <Routes>
          <Route path="/m/:code" element={<MeetingLinkPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(WAIT);
    await act(async () => {});
    let answerA!: (p: unknown) => void;
    svc.peekMeeting.mockImplementationOnce(() => new Promise((r) => (answerA = r))); // A's poll, in flight
    await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
    svc.peekMeeting.mockResolvedValue(peek('waiting')); // B: waiting too
    fireEvent.click(screen.getByText('go to B'));
    await act(async () => {});
    await screen.findByText(WAIT);
    await act(async () => answerA(peek('member', { conversationId: 'conv-A' })));
    await act(async () => {});
    expect(callMock.start).not.toHaveBeenCalledWith('conv-A', expect.anything());
    expect(callMock.start).not.toHaveBeenCalled();
    expect(screen.queryByTestId('where')).toBeNull();
    expect(screen.getByText(WAIT)).toBeTruthy();
  });

  it('the call context changing while waiting leaves the screen alone: no new look, camera on, mic off', async () => {
    await waitingScreen();
    await cameraOn();
    fireEvent.click(mic());
    expect(svc.peekMeeting).toHaveBeenCalledTimes(1);
    await act(async () => view!.rerender(tree())); // the mocked useRoomCall now returns a new object
    await act(async () => {});
    expect(svc.peekMeeting).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('guest-preview')).toBeTruthy();
    expect(camera().getAttribute('aria-pressed')).toBe('true');
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('P1857 D49: the inviter\'s name stands above the tile, there is no logo loader, and the page is the call\'s dark stage', async () => {
    await waitingScreen();
    const heading = screen.getByRole('heading', { name: 'Ada Lovelace invited you to a meeting' });
    expect(heading.compareDocumentPosition(screen.getByTestId('guest-tile')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[aria-label="Loading"]')).toBeNull();
    expect(screen.getByRole('status').querySelector('[data-testid="guest-waiting-spinner"]')).toBeTruthy();
    expect(screen.getByTestId('meeting-link-stage').className).toContain('bg-neutral-900');
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toContain('border-blue-500'); // blue-bordered on dark, never white
    expect(screen.getByRole('button', { name: 'Cancel' }).className).not.toContain('hover:bg-blue-100'); // nor light blue under the mouse
  });

  it('P1857 D49: the toggles are the tray\'s round buttons: neutral while on, filled light while off', async () => {
    await waitingScreen();
    expect(mic().className).toContain('rounded-full');
    expect(mic().className).toContain('bg-white/15');
    expect(camera().className).toContain('bg-white text-neutral-900');
  });
});


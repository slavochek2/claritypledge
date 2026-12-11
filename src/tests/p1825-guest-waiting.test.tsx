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
  call: { toggleCamera: vi.fn(() => Promise.resolve()) },
}));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => callMock }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div data-testid="focus-header" /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';

const CODE = 'A'.repeat(22);
const WAIT = 'Please wait until a meeting host brings you into the call';
const host = { name: 'Ada Lovelace', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string, extra: Record<string, unknown> = {}) => ({ state, conversationId: null, host, ...extra });

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
function renderAt() {
  return render(
    <MemoryRouter initialEntries={[`/m/${CODE}`]}>
      <Routes>
        <Route path="/m/:code" element={<MeetingLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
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

beforeEach(() => {
  vi.clearAllMocks();
  Object.values(svc).forEach((m) => m.mockReset());
  callMock.start.mockReset();
  callMock.start.mockResolvedValue(undefined);
  callMock.call.toggleCamera.mockClear();
  stops.length = 0;
  auth.value = { user: { id: 'u1', name: 'Grace Hopper' }, isLoading: false, sessionChecked: true };
  getUserMedia.mockImplementation(async () => fakeStream());
  setNav('mediaDevices', { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput' }, { kind: 'videoinput' }] });
  setNav('permissions', { query: async () => ({ state: 'prompt' }) });
});
afterEach(() => vi.useRealTimers());

async function waitingScreen() {
  vi.useFakeTimers({ shouldAdvanceTime: true }); // before render, so the 4 s poll runs on the fake clock
  svc.peekMeeting.mockResolvedValueOnce(peek('waiting'));
  view = renderAt();
  await screen.findByText(WAIT);
  await act(async () => {}); // passive effects flushed, as before any real press
}
const camera = () => screen.getByRole('button', { name: /camera/i });
const mic = () => screen.getByRole('button', { name: /microphone/i });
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
    expect(callMock.start).toHaveBeenCalledWith('conv-9', { muted: false });
    // The camera choice: turned on through the call's own toggle once the join is done.
    await waitFor(() => expect(callMock.call.toggleCamera).toHaveBeenCalledTimes(1));
  });

  it('let in with the mic turned off joins muted, camera off', async () => {
    await waitingScreen();
    fireEvent.click(mic());
    await poll(peek('member', { conversationId: 'conv-9' }));
    await waitFor(() => expect(callMock.start).toHaveBeenCalledWith('conv-9', { muted: true }));
    await act(async () => undefined);
    expect(callMock.call.toggleCamera).not.toHaveBeenCalled();
  });
});


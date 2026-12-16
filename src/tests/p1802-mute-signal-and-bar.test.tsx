/**
 * @file p1802-mute-signal-and-bar.test.tsx
 * @description P1802: the mute signal on its own (several calls in a tab, a closed tab, a bad stored value, the refresh
 * that keeps a hidden muted tab's entry alive), the pause rule's mute reason, and what the person's bar says while muted.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockUseRoomCapture = vi.fn();
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => mockUseRoomCapture() }));
vi.mock('@/app/contexts/offline-status-context', () => ({ useConnectivity: () => ({ offline: false }) }));
vi.mock('@/app/data/room-transcription-state', () => ({ getMyRoomStates: vi.fn(async () => new Map()) }));

import {
  CALL_MUTE_STORAGE_KEY, ENTRY_TTL_MS, REFRESH_MS, callMuteTabIdForTests, callMuted, resetCallMuteSignalForTests, setCallMuted,
  subscribeCallMuted,
} from '@/lib/audio/call-mute-signal';
import { decidePauseTransition } from '@/app/contexts/room-capture-core';
import { RoomCaptureBar } from '@/app/components/session/room-capture-bar';
import { PauseResumeButton } from '@/app/components/session/capture-controls';
import { SHORT, STATUS } from '@/app/components/session/capture-status';

const stored = () => JSON.parse(localStorage.getItem(CALL_MUTE_STORAGE_KEY) ?? '{}') as Record<string, number>;

beforeEach(() => {
  localStorage.clear();
  resetCallMuteSignalForTests();
  mockUseRoomCapture.mockReset();
});
afterEach(() => {
  resetCallMuteSignalForTests();
  vi.useRealTimers();
});

describe('P1802: the mute signal', () => {
  it('two calls in one tab: muted while either is; listeners hear each change once', () => {
    const a = Symbol('a');
    const b = Symbol('b');
    const heard = vi.fn();
    const off = subscribeCallMuted(heard);
    heard.mockClear();
    setCallMuted(a, true);
    setCallMuted(b, true);
    setCallMuted(a, false);
    expect(callMuted(), 'b is still muted').toBe(true);
    setCallMuted(b, false);
    expect(callMuted()).toBe(false);
    expect(heard, 'muted, then not muted: two changes').toHaveBeenCalledTimes(2);
    off();
  });

  it('other tabs see this tab\'s entry while muted; it is gone after unmute and when the page is left', () => {
    const call = Symbol('call');
    setCallMuted(call, true);
    expect(Object.keys(stored())).toEqual([callMuteTabIdForTests()]);
    setCallMuted(call, false);
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY)).toBeNull();
    setCallMuted(call, true);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY), 'a tab that is gone holds no one paused').toBeNull();
  });

  it('a page kept in the back-forward cache: its entry is withdrawn and no refresh runs while it is away; restored, it is still muted and says so again', () => {
    vi.useFakeTimers();
    const call = Symbol('call');
    setCallMuted(call, true);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY)).toBeNull();
    vi.advanceTimersByTime(REFRESH_MS * 3);
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY), 'no refresh rewrites the entry of a page that was left').toBeNull();
    expect(callMuted(), 'the call in this page is still muted').toBe(true);
    const heard = vi.fn();
    const off = subscribeCallMuted(heard);
    heard.mockClear();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(Object.keys(stored()), 'restored: other tabs are told again').toEqual([callMuteTabIdForTests()]);
    expect(heard).toHaveBeenCalled();
    vi.advanceTimersByTime(REFRESH_MS);
    expect(stored()[callMuteTabIdForTests()], 'the refresh runs again').toBeGreaterThan(Date.now());
    setCallMuted(call, false);
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY), 'unmute after a restore clears the entry').toBeNull();
    off();
  });

  it('a tab with no muted call leaves the shared entries alone when it is closed', () => {
    // A lapsed entry beside a live one: any rewrite by this tab would prune it, so its survival shows no write happened.
    const others = JSON.stringify({ lapsed: Date.now() - 1_000, live: Date.now() + 60_000 });
    subscribeCallMuted(() => {});   // every capture tab listens, so every one hears pagehide
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, others);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY)).toBe(others);
  });

  it('a tab with no muted call shown again from the back-forward cache leaves the shared entries alone', () => {
    const others = JSON.stringify({ lapsed: Date.now() - 1_000, live: Date.now() + 60_000 });
    subscribeCallMuted(() => {});
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, others);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY)).toBe(others);
  });

  it('a call muted while its page is hidden leaves the shared entries alone until the page is shown again', () => {
    const others = JSON.stringify({ lapsed: Date.now() - 1_000, live: Date.now() + 60_000 });
    subscribeCallMuted(() => {});
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, others);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    setCallMuted(Symbol('call'), true);
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY)).toBe(others);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(Object.keys(JSON.parse(localStorage.getItem(CALL_MUTE_STORAGE_KEY) ?? '{}'))).toContain(callMuteTabIdForTests());
  });

  it('unmuted after the page was left: the refresh is gone too (no timer outlives the mute)', () => {
    vi.useFakeTimers();
    const call = Symbol('call');
    setCallMuted(call, true);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    setCallMuted(call, false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a muted tab keeps its entry alive, so a capture elsewhere never resumes while it is muted', () => {
    vi.useFakeTimers();
    const call = Symbol('call');
    setCallMuted(call, true);
    const first = stored()[callMuteTabIdForTests()];
    vi.advanceTimersByTime(ENTRY_TTL_MS + REFRESH_MS);
    expect(stored()[callMuteTabIdForTests()], 'refreshed, not lapsed').toBeGreaterThan(first);
    expect(stored()[callMuteTabIdForTests()]).toBeGreaterThan(Date.now());
    setCallMuted(call, false);
  });

  it('a stored value that is not entries is read as nobody muted, and a later write replaces it', () => {
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, '["not", "entries"]');
    expect(callMuted()).toBe(false);
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, '{oops');
    expect(callMuted()).toBe(false);
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, JSON.stringify({ other: 'soon' }));
    expect(callMuted()).toBe(false);
    setCallMuted(Symbol('call'), true);
    expect(Object.keys(stored())).toEqual([callMuteTabIdForTests()]);
  });

  it('another tab\'s lapsed entry is dropped when this tab writes', () => {
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, JSON.stringify({ dead: Date.now() - 1, alive: Date.now() + 60_000 }));
    const call = Symbol('call');
    setCallMuted(call, true);
    expect(Object.keys(stored()).sort()).toEqual(['alive', callMuteTabIdForTests()].sort());
  });
});

describe('P1802: the pause rule', () => {
  const base = { pauseLocation: false, explainBackHolds: 0, liveSessionActive: false, manualPaused: false } as const;
  it('muted pauses a running capture and holds it, even after a tapped Resume', () => {
    expect(decidePauseTransition({ ...base, phase: 'capturing', callMuted: true })).toBe('pause');
    expect(decidePauseTransition({ ...base, phase: 'stalled', callMuted: true })).toBe('pause');
    expect(decidePauseTransition({ ...base, phase: 'paused', callMuted: true, userResumed: true })).toBeNull();
    expect(decidePauseTransition({ ...base, phase: 'paused', callMuted: false })).toBe('resume');
  });
  it('a mute never starts a capture that is not running', () => {
    expect(decidePauseTransition({ ...base, phase: 'observing', callMuted: true })).toBeNull();
    expect(decidePauseTransition({ ...base, phase: 'idle', callMuted: true })).toBeNull();
  });
});

function capture(overrides: Record<string, unknown> = {}) {
  return {
    phase: 'paused', roomId: 'r1', open: vi.fn(), endMyCapture: vi.fn(), manualPaused: false, pauseMine: vi.fn(),
    resumeMine: vi.fn(), subscribeLevel: () => () => {}, inputSilent: false, micLost: false, micSwitched: false,
    stopping: false, pausedByLiveRecord: false, pausedForMute: true, reconnectMic: vi.fn(), tapDown: false,
    audioStuck: false, eventId: null, destination: null, conversationId: null,
    ...overrides,
  };
}

describe('P1802: the person\'s bar while muted in the call', () => {
  it('the full bar shows and says muted, with no Resume (unmuting is the way back)', () => {
    mockUseRoomCapture.mockReturnValue(capture());
    render(<RoomCaptureBar />);
    expect(screen.getByText(STATUS.muted)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /resume/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^pause$/i })).toBeNull();
  });

  it('the short bar says muted, with no Resume', () => {
    mockUseRoomCapture.mockReturnValue(capture());
    render(<RoomCaptureBar short />);
    expect(screen.getByTestId('room-capture-bar-status').textContent).toBe(SHORT.muted);
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  });

  it('the short bar while muted: the words stay readable on a phone, and the meter and "Transcribing into" step aside', () => {
    const destination = { kind: 'channel', label: 'Transcribing into Team chat' };
    mockUseRoomCapture.mockReturnValue(capture({ destination }));
    render(<RoomCaptureBar short />);
    const words = screen.getByTestId('room-capture-bar-status');
    expect(words.className, 'not hidden below 360 px').not.toMatch(/sr-only/);
    expect(words.className, 'gives way before the controls').toMatch(/truncate/);
    expect(words.title, 'the whole words on hover once cut short').toBe(SHORT.muted);
    expect(screen.queryByTestId('room-capture-bar-dot')).toBeNull();
    expect(screen.queryByTestId('room-capture-bar-meter')).toBeNull();
    expect(screen.queryByTestId('capture-destination')).toBeNull();
  });

  it('muted in a chat\'s transcript: no "Transcribing into" link beside the muted words', () => {
    mockUseRoomCapture.mockReturnValue(capture({ conversationId: 'c1' }));
    render(<MemoryRouter><RoomCaptureBar short /></MemoryRouter>);
    expect(screen.getByTestId('room-capture-bar-status').textContent).toBe(SHORT.muted);
    expect(screen.queryByTestId('capture-chat-hint')).toBeNull();
    expect(screen.getByTestId('room-capture-bar').textContent).not.toMatch(/Transcribing into/);
  });

  it('control: the same chat\'s bar paused by hand keeps its "Transcribing into" link', () => {
    mockUseRoomCapture.mockReturnValue(capture({ conversationId: 'c1', pausedForMute: false, manualPaused: true }));
    render(<MemoryRouter><RoomCaptureBar short /></MemoryRouter>);
    expect(screen.getByTestId('capture-chat-hint')).toBeInTheDocument();
  });

  it('the full bar while muted has no "Transcribing into" either', () => {
    mockUseRoomCapture.mockReturnValue(capture({ destination: { kind: 'channel', label: 'Transcribing into Team chat' } }));
    render(<RoomCaptureBar />);
    expect(screen.getByText(STATUS.muted)).toBeInTheDocument();
    expect(screen.queryByTestId('capture-destination')).toBeNull();
  });

  it('Stopping outranks the muted words, their hover text and their layout', () => {
    mockUseRoomCapture.mockReturnValue(capture({ stopping: true }));
    render(<RoomCaptureBar short />);
    const words = screen.getByTestId('room-capture-bar-status');
    expect(words.textContent).toBe(SHORT.stopping);
    expect(words.title).not.toBe(SHORT.muted);
    expect(words.className, 'the muted words alone are cut short').not.toMatch(/truncate/);
    expect(words.className).toMatch(/shrink-0/);
  });

  it('control: the same bar paused by hand keeps its meter, its destination and its words on a phone (P1632 decision 37)', () => {
    const destination = { kind: 'channel', label: 'Transcribing into Team chat' };
    mockUseRoomCapture.mockReturnValue(capture({ pausedForMute: false, manualPaused: true, destination }));
    render(<RoomCaptureBar short />);
    const words = screen.getByTestId('room-capture-bar-status');
    expect(words.className, 'drawn at every width, so no dot stands in for them').not.toMatch(/sr-only/);
    expect(words.className).toMatch(/shrink-0/);
    expect(screen.queryByTestId('room-capture-bar-dot')).toBeNull();
    expect(screen.getByTestId('room-capture-bar-meter')).toBeInTheDocument();
    expect(screen.getByTestId('capture-destination')).toBeInTheDocument();
  });

  it('the tab that only observes says the recording tab is muted', () => {
    mockUseRoomCapture.mockReturnValue(capture({ phase: 'observing' }));
    render(<RoomCaptureBar short />);
    expect(screen.getByTestId('room-capture-bar-status').textContent).toBe(SHORT.muted);
  });

  it('a lost microphone still says so and offers Reconnect while muted', () => {
    mockUseRoomCapture.mockReturnValue(capture({ micLost: true }));
    render(<PauseResumeButton />);
    expect(screen.getByTestId('capture-reconnect')).toBeInTheDocument();
  });

  it('a lost microphone outranks the muted words, in both bars', () => {
    mockUseRoomCapture.mockReturnValue(capture({ micLost: true }));
    const { unmount } = render(<RoomCaptureBar short />);
    expect(screen.getByTestId('room-capture-bar-status').textContent).toBe(SHORT.micLost);
    unmount();
    render(<RoomCaptureBar />);
    expect(screen.getByText(STATUS.micLost)).toBeInTheDocument();
    expect(screen.queryByText(STATUS.muted)).toBeNull();
  });

  it('control: an ordinary automatic pause (not muted) still renders nothing', () => {
    mockUseRoomCapture.mockReturnValue(capture({ pausedForMute: false }));
    const { container } = render(<RoomCaptureBar />);
    expect(container.textContent).toBe('');
  });
});

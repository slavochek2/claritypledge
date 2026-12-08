/**
 * @file p1802-mute-signal-and-bar.test.tsx
 * @description P1802: the mute signal on its own (several calls in a tab, a closed tab, a bad stored value, the refresh
 * that keeps a hidden muted tab's entry alive), the pause rule's mute reason, and what the person's bar says while muted.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockUseRoomCapture = vi.fn();
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => mockUseRoomCapture() }));
vi.mock('@/app/contexts/offline-status-context', () => ({ useConnectivity: () => ({ offline: false }) }));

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

  it('other tabs see this tab\'s entry while muted; it is gone after unmute and after the tab closes', () => {
    const call = Symbol('call');
    setCallMuted(call, true);
    expect(Object.keys(stored())).toEqual([callMuteTabIdForTests()]);
    setCallMuted(call, false);
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY)).toBeNull();
    setCallMuted(call, true);
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem(CALL_MUTE_STORAGE_KEY), 'a closing tab holds no one paused').toBeNull();
    expect(callMuted()).toBe(false);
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

  it('control: an ordinary automatic pause (not muted) still renders nothing', () => {
    mockUseRoomCapture.mockReturnValue(capture({ pausedForMute: false }));
    const { container } = render(<RoomCaptureBar />);
    expect(container.textContent).toBe('');
  });
});

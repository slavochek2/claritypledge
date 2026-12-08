/**
 * @file p1802-mute-pauses-transcript.test.tsx
 * @description P1802: muted in a call means nothing of that person reaches the transcript, on every path, from the press
 * until unmute. At the room capture provider, driven by the same mute signal the call writes (call-mute-signal.ts):
 * the press, a start while muted, an unplug, Reconnect, a mic switch, a tab takeover, a capture recording in another
 * tab, the silence warning, and the bar. The call's side (it says so at the press) is in p1688-use-call.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: { user: { id: 'u1' } as { id: string } | null, sessionChecked: true } }));
const sliceState = vi.hoisted(() => ({
  started: 0,
  stopped: 0,
  onSlice: null as ((wav: Uint8Array, seq: number) => void) | null,
  onLevel: null as ((rms: number) => void) | null,
  /** When set, the next recorder opens only once this resolves (a slow AudioWorklet start). */
  hold: null as Promise<void> | null,
}));
const send = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
const lock = vi.hoisted(() => ({ acquired: true }));
const live = vi.hoisted(() => ({ active: false }));

vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
vi.mock('@/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel, send: vi.fn() };
  return { supabase: { channel: () => channel, removeChannel: vi.fn() } };
});
vi.mock('@/app/data/transcribe-service', () => ({
  createRoom: vi.fn().mockResolvedValue({
    room: { id: 'r1', code: 'ABC123', eventId: 'e1' },
    member: { id: 'm1', consentGivenAt: new Date().toISOString(), joinedAt: new Date().toISOString(), displayName: 'A' },
  }),
  joinRoom: vi.fn(),
  endMyCapture: vi.fn().mockResolvedValue(undefined),
  getMyCaptureStatus: vi.fn().mockResolvedValue({ consentGivenAt: new Date().toISOString(), joinedAt: new Date().toISOString(), displayName: 'A', memberId: 'm1' }),
  prewarmSlicePath: vi.fn().mockResolvedValue(undefined),
  reserveRoomChunkNumber: vi.fn().mockResolvedValue(0),
  sendAudioSlice: vi.fn(),
  touchRoomCapture: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/app/data/api', () => ({ uploadRoomAudioChunk: upload }));
vi.mock('@/lib/audio/slice-recorder', () => ({
  createSerialSender: () => send,
  createSliceRecorder: vi.fn().mockImplementation(async (_s: unknown, opts: {
    onSlice: (w: Uint8Array, n: number) => void; onLevel?: (r: number) => void; onArchiveChunk?: (w: Uint8Array, tail: boolean) => void;
  }) => {
    if (sliceState.hold) await sliceState.hold;
    sliceState.started += 1;
    sliceState.onSlice = opts.onSlice;
    sliceState.onLevel = opts.onLevel ?? null;
    return { stop: () => { sliceState.stopped += 1; opts.onArchiveChunk?.(new Uint8Array([82, 73, 70, 70]), true); } };
  }),
}));
vi.mock('@/app/contexts/room-capture-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/room-capture-core')>()),
  acquireCaptureLock: vi.fn().mockImplementation(async () => ({ acquired: lock.acquired, release: vi.fn() })),
  hasActiveLiveSession: () => live.active,
}));

import { RoomCaptureProvider, useRoomCapture } from '@/app/contexts/room-capture-context';
import { CALL_MUTE_STORAGE_KEY, ENTRY_TTL_MS, resetCallMuteSignalForTests, setCallMuted } from '@/lib/audio/call-mute-signal';
import { resetMicOwnerForTests, switchMic } from '@/lib/audio/mic-owner';
import { SILENCE_WARN_AFTER_MS } from '@/app/contexts/room-capture-core';

const CALL = Symbol('a call in this tab');
const WAV = new Uint8Array([1, 2, 3]);

let ctx: ReturnType<typeof useRoomCapture>;
function Harness() {
  ctx = useRoomCapture();
  return null;
}
const tree = () => (
  <MemoryRouter initialEntries={['/events/x/meet']}>
    <RoomCaptureProvider><Harness /></RoomCaptureProvider>
  </MemoryRouter>
);

interface FakeTrack { kind: 'audio'; readyState: string; enabled: boolean; stop: () => void; onended: (() => void) | null; clone: () => FakeTrack }
const tracks: FakeTrack[] = [];
function fakeTrack(): FakeTrack {
  const t: FakeTrack = {
    kind: 'audio', readyState: 'live', enabled: true, onended: null,
    stop: vi.fn(() => { t.readyState = 'ended'; }),
    clone: () => fakeTrack(),
  };
  tracks.push(t);
  return t;
}
class FakeStream {
  constructor(private list: FakeTrack[]) {}
  getTracks() { return this.list; }
  getAudioTracks() { return this.list; }
}

/** Another tab's entry, as that tab writes it, and the storage event this tab then receives. */
function otherTab(muted: boolean, until = Date.now() + ENTRY_TTL_MS) {
  const value = muted ? JSON.stringify({ 'other-tab': until }) : null;
  if (value) localStorage.setItem(CALL_MUTE_STORAGE_KEY, value);
  else localStorage.removeItem(CALL_MUTE_STORAGE_KEY);
  window.dispatchEvent(new StorageEvent('storage', { key: CALL_MUTE_STORAGE_KEY, newValue: value }));
}

async function startRunning() {
  render(tree());
  await act(async () => { await ctx.startCapture({ eventId: 'e1', displayName: 'A' }); });
  expect(ctx.phase).toBe('capturing');
  expect(sliceState.started).toBe(1);
}

beforeEach(() => {
  localStorage.clear();
  resetCallMuteSignalForTests();
  resetMicOwnerForTests();
  sliceState.started = 0; sliceState.stopped = 0; sliceState.onSlice = null; sliceState.onLevel = null; sliceState.hold = null;
  send.mockReset();
  upload.mockReset().mockResolvedValue(undefined);
  lock.acquired = true;
  live.active = false;
  tracks.length = 0;
  auth.value = { user: { id: 'u1' }, sessionChecked: true };
  vi.stubGlobal('MediaStream', FakeStream);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => new FakeStream([fakeTrack()])) },
  });
});
afterEach(() => {
  resetCallMuteSignalForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('P1802: Mute in the call pauses this person\'s transcript', () => {
  it('at the press the tap stops before React renders, nothing is sent, the bar says muted; unmute resumes it', async () => {
    await startRunning();
    const onSliceBefore = sliceState.onSlice!;
    // The press, outside act: the stop must not wait for a render.
    setCallMuted(CALL, true);
    expect(sliceState.stopped, 'the tap stops at the press itself').toBe(1);
    onSliceBefore(WAV, 7);   // a slice the old recorder still hands over
    expect(send, 'no slice leaves while muted').not.toHaveBeenCalled();
    await act(async () => {});
    expect(ctx.phase).toBe('paused');
    expect(ctx.pausedForMute).toBe(true);
    expect(ctx.barVisible, 'the person sees why nothing is transcribed').toBe(true);
    expect(upload, 'the audio up to the press is kept, as at any pause').toHaveBeenCalledTimes(1);

    await act(async () => { setCallMuted(CALL, false); });
    await waitFor(() => expect(ctx.phase).toBe('capturing'));
    expect(ctx.pausedForMute).toBe(false);
    expect(sliceState.started, 'the tap starts again on the same microphone').toBe(2);
    expect(tracks.filter((t) => t.readyState === 'live'), 'pausing never closed or reopened the device').toHaveLength(1);
    sliceState.onSlice!(WAV, 0);
    expect(send, 'slices flow again after unmute').toHaveBeenCalledTimes(1);
  });

  it('muted again while the unmute\'s recorder is still opening: that recorder never records and the capture stays paused', async () => {
    await startRunning();
    await act(async () => { setCallMuted(CALL, true); });
    let open!: () => void;
    sliceState.hold = new Promise<void>((r) => { open = r; });
    await act(async () => { setCallMuted(CALL, false); });   // the resume starts; its recorder is not open yet
    expect(sliceState.started).toBe(1);
    await act(async () => { setCallMuted(CALL, true); });
    await act(async () => { open(); await Promise.resolve(); });
    await act(async () => {});
    expect(sliceState.stopped, 'the late recorder is stopped as soon as it opens').toBe(sliceState.started);
    expect(ctx.phase).toBe('paused');
    expect(ctx.pausedForMute).toBe(true);
    sliceState.onSlice?.(WAV, 0);
    expect(send, 'nothing is sent from it').not.toHaveBeenCalled();
  });

  it('a Resume reaching the capture while muted does not resume it', async () => {
    await startRunning();
    await act(async () => { setCallMuted(CALL, true); });
    await act(async () => { ctx.resumeMine(); });
    expect(ctx.phase, 'mute holds whatever is tapped').toBe('paused');
    expect(sliceState.started).toBe(1);
  });

  it('a /live record open elsewhere does not keep the mute\'s own pause after unmute (it never pauses a running capture)', async () => {
    live.active = true;
    await startRunning();
    await act(async () => { setCallMuted(CALL, true); });
    expect(ctx.phase).toBe('paused');
    await act(async () => { setCallMuted(CALL, false); });
    await waitFor(() => expect(ctx.phase, 'unmute resumes as it would with no /live record').toBe('capturing'));
    expect(sliceState.started).toBe(2);
  });

  it('control: a pause made before the mute and held by a /live record is not lifted by the unmute', async () => {
    live.active = true;
    await startRunning();
    await act(async () => { ctx.pauseMine(); });
    await act(async () => { setCallMuted(CALL, true); });
    await act(async () => { setCallMuted(CALL, false); });
    expect(ctx.phase).toBe('paused');
    expect(sliceState.started).toBe(1);
  });

  it('a manual pause made before muting still holds after unmute', async () => {
    await startRunning();
    await act(async () => { ctx.pauseMine(); });
    await act(async () => { setCallMuted(CALL, true); });
    expect(ctx.pausedForMute).toBe(true);
    await act(async () => { setCallMuted(CALL, false); });
    expect(ctx.phase, 'unmute removes only the mute').toBe('paused');
    expect(ctx.manualPaused).toBe(true);
    expect(sliceState.started).toBe(1);
  });

  it('starting Transcribe while muted opens the microphone paused: no tap, nothing sent, until unmute', async () => {
    setCallMuted(CALL, true);
    render(tree());
    await act(async () => { await ctx.startCapture({ eventId: 'e1', displayName: 'A' }); });
    expect(tracks).toHaveLength(1);
    expect(sliceState.started, 'no tap while muted').toBe(0);
    expect(ctx.phase).toBe('paused');
    expect(ctx.pausedForMute).toBe(true);
    await act(async () => { setCallMuted(CALL, false); });
    await waitFor(() => expect(sliceState.started).toBe(1));
    expect(ctx.phase).toBe('capturing');
  });

  it('muted, then the microphone is unplugged: recovery opens the new one paused', async () => {
    await startRunning();
    await act(async () => { setCallMuted(CALL, true); });
    await act(async () => { tracks[0].onended?.(); });
    await waitFor(() => expect(tracks).toHaveLength(2));
    await act(async () => {});
    expect(sliceState.started, 'no tap on the recovered microphone while muted').toBe(1);
    expect(ctx.phase).toBe('paused');
    await act(async () => { setCallMuted(CALL, false); });
    await waitFor(() => expect(sliceState.started).toBe(2));
  });

  it('muted, then the microphone is lost and Reconnect is tapped: it opens paused', async () => {
    await startRunning();
    await act(async () => { setCallMuted(CALL, true); });
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('NotFoundError'));
    await act(async () => { tracks[0].onended?.(); });
    await waitFor(() => expect(ctx.micLost).toBe(true));
    await act(async () => { await ctx.reconnectMic(); });
    expect(tracks).toHaveLength(2);
    expect(sliceState.started, 'Reconnect while muted starts no tap').toBe(1);
  });

  it('muted, then a microphone is chosen in the call\'s menu: capture moves to it and still records nothing', async () => {
    await startRunning();
    await act(async () => { setCallMuted(CALL, true); });
    let moved = false;
    await act(async () => { moved = await switchMic('other-mic'); });
    expect(moved).toBe(true);
    expect(tracks[0].stop, 'the old copy is let go').toHaveBeenCalled();
    expect(sliceState.started, 'no tap on the new microphone while muted').toBe(1);
    await act(async () => { setCallMuted(CALL, false); });
    await waitFor(() => expect(sliceState.started).toBe(2));
  });

  it('a capture in another tab: muted in the call tab pauses it, a lapsed entry of a dead tab resumes it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await startRunning();
    await act(async () => { otherTab(true, Date.now() + 60_000); });
    expect(ctx.phase, 'muted in the other tab pauses this one').toBe('paused');
    expect(ctx.pausedForMute).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    await waitFor(() => expect(ctx.phase, 'a dead tab\'s entry does not hold the transcript forever').toBe('capturing'));
    await act(async () => { otherTab(true); });
    expect(ctx.phase).toBe('paused');
    await act(async () => { otherTab(false); });
    await waitFor(() => expect(ctx.phase).toBe('capturing'));
  });

  it('muted in another tab whose storage event has not arrived yet: a slice ready now is still not sent', async () => {
    await startRunning();
    // The other tab has written its entry; this tab has not been told (storage events reach other tabs a moment later).
    localStorage.setItem(CALL_MUTE_STORAGE_KEY, JSON.stringify({ 'other-tab': Date.now() + ENTRY_TTL_MS }));
    sliceState.onSlice!(WAV, 3);
    expect(send, 'each slice reads the mute itself').not.toHaveBeenCalled();
    // Control: with no one muted the same slice is sent.
    localStorage.removeItem(CALL_MUTE_STORAGE_KEY);
    sliceState.onSlice!(WAV, 3);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a tab that takes over the capture while muted opens the microphone paused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    lock.acquired = false;
    await act(async () => { setCallMuted(CALL, true); });
    render(tree());
    await act(async () => { await ctx.startCapture({ eventId: 'e1', displayName: 'A' }); });
    expect(ctx.phase).toBe('observing');
    expect(ctx.pausedForMute, 'the observing tab says the other tab is paused for the mute').toBe(true);
    lock.acquired = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    await waitFor(() => expect(tracks).toHaveLength(1));
    expect(sliceState.started, 'the takeover records nothing while muted').toBe(0);
    expect(ctx.phase).toBe('paused');
  });

  it('no "no sound" warning while muted, and none in the first seconds after unmute', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await startRunning();
    await act(async () => { setCallMuted(CALL, true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(SILENCE_WARN_AFTER_MS * 3); });
    expect(ctx.inputSilent).toBe(false);
    await act(async () => { setCallMuted(CALL, false); });
    await waitFor(() => expect(ctx.phase).toBe('capturing'));
    await act(async () => { await vi.advanceTimersByTimeAsync(SILENCE_WARN_AFTER_MS - 2_000); });
    expect(ctx.inputSilent, 'the silence clock restarts at unmute').toBe(false);
    // Control: a recording that stays silent is still flagged once the clock runs out.
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(ctx.inputSilent).toBe(true);
  });
});

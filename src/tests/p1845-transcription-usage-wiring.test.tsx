/**
 * @file p1845-transcription-usage-wiring.test.tsx
 * @description P1845: the room capture provider checks the plan use after a slice the server accepted, for the person
 * recording, and never after one it refused. Harness as in p1802-mute-pauses-transcript.test.tsx.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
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

const checkPlanUsage = vi.hoisted(() => vi.fn());
vi.mock('@/app/components/plans/plan-usage-warning', () => ({ checkPlanUsage, withdrawUsageWarning: vi.fn() }));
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
  sendAudioSlice: send,
  touchRoomCapture: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/app/data/api', () => ({ uploadRoomAudioChunk: upload }));
vi.mock('@/lib/audio/slice-recorder', () => ({
  createSerialSender: (transport: (w: Uint8Array, n: number) => Promise<unknown>) => (w: Uint8Array, n: number) => { transport(w, n).catch(() => undefined); },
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
import { resetCallMuteSignalForTests } from '@/lib/audio/call-mute-signal';
import { resetMicOwnerForTests } from '@/lib/audio/mic-owner';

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
  send.mockReset().mockResolvedValue(null);
  checkPlanUsage.mockReset();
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

it('checks after an accepted slice, not after a refused one', async () => {
  await startRunning();
  await act(async () => { sliceState.onSlice?.(WAV, 1); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(checkPlanUsage.mock.calls).toEqual([['transcription', 'u1']]);
  send.mockRejectedValueOnce(new Error('transcribe-slice 402: plan_limit'));
  await act(async () => { sliceState.onSlice?.(WAV, 2); });
  expect(send).toHaveBeenCalledTimes(2);
  expect(checkPlanUsage).toHaveBeenCalledTimes(1);
});

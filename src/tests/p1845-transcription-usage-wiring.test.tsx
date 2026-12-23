/**
 * @file p1845-transcription-usage-wiring.test.tsx
 * @description P1892 removed transcription's usage check (P1845) and its limit notice. What stays at this seam: the room
 * capture provider stops the capture when the server refuses a slice (403: no longer a consented member; 410: the room is
 * over; 402: an older server's limit), and carries on after any other failure. Harness as in
 * p1802-mute-pauses-transcript.test.tsx.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: { user: { id: 'u1' } as { id: string } | null, sessionChecked: true } }));
const slices = vi.hoisted(() => ({ onSlice: null as ((wav: Uint8Array, seq: number) => void) | null, stopped: 0 }));
const send = vi.hoisted(() => vi.fn());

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
vi.mock('@/app/data/api', () => ({ uploadRoomAudioChunk: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/audio/slice-recorder', () => ({
  createSerialSender: (
    transport: (w: Uint8Array, n: number) => Promise<unknown>,
    opts: { onError: (err: unknown, n: number) => void },
  ) => (w: Uint8Array, n: number) => { transport(w, n).catch((err: unknown) => opts.onError(err, n)); },
  createSliceRecorder: vi.fn().mockImplementation(async (_s: unknown, opts: { onSlice: (w: Uint8Array, n: number) => void }) => {
    slices.onSlice = opts.onSlice;
    return { stop: () => { slices.stopped += 1; } };
  }),
}));
vi.mock('@/app/contexts/room-capture-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/room-capture-core')>()),
  acquireCaptureLock: vi.fn().mockResolvedValue({ acquired: true, release: vi.fn() }),
  hasActiveLiveSession: () => false,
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

interface FakeTrack { kind: 'audio'; readyState: string; enabled: boolean; stop: () => void; onended: (() => void) | null; clone: () => FakeTrack }
function fakeTrack(): FakeTrack {
  const t: FakeTrack = {
    kind: 'audio', readyState: 'live', enabled: true, onended: null,
    stop: vi.fn(() => { t.readyState = 'ended'; }),
    clone: () => fakeTrack(),
  };
  return t;
}
class FakeStream {
  constructor(private list: FakeTrack[]) {}
  getTracks() { return this.list; }
  getAudioTracks() { return this.list; }
}

async function startRunning() {
  render(
    <MemoryRouter initialEntries={['/events/x/meet']}>
      <RoomCaptureProvider><Harness /></RoomCaptureProvider>
    </MemoryRouter>,
  );
  await act(async () => { await ctx.startCapture({ eventId: 'e1', displayName: 'A' }); });
  expect(ctx.phase).toBe('capturing');
}

beforeEach(() => {
  localStorage.clear();
  resetCallMuteSignalForTests();
  resetMicOwnerForTests();
  slices.onSlice = null;
  slices.stopped = 0;
  send.mockReset().mockResolvedValue(null);
  vi.stubGlobal('MediaStream', FakeStream);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => new FakeStream([fakeTrack()])) },
  });
});
afterEach(() => {
  resetCallMuteSignalForTests();
  vi.unstubAllGlobals();
});

it.each([
  [402, 'plan_limit', 'idle', 1], // an older server, whose monthly transcription limit was reached
  [403, 'not a member of this room', 'idle', 1],
  [410, 'This room has ended', 'idle', 1],
  [500, 'server error', 'capturing', 0],
] as const)('a slice refused with %i leaves the capture %s', async (status, text, phase, stops) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await startRunning();
  send.mockRejectedValueOnce(new Error(`transcribe-slice ${status}: ${text}`));
  await act(async () => { slices.onSlice?.(WAV, 1); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(ctx.phase).toBe(phase);
  expect(slices.stopped).toBe(stops);
});

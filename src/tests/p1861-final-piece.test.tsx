/**
 * @file p1861-final-piece.test.tsx
 * @description P1861: the live text's FINAL piece (or, for a tail too short for one, the end marker) leaves when a run
 * stops, so the server can tell "every piece arrived" from "pieces were lost". The recorder cuts it inside stop(), after
 * Stop, a pause or a mute has already flipped the flags an ordinary piece is checked against, so this pins its own rule:
 * allowed for a person's own End, the room move, a pause and a mute in this tab; refused for another tab's mute, sign-out,
 * a hard stop, another tab's End and a recorder discarded on arrival. Also: closing is decided when a piece is SENT, a
 * late refusal of an old capture changes nothing in a new one, a new run id per recorder start, and the "device finished"
 * report waits for the final piece (bounded).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: { user: { id: 'u1' } as { id: string } | null, sessionChecked: true } }));
const rec = vi.hoisted(() => ({
  /** What stop() cuts: the final piece, the end marker (a short tail), or nothing (the run heard nothing). */
  mode: 'final' as 'final' | 'end' | 'none',
  started: 0,
  hold: null as Promise<void> | null,
  onSlice: null as ((wav: Uint8Array, seq: number, piece?: { endMs: number; last: boolean }) => void) | null,
}));
/** Sender: immediate by default; `deferred` keeps every send in a queue the test runs by hand. */
const sender = vi.hoisted(() => ({ deferred: false, queue: [] as Array<() => Promise<void>> }));
const sendSlice = vi.hoisted(() => vi.fn());
const sendEnd = vi.hoisted(() => vi.fn());
const endRpc = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
const flushedReport = vi.hoisted(() => vi.fn());
const lock = vi.hoisted(() => ({ acquired: true }));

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
  endMyCapture: endRpc,
  getMyCaptureStatus: vi.fn().mockResolvedValue(null),
  prewarmSlicePath: vi.fn().mockResolvedValue(undefined),
  reserveRoomChunkNumber: vi.fn().mockResolvedValue(0),
  sendAudioSlice: sendSlice,
  sendRunEnd: sendEnd,
  touchRoomCapture: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/app/data/transcribe-capture-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/transcribe-capture-status')>()),
  reportAudioFlushed: flushedReport,
}));
vi.mock('@/app/data/api', () => ({ uploadRoomAudioChunk: upload }));
vi.mock('@/lib/audio/slice-recorder', () => ({
  createSerialSender: (
    run: (wav: Uint8Array, seq: number) => Promise<unknown>,
    o: { onSuccess?: (seq: number, r: unknown) => void; onError?: (e: unknown, seq: number) => void },
  ) => (wav: Uint8Array, seq: number) => {
    const go = () => Promise.resolve().then(() => run(wav, seq)).then((r) => o.onSuccess?.(seq, r), (e) => o.onError?.(e, seq));
    if (sender.deferred) sender.queue.push(go);
    else void go();
  },
  createSliceRecorder: vi.fn().mockImplementation(async (_s: unknown, opts: {
    onSlice: (w: Uint8Array, n: number, p: { endMs: number; last: boolean }) => void;
    onEnd?: (n: number, endMs: number) => void;
    onArchiveChunk?: (w: Uint8Array, tail: boolean) => void;
  }) => {
    if (rec.hold) await rec.hold;
    rec.started += 1;
    rec.onSlice = opts.onSlice;
    return {
      stop: () => {
        // The real recorder cuts the final piece, then the archive tail, in this order.
        if (rec.mode === 'final') opts.onSlice(new Uint8Array([9]), 5, { endMs: 70_000, last: true });
        if (rec.mode === 'end') opts.onEnd?.(5, 70_000);
        opts.onArchiveChunk?.(new Uint8Array([82, 73, 70, 70]), true);
      },
    };
  }),
}));
vi.mock('@/app/contexts/room-capture-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/room-capture-core')>()),
  acquireCaptureLock: vi.fn().mockImplementation(async () => ({ acquired: lock.acquired, release: vi.fn() })),
}));

import { RoomCaptureProvider, useRoomCapture } from '@/app/contexts/room-capture-context';
import { CALL_MUTE_STORAGE_KEY, ENTRY_TTL_MS, resetCallMuteSignalForTests, setCallMuted } from '@/lib/audio/call-mute-signal';
import { resetMicOwnerForTests } from '@/lib/audio/mic-owner';
import { SliceRefusedError } from '@/app/data/transcribe-slice-destination';

const CALL = Symbol('a call in this tab');
const WAV = new Uint8Array([1, 2, 3]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAPTURE_KEY = 'cp_room_capture';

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
function fakeTrack(): FakeTrack {
  const t: FakeTrack = { kind: 'audio', readyState: 'live', enabled: true, onended: null, stop: vi.fn(() => { t.readyState = 'ended'; }), clone: () => fakeTrack() };
  return t;
}
class FakeStream {
  constructor(private list: FakeTrack[]) {}
  getTracks() { return this.list; }
  getAudioTracks() { return this.list; }
}

function otherTabMuted(muted: boolean) {
  const value = muted ? JSON.stringify({ 'other-tab': Date.now() + ENTRY_TTL_MS }) : null;
  if (value) localStorage.setItem(CALL_MUTE_STORAGE_KEY, value);
  else localStorage.removeItem(CALL_MUTE_STORAGE_KEY);
  window.dispatchEvent(new StorageEvent('storage', { key: CALL_MUTE_STORAGE_KEY, newValue: value }));
}

async function startRunning() {
  const view = render(tree());
  await act(async () => { await ctx.startCapture({ eventId: 'e1', displayName: 'A' }); });
  expect(ctx.phase).toBe('capturing');
  return view;
}
/** Run every queued send, in order, the way the serial sender would once the radio is back. */
async function drain() {
  await act(async () => {
    while (sender.queue.length) await sender.queue.shift()!();
  });
}
const lastArgs = () => sendSlice.mock.calls.map((c) => c[3] as { runId: string; endMs: number; last: boolean; closing: boolean } | undefined);

beforeEach(() => {
  localStorage.clear();
  resetCallMuteSignalForTests();
  resetMicOwnerForTests();
  rec.mode = 'final'; rec.started = 0; rec.hold = null; rec.onSlice = null;
  sender.deferred = false; sender.queue = [];
  sendSlice.mockReset().mockResolvedValue(null);
  sendEnd.mockReset().mockResolvedValue(undefined);
  endRpc.mockReset().mockResolvedValue(undefined);
  upload.mockReset().mockResolvedValue(undefined);
  flushedReport.mockReset().mockResolvedValue(undefined);
  lock.acquired = true;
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

describe('P1861: what may leave when a run stops', () => {
  it('a person\'s own End sends the final piece, last and closing, to the room that ended', async () => {
    await startRunning();
    await act(async () => { await ctx.endMyCapture('r1'); });
    expect(sendSlice).toHaveBeenCalledTimes(1);
    const [roomId, sequence, , piece] = sendSlice.mock.calls[0] as [string, number, Uint8Array, { runId: string; endMs: number; last: boolean; closing: boolean }];
    expect({ roomId, sequence }).toEqual({ roomId: 'r1', sequence: 5 });
    expect(piece).toMatchObject({ endMs: 70_000, last: true, closing: true });
    expect(piece.runId).toMatch(UUID);
  });

  it('a tail too short for a slice sends the end marker instead, with the run id and the end', async () => {
    rec.mode = 'end';
    await startRunning();
    await act(async () => { await ctx.endMyCapture('r1'); });
    expect(sendSlice).not.toHaveBeenCalled();
    expect(sendEnd).toHaveBeenCalledTimes(1);
    const [roomId, sequence, run] = sendEnd.mock.calls[0] as [string, number, { runId: string; endMs: number }];
    expect({ roomId, sequence, endMs: run.endMs }).toEqual({ roomId: 'r1', sequence: 5, endMs: 70_000 });
    expect(run.runId).toMatch(UUID);
  });

  it('a run that heard nothing sends neither', async () => {
    rec.mode = 'none';
    await startRunning();
    await act(async () => { await ctx.endMyCapture('r1'); });
    expect(sendSlice).not.toHaveBeenCalled();
    expect(sendEnd).not.toHaveBeenCalled();
  });

  it('a pause sends it', async () => {
    await startRunning();
    await act(async () => { ctx.pauseMine(); });
    await waitFor(() => expect(sendSlice).toHaveBeenCalledTimes(1));
    expect(lastArgs()[0]).toMatchObject({ last: true, closing: true });
  });

  it('a mute in THIS tab sends it (the press is the stop)', async () => {
    await startRunning();
    setCallMuted(CALL, true);
    await act(async () => {});
    await waitFor(() => expect(sendSlice).toHaveBeenCalledTimes(1));
    expect(lastArgs()[0]).toMatchObject({ last: true, closing: true });
  });

  it('a mute from ANOTHER tab sends nothing: audio after that press could be in the piece', async () => {
    await startRunning();
    await act(async () => { otherTabMuted(true); });
    expect(ctx.phase).toBe('paused');
    await act(async () => {});
    expect(sendSlice).not.toHaveBeenCalled();
    expect(sendEnd).not.toHaveBeenCalled();
  });

  it('sign-out sends nothing at all, not even a piece that was already queued', async () => {
    sender.deferred = true;
    const view = await startRunning();
    act(() => { rec.onSlice!(WAV, 0, { endMs: 13_000, last: false }); });
    auth.value = { user: null, sessionChecked: true };
    await act(async () => { view.rerender(tree()); });
    await drain();
    expect(sendSlice).not.toHaveBeenCalled();
    expect(sendEnd).not.toHaveBeenCalled();
  });

  for (const how of ['pause', 'stop', 'finished stop'] as const) {
    it(`sign-out after a ${how} cancels what that run still had queued`, async () => {
      sender.deferred = true;
      const view = await startRunning();
      act(() => { rec.onSlice!(WAV, 4, { endMs: 60_000, last: false }); });
      if (how === 'pause') await act(async () => { ctx.pauseMine(); });
      else await act(async () => { const done = ctx.endMyCapture('r1'); if (how === 'finished stop') await done; });
      await waitFor(() => expect(sender.queue.length).toBe(2));
      auth.value = { user: { id: 'u2' }, sessionChecked: true };
      await act(async () => { view.rerender(tree()); });
      await drain();
      expect(sendSlice).not.toHaveBeenCalled();
    });
  }

  it('sign-out cuts a request that is already under way', async () => {
    sendSlice.mockReturnValue(new Promise(() => {}));
    const view = await startRunning();
    act(() => { rec.onSlice!(WAV, 4, { endMs: 60_000, last: false }); });
    await waitFor(() => expect(sendSlice).toHaveBeenCalledTimes(1));
    const cancel = sendSlice.mock.calls[0][4] as AbortSignal;
    expect(cancel.aborted).toBe(false);
    auth.value = { user: null, sessionChecked: true } as never;
    await act(async () => { view.rerender(tree()); });
    expect(cancel.aborted).toBe(true);
  });

  it('a hard stop (410 on a piece) sends nothing more', async () => {
    sendSlice.mockRejectedValueOnce(new SliceRefusedError('transcribe-slice 410: This room has ended', 410, null));
    await startRunning();
    await act(async () => { rec.onSlice!(WAV, 0, { endMs: 13_000, last: false }); });
    await waitFor(() => expect(ctx.phase).toBe('idle'));
    expect(sendSlice, 'only the piece that was refused').toHaveBeenCalledTimes(1);
  });

  it('another tab\'s End (the stored capture removed) sends nothing', async () => {
    await startRunning();
    localStorage.removeItem(CAPTURE_KEY);
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: CAPTURE_KEY, newValue: null })); });
    await waitFor(() => expect(ctx.phase).toBe('idle'));
    expect(sendSlice).not.toHaveBeenCalled();
  });

  it('a recorder discarded on arrival sends nothing: it recorded nothing', async () => {
    await startRunning();
    await act(async () => { ctx.pauseMine(); });
    await waitFor(() => expect(sendSlice).toHaveBeenCalledTimes(1));   // the first run's final piece
    let open!: () => void;
    rec.hold = new Promise<void>((r) => { open = r; });
    await act(async () => { ctx.resumeMine(); });                     // a recorder starts opening
    await act(async () => { ctx.pauseMine(); });                      // paused again before it arrives
    await act(async () => { open(); await Promise.resolve(); });
    await act(async () => {});
    expect(sendSlice, 'the discarded recorder\'s stop sent nothing').toHaveBeenCalledTimes(1);
  });
});

describe('P1861: closing, runs and late answers', () => {
  it('a piece still queued at the stop is sent after it and carries closing, which is decided when it is SENT', async () => {
    sender.deferred = true;
    await startRunning();
    act(() => { rec.onSlice!(WAV, 0, { endMs: 13_000, last: false }); });
    await act(async () => { await ctx.endMyCapture('r1'); });
    expect(sendSlice, 'nothing has been sent yet').not.toHaveBeenCalled();
    await drain();
    const pieces = lastArgs();
    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toMatchObject({ last: false, closing: true, endMs: 13_000 });
    expect(pieces[1]).toMatchObject({ last: true, closing: true, endMs: 70_000 });
    expect(sendSlice.mock.calls.map((c) => c[1]), 'wire order is cut order').toEqual([0, 5]);
  });

  it('a piece sent before the stop does not say closing', async () => {
    await startRunning();
    await act(async () => { rec.onSlice!(WAV, 0, { endMs: 13_000, last: false }); });
    expect(lastArgs()[0]).toMatchObject({ last: false, closing: false });
  });

  it('the end marker goes through the same order as the pieces: after the queued ones', async () => {
    rec.mode = 'end';
    sender.deferred = true;
    await startRunning();
    act(() => { rec.onSlice!(WAV, 0, { endMs: 13_000, last: false }); });
    await act(async () => { await ctx.endMyCapture('r1'); });
    expect(sendEnd).not.toHaveBeenCalled();
    await drain();
    expect(sendSlice).toHaveBeenCalledTimes(1);
    expect(sendEnd).toHaveBeenCalledTimes(1);
    expect(sendSlice.mock.invocationCallOrder[0]).toBeLessThan(sendEnd.mock.invocationCallOrder[0]);
  });

  it('a late 410 of an old capture changes nothing in the new one', async () => {
    sender.deferred = true;
    await startRunning();
    sendSlice.mockRejectedValueOnce(new SliceRefusedError('transcribe-slice 410: This room has ended', 410, null));
    act(() => { rec.onSlice!(WAV, 0, { endMs: 13_000, last: false }); });
    await act(async () => { await ctx.endMyCapture('r1'); });
    await waitFor(() => expect(ctx.phase).toBe('idle'));
    await act(async () => { await ctx.startCapture({ eventId: 'e1', displayName: 'A' }); });
    expect(ctx.phase).toBe('capturing');
    await drain();   // the old piece's refusal lands now
    expect(ctx.phase, 'the new capture was not stopped by the old one\'s refusal').toBe('capturing');
    expect(ctx.roomId).toBe('r1');
  });

  it('every recorder start makes a new run id', async () => {
    await startRunning();
    await act(async () => { ctx.pauseMine(); });
    await waitFor(() => expect(sendSlice).toHaveBeenCalledTimes(1));
    await act(async () => { ctx.resumeMine(); });
    await waitFor(() => expect(rec.started).toBe(2));
    await act(async () => { await ctx.endMyCapture('r1'); });
    await waitFor(() => expect(sendSlice).toHaveBeenCalledTimes(2));
    const [first, second] = lastArgs();
    expect(first!.runId).toMatch(UUID);
    expect(second!.runId).toMatch(UUID);
    expect(second!.runId).not.toBe(first!.runId);
  });
});

describe('P1861: the "this device has finished" report', () => {
  it('waits for the final piece to settle, then reports; the archive upload itself does not wait', async () => {
    let settle!: () => void;
    sendSlice.mockReturnValueOnce(new Promise<null>((r) => { settle = () => r(null); }));
    await startRunning();
    await act(async () => { await ctx.endMyCapture('r1'); });
    await waitFor(() => expect(upload, 'the archive tail uploaded without waiting').toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(flushedReport).not.toHaveBeenCalled();
    await act(async () => { settle(); });
    await waitFor(() => expect(flushedReport).toHaveBeenCalledWith('r1'));
  });

  it('two runs closing at once (a quick pause and resume): the report waits for both', async () => {
    sender.deferred = true;
    await startRunning();
    await act(async () => { ctx.pauseMine(); });
    await act(async () => { await ctx.resumeMine(); });
    await waitFor(() => expect(rec.started).toBe(2));
    rec.mode = 'none';                                   // the second run heard nothing: it has no closing piece of its own
    await act(async () => { void ctx.endMyCapture('r1'); });
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(flushedReport).not.toHaveBeenCalled();
    await drain();
    await waitFor(() => expect(flushedReport).toHaveBeenCalledWith('r1'));
  });

  it('a final piece that fails still lets the report go', async () => {
    sendSlice.mockRejectedValueOnce(new Error('network'));
    await startRunning();
    await act(async () => { await ctx.endMyCapture('r1'); });
    await waitFor(() => expect(flushedReport).toHaveBeenCalledWith('r1'));
  });

  it('gives up after 20 s and reports anyway', async () => {
    sendSlice.mockReturnValueOnce(new Promise<null>(() => {}));
    await startRunning();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // Not awaited: End itself polls its uploads on timers, which only advance by hand here.
    await act(async () => { void ctx.endMyCapture('r1'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(19_000); });
    expect(flushedReport).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(flushedReport).toHaveBeenCalledWith('r1');
  });

  it('with no final piece the report goes at once, as before', async () => {
    rec.mode = 'none';
    await startRunning();
    await act(async () => { await ctx.endMyCapture('r1'); });
    await waitFor(() => expect(flushedReport).toHaveBeenCalledWith('r1'));
  });
});

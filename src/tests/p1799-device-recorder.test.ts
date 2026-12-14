/**
 * @file p1799-device-recorder.test.ts
 * @description P1799: what one device records (sound for the whole recording, picture-and-sound per camera-on span), how
 * hand-overs become stored segments, and how each failure ends this device's recording.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceRecorder, SPAN_START_RETRY_MAX_MS, SPAN_START_RETRY_MS, type RecorderLike } from '../lib/recording/device-recorder';
import { FinishLedger } from '../lib/recording/finish-ledger';
import { SegmentStore } from '../lib/recording/segment-store';
import type { RecorderFormat } from '../lib/recording/recorder-format';

const USER = 'user-1';
const REC = 'rec-1';
const DEV = 'dev-1';
const FORMAT: RecorderFormat = { video: 'video/webm;codecs=vp9,opus', audio: 'audio/webm;codecs=opus', container: 'webm' };
const NEXT_AV = 5;
const NEXT_AUDIO = 2;

// ── Fakes ────────────────────────────────────────────────────────────────────

class FakeTrack {
  stop = vi.fn();
  listeners: Record<string, Array<() => void>> = {};
  constructor(public kind: 'audio' | 'video', private height = 720) {}
  getSettings = () => ({ height: this.height });
  addEventListener(type: string, fn: () => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  fire(type: string): void {
    for (const fn of this.listeners[type] ?? []) fn();
  }
}

class FakeMediaStream {
  constructor(private readonly tracks: FakeTrack[] = []) {}
  getAudioTracks = () => this.tracks.filter((t) => t.kind === 'audio');
  getVideoTracks = () => this.tracks.filter((t) => t.kind === 'video');
  getTracks = () => [...this.tracks];
}

class FakeRecorder implements RecorderLike {
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  startedWith: number | null = null;
  finalBlob: Blob | null = null;
  constructor(public stream: FakeMediaStream, public options: Record<string, unknown>) {}
  start(ts: number): void {
    this.state = 'recording';
    this.startedWith = ts;
  }
  stop(): void {
    this.state = 'inactive';
    if (this.finalBlob) this.ondataavailable?.({ data: this.finalBlob });
    this.onstop?.();
  }
}

const emit = (rec: FakeRecorder, bytes: number): void => {
  rec.ondataavailable?.({ data: new Blob([new Uint8Array(bytes)]) });
};
const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

let realMediaStream: unknown;
beforeEach(() => {
  realMediaStream = (globalThis as { MediaStream?: unknown }).MediaStream;
  (globalThis as { MediaStream?: unknown }).MediaStream = FakeMediaStream;
});
afterEach(() => {
  (globalThis as { MediaStream?: unknown }).MediaStream = realMediaStream;
  vi.useRealTimers();
});

interface Opts {
  ctxState?: 'running' | 'suspended';
  resume?: () => Promise<void>;
  startSpanResult?: boolean;
  storeCap?: number;
  createThrows?: boolean;
}

function setup(o: Opts = {}) {
  const storageMap = new Map<string, string>();
  const storage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { storageMap.set(k, v); },
  };
  const ledger = new FinishLedger(USER, storage, () => 1);
  const store = o.storeCap === undefined ? new SegmentStore(null) : new SegmentStore(null, o.storeCap);
  const clock = { v: 1000 };
  const recorders: FakeRecorder[] = [];
  const destAudio = new FakeTrack('audio');
  const gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const sources: Array<{ connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const ctx = {
    state: o.ctxState ?? 'running',
    resume: vi.fn(o.resume ?? (async () => { ctx.state = 'running'; })),
    close: vi.fn(async () => undefined),
    createGain: vi.fn(() => gainNode),
    createMediaStreamDestination: vi.fn(() => ({ stream: new FakeMediaStream([destAudio]) })),
    createMediaStreamSource: vi.fn(() => {
      const s = { connect: vi.fn(), disconnect: vi.fn() };
      sources.push(s);
      return s;
    }),
  };
  const createRecorder = vi.fn((stream: unknown, options: Record<string, unknown>) => {
    if (o.createThrows) throw new Error('no recorder');
    const r = new FakeRecorder(stream as FakeMediaStream, options);
    recorders.push(r);
    return r;
  });
  const startSpan = vi.fn(async () => o.startSpanResult ?? true);
  const stored = vi.fn();
  const onFailure = vi.fn();
  const rec = new DeviceRecorder(
    {
      userId: USER, recordingId: REC, deviceId: DEV, format: FORMAT, store, ledger,
      serverNow: () => clock.v,
      startSpan: startSpan as never,
      stored, onFailure,
      createRecorder: createRecorder as never,
      createAudioContext: () => ctx as unknown as AudioContext,
      now: () => 42,
    },
    NEXT_AV,
    NEXT_AUDIO,
  );
  const ledgerJson = () => JSON.parse(storageMap.get(`cp-recording-ledger:${USER}`) ?? '[]')[0];
  const mic = () => new FakeTrack('audio') as unknown as MediaStreamTrack;
  return { rec, store, ledger, clock, recorders, ctx, gainNode, sources, createRecorder, startSpan, stored, onFailure, destAudio, ledgerJson, mic };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('DeviceRecorder (P1799)', () => {
  it('1. start creates one sound recorder, opens the ledger span and records the span on the server', async () => {
    const h = setup();
    h.clock.v = 7777;
    expect(await h.rec.start(h.mic(), false)).toBe(true);
    expect(h.createRecorder).toHaveBeenCalledTimes(1);
    const r = h.recorders[0];
    expect(r.options.mimeType).toBe(FORMAT.audio);
    expect(r.options.audioBitsPerSecond).toBe(128000);
    expect(r.startedWith).toBe(10000);
    const dev = h.ledgerJson();
    expect(dev.spans).toEqual([{ track: 'audio', span: NEXT_AUDIO, segments: 0, started_server_ms: 7777 }]);
    expect(dev.open).toContain(`audio/${NEXT_AUDIO}`);
    expect(h.startSpan).toHaveBeenCalledWith('audio', NEXT_AUDIO, 7777);
    expect(h.rec.active).toBe(true);
  });

  it('1b. (review r4) a span record that fails is retried with growing waits until it lands, and stops once the device stops', async () => {
    const h = setup();
    vi.useFakeTimers();
    h.startSpan.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network'));
    expect(await h.rec.start(h.mic(), false)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.startSpan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SPAN_START_RETRY_MS);
    expect(h.startSpan).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SPAN_START_RETRY_MS * 2);
    expect(h.startSpan).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(SPAN_START_RETRY_MAX_MS * 4);
    expect(h.startSpan).toHaveBeenCalledTimes(3);
    expect(h.onFailure).not.toHaveBeenCalled();

    const g = setup();
    g.startSpan.mockRejectedValue(new Error('network'));
    expect(await g.rec.start(g.mic(), false)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    await g.rec.stop();
    await vi.advanceTimersByTimeAsync(SPAN_START_RETRY_MAX_MS * 4);
    expect(g.startSpan).toHaveBeenCalledTimes(1);
  });

  it('2. a suspended context that never resumes: start is false, audio_unavailable, no recorder', async () => {
    const h = setup({ ctxState: 'suspended', resume: () => new Promise<void>(() => undefined) });
    vi.useFakeTimers();
    const p = h.rec.start(h.mic(), false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toBe(false);
    expect(h.onFailure).toHaveBeenCalledWith('audio_unavailable');
    expect(h.createRecorder).not.toHaveBeenCalled();
    expect(h.rec.active).toBe(false);
  });

  it('2b. a suspended context that resumes in time records', async () => {
    const h = setup({ ctxState: 'suspended' });
    expect(await h.rec.start(h.mic(), false)).toBe(true);
    expect(h.ctx.resume).toHaveBeenCalled();
    expect(h.createRecorder).toHaveBeenCalledTimes(1);
  });

  it('3. muted means gain 0; unmuting restores 1; starting muted starts at 0', async () => {
    const h = setup();
    await h.rec.start(h.mic(), false);
    expect(h.gainNode.gain.value).toBe(1);
    h.rec.setMuted(true);
    expect(h.gainNode.gain.value).toBe(0);
    h.rec.setMuted(false);
    expect(h.gainNode.gain.value).toBe(1);

    const m = setup();
    await m.rec.start(m.mic(), true);
    expect(m.gainNode.gain.value).toBe(0);
  });

  it('3b. a mute or a microphone switch while the audio context is still resuming counts (not recorded while muted)', async () => {
    let resumed!: () => void;
    const h = setup({ ctxState: 'suspended', resume: () => new Promise<void>((r) => { resumed = () => { h.ctx.state = 'running'; r(); }; }) });
    const newer = h.mic();
    const starting = h.rec.start(h.mic(), false);
    h.rec.setMuted(true);
    h.rec.replaceMic(newer);
    resumed();
    expect(await starting).toBe(true);
    expect(h.gainNode.gain.value).toBe(0);
    expect(h.sources).toHaveLength(1);
    const [stream] = h.ctx.createMediaStreamSource.mock.calls[0] as unknown as [{ getTracks: () => unknown[] }];
    expect(stream.getTracks()).toEqual([newer]);
  });

  it('4. replaceMic reconnects the graph source and creates no recorder', async () => {
    const h = setup();
    await h.rec.start(h.mic(), false);
    expect(h.sources).toHaveLength(1);
    h.rec.replaceMic(h.mic());
    expect(h.sources).toHaveLength(2);
    expect(h.sources[0].disconnect).toHaveBeenCalled();
    expect(h.sources[1].connect).toHaveBeenCalledWith(h.gainNode);
    expect(h.createRecorder).toHaveBeenCalledTimes(1);
  });

  it('5. hand-overs are stored as consecutive seqs with server arrival; empty ones consume no number', async () => {
    const h = setup();
    await h.rec.start(h.mic(), false);
    const r = h.recorders[0];
    h.clock.v = 2000;
    emit(r, 3);
    h.clock.v = 3000;
    emit(r, 0); // empty: not a segment
    h.clock.v = 4000;
    emit(r, 4);
    await flush();
    const pending = (await h.store.pending(USER)).sort((a, b) => a.seq - b.seq);
    expect(pending.map((m) => m.seq)).toEqual([0, 1]);
    expect(pending.map((m) => m.arrivedServerMs)).toEqual([2000, 4000]);
    expect(pending.map((m) => m.bytes)).toEqual([3, 4]);
    expect(pending.every((m) => m.mime === FORMAT.audio && m.track === 'audio' && m.span === NEXT_AUDIO)).toBe(true);
    expect(h.stored).toHaveBeenCalledTimes(2);
    expect(h.ledgerJson().spans[0].segments).toBe(2);
  });

  it('6. startCamera makes a second recorder with video mime, bitrate by height, copy plus gated audio, and rising span numbers', async () => {
    const h = setup();
    await h.rec.start(h.mic(), false);
    const copy1080 = new FakeTrack('video', 1080);
    h.rec.startCamera(copy1080 as unknown as MediaStreamTrack);
    expect(h.recorders).toHaveLength(2);
    const av = h.recorders[1];
    expect(av.options.mimeType).toBe(FORMAT.video);
    expect(av.options.videoBitsPerSecond).toBe(4000000);
    const tracks = av.stream.getTracks();
    expect(tracks).toContain(copy1080);
    expect(tracks).toContain(h.destAudio);
    expect(h.startSpan).toHaveBeenCalledWith('av', NEXT_AV, expect.anything());

    await h.rec.stopCamera();
    const copy720 = new FakeTrack('video', 720);
    h.rec.startCamera(copy720 as unknown as MediaStreamTrack);
    expect(h.recorders).toHaveLength(3);
    expect(h.recorders[2].options.videoBitsPerSecond).toBe(2500000);
    expect(h.startSpan).toHaveBeenCalledWith('av', NEXT_AV + 1, expect.anything());
  });

  it('7. stopCamera stops the copy and closes only the av span; the copy ending does the same', async () => {
    const h = setup();
    await h.rec.start(h.mic(), false);
    const copy = new FakeTrack('video');
    h.rec.startCamera(copy as unknown as MediaStreamTrack);
    await h.rec.stopCamera();
    expect(copy.stop).toHaveBeenCalled();
    expect(h.recorders[1].state).toBe('inactive');
    await flush();
    let dev = h.ledgerJson();
    expect(dev.open).not.toContain(`av/${NEXT_AV}`);
    expect(dev.open).toContain(`audio/${NEXT_AUDIO}`);
    expect(dev.spans.some((s: { track: string; span: number }) => s.track === 'av' && s.span === NEXT_AV)).toBe(true);

    const copy2 = new FakeTrack('video');
    h.rec.startCamera(copy2 as unknown as MediaStreamTrack);
    expect(h.ledgerJson().open).toContain(`av/${NEXT_AV + 1}`);
    copy2.fire('ended');
    await flush();
    dev = h.ledgerJson();
    expect(dev.open).not.toContain(`av/${NEXT_AV + 1}`);
    expect(dev.open).toContain(`audio/${NEXT_AUDIO}`);
    expect(h.recorders[2].state).toBe('inactive');
  });

  it('8. stop ends both recorders, stores every final hand-over first, closes the context, and a second stop is a no-op', async () => {
    const h = setup();
    await h.rec.start(h.mic(), false);
    h.rec.startCamera(new FakeTrack('video') as unknown as MediaStreamTrack);
    h.recorders[0].finalBlob = new Blob([new Uint8Array(2)]);
    h.recorders[1].finalBlob = new Blob([new Uint8Array(3)]);
    await h.rec.stop();
    expect(h.recorders.every((r) => r.state === 'inactive')).toBe(true);
    const pending = await h.store.pending(USER);
    expect(pending.map((m) => m.track).sort()).toEqual(['audio', 'av']);
    expect(h.stored).toHaveBeenCalledTimes(2);
    expect(h.ledgerJson().open).toEqual([]);
    expect(h.ctx.close).toHaveBeenCalledTimes(1);
    expect(h.rec.active).toBe(false);
    await h.rec.stop();
    expect(h.ctx.close).toHaveBeenCalledTimes(1);
    expect(h.stored).toHaveBeenCalledTimes(2);
  });

  it('9. startSpan answering false: stopped_by_server and the recorder stops', async () => {
    const h = setup({ startSpanResult: false });
    await h.rec.start(h.mic(), false);
    await flush();
    expect(h.onFailure).toHaveBeenCalledWith('stopped_by_server');
    expect(h.recorders[0].state).toBe('inactive');
  });

  it('10. a full store: storage_full, the recorder stops, and the failed and later segments are never counted', async () => {
    const h = setup({ storeCap: 0 });
    await h.rec.start(h.mic(), false);
    emit(h.recorders[0], 5);
    await flush();
    expect(h.onFailure).toHaveBeenCalledWith('storage_full');
    expect(h.recorders[0].state).toBe('inactive');
    emit(h.recorders[0], 5); // a later hand-over
    await flush();
    expect(h.onFailure).toHaveBeenCalledTimes(1);
    expect(h.stored).not.toHaveBeenCalled();
    expect(h.ledgerJson().spans[0].segments).toBe(0);
    expect(await h.store.pending(USER)).toEqual([]);
  });

  it('11. createRecorder throwing: recorder_failed and start is false', async () => {
    const h = setup({ createThrows: true });
    expect(await h.rec.start(h.mic(), false)).toBe(false);
    expect(h.onFailure).toHaveBeenCalledWith('recorder_failed');
    expect(h.rec.active).toBe(false);
  });
});

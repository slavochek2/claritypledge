/**
 * @file p1799-recording-controller.test.ts
 * @description P1799: the recording controller follows the server's live recording, counts down before recording,
 * records from copies of the call's tracks, and ends cleanly on stop, end of call and server stop.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordingController, COUNTDOWN_MS, type RecordingApi, type RecordingSnapshot } from '../lib/recording/recording-controller';
import type { RecorderLike } from '../lib/recording/device-recorder';
import { FinishLedger } from '../lib/recording/finish-ledger';
import { SegmentStore } from '../lib/recording/segment-store';
import type { RecorderFormat } from '../lib/recording/recorder-format';

const USER = 'user-1';
const REC = 'rec-1';
const DEV = 'dev-1';
const FORMAT: RecorderFormat = { video: 'video/webm;codecs=vp9,opus', audio: 'audio/webm;codecs=opus', container: 'webm' };

// ── Fakes ────────────────────────────────────────────────────────────────────

class FakeTrack {
  stop = vi.fn();
  readyState: 'live' | 'ended' = 'live';
  clones: FakeTrack[] = [];
  /** Stands in for the call's resize too (call-camera-size.ts has its own test, p1799-camera-size). */
  applyConstraints = vi.fn(async () => true);
  getConstraints = () => ({});
  listeners: Record<string, Array<() => void>> = {};
  constructor(public kind: 'audio' | 'video', private height = 720) {}
  getSettings = () => ({ height: this.height });
  clone = () => {
    const c = new FakeTrack(this.kind, this.height);
    this.clones.push(c);
    return c;
  };
  addEventListener(type: string, fn: () => void): void {
    (this.listeners[type] ??= []).push(fn);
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
  stopCalls = 0;
  constructor(public stream: FakeMediaStream, public options: Record<string, unknown>) {}
  start(): void {
    this.state = 'recording';
  }
  stop(): void {
    this.stopCalls += 1;
    this.state = 'inactive';
    this.onstop?.();
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

let realMediaStream: unknown;
beforeEach(() => {
  realMediaStream = (globalThis as { MediaStream?: unknown }).MediaStream;
  (globalThis as { MediaStream?: unknown }).MediaStream = FakeMediaStream;
});
afterEach(() => {
  (globalThis as { MediaStream?: unknown }).MediaStream = realMediaStream;
});

interface Live { recordingId: string; startedBy: string; starterName: string; startedAt: string; iRecord: boolean }
const liveRec = (id = REC): Live => ({ recordingId: id, startedBy: 'u2', starterName: 'Starter', startedAt: '2026-01-01T00:00:00Z', iRecord: false });

interface Opts { onPhone?: boolean; format?: RecorderFormat | null; visible?: () => boolean }

function setup(o: Opts = {}) {
  const storageMap = new Map<string, string>();
  const storage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { storageMap.set(k, v); },
  };
  const ledger = new FinishLedger(USER, storage, () => 1);
  const store = new SegmentStore(null);

  let liveValue: Live | null = null;
  const api = {
    getLive: vi.fn(async () => liveValue),
    start: vi.fn(async (): Promise<{ ok: true; recordingId: string } | { ok: false; reason: string }> => ({ ok: true, recordingId: REC })),
    join: vi.fn(async (): Promise<{ ok: true; nextAvSpan: number; nextAudioSpan: number } | { ok: false; reason: string }> => ({ ok: true, nextAvSpan: 0, nextAudioSpan: 0 })),
    stop: vi.fn(async () => undefined),
    present: vi.fn(async () => true),
    startSpan: vi.fn(async () => true),
    serverNowMs: vi.fn(async () => 1_000_000),
  };

  const timers: Array<{ fn: () => void; ms: number; cleared: boolean; fired: boolean }> = [];
  const setTimer = (fn: () => void, ms: number) => {
    const t = { fn, ms, cleared: false, fired: false };
    timers.push(t);
    return t;
  };
  const clearTimer = (t: unknown) => { (t as { cleared: boolean }).cleared = true; };
  const fireCountdown = async () => {
    const t = timers.find((x) => x.ms === COUNTDOWN_MS && !x.cleared && !x.fired);
    if (!t) throw new Error('no pending countdown timer');
    t.fired = true;
    t.fn();
  };
  const fireAllPending = () => {
    for (const t of timers) if (!t.cleared && !t.fired && t.ms === COUNTDOWN_MS) { t.fired = true; t.fn(); }
  };

  const recorders: FakeRecorder[] = [];
  const createRecorder = vi.fn((stream: unknown, options: Record<string, unknown>) => {
    const r = new FakeRecorder(stream as FakeMediaStream, options);
    recorders.push(r);
    return r;
  });
  const destAudio = new FakeTrack('audio');
  const gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const sources: Array<{ connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const ctx = {
    state: 'running',
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    createGain: vi.fn(() => gainNode),
    createMediaStreamDestination: vi.fn(() => ({ stream: new FakeMediaStream([destAudio]) })),
    createMediaStreamSource: vi.fn(() => {
      const s = { connect: vi.fn(), disconnect: vi.fn() };
      sources.push(s);
      return s;
    }),
  };

  const snapshots: RecordingSnapshot[] = [];
  const clockNow = { v: 5000 };
  const ctrl = new RecordingController({
    userId: USER, conversationId: 'conv-1', deviceId: DEV, label: 'laptop',
    onPhone: o.onPhone ?? false,
    format: o.format === undefined ? FORMAT : o.format,
    api: api as unknown as RecordingApi,
    store, ledger,
    stored: vi.fn(),
    createRecorder: createRecorder as never,
    createAudioContext: () => ctx as unknown as AudioContext,
    onChange: (s) => { snapshots.push(s); },
    setTimer, clearTimer,
    now: () => clockNow.v,
    ...(o.visible ? { visible: o.visible } : {}),
  });

  const mic = () => new FakeTrack('audio');
  /** Gives the controller a mic, makes a recording live, counts down and starts recording. */
  const startRecording = async (micTrack: FakeTrack = mic()) => {
    ctrl.mic(micTrack as unknown as MediaStreamTrack);
    liveValue = liveRec();
    await ctrl.refresh();
    await fireCountdown();
    await flush();
    return micTrack;
  };

  return {
    ctrl, api, timers, fireCountdown, fireAllPending, recorders, createRecorder, ctx, gainNode, sources,
    snapshots, clockNow, mic, startRecording, destAudio,
    setLive: (v: Live | null) => { liveValue = v; },
  };
}

describe('RecordingController.refresh', () => {
  it('a refresh asked for while a read is out reads again: that read may predate the press or the nudge', async () => {
    const h = setup();
    let first!: (v: null) => void;
    h.api.getLive.mockImplementationOnce(() => new Promise((r) => { first = r; }));
    const poll = h.ctrl.refresh(); // the routine read, asked before the recording began
    h.setLive(liveRec());
    const nudge = h.ctrl.refresh();
    const nudge2 = h.ctrl.refresh();
    first(null);
    await Promise.all([poll, nudge, nudge2]);
    expect(h.api.getLive).toHaveBeenCalledTimes(2); // both share the one further read
    expect(h.snapshots.at(-1)!.mine).toMatchObject({ kind: 'countdown', recordingId: REC });
  });
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe('RecordingController (P1799)', () => {
  it('1. a live recording shows a 3 s countdown first; joining and recording happen only after it, from a clone of the mic', async () => {
    const h = setup();
    const micTrack = h.mic();
    h.ctrl.mic(micTrack as unknown as MediaStreamTrack);
    h.setLive(liveRec());
    await h.ctrl.refresh();

    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'countdown', recordingId: REC, endsAt: 5000 + COUNTDOWN_MS });
    expect(h.api.present).toHaveBeenCalledWith(REC, false);
    expect(h.api.join).not.toHaveBeenCalled();
    expect(h.createRecorder).not.toHaveBeenCalled();

    await h.fireCountdown();
    await flush();

    expect(h.api.join).toHaveBeenCalledWith(REC, DEV, 'laptop', 'webm');
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'recording', recordingId: REC });
    expect(h.createRecorder).toHaveBeenCalledTimes(1);
    expect(h.recorders[0].options.mimeType).toBe(FORMAT.audio);
    // The recorder's graph reads a clone of the mic, never the call's own track.
    expect(micTrack.clones).toHaveLength(1);
    expect(h.ctx.createMediaStreamSource).toHaveBeenCalledTimes(1);
    const calls = h.ctx.createMediaStreamSource.mock.calls as unknown as Array<[FakeMediaStream]>;
    const used = calls[0][0].getTracks();
    expect(used).toEqual([micTrack.clones[0]]);
    expect(used).not.toContain(micTrack);
  });

  it('1c (review r2, GLM 4). a mic the browser will not copy ends in "cannot record", never in a recording state with nothing behind it', async () => {
    const h = setup();
    const micTrack = h.mic();
    micTrack.clone = () => { throw new Error('InvalidStateError'); };
    h.ctrl.mic(micTrack as unknown as MediaStreamTrack);
    h.setLive(liveRec());
    await h.ctrl.refresh();
    await h.fireCountdown();
    await flush();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'cannot', recordingId: REC, reason: 'audio_unavailable' });
  });

  it('1b (review r1). a hidden tab does not count down or record; once shown, the next read shows the notice and counts down', async () => {
    let shown = false;
    const h = setup({ visible: () => shown });
    h.ctrl.mic(h.mic() as unknown as MediaStreamTrack);
    h.setLive(liveRec());
    await h.ctrl.refresh();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'off' });
    expect(h.ctrl.snapshot().live?.recordingId).toBe(REC); // the indicator still shows it is recording
    expect(h.timers).toHaveLength(0);
    await h.fireAllPending();
    expect(h.api.join).not.toHaveBeenCalled();

    shown = true;
    await h.ctrl.refresh();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'countdown', recordingId: REC, endsAt: 5000 + COUNTDOWN_MS });
  });

  it('2. Stop during the countdown cancels at once, stops the recording for everyone, never joins and is not restarted by the next read', async () => {
    const h = setup();
    h.ctrl.mic(h.mic() as unknown as MediaStreamTrack);
    h.setLive(liveRec());
    await h.ctrl.refresh();
    expect(h.ctrl.snapshot().mine.kind).toBe('countdown');

    await h.ctrl.pressStop();
    expect(h.api.stop).toHaveBeenCalledWith(REC);
    h.fireAllPending();
    await flush();
    expect(h.api.join).not.toHaveBeenCalled();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'off' });

    // The server still answers with the same recording (stop not yet visible): no new countdown for it.
    await h.ctrl.refresh();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'off' });
    h.fireAllPending();
    await flush();
    expect(h.api.join).not.toHaveBeenCalled();
    expect(h.createRecorder).not.toHaveBeenCalled();
  });

  it('2b. (review r3) Stop answers whether the server heard it: this device stops either way, a failed stop says false', async () => {
    const h = setup();
    h.ctrl.mic(h.mic() as unknown as MediaStreamTrack);
    h.setLive(liveRec());
    await h.ctrl.refresh();
    h.api.stop.mockRejectedValueOnce(new Error('network down'));
    expect(await h.ctrl.pressStop()).toBe(false);
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'off' });
    expect(await h.ctrl.pressStop()).toBe(true);
    expect(h.api.stop).toHaveBeenCalledTimes(2);
  });

  it('3a. a phone says cannot (phone), reports presence as a phone and never joins', async () => {
    const h = setup({ onPhone: true });
    h.setLive(liveRec());
    await h.ctrl.refresh();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'cannot', recordingId: REC, reason: 'phone' });
    expect(h.api.present).toHaveBeenCalledWith(REC, true);
    h.fireAllPending();
    await flush();
    expect(h.api.join).not.toHaveBeenCalled();
    expect(h.createRecorder).not.toHaveBeenCalled();
  });

  it('3b. a browser that cannot record (format null) says cannot (unsupported) and never joins', async () => {
    const h = setup({ format: null });
    h.setLive(liveRec());
    await h.ctrl.refresh();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'cannot', recordingId: REC, reason: 'unsupported' });
    expect(h.api.join).not.toHaveBeenCalled();
    expect(h.timers.filter((t) => t.ms === COUNTDOWN_MS)).toHaveLength(0);
  });

  it('4. join answering too_many_devices says cannot (too_many_devices) and creates no recorder', async () => {
    const h = setup();
    h.api.join.mockResolvedValueOnce({ ok: false, reason: 'too_many_devices' });
    h.ctrl.mic(h.mic() as unknown as MediaStreamTrack);
    h.setLive(liveRec());
    await h.ctrl.refresh();
    await h.fireCountdown();
    await flush();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'cannot', recordingId: REC, reason: 'too_many_devices' });
    expect(h.createRecorder).not.toHaveBeenCalled();
  });

  it('5. the recording stopping on the server stops the recorder and the mic copy and turns this device off', async () => {
    const h = setup();
    const micTrack = await h.startRecording();
    expect(h.ctrl.snapshot().mine.kind).toBe('recording');
    const copy = micTrack.clones[0];

    h.setLive(null);
    await h.ctrl.refresh();
    await flush();

    expect(h.recorders[0].stopCalls).toBeGreaterThanOrEqual(1);
    expect(h.recorders[0].state).toBe('inactive');
    expect(copy.stop).toHaveBeenCalled();
    expect(micTrack.stop).not.toHaveBeenCalled();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'off' });
    expect(h.ctrl.snapshot().live).toBeNull();
  });

  it('6. mute follows the call: gain 0 while muted, 1 after', async () => {
    const h = setup();
    await h.startRecording();
    expect(h.gainNode.gain.value).toBe(1);
    h.ctrl.muted(true);
    expect(h.gainNode.gain.value).toBe(0);
    h.ctrl.muted(false);
    expect(h.gainNode.gain.value).toBe(1);
  });

  it('7. a mic switch stops the old copy, connects a clone of the new track and creates no recorder', async () => {
    const h = setup();
    const first = await h.startRecording();
    const oldCopy = first.clones[0];
    expect(h.createRecorder).toHaveBeenCalledTimes(1);

    const next = h.mic();
    h.ctrl.mic(next as unknown as MediaStreamTrack);

    expect(oldCopy.stop).toHaveBeenCalled();
    expect(next.clones).toHaveLength(1);
    expect(h.ctx.createMediaStreamSource).toHaveBeenCalledTimes(2);
    const calls = h.ctx.createMediaStreamSource.mock.calls as unknown as Array<[FakeMediaStream]>;
    expect(calls[1][0].getTracks()).toEqual([next.clones[0]]);
    expect(h.createRecorder).toHaveBeenCalledTimes(1);
    expect(first.stop).not.toHaveBeenCalled();
  });

  it('8. camera on raises the source to 1920x1080 and records a clone; camera off stops that copy and returns the source to 640x360', async () => {
    const h = setup();
    await h.startRecording();
    const source = new FakeTrack('video', 1080);

    h.ctrl.camera(source as unknown as MediaStreamTrack, source.applyConstraints);
    await flush();

    expect(source.applyConstraints).toHaveBeenCalledTimes(1);
    expect(source.applyConstraints).toHaveBeenCalledWith(expect.objectContaining({
      width: expect.objectContaining({ ideal: 1920 }),
      height: expect.objectContaining({ ideal: 1080 }),
    }));
    expect(h.createRecorder).toHaveBeenCalledTimes(2);
    const av = h.recorders[1];
    expect(av.options.mimeType).toBe(FORMAT.video);
    expect(source.clones).toHaveLength(1);
    const copy = source.clones[0];
    expect(av.stream.getTracks()).toContain(copy);
    expect(av.stream.getTracks()).not.toContain(source);

    h.ctrl.camera(null, null);
    await flush();

    expect(av.state).toBe('inactive');
    expect(copy.stop).toHaveBeenCalled();
    expect(source.stop).not.toHaveBeenCalled();
    expect(source.applyConstraints).toHaveBeenCalledTimes(2);
    expect(source.applyConstraints).toHaveBeenLastCalledWith(expect.objectContaining({
      width: expect.objectContaining({ ideal: 640 }),
      height: expect.objectContaining({ ideal: 360 }),
    }));
  });

  it('9. a camera that is on before recording begins is raised and recorded only once recording starts', async () => {
    const h = setup();
    const micTrack = h.mic();
    const source = new FakeTrack('video', 1080);
    h.ctrl.mic(micTrack as unknown as MediaStreamTrack);
    h.ctrl.camera(source as unknown as MediaStreamTrack, source.applyConstraints);
    h.setLive(liveRec());
    await h.ctrl.refresh();
    await flush();

    expect(h.ctrl.snapshot().mine.kind).toBe('countdown');
    expect(source.applyConstraints).not.toHaveBeenCalled();
    expect(h.createRecorder).not.toHaveBeenCalled();

    await h.fireCountdown();
    await flush();

    expect(h.ctrl.snapshot().mine.kind).toBe('recording');
    expect(source.applyConstraints).toHaveBeenCalledTimes(1);
    expect(h.createRecorder).toHaveBeenCalledTimes(2);
    expect(h.recorders[1].options.mimeType).toBe(FORMAT.video);
    expect(h.recorders[1].stream.getTracks()).toContain(source.clones[0]);
  });

  it('10. the call ending stops everything local and turns off, without stopping the recording for others', async () => {
    const h = setup();
    const micTrack = await h.startRecording();
    const source = new FakeTrack('video');
    h.ctrl.camera(source as unknown as MediaStreamTrack, source.applyConstraints);
    await flush();

    h.ctrl.ended();
    await flush();

    expect(h.recorders.every((r) => r.state === 'inactive')).toBe(true);
    expect(micTrack.clones[0].stop).toHaveBeenCalled();
    expect(source.clones[0].stop).toHaveBeenCalled();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'off' });
    expect(h.api.stop).not.toHaveBeenCalled();
  });

  it('11. Stop pressed while join is in flight: no recorder is created when join answers', async () => {
    const h = setup();
    let resolveJoin!: (v: { ok: true; nextAvSpan: number; nextAudioSpan: number }) => void;
    h.api.join.mockImplementationOnce(() => new Promise((r) => { resolveJoin = r as typeof resolveJoin; }));
    h.ctrl.mic(h.mic() as unknown as MediaStreamTrack);
    h.setLive(liveRec());
    await h.ctrl.refresh();
    await h.fireCountdown();
    await flush();
    expect(h.api.join).toHaveBeenCalledTimes(1);

    const stopping = h.ctrl.pressStop();
    await flush();
    resolveJoin({ ok: true, nextAvSpan: 0, nextAudioSpan: 0 });
    await stopping;
    await flush();

    expect(h.createRecorder).not.toHaveBeenCalled();
    expect(h.ctrl.snapshot().mine).toEqual({ kind: 'off' });
  });

  it('12a. pressStart starts the recording for the conversation, then reads it', async () => {
    const h = setup();
    h.setLive(liveRec());
    const r = await h.ctrl.pressStart();
    expect(r).toEqual({ ok: true });
    expect(h.api.start).toHaveBeenCalledWith('conv-1');
    expect(h.api.getLive).toHaveBeenCalledWith('conv-1');
    expect(h.api.start.mock.invocationCallOrder[0]).toBeLessThan(h.api.getLive.mock.invocationCallOrder[0]);
    expect(h.ctrl.snapshot().mine.kind).toBe('countdown');
  });

  it('12b. pressStart answering not_in_call returns it and changes nothing', async () => {
    const h = setup();
    h.api.start.mockResolvedValueOnce({ ok: false, reason: 'not_in_call' });
    h.setLive(liveRec());
    const r = await h.ctrl.pressStart();
    expect(r).toEqual({ ok: false, reason: 'not_in_call' });
    expect(h.api.getLive).not.toHaveBeenCalled();
    expect(h.ctrl.snapshot()).toEqual({ live: null, mine: { kind: 'off' } });
    expect(h.snapshots).toHaveLength(0);
  });

  it('13. onChange receives a snapshot for each state change, including countdown and recording', async () => {
    const h = setup();
    await h.startRecording();
    const kinds = h.snapshots.map((s) => s.mine.kind);
    expect(kinds).toContain('countdown');
    expect(kinds).toContain('recording');
    expect(kinds.indexOf('countdown')).toBeLessThan(kinds.indexOf('recording'));
    expect(h.snapshots.some((s) => s.live?.recordingId === REC)).toBe(true);
  });

  it('14. once the call has closed it, a stop still on its way tells the screen nothing', async () => {
    const h = setup();
    await h.startRecording();
    const stopping = h.ctrl.pressStop();
    const closing = h.ctrl.dispose();
    const told = h.snapshots.length;
    await Promise.all([stopping, closing]);
    await flush();
    expect(h.snapshots).toHaveLength(told);
  });
});

/**
 * @file p1799-camera-size.test.ts
 * @description P1799 (founder test on a real camera): the recording's raw picture is as large as the camera gives.
 *
 * The camera here behaves as a real FaceTime camera measured in Chrome: while another copy of the same opening is live,
 * asking for a larger picture leaves the camera at 640x480; with no copy live it changes size. A recorder writes the
 * CAMERA's size, whatever size its own copy was asked to keep. The real call steps and the real controller run on it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraOnSteps, switchCameraAlone, switchCameraSteps } from '@/lib/calls/call-mic';
import { resizeCamera } from '@/lib/calls/call-camera-size';
import { releaseCamera } from '@/lib/calls/call-session';
import { CALL_CAMERA_CONSTRAINTS, emptySession, type CallRoom } from '@/lib/calls/call-config';
import { COUNTDOWN_MS, RecordingController, type RecordingApi } from '@/lib/recording/recording-controller';
import type { RecorderLike } from '@/lib/recording/device-recorder';
import { FinishLedger } from '@/lib/recording/finish-ledger';
import { SegmentStore } from '@/lib/recording/segment-store';

const size = (c: MediaTrackConstraints) => `${(c.width as { ideal: number }).ideal}x${(c.height as { ideal: number }).ideal}`;

class Camera {
  tracks: CamTrack[] = [];
  size = '640x360';
  /** Holds the next size change until released. */
  gate: Promise<void> | null = null;
  open(): CamTrack { return new CamTrack(this); }
}

class CamTrack {
  kind = 'video';
  readyState: 'live' | 'ended' = 'live';
  own = size(CALL_CAMERA_CONSTRAINTS);
  constructor(readonly cam: Camera) { cam.tracks.push(this); }
  clone() { const c = new CamTrack(this.cam); c.own = this.own; return c; }
  stop() { this.readyState = 'ended'; }
  getConstraints() { return {}; }
  getSettings() { return { height: Number(this.own.split('x')[1]) }; }
  addEventListener() { /* not needed */ }
  async applyConstraints(c: MediaTrackConstraints) {
    if (this.cam.gate) await this.cam.gate;
    if (this.readyState !== 'live') throw new Error('ended');
    const alone = this.cam.tracks.every((t) => t === this || t.readyState === 'ended');
    if (alone) this.cam.size = size(c);
    else if (size(c) !== size(CALL_CAMERA_CONSTRAINTS)) this.cam.size = '640x480';
    this.own = size(c);
  }
}

class Stream {
  constructor(private readonly t: unknown[] = []) {}
  getTracks = () => [...this.t];
  getVideoTracks = () => this.t.filter((x) => (x as { kind: string }).kind === 'video');
  getAudioTracks = () => this.t.filter((x) => (x as { kind: string }).kind === 'audio');
}
const micTrack = () => { const t = { kind: 'audio', readyState: 'live', stop: () => undefined, clone: () => micTrack() }; return t; };

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

let realStream: unknown;
beforeEach(() => { realStream = (globalThis as { MediaStream?: unknown }).MediaStream; (globalThis as { MediaStream?: unknown }).MediaStream = Stream; });
afterEach(() => { (globalThis as { MediaStream?: unknown }).MediaStream = realStream; });

// A recorder writes the size its own camera has when it starts.
const cameraOf = (stream: MediaStream) => (stream.getVideoTracks()[0] as unknown as CamTrack | undefined)?.cam ?? { size: '' };

async function call() {
  const camera = new Camera();
  let sent: CamTrack | null = null;
  const pub = { source: 'camera', track: {
    get mediaStreamTrack() { return sent; },
    replaceTrack: vi.fn(async (t: CamTrack) => { sent = t; }),
  } };
  const room = { localParticipant: {
    identity: 'me', name: 'Me', isSpeaking: false,
    publishTrack: vi.fn(async (t: CamTrack) => { sent = t; }),
    unpublishTrack: vi.fn(async () => { sent = null; }),
    getTrackPublication: (src: string) => (src === 'camera' && sent ? pub : undefined),
    getTrackPublications: () => (sent ? [pub] : []),
  }, remoteParticipants: new Map() } as unknown as CallRoom;
  const s = emptySession();
  s.room = room;

  const spans: { size: string; state: string }[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  let live: unknown = { recordingId: 'rec-1', startedBy: 'u2', starterName: 'S', startedAt: '2026-01-01T00:00:00Z', iRecord: false };
  const ctrl = new RecordingController({
    userId: 'user-1', conversationId: 'c', deviceId: 'd', label: 'laptop', onPhone: false,
    format: { video: 'video/webm;codecs=vp9,opus', audio: 'audio/webm;codecs=opus', container: 'webm' },
    api: {
      getLive: async () => live, join: async () => ({ ok: true, nextAvSpan: 0, nextAudioSpan: 0 }), stop: async () => undefined,
      present: async () => true, startSpan: async () => true, serverNowMs: async () => 1,
    } as unknown as RecordingApi,
    store: new SegmentStore(null),
    ledger: new FinishLedger('user-1', { getItem: () => null, setItem: () => undefined }, () => 1),
    stored: () => undefined,
    createRecorder: (stream) => {
      const isVideo = stream.getVideoTracks().length > 0;
      const span = { size: '', state: 'recording' };
      if (isVideo) spans.push(span);
      const r = { state: 'inactive', ondataavailable: null, onstop: null, onerror: null,
        start() { r.state = 'recording'; span.size = cameraOf(stream).size; },
        stop() { r.state = 'inactive'; span.state = 'stopped'; r.onstop?.(); } } as unknown as RecorderLike & { state: string };
      return r;
    },
    createAudioContext: () => ({
      state: 'running', resume: async () => undefined, close: async () => undefined,
      createGain: () => ({ gain: { value: 1 }, connect: () => undefined }),
      createMediaStreamDestination: () => ({ stream: new Stream([micTrack()]) }),
      createMediaStreamSource: () => ({ connect: () => undefined, disconnect: () => undefined }),
    }) as unknown as AudioContext,
    onChange: () => undefined,
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimer: () => undefined,
  });
  s.tap = ctrl;
  const view = { setCameraError: vi.fn(), setCameraSendFailed: vi.fn(), setCameraOn: vi.fn(), setTiles: vi.fn() };
  const cameraOn = (cam = camera) => cameraOnSteps(s, room, async () => new Stream([cam.open()]) as unknown as MediaStream, () => true, view);
  const record = async () => {
    ctrl.mic(micTrack() as unknown as MediaStreamTrack);
    await ctrl.refresh();
    timers.find((t) => t.ms === COUNTDOWN_MS)!.fn();
    await flush();
  };
  return { camera, s, room, ctrl, spans, view, pub, cameraOn, record, sent: () => sent, stopRecording: async () => { live = null; await ctrl.refresh(); await flush(); },
    liveTracks: (c = camera) => c.tracks.filter((t) => t.readyState === 'live') };
}

const ctrlStart = (h: Awaited<ReturnType<typeof call>>) => { void h.record(); };

describe('P1799: the recorded picture on a real camera', () => {
  it('a recording started with the camera on is written at 1920x1080 while the call still sends 640x360', async () => {
    const h = await call();
    await h.cameraOn();
    await h.record();
    expect(h.spans).toEqual([{ size: '1920x1080', state: 'recording' }]);
    expect(h.sent()).toMatchObject({ own: '640x360', readyState: 'live' });
    expect(h.liveTracks()).toHaveLength(3); // the opening, the call's copy, the recording's copy: nothing left behind
  });

  it('a camera turned on during the recording is written at 1920x1080', async () => {
    const h = await call();
    await h.record();
    await h.cameraOn();
    await flush();
    expect(h.spans).toEqual([{ size: '1920x1080', state: 'recording' }]);
    expect(h.sent()).toMatchObject({ own: '640x360', readyState: 'live' });
  });

  it('off and on again: the second picture is 1920x1080 too', async () => {
    const h = await call();
    await h.cameraOn();
    await h.record();
    await releaseCamera(h.s, h.room);
    expect(h.liveTracks()).toHaveLength(0);
    await h.cameraOn();
    await flush();
    expect(h.spans.map((x) => x.size)).toEqual(['1920x1080', '1920x1080']);
  });

  it('a camera switched during the recording: the new one is written at 1920x1080 and the old one is let go', async () => {
    const h = await call();
    await h.cameraOn();
    await h.record();
    const other = new Camera();
    expect(await switchCameraSteps(h.s, h.room, other.open() as unknown as MediaStreamTrack)).toBe(true);
    await flush();
    expect(h.spans).toEqual([{ size: '1920x1080', state: 'stopped' }, { size: '1920x1080', state: 'recording' }]);
    expect(h.liveTracks()).toHaveLength(0);
    expect(h.sent()).toMatchObject({ own: '640x360', readyState: 'live' });
    expect(h.sent()!.cam).toBe(other);
  });

  it('P1857 R4: on a phone that holds one camera, the recording lets its copy go before the chosen camera opens', async () => {
    const h = await call();
    await h.cameraOn();
    await h.record();
    const other = new Camera();
    let liveAtOpen = -1;
    const open = async () => { liveAtOpen = h.liveTracks().length; return other.open() as unknown as MediaStreamTrack; };
    expect(await switchCameraAlone(h.s, h.room, 'other', open, () => true)).toBe(true);
    await flush();
    expect(liveAtOpen).toBe(0);
    expect(h.spans).toEqual([{ size: '1920x1080', state: 'stopped' }, { size: '1920x1080', state: 'recording' }]);
    expect(h.sent()!.cam).toBe(other);
  });

  it('P1857 R4: no camera opens: off, and the note is about the camera, not about sending', async () => {
    const h = await call();
    await h.cameraOn();
    expect(await switchCameraAlone(h.s, h.room, 'other', async () => { throw new Error('busy'); }, () => true)).toBe(false);
    expect(h.view.setCameraOn).toHaveBeenLastCalledWith(false);
    expect(h.view.setCameraError).toHaveBeenLastCalledWith(true);
    expect(h.view.setCameraSendFailed).not.toHaveBeenCalledWith(true);
    expect(h.liveTracks()).toHaveLength(0);
  });

  it('P1857 R4: a camera opens but cannot be sent: the note is about sending', async () => {
    const h = await call();
    await h.cameraOn();
    h.pub.track.replaceTrack.mockRejectedValue(new Error('connection lost'));
    const other = new Camera();
    expect(await switchCameraAlone(h.s, h.room, 'other', async () => other.open() as unknown as MediaStreamTrack, () => true)).toBe(false);
    expect(h.view.setCameraSendFailed).toHaveBeenLastCalledWith(true);
    expect(h.liveTracks(other)).toHaveLength(0);
  });

  it('a laptop that cannot keep up: the picture is really written at 1280x720, as a new span', async () => {
    const h = await call();
    await h.cameraOn();
    await h.record();
    h.ctrl.cpuPressure(true);
    await flush();
    expect(h.spans).toEqual([{ size: '1920x1080', state: 'stopped' }, { size: '1280x720', state: 'recording' }]);
    expect(h.sent()).toMatchObject({ own: '640x360', readyState: 'live' });
  });

  it('pressure while the camera is still being raised: one picture span, at 1280x720', async () => {
    const h = await call();
    await h.cameraOn();
    let open!: () => void;
    h.camera.gate = new Promise((r) => { open = r; });
    await h.record();
    h.ctrl.cpuPressure(true);
    h.camera.gate = null;
    open();
    await flush();
    expect(h.spans).toEqual([{ size: '1280x720', state: 'recording' }]);
  });

  it('the recording ends: the camera itself goes back to the call size and the call goes on sending', async () => {
    const h = await call();
    await h.cameraOn();
    await h.record();
    await h.stopRecording();
    expect(h.camera.size).toBe('640x360');
    expect(h.sent()).toMatchObject({ own: '640x360', readyState: 'live' });
    expect(h.liveTracks()).toHaveLength(2);
  });

  it('the camera turned off while it is being raised: nothing stays open', async () => {
    const h = await call();
    await h.cameraOn();
    let open!: () => void;
    h.camera.gate = new Promise((r) => { open = r; });
    await h.record();
    await releaseCamera(h.s, h.room);
    open();
    await flush();
    expect(h.liveTracks()).toHaveLength(0);
    expect(h.spans).toEqual([]);
  });

  it('(finish r1) the camera dies while it is being raised: it is turned off and said so', async () => {
    const h = await call();
    await h.cameraOn();
    let open!: () => void;
    h.camera.gate = new Promise((r) => { open = r; });
    await h.record();
    h.camera.tracks.forEach((t) => t.stop());
    open();
    await flush();
    expect(h.view.setCameraOn).toHaveBeenLastCalledWith(false);
    expect(h.view.setCameraSendFailed).toHaveBeenLastCalledWith(true);
    expect(h.s.cameraSource).toBeNull();
  });

  it('(finish r1) a camera that never answers the new size: the call gets its copy back and a switch still works', async () => {
    const h = await call();
    await h.cameraOn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      h.camera.gate = new Promise(() => undefined);
      ctrlStart(h);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(h.sent()).toMatchObject({ readyState: 'live' });
      const other = new Camera();
      const switched = switchCameraSteps(h.s, h.room, other.open() as unknown as MediaStreamTrack);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await switched).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('(finish r1) recording starts while the camera is still being published: it is written at 1920x1080 in the end', async () => {
    const h = await call();
    const track = h.camera.open() as unknown as MediaStreamTrack;
    h.s.cameraSource = track;
    h.s.videoTracks.push(track);
    const resize = (want: MediaTrackConstraints) => resizeCamera(h.s, h.room, track, want);
    h.ctrl.camera(track, resize); // not published yet: cannot be raised
    await h.record();
    await h.room.localParticipant.publishTrack(h.camera.open() as unknown as MediaStreamTrack);
    h.s.videoTracks.push(h.sent() as unknown as MediaStreamTrack);
    h.ctrl.camera(track, resize);
    await flush();
    expect(h.spans.at(-1)).toEqual({ size: '1920x1080', state: 'recording' });
  });

  it('the call cannot take the new copy: the camera is turned off and said so, never left as a frozen picture', async () => {
    const h = await call();
    await h.cameraOn();
    h.pub.track.replaceTrack.mockRejectedValue(new Error('no'));
    await h.record();
    expect(h.liveTracks()).toHaveLength(0);
    expect(h.view.setCameraOn).toHaveBeenLastCalledWith(false);
    expect(h.view.setCameraSendFailed).toHaveBeenLastCalledWith(true);
  });
});

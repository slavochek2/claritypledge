import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEUTRAL_FRAME } from './expression';
import * as reader from './face-reader';
import { useFaceAvatar } from './use-face-avatar';

vi.mock('./face-reader', async () => {
  const actual = await vi.importActual<typeof import('./face-reader')>('./face-reader');
  return { ...actual, loadLandmarker: vi.fn(), openCamera: vi.fn() };
});

const grabber = vi.hoisted(() => ({ grab: vi.fn(() => null), close: vi.fn() }));
vi.mock('./picture-grabber', () => ({ createPictureGrabber: () => grabber }));

const loadLandmarker = vi.mocked(reader.loadLandmarker);
const openCamera = vi.mocked(reader.openCamera);

interface Deferred<T> { promise: Promise<T>; resolve: (v: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function fakeStream() {
  const listeners: Record<string, (() => void)[]> = {};
  const track = {
    stop: vi.fn(),
    addEventListener: (type: string, fn: () => void) => { (listeners[type] ??= []).push(fn); },
    /** What the browser does when the camera is taken away. */
    end: () => { listeners.ended?.forEach((fn) => fn()); },
  };
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
}

function fakeLandmarker() {
  const result = { faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.1 }] }], facialTransformationMatrixes: [] };
  return { detectForVideo: vi.fn(() => result), close: vi.fn() } as unknown as reader.Landmarker & { close: ReturnType<typeof vi.fn> };
}

let hidden = false;
let frameCallback: (() => void) | null = null;
const raf = vi.fn((cb: () => void) => { frameCallback = cb; return 1; });

function setHidden(value: boolean) {
  hidden = value;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

/** Render the hook with a fake video element attached, as the page's <video ref> would be. */
function setup(play: () => Promise<undefined> = () => Promise.resolve(undefined)) {
  const hook = renderHook(() => useFaceAvatar());
  const video = { srcObject: null as unknown, readyState: 4, currentTime: 0, play: vi.fn(play),
    // Present, as in real browsers, so the camera-rate watcher does not use (and count) animation frames.
    requestVideoFrameCallback: vi.fn(() => 1), cancelVideoFrameCallback: vi.fn() };
  (hook.result.current.videoRef as { current: unknown }).current = video;
  return { ...hook, video };
}

/** One new camera frame through the loop's own tick. */
function frame(video: { currentTime: number }) {
  video.currentTime += 0.033;
  act(() => { frameCallback?.(); });
}

async function startAndWait(result: { current: ReturnType<typeof useFaceAvatar> }) {
  await act(async () => { await result.current.start(); });
}

beforeEach(() => {
  hidden = false;
  frameCallback = null;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  loadLandmarker.mockResolvedValue(fakeLandmarker());
  openCamera.mockImplementation(() => Promise.resolve(fakeStream().stream));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  raf.mockClear();
});

describe('opening the camera', () => {
  it('a play() refused while the page is visible shows the camera error and stops the stream', async () => {
    const { stream, track } = fakeStream();
    openCamera.mockResolvedValueOnce(stream);
    const err = Object.assign(new Error('autoplay blocked'), { name: 'NotAllowedError' });
    const { result } = setup(() => Promise.reject(err));
    await startAndWait(result);
    expect(result.current.phase).toBe('error');
    expect(result.current.error.kind).toBe('busy');
    expect(track.stop).toHaveBeenCalled();
    expect(raf).not.toHaveBeenCalled();
  });

  it('a double start opens getUserMedia once', async () => {
    const { result } = setup();
    await act(async () => { await Promise.all([result.current.start(), result.current.start()]); });
    expect(openCamera).toHaveBeenCalledTimes(1);
    expect(loadLandmarker).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe('running');
  });

  it('hidden during play(): no loop, the stream is stopped, and showing the page reopens the camera', async () => {
    const first = fakeStream();
    openCamera.mockResolvedValueOnce(first.stream);
    const play = deferred<undefined>();
    const { result, video } = setup();
    video.play.mockReturnValueOnce(play.promise);

    let started!: Promise<void>;
    await act(async () => { started = result.current.start(); });
    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1));

    setHidden(true);
    play.resolve(undefined);
    await act(async () => { await started; });
    expect(raf).not.toHaveBeenCalled();
    expect(first.track.stop).toHaveBeenCalled();

    setHidden(false);
    await waitFor(() => expect(openCamera).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(raf).toHaveBeenCalledTimes(1));
  });

  it('hidden and shown again during play(): opens again once the first attempt bails', async () => {
    const play = deferred<undefined>();
    const { result, video } = setup();
    video.play.mockReturnValueOnce(play.promise);
    let started!: Promise<void>;
    await act(async () => { started = result.current.start(); });
    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1));

    setHidden(true);
    setHidden(false); // the reopen is skipped: an open is still in flight
    expect(openCamera).toHaveBeenCalledTimes(1);
    play.resolve(undefined);
    await act(async () => { await started; });
    expect(openCamera).toHaveBeenCalledTimes(2);
    expect(raf).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe('running');
  });

  it('hidden after the reader loads: no camera until the page is visible again', async () => {
    const load = deferred<reader.Landmarker>();
    loadLandmarker.mockReturnValueOnce(load.promise);
    const { result } = setup();
    let started!: Promise<void>;
    await act(async () => { started = result.current.start(); });
    setHidden(true);
    load.resolve(fakeLandmarker());
    await act(async () => { await started; });
    expect(openCamera).not.toHaveBeenCalled();
    expect(result.current.phase).toBe('running');

    setHidden(false);
    await waitFor(() => expect(openCamera).toHaveBeenCalledTimes(1));
  });
});

describe('turn off', () => {
  it('stops the stream, goes idle, and turn on works without reloading the reader', async () => {
    const first = fakeStream();
    openCamera.mockResolvedValueOnce(first.stream);
    const { result } = setup();
    await startAndWait(result);
    expect(result.current.phase).toBe('running');

    act(() => { result.current.stop(); });
    expect(first.track.stop).toHaveBeenCalled();
    expect(result.current.phase).toBe('idle');

    await startAndWait(result);
    expect(loadLandmarker).toHaveBeenCalledTimes(1);
    expect(openCamera).toHaveBeenCalledTimes(2);
    expect(result.current.phase).toBe('running');
  });
});

describe('reopening on return', () => {
  it('an open still in flight is not reported as a failure', async () => {
    const play = deferred<undefined>();
    const { result, video } = setup();
    video.play.mockReturnValueOnce(play.promise);
    let started!: Promise<void>;
    await act(async () => { started = result.current.start(); });
    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1));
    setHidden(true);
    setHidden(false);
    expect(result.current.phase).toBe('loading');
    play.resolve(undefined);
    await act(async () => { await started; });
    expect(result.current.phase).toBe('running');
  });

  it('a reopen that bails with nothing held shows the camera error', async () => {
    const { result, video } = setup();
    await startAndWait(result);
    setHidden(true);
    // From now on the page is hidden and shown again inside play(), without the handler seeing a stable state.
    video.play.mockImplementation(() => {
      hidden = true;
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      hidden = false;
      return Promise.resolve(undefined);
    });
    setHidden(false);
    await waitFor(() => expect(result.current.phase).toBe('error'));
    expect(result.current.error.kind).toBe('busy');
  });
});

describe('camera taken away', () => {
  it('shows the busy error when the track ends while wanted and visible', async () => {
    const first = fakeStream();
    openCamera.mockResolvedValueOnce(first.stream);
    const { result } = setup();
    await startAndWait(result);
    act(() => { first.track.end(); });
    expect(result.current.phase).toBe('error');
    expect(result.current.error).toEqual({ kind: 'busy', detail: 'The camera stopped. Another app may have taken it.' });
  });

  it('does not fire after we stopped the camera ourselves', async () => {
    const first = fakeStream();
    openCamera.mockResolvedValueOnce(first.stream);
    const { result } = setup();
    await startAndWait(result);
    act(() => { result.current.stop(); });
    act(() => { first.track.end(); });
    expect(result.current.phase).toBe('idle');
  });

  it('does not fire while the page is hidden', async () => {
    const first = fakeStream();
    openCamera.mockResolvedValueOnce(first.stream);
    const { result } = setup();
    await startAndWait(result);
    hidden = true;
    act(() => { first.track.end(); });
    expect(result.current.phase).toBe('running');
  });
});

describe('hiding the page', () => {
  it('clears the stats and the no-face state', async () => {
    const { result, video } = setup();
    await startAndWait(result);
    frame(video);
    expect(result.current.stats.readings).toBeGreaterThan(0);
    setHidden(true);
    expect(result.current.stats).toEqual({ readings: 0, frames: 0, ms: 0, slow: false, camera: 0 });
    expect(result.current.noFace).toBe(false);
  });
});

describe('expression reset on restart', () => {
  it('the old expression never shows on the first frames back', async () => {
    const { result } = setup();
    await startAndWait(result);
    act(() => { result.current.store.set({ amounts: { jawOpen: 1, mouthSmileLeft: 1 }, turn: [0, 0.3, 0, 0.95] }); });
    act(() => { result.current.stop(); });
    await startAndWait(result);
    expect(result.current.store.get()).toBe(NEUTRAL_FRAME);
    expect(result.current.store.get().amounts.jawOpen ?? 0).toBe(0);
    expect(result.current.store.get().amounts.mouthSmileLeft ?? 0).toBe(0);
  });

  it('a resting picture learned without a setup does not outlive the camera; a taught one does', async () => {
    const { result } = setup();
    await startAndWait(result);
    const ctx = result.current.ctxRef.current;
    ctx.personal = { ...ctx.personal, rest: [1, 2, 3] };
    act(() => { result.current.stop(); });
    await startAndWait(result);
    expect(ctx.personal.rest).toEqual([]);
    ctx.personal = { ...ctx.personal, rest: [1, 2, 3], weights: { ...ctx.personal.weights, nose: [1] } };
    act(() => { result.current.stop(); });
    await startAndWait(result);
    expect(ctx.personal.rest).toEqual([1, 2, 3]);
  });

  it('light mode starts with the simpler picture again, not with fewer readings', async () => {
    const { result } = setup();
    await startAndWait(result);
    act(() => { result.current.setLightMode(true); });
    const ctx = result.current.ctxRef.current;
    ctx.fewerReadings = true;
    ctx.jerkySince = 1;
    act(() => { result.current.stop(); });
    await startAndWait(result);
    expect(ctx.light).toBe(true);
    expect(ctx.fewerReadings).toBe(false);
    expect(ctx.jerkySince).toBeNull();
  });
});

describe('calibration', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });

  async function calibrateWithFrames(ctx: ReturnType<typeof setup>, frames = 5) {
    act(() => { ctx.result.current.calibration.start(); });
    act(() => { vi.advanceTimersByTime(3000); });
    for (let i = 0; i < frames; i++) frame(ctx.video);
    act(() => { vi.advanceTimersByTime(2500); });
  }

  it('needs at least 5 samples: 4 frames fail, 5 frames succeed', async () => {
    const ctx = setup();
    await startAndWait(ctx.result);
    await calibrateWithFrames(ctx, 4);
    expect(ctx.result.current.calibration.calib).toBe('failed');
    expect(ctx.result.current.calibration.hasBaseline).toBe(false);
    await calibrateWithFrames(ctx, 5);
    expect(ctx.result.current.calibration.calib).toBe('done');
    expect(ctx.result.current.calibration.hasBaseline).toBe(true);
  });

  it('a new resting face clears the range that was measured from the old one', async () => {
    const ctx = setup();
    await startAndWait(ctx.result);
    const loop = ctx.result.current.ctxRef.current;
    loop.profile = { ...loop.profile, biggest: { jawOpen: 0.4 } };
    await calibrateWithFrames(ctx, 5);
    expect(loop.profile.biggest).toEqual({});
  });

  it('an error path (the camera taken away) leaves no calibration timers running', async () => {
    const first = fakeStream();
    openCamera.mockResolvedValueOnce(first.stream);
    const ctx = setup();
    await startAndWait(ctx.result);
    act(() => { ctx.result.current.calibration.start(); });
    act(() => { first.track.end(); });
    expect(ctx.result.current.phase).toBe('error');
    expect(ctx.result.current.calibration.calib).toBe('none');
    act(() => { vi.advanceTimersByTime(10000); });
    expect(ctx.result.current.calibration.calib).toBe('none');
  });

  it('hiding the page mid-calibration cancels it without the failed text', async () => {
    const ctx = setup();
    await startAndWait(ctx.result);
    act(() => { ctx.result.current.calibration.start(); });
    expect(ctx.result.current.calibration.calib).toBe('count');
    setHidden(true);
    expect(ctx.result.current.calibration.calib).toBe('none');
    act(() => { vi.advanceTimersByTime(10000); });
    expect(ctx.result.current.calibration.calib).toBe('none');
  });

  it('a fatal reader failure cancels a running calibration so its timers cannot fire later', async () => {
    const lm = fakeLandmarker();
    (lm.detectForVideo as ReturnType<typeof vi.fn>).mockImplementation(() => { throw new Error('bad frame'); });
    loadLandmarker.mockResolvedValue(lm);
    const ctx = setup();
    await startAndWait(ctx.result);
    act(() => { ctx.result.current.calibration.start(); });
    for (let i = 0; i < 30; i++) frame(ctx.video);
    expect(ctx.result.current.phase).toBe('error');
    expect(ctx.result.current.calibration.calib).toBe('none');
    act(() => { vi.advanceTimersByTime(10000); });
    expect(ctx.result.current.calibration.calib).toBe('none');
  });

  it('hiding the page clears a failed status', async () => {
    const ctx = setup();
    await startAndWait(ctx.result);
    act(() => { ctx.result.current.calibration.start(); });
    act(() => { vi.advanceTimersByTime(3000 + 2500); }); // no frame, so no samples
    expect(ctx.result.current.calibration.calib).toBe('failed');
    setHidden(true);
    expect(ctx.result.current.calibration.calib).toBe('none');
  });

  it('turning the camera off clears a failed status', async () => {
    const ctx = setup();
    await startAndWait(ctx.result);
    act(() => { ctx.result.current.calibration.start(); });
    act(() => { vi.advanceTimersByTime(3000 + 2500); }); // no frame, so no samples
    expect(ctx.result.current.calibration.calib).toBe('failed');
    act(() => { ctx.result.current.stop(); });
    expect(ctx.result.current.calibration.calib).toBe('none');
  });

  it('turning the camera off after a failed recalibration returns to done while a baseline is active', async () => {
    const ctx = setup();
    await startAndWait(ctx.result);
    await calibrateWithFrames(ctx);
    act(() => { ctx.result.current.calibration.start(); });
    act(() => { vi.advanceTimersByTime(3000 + 2500); });
    expect(ctx.result.current.calibration.calib).toBe('failed');
    act(() => { ctx.result.current.stop(); });
    expect(ctx.result.current.calibration.calib).toBe('done');
  });

  it('a failed recalibration after a successful one still offers Reset', async () => {
    const ctx = setup();
    await startAndWait(ctx.result);
    await calibrateWithFrames(ctx);
    expect(ctx.result.current.calibration.calib).toBe('done');
    expect(ctx.result.current.calibration.hasBaseline).toBe(true);

    act(() => { ctx.result.current.calibration.start(); });
    act(() => { vi.advanceTimersByTime(3000 + 2500); }); // no frame, so no samples
    expect(ctx.result.current.calibration.calib).toBe('failed');
    expect(ctx.result.current.calibration.hasBaseline).toBe(true);

    act(() => { ctx.result.current.calibration.reset(); });
    expect(ctx.result.current.calibration.hasBaseline).toBe(false);
  });
});

describe('picture numbers (patches)', () => {
  const POINTS = [{ x: 0.5, y: 0.5, z: 0 }];
  // The previous test's page is left (and its grabber closed) after the shared clean-up has run.
  beforeEach(() => { grabber.grab.mockClear(); grabber.close.mockClear(); });
  const readNow = (result: { current: ReturnType<typeof useFaceAvatar> }, video: unknown) =>
    result.current.ctxRef.current.readPatches?.(video as HTMLVideoElement, POINTS);

  it('are read for everybody, with or without a setup: the tongue shows only there', async () => {
    const { result, video } = setup();
    await startAndWait(result);
    readNow(result, video);
    expect(grabber.grab).toHaveBeenCalledTimes(1);
  });

  it('the grabber is closed and readPatches is null when the camera stops', async () => {
    const { result } = setup();
    await startAndWait(result);
    expect(grabber.close).not.toHaveBeenCalled();
    act(() => result.current.stop());
    expect(grabber.close).toHaveBeenCalledTimes(1);
    expect(result.current.ctxRef.current.readPatches).toBeNull();
  });

  it('the grabber is closed when the page is left', async () => {
    const { result, unmount } = setup();
    await startAndWait(result);
    const ctx = result.current.ctxRef.current;
    unmount();
    expect(grabber.close).toHaveBeenCalledTimes(1);
    expect(ctx.readPatches).toBeNull();
  });

  it('a finished setup counts as the resting-face baseline, and forgetting it does not', async () => {
    const { result } = setup();
    expect(result.current.calibration.hasBaseline).toBe(false);
    act(() => result.current.setSetupKept(true));
    expect(result.current.calibration.hasBaseline).toBe(true);
    act(() => result.current.setSetupKept(false));
    expect(result.current.calibration.hasBaseline).toBe(false);
  });
});

describe('camera rate watcher', () => {
  it('starts with the loop, and stops when the camera is turned off', async () => {
    const { result, video } = setup();
    await startAndWait(result);
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(1);
    expect(video.cancelVideoFrameCallback).not.toHaveBeenCalled();
    act(() => result.current.stop());
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledTimes(1);
  });

  it('does not leave a second watcher when the camera comes back', async () => {
    const { result, video } = setup();
    await startAndWait(result);
    setHidden(true);
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledTimes(1);
    setHidden(false);
    await waitFor(() => expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(2));
  });
});

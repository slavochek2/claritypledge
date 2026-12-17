import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as reader from './face-reader';
import { useFaceAvatar } from './use-face-avatar';

vi.mock('./face-reader', async () => {
  const actual = await vi.importActual<typeof import('./face-reader')>('./face-reader');
  return { ...actual, loadLandmarker: vi.fn(), openCamera: vi.fn() };
});

const loadLandmarker = vi.mocked(reader.loadLandmarker);
const openCamera = vi.mocked(reader.openCamera);

interface Deferred<T> { promise: Promise<T>; resolve: (v: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function fakeStream() {
  const track = { stop: vi.fn() };
  return { track, stream: { getTracks: () => [track] } as unknown as MediaStream };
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
  const video = { srcObject: null as unknown, readyState: 4, currentTime: 0, play: vi.fn(play) };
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

describe('expression reset on restart', () => {
  it('the old expression never shows on the first frames back', async () => {
    const { result } = setup();
    await startAndWait(result);
    act(() => { result.current.store.set({ ...result.current.store.get(), jawOpen: 1, smileL: 1 }); });
    act(() => { result.current.stop(); });
    await startAndWait(result);
    expect(result.current.store.get().jawOpen).toBe(0);
    expect(result.current.store.get().smileL).toBe(0);
  });
});

describe('calibration', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });

  async function calibrateWithFrames(ctx: ReturnType<typeof setup>) {
    act(() => { ctx.result.current.calibration.start(); });
    act(() => { vi.advanceTimersByTime(3000); });
    frame(ctx.video);
    act(() => { vi.advanceTimersByTime(2500); });
  }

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

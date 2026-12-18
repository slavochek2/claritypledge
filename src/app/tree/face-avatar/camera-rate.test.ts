import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchCameraRate } from './camera-rate';
import { RateMeter } from './expression';

type FrameCb = (now: number, meta: { presentedFrames: number }) => void;

function videoWithCallback() {
  let cb: FrameCb | null = null;
  const cancel = vi.fn();
  const video = {
    currentTime: 0,
    requestVideoFrameCallback: vi.fn((fn: FrameCb) => { cb = fn; return 7; }),
    cancelVideoFrameCallback: cancel,
  } as unknown as HTMLVideoElement;
  return { video, cancel, fire: (presentedFrames: number) => cb?.(0, { presentedFrames }) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('watchCameraRate with frame callbacks', () => {
  it('shows about 15 a second for a camera that delivers 15 a second', () => {
    const { video, fire } = videoWithCallback();
    const meter = new RateMeter();
    watchCameraRate(video, (n, now) => { for (let i = 0; i < n; i += 1) meter.tick(now); });
    for (let i = 1; i <= 30; i += 1) { vi.advanceTimersByTime(1000 / 15); fire(i); }
    const rate = meter.perSecond(performance.now());
    expect(rate).toBeGreaterThanOrEqual(14);
    expect(rate).toBeLessThanOrEqual(16);
  });

  it('counts every frame when one callback stands for several', () => {
    const { video, fire } = videoWithCallback();
    const onFrames = vi.fn();
    watchCameraRate(video, onFrames);
    fire(10);
    fire(14);
    expect(onFrames.mock.calls.map((c) => c[0])).toEqual([1, 4]);
  });

  it('counts one frame when the counter goes back, a new stream', () => {
    const { video, fire } = videoWithCallback();
    const onFrames = vi.fn();
    watchCameraRate(video, onFrames);
    fire(100);
    fire(3);
    expect(onFrames.mock.calls.map((c) => c[0])).toEqual([1, 1]);
  });

  it('stops: no more counting and the pending callback is cancelled', () => {
    const { video, fire, cancel } = videoWithCallback();
    const onFrames = vi.fn();
    const stop = watchCameraRate(video, onFrames);
    stop();
    fire(5);
    expect(onFrames).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledWith(7);
  });
});

describe('watchCameraRate without frame callbacks', () => {
  function setup() {
    let raf: (() => void) | null = null;
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { raf = fn; return 1; });
    const cancelRaf = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancelRaf);
    const video = { currentTime: 0 } as unknown as HTMLVideoElement;
    return { video, cancelRaf, tick: () => raf?.() };
  }

  it('counts changes of the picture time, not animation frames', () => {
    const { video, tick } = setup();
    const onFrames = vi.fn();
    watchCameraRate(video, onFrames);
    tick();
    tick();
    expect(onFrames).not.toHaveBeenCalled();
    video.currentTime = 0.033;
    tick();
    tick();
    video.currentTime = 0.066;
    tick();
    expect(onFrames).toHaveBeenCalledTimes(2);
  });

  it('stops', () => {
    const { video, tick, cancelRaf } = setup();
    const onFrames = vi.fn();
    const stop = watchCameraRate(video, onFrames);
    stop();
    video.currentTime = 1;
    tick();
    expect(onFrames).not.toHaveBeenCalled();
    expect(cancelRaf).toHaveBeenCalled();
  });
});

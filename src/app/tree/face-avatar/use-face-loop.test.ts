import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEUTRAL_FRAME } from './expression';
import { createStore } from './expression-store';
import { createCtx } from './face-loop';
import { useFaceLoop } from './use-face-loop';

type FrameCb = (now: number, meta: { presentedFrames: number }) => void;

function rig() {
  const callbacks: FrameCb[] = [];
  const cancel = vi.fn();
  const video = {
    readyState: 0, currentTime: 0,
    requestVideoFrameCallback: vi.fn((cb: FrameCb) => { callbacks.push(cb); return callbacks.length; }),
    cancelVideoFrameCallback: cancel,
  } as unknown as HTMLVideoElement;
  const ctxRef = { current: createCtx() };
  const rateStopRef = { current: null as (() => void) | null };
  const store = createStore(NEUTRAL_FRAME);
  const hook = renderHook(() => useFaceLoop({
    ctxRef, videoRef: { current: video }, rafRef: { current: 0 }, rateStopRef, store,
    onFatal: vi.fn(), setStats: vi.fn(), setNoFace: vi.fn(),
  }));
  return { ...hook, store, ctxRef, cancel, rateStopRef, video, deliver: (i: number, n: number) => callbacks[i]?.(0, { presentedFrames: n }) };
}

beforeEach(() => { vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1)); vi.stubGlobal('cancelAnimationFrame', vi.fn()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('useFaceLoop camera rate', () => {
  it('counts delivered frames into the camera meter, also while paused and in light mode', () => {
    const r = rig();
    r.result.current();
    r.ctxRef.current.paused = true;
    r.ctxRef.current.light = true;
    r.deliver(0, 1);
    r.deliver(1, 4);
    expect(r.ctxRef.current.camera.perSecond(performance.now())).toBe(4);
  });

  it('a delivered frame is a picture to read; a restart forgets it', () => {
    const r = rig();
    r.result.current();
    expect(r.ctxRef.current.newPicture).toBeNull();
    r.deliver(0, 1);
    expect(r.ctxRef.current.newPicture).toBe(true);
    r.result.current();
    expect(r.ctxRef.current.newPicture).toBeNull();
  });

  it('while paused nothing is drawn or shown, and it goes on by itself afterwards', () => {
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((cb: () => void) => frames.push(cb)));
    const r = rig();
    r.result.current();
    const store = vi.spyOn(r.store, 'set');
    const next = () => frames[frames.length - 1]?.();
    r.ctxRef.current.paused = true;
    next(); next();
    expect(store).not.toHaveBeenCalled();
    r.ctxRef.current.paused = false;
    next();
    expect(store).toHaveBeenCalledTimes(1);
  });

  it('a restart stops the previous watcher, so no frame is counted twice', () => {
    const r = rig();
    r.result.current();
    r.result.current();
    expect(r.cancel).toHaveBeenCalledTimes(1);
    expect(r.video.requestVideoFrameCallback).toHaveBeenCalledTimes(2);
  });

  it('unmounting stops the watcher', () => {
    const r = rig();
    r.result.current();
    r.unmount();
    expect(r.cancel).toHaveBeenCalledTimes(1);
    expect(r.rateStopRef.current).toBeNull();
  });

  it('a restart clears the old meter', () => {
    const r = rig();
    r.result.current();
    r.deliver(0, 1);
    r.result.current();
    expect(r.ctxRef.current.camera.perSecond(performance.now())).toBe(0);
  });
});

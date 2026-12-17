import { describe, expect, it, vi } from 'vitest';
import { NEUTRAL } from './expression';
import type { Landmarker } from './face-reader';
import { MAX_FAILED_FRAMES, NO_FACE_MS, computeStats, createCtx, detectIfDue, type LoopCtx } from './face-loop';

type FakeVideo = { readyState: number; currentTime: number };

/** A landmarker whose detectForVideo is the given function. */
function fakeLandmarker(detectForVideo: () => unknown): Landmarker {
  return { detectForVideo, close: vi.fn() } as unknown as Landmarker;
}
const withFace = () => ({ faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.5 }] }], facialTransformationMatrixes: [] });
const noFace = () => ({ faceBlendshapes: [], facialTransformationMatrixes: [] });

function setup(detect: () => unknown) {
  const ctx = createCtx();
  const detectFn = vi.fn(detect);
  ctx.landmarker = fakeLandmarker(detectFn);
  const video: FakeVideo = { readyState: 4, currentTime: 0 };
  /** One new camera frame, then one loop step. */
  const step = (now: number) => {
    video.currentTime += 1 / 30;
    return detectIfDue(ctx, video as unknown as HTMLVideoElement, now);
  };
  return { ctx, video, detectFn, step };
}

describe('consecutive failure threshold', () => {
  const boom = () => { throw new Error('bad frame'); };

  it('29 failures keep going, the 30th stops with the error', () => {
    const { step } = setup(boom);
    for (let i = 1; i < MAX_FAILED_FRAMES; i++) expect(step(i * 16)).toBeNull();
    const failure = step(MAX_FAILED_FRAMES * 16);
    expect((failure?.error as Error).message).toBe('bad frame');
  });

  it('a success resets the count', () => {
    let failing = true;
    const { step } = setup(() => { if (failing) throw new Error('bad frame'); return withFace(); });
    for (let i = 0; i < MAX_FAILED_FRAMES - 1; i++) step(i * 16);
    failing = false;
    expect(step(1000)).toBeNull();
    failing = true;
    for (let i = 0; i < MAX_FAILED_FRAMES - 1; i++) expect(step(2000 + i * 16)).toBeNull();
    expect(step(5000)).not.toBeNull();
  });
});

describe('no-face grace', () => {
  it('keeps the last target for 700 ms, then goes neutral', () => {
    let result: unknown = withFace();
    const { ctx, step } = setup(() => result);
    step(1000);
    expect(ctx.target.jawOpen).toBeGreaterThan(0);
    const held = ctx.target;
    result = noFace();
    step(1100);
    step(1100 + NO_FACE_MS);
    expect(ctx.target).toBe(held);
    step(1100 + NO_FACE_MS + 1);
    expect(ctx.target).toBe(NEUTRAL);
  });
});

describe('slow hysteresis', () => {
  function tickReadings(ctx: LoopCtx, from: number, n: number) {
    for (let i = 0; i < n; i++) ctx.readings.tick(from + i);
  }

  it('is not slow before 2 s below 10, is slow after, and recovers at 10 or more', () => {
    const ctx = createCtx();
    tickReadings(ctx, 0, 5);
    expect(computeStats(ctx, 100).stats.slow).toBe(false);
    expect(computeStats(ctx, 1900).stats.slow).toBe(false);
    expect(computeStats(ctx, 2200).stats.slow).toBe(true);
    tickReadings(ctx, 2300, 12);
    expect(computeStats(ctx, 2400).stats.slow).toBe(false);
  });
});

describe('light mode interval', () => {
  it('skips a detection that comes sooner than the interval, then detects again', () => {
    const { ctx, detectFn, step } = setup(withFace);
    ctx.light = true;
    step(1000);
    step(1050);
    expect(detectFn).toHaveBeenCalledTimes(1);
    step(1080);
    expect(detectFn).toHaveBeenCalledTimes(2);
  });
});

describe('calibration pose samples', () => {
  // Raw 20 degrees about Y, column-major.
  const t = (20 * Math.PI) / 180;
  const matrix = [Math.cos(t), 0, -Math.sin(t), 0, 0, 1, 0, 0, Math.sin(t), 0, Math.cos(t), 0, 0, 0, 0, 1];
  const face = (data?: number[]) => () => ({
    faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.1 }] }],
    facialTransformationMatrixes: data ? [{ data }] : [],
  });

  it('collects the raw pose while collecting, and none for a frame without a matrix', () => {
    let data: number[] | undefined = matrix;
    const { ctx, step } = setup(() => face(data)());
    ctx.calibMode = 'collecting';
    step(1000);
    data = undefined;
    step(1100);
    expect(ctx.samples).toHaveLength(2);
    expect(ctx.poseSamples).toHaveLength(1);
    expect(ctx.poseSamples[0]?.yaw).toBeCloseTo(20, 4);
  });

  it('does not collect outside calibration', () => {
    const { ctx, step } = setup(face(matrix));
    step(1000);
    expect(ctx.poseSamples).toHaveLength(0);
  });

  it('uses the pose baseline when mapping the live frame', () => {
    const { ctx, step } = setup(face(matrix));
    ctx.poseBase = { yaw: 20, pitch: 0, roll: 0 };
    step(1000);
    expect(ctx.target.yaw).toBeCloseTo(0, 4);
  });
});

describe('same camera frame', () => {
  it('does not detect again when the video time has not changed', () => {
    const { ctx, video, detectFn } = setup(withFace);
    const el = video as unknown as HTMLVideoElement;
    detectIfDue(ctx, el, 1000);
    detectIfDue(ctx, el, 1016);
    detectIfDue(ctx, el, 1032);
    expect(detectFn).toHaveBeenCalledTimes(1);
    video.currentTime += 1 / 30;
    detectIfDue(ctx, el, 1048);
    expect(detectFn).toHaveBeenCalledTimes(2);
  });
});

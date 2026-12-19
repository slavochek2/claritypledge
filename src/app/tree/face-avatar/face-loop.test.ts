import { describe, expect, it, vi } from 'vitest';
import { NEUTRAL_FRAME } from './expression';
import type { Landmarker } from './face-reader';
import {
  MAX_FAILED_FRAMES, STALE_MS, advanceFrame, computeStats, createCtx, detectIfDue, type LoopCtx,
} from './face-loop';
import { MOVEMENTS } from './movements';
import { PATCH_NAMES } from './patches';
import { COLUMNS as LEARNED } from './personal';
import { angleOf, quatFromMatrix } from './pose';
import type { Profile } from './signal';
import { rotY } from './test-rotations';

type FakeVideo = { readyState: number; currentTime: number };

/** A landmarker whose detectForVideo is the given function. */
function fakeLandmarker(detectForVideo: () => unknown): Landmarker {
  return { detectForVideo, close: vi.fn() } as unknown as Landmarker;
}
const faceWith = (score: number) => ({
  faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score }] }],
  facialTransformationMatrixes: [],
});
const withFace = () => faceWith(0.5);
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
    advanceFrame(ctx, 16, 1000);
    expect(ctx.target.amounts.jawOpen).toBeGreaterThan(0);
    const held = ctx.target;
    result = noFace();
    step(1100);
    advanceFrame(ctx, 16, 1100);
    step(1000 + STALE_MS);
    advanceFrame(ctx, 16, 1000 + STALE_MS);
    expect(ctx.target).toBe(held);
    step(1000 + STALE_MS + 1);
    advanceFrame(ctx, 16, 1000 + STALE_MS + 1);
    expect(ctx.target).toBe(NEUTRAL_FRAME);
  });

  it('a lost face clears the reading the inspector shows', () => {
    let result: unknown = withFace();
    const { ctx, step } = setup(() => result);
    step(1000);
    expect(ctx.reading?.scores.jawOpen).toBe(0.5);
    result = noFace();
    step(1100);
    expect(ctx.reading).toBeNull();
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

describe('light mode takes fewer readings only when the simpler picture was not enough', () => {
  /** `perSecond` drawn frames for `seconds`, with the stats four times a second as on the page. */
  function drawnAt(ctx: LoopCtx, perSecond: number, from: number, seconds: number) {
    let stats = from;
    for (let t = from; t < from + seconds * 1000; t += 1000 / perSecond) {
      ctx.frames.tick(t);
      if (t >= stats) { computeStats(ctx, t); stats += 250; }
    }
  }
  it('60 drawn frames a second: every picture is read', () => {
    const ctx = createCtx();
    ctx.light = true;
    drawnAt(ctx, 60, 0, 10);
    expect(ctx.fewerReadings).toBe(false);
  });
  it('15 drawn frames a second: readings are held back, until light mode is turned off', () => {
    const ctx = createCtx();
    drawnAt(ctx, 15, 0, 5);
    expect(ctx.fewerReadings).toBe(false);
    ctx.light = true;
    drawnAt(ctx, 15, 5000, 5);
    expect(ctx.fewerReadings).toBe(true);
    drawnAt(ctx, 60, 10000, 5);
    expect(ctx.fewerReadings).toBe(true);
    ctx.light = false;
    computeStats(ctx, 15001);
    expect(ctx.fewerReadings).toBe(false);
  });
});

describe('light mode interval', () => {
  it('skips a detection that comes sooner than the interval, then detects again', () => {
    const { ctx, detectFn, step } = setup(withFace);
    ctx.fewerReadings = true;
    step(1000);
    step(1050);
    expect(detectFn).toHaveBeenCalledTimes(1);
    step(1080);
    expect(detectFn).toHaveBeenCalledTimes(2);
  });
});

describe('head turn samples', () => {
  // Raw 20 degrees about Y.
  const matrix = rotY(20);
  const face = (data?: number[]) => () => ({
    faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.1 }] }],
    facialTransformationMatrixes: data ? [{ data }] : [],
  });

  it('collects the raw turn while collecting, and none for a frame without a matrix', () => {
    let data: number[] | undefined = matrix;
    const { ctx, step } = setup(() => face(data)());
    ctx.calibMode = 'collecting';
    step(1000);
    data = undefined;
    step(1100);
    expect(ctx.samples).toHaveLength(2);
    expect(ctx.turnSamples).toHaveLength(1);
    expect(angleOf(ctx.turnSamples[0] ?? [0, 0, 0, 1])).toBeCloseTo(20, 4);
  });

  it('does not collect outside calibration', () => {
    const { ctx, step } = setup(face(matrix));
    step(1000);
    expect(ctx.samples).toHaveLength(0);
    expect(ctx.turnSamples).toHaveLength(0);
  });

  it('uses the resting turn when mapping the live frame', () => {
    const { ctx, step } = setup(face(matrix));
    ctx.restTurn = quatFromMatrix(matrix) ?? ctx.restTurn;
    step(1000);
    expect(angleOf(ctx.target.turn)).toBeCloseTo(0, 4);
  });

  it('keeps the last turn for a frame without a matrix', () => {
    let data: number[] | undefined = matrix;
    const { ctx, step } = setup(() => face(data)());
    step(1000);
    const turn = ctx.target.turn;
    data = undefined;
    step(1100);
    expect(ctx.target.turn).toBe(turn);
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

/**
 * The real loop steps over simulated time: a new camera frame every 40 ms (25 a second), a drawn frame every 16.67 ms
 * (60 a second), a fake reader whose score for `jawOpen` is a function of how many readings have been delivered.
 */
function rig(profile: Profile) {
  const ctx = createCtx();
  const state = { mode: 'face' as 'face' | 'noface' | 'throw' | 'stall', score: (_n: number): number => 0, delivered: 0 };
  ctx.landmarker = fakeLandmarker(() => {
    if (state.mode === 'throw') throw new Error('reader failed');
    if (state.mode === 'noface') return noFace();
    return faceWith(state.score(state.delivered++));
  });
  ctx.profile = profile;
  const video: FakeVideo = { readyState: 4, currentTime: 0 };
  const frameMs = 1000 / 60;
  let now = 1000;
  let nextCamera = 1040;
  const log: { now: number; value: number; delivered: number }[] = [];
  const tick = () => {
    now += frameMs;
    if (state.mode !== 'stall' && now >= nextCamera) { video.currentTime += 0.04; nextCamera += 40; }
    detectIfDue(ctx, video as unknown as HTMLVideoElement, now);
    advanceFrame(ctx, frameMs, now);
    log.push({ now, value: ctx.current.amounts.jawOpen ?? 0, delivered: state.delivered });
  };
  const run = (ms: number) => { const end = now + ms; while (now < end) tick(); };
  return { ctx, state, log, tick, run, clock: () => now };
}

const restingAt = (rest: number, noise: number): Profile => ({
  rest: Object.fromEntries(MOVEMENTS.map((n) => [n, rest])),
  noise: Object.fromEntries(MOVEMENTS.map((n) => [n, noise])),
  biggest: {},
});

describe('fast movements through the loop steps', () => {
  it.each([5, 6, 7, 8])('a lift of 0.15 lasting one reading (reading %i) reaches 75% and is under 25% within 120 ms of ending', (at) => {
    const r = rig(restingAt(0, 0.01));
    r.state.score = (n) => (n === at ? 0.15 : 0);
    r.run(1500);
    // Ticks after the lifted reading was delivered and before the next one.
    const during = r.log.filter((e) => e.delivered === at + 1);
    expect(during.length).toBeGreaterThan(0);
    expect(Math.max(...during.map((e) => e.value))).toBeGreaterThanOrEqual(0.75 * 0.15);
    // The reading that ended it is the first with the next count.
    const endedAt = r.log.find((e) => e.delivered === at + 2)?.now ?? Number.NaN;
    const within = r.log.filter((e) => e.now >= endedAt && e.now <= endedAt + 120);
    const last = within[within.length - 1];
    expect(last?.value).toBeLessThan(0.25 * 0.15);
  });

  it('alternating jitter of 0.01 around a rest of 0.1 is drawn at less than half its size', () => {
    const r = rig(restingAt(0.1, 0.01));
    r.state.score = (n) => (n % 2 === 0 ? 0.11 : 0.09);
    r.run(3000);
    const settled = r.log.filter((e) => e.now > 2000).map((e) => e.value);
    // The jitter's size in drawn units: 0.01 over the range from rest to a full movement.
    const size = 0.01 / (1 - 0.1);
    expect(Math.max(...settled)).toBeLessThan(0.5 * size);
  });

  it('in light mode the drawn value changes on every frame between two different readings', () => {
    const r = rig(restingAt(0, 0.01));
    r.ctx.fewerReadings = true;
    r.state.score = (n) => (n % 2 === 0 ? 0 : 0.5);
    r.run(2000);
    const settled = r.log.filter((e) => e.delivered >= 4);
    expect(settled.length).toBeGreaterThan(60);
    for (let i = 1; i < settled.length; i++) {
      expect(Math.abs((settled[i]?.value ?? 0) - (settled[i - 1]?.value ?? 0))).toBeGreaterThan(1e-5);
    }
  });

  it('light mode takes fewer readings than frames', () => {
    const r = rig(restingAt(0, 0.01));
    r.ctx.fewerReadings = true;
    r.run(2000);
    expect(r.state.delivered).toBeLessThanOrEqual(2000 / 80 + 1);
    expect(r.log.length).toBeGreaterThan(r.state.delivered * 3);
  });
});

describe('nothing stale on the face', () => {
  it('waits 0.7 s, as the page promises', () => { expect(STALE_MS).toBe(700); });

  const causes: [string, 'noface' | 'stall' | 'throw'][] = [
    ['no face is returned', 'noface'],
    ['the camera picture never changes', 'stall'],
    ['the reader throws', 'throw'],
  ];

  it.each(causes)('after 0.7 s because %s the target is neutral and the drawing eases to nearly nothing', (_name, mode) => {
    const r = rig(restingAt(0, 0.01));
    r.state.score = () => 0.5;
    r.run(1000);
    expect(r.ctx.current.amounts.jawOpen).toBeGreaterThan(0.45);
    r.state.mode = mode;
    r.run(STALE_MS + 60);
    expect(r.ctx.target).toBe(NEUTRAL_FRAME);
    r.run(600);
    expect(r.ctx.current.amounts.jawOpen ?? 1).toBeLessThan(0.05);
  });

  it.each(causes)('recovers when readings return after %s', (_name, mode) => {
    const r = rig(restingAt(0, 0.01));
    r.state.score = () => 0.5;
    r.run(1000);
    r.state.mode = mode;
    r.run(STALE_MS + 700);
    expect(r.ctx.target).toBe(NEUTRAL_FRAME);
    r.state.mode = 'face';
    r.run(300);
    expect(r.ctx.target).not.toBe(NEUTRAL_FRAME);
    expect(r.ctx.current.amounts.jawOpen).toBeGreaterThan(0.3);
  });

  it('a face still present is not neutral just under the limit', () => {
    const r = rig(restingAt(0, 0.01));
    r.state.score = () => 0.5;
    r.run(1000);
    r.state.mode = 'noface';
    r.run(STALE_MS - 60);
    expect(r.ctx.target).not.toBe(NEUTRAL_FRAME);
  });
});

describe('each camera picture is read once', () => {
  /** Two drawn frames for every picture, and a video clock that runs on in between, as in Chrome. */
  function drawFor(ms: number, o: { counted: boolean; picturesUntil?: number }): number {
    const { ctx, video, reads } = counting();
    if (o.counted) ctx.newPicture = false;
    for (let k = 0; k < (ms * 60) / 1000; k++) {
      const t = (k * 1000) / 60;
      video.currentTime = 1 + t / 1000;
      if (o.counted && k % 2 === 0 && t < (o.picturesUntil ?? Infinity)) ctx.newPicture = true;
      detectIfDue(ctx, video, 1000 + t);
    }
    return reads.count;
  }
  function counting() {
    const reads = { count: 0 };
    const ctx = createCtx();
    ctx.landmarker = fakeLandmarker(() => { reads.count += 1; return withFace(); });
    return { ctx, reads, video: { readyState: 4, currentTime: 0 } as HTMLVideoElement };
  }

  it('reads 30 of 30 pictures in a second, not 60', () => {
    expect(drawFor(1000, { counted: true })).toBe(30);
  });

  it('goes by the clock alone where nobody counts pictures', () => {
    expect(drawFor(1000, { counted: false })).toBe(60);
  });

  it('a counter that went quiet slows the reading down but never stops it', () => {
    const reads = drawFor(2000, { counted: true, picturesUntil: 1000 });
    expect(reads).toBeGreaterThan(32);
    expect(reads).toBeLessThan(36);
  });
});

describe('nobody in view', () => {
  /** Empty readings at these times, then the status at `at`. */
  const statusAfter = (empties: number[], at: number) => {
    const { ctx, step } = setup(() => noFace());
    for (const t of empties) step(t);
    return computeStats(ctx, at).noFace;
  };
  const every = (from: number, to: number, ms: number) => Array.from({ length: Math.floor((to - from) / ms) + 1 }, (_, i) => from + i * ms);

  it('0.7 s of fresh empty readings says so, less does not', () => {
    expect(statusAfter(every(1000, 1000 + STALE_MS, 35), 1000 + STALE_MS)).toBe(true);
    expect(statusAfter(every(1000, 1000 + STALE_MS - 70, 35), 1000 + STALE_MS)).toBe(false);
  });

  it('one empty reading followed by a stalled camera does not', () => {
    for (const later of [500, 701, 5000]) expect(statusAfter([1000], 1000 + later)).toBe(false);
  });

  it('two empty readings with a long gap between them do not: the time between was not seen', () => {
    expect(statusAfter([1000, 3000], 3010)).toBe(false);
  });

  it('a camera that stalls after the person left stops claiming it', () => {
    const empties = every(1000, 2000, 35);
    expect(statusAfter(empties, 2010)).toBe(true);
    expect(statusAfter(empties, 2010 + 2 * STALE_MS)).toBe(false);
  });

  it('a face coming back clears it at once', () => {
    let result: unknown = noFace();
    const { ctx, step } = setup(() => result);
    for (const t of every(1000, 2000, 35)) step(t);
    result = withFace();
    step(2035);
    expect(computeStats(ctx, 2036).noFace).toBe(false);
  });
});

describe('signals the loop joins', () => {
  const RESTING: number[] = PATCH_NAMES.map((n) => (n === 'size' ? 100 : 0.5));
  const OUT: Record<string, number> = { 'lips.v1': 1, 'below.h0': 0.25, 'below.r': 0.47 };
  const TONGUE = RESTING.map((v, i) => OUT[PATCH_NAMES[i] ?? ''] ?? v);
  /** 30 calm readings, then the rest of the test says what is seen. */
  function watched(scores: Record<string, number>, matrix: number[]) {
    const seen = { scores, matrix, patches: RESTING };
    const { ctx, step } = setup(() => ({
      faceBlendshapes: [{ categories: Object.entries(seen.scores).map(([categoryName, score]) => ({ categoryName, score })) }],
      facialTransformationMatrixes: [{ data: seen.matrix }],
      faceLandmarks: [[{ x: 0.5, y: 0.5, z: 0 }]],
    }));
    ctx.readPatches = () => seen.patches;
    for (let i = 0; i < 30; i++) step(1000 + i * 33);
    return { ctx, step, seen };
  }

  it('somebody who did no setup gets a tongue, and only while it is out', () => {
    const { ctx, step, seen } = watched({ jawOpen: 0.05 }, rotY(0));
    expect(ctx.target.amounts.tongueOut ?? 0).toBeLessThan(0.05);
    seen.patches = TONGUE;
    seen.scores = { ...seen.scores, jawOpen: 0.6 };
    step(3000);
    expect(ctx.target.amounts.tongueOut).toBeGreaterThan(0.8);
    seen.patches = RESTING;
    step(3033);
    expect(ctx.target.amounts.tongueOut).toBeLessThan(0.05);
  });

  it('shows no tongue before the resting face of this light is known', () => {
    const { ctx, step, seen } = watched({ jawOpen: 0.05 }, rotY(0));
    ctx.quietRest.settled = false;
    seen.patches = TONGUE;
    seen.scores = { ...seen.scores, jawOpen: 0.6 };
    step(3000);
    expect(ctx.target.amounts.tongueOut ?? 0).toBe(0);
  });

  it('a learned movement counts as the stronger of the reader and the picture', () => {
    const { ctx, step, seen } = watched({ noseSneerLeft: 0, noseSneerRight: 0 }, rotY(0));
    const at = PATCH_NAMES.indexOf('root.h0');
    const nose = LEARNED.nose.map((name) => (name === at ? 5 : 0));
    ctx.personal = { ...ctx.personal, weights: { ...ctx.personal.weights, nose } };
    seen.patches = RESTING.map((v, i) => (i === at ? 1.5 : v));
    step(3000);
    const [left, right] = [ctx.target.amounts.noseSneerLeft, ctx.target.amounts.noseSneerRight];
    expect(left).toBeGreaterThan(0.8);
    seen.patches = RESTING;
    seen.scores = { noseSneerLeft: 0.9, noseSneerRight: 0 };
    for (let i = 1; i < 12; i++) step(3000 + i * 33);
    expect(ctx.target.amounts.noseSneerLeft).toBeGreaterThan(0.5);
    expect(ctx.target.amounts.noseSneerRight).toBeLessThan(0.1);
    expect(right).toBeGreaterThan(0.8);
  });

  it('a face that reads as raised brows or a smile when relaxed still gets its resting face, and the tongue', () => {
    const { ctx, step, seen } = watched({ browInnerUp: 0.55, mouthSmileLeft: 0.4, mouthSmileRight: 0.4 }, rotY(0));
    expect(ctx.target.amounts.browInnerUp).toBeGreaterThan(0.4);
    for (let i = 0; i < 900; i++) step(3000 + i * 33);
    expect(ctx.target.amounts.browInnerUp).toBeLessThan(0.1);
    expect(ctx.target.amounts.mouthSmileLeft).toBeLessThan(0.1);
    seen.patches = TONGUE;
    seen.scores = { ...seen.scores, jawOpen: 0.6 };
    step(40000);
    expect(ctx.target.amounts.tongueOut).toBeGreaterThan(0.8);
  });

  it('a minute of talking is not taken for a resting face', () => {
    const { ctx, step, seen } = watched({ jawOpen: 0.05 }, rotY(0));
    const before = ctx.profile.rest.jawOpen ?? 0;
    for (let i = 0; i < 1800; i++) {
      seen.scores = { jawOpen: 0.25 + 0.25 * Math.sin(i / 3) };
      step(3000 + i * 33);
    }
    expect((ctx.profile.rest.jawOpen ?? 0) - before).toBeLessThan(0.08);
  });
});

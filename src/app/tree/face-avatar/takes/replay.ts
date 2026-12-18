/**
 * @file replay.ts
 * @description Plays the stored reader output of a recording through the page's real loop with a made-up clock. The
 * output goes in where the reader library sits, so everything after it is the page's own code, of this or of an
 * earlier version. No React, no browser.
 */
import type { Landmarker } from '../face-reader';
import type { HeadEffect } from '../head-effect';
import type { Blend } from '../movements';
import type { Personal, Shown } from '../personal';
import type { Angles, Quat } from '../pose';
import type { Profile } from '../signal';
import type { Mark } from './take-file';
import type { TakePrompt } from './take-plan';

/** `t`: ms from the first frame. `points`: x, y, z of every face point in one row. */
export interface TakeFrame { t: number; scores: number[] | null; points: number[] | null; matrix: number[] | null; patches?: number[] | null }
/** What the reader saw in a recording. `key` names the recording and the reader: when it changes, read again. */
export interface TakeReadings { key: string; width: number; height: number; names: string[]; patchNames?: string[]; frames: TakeFrame[] }

/** The page's modules, of whichever version is being scored. Only what round 2 already had may be used here. */
export interface FaceCode {
  loop: Pick<typeof import('../face-loop'), 'createCtx' | 'detectIfDue' | 'advanceFrame' | 'computeStats'>;
  signal: Pick<typeof import('../signal'), 'EMPTY_PROFILE' | 'measureRest' | 'learnBiggest' | 'toDrawn'>;
  pose: Pick<typeof import('../pose'), 'NO_TURN' | 'quatFromMatrix' | 'meanQuat' | 'multiply' | 'inverse' | 'anglesOf'>;
  points: Pick<typeof import('../point-signals'), 'pointTrust'>;
  /** Round 3 on. */
  personal?: Pick<typeof import('../personal'), 'learnPersonal' | 'newStranger'>;
  effect?: Pick<typeof import('../head-effect'), 'learnHeadEffect'>;
}

export interface Setup { profile: Profile; restTurn: Quat; personal?: Personal | null; headEffect?: HeadEffect | null }
export type SetupName = 'none' | 'rest' | 'biggest';

/** One reading: what the reader saw (`raw`), and what would be drawn of it at once, without smoothing and glide. */
export interface PlayedReading { t: number; raw: Blend | null; direct: Blend | null; angles: Angles | null; depth: number | null }
export interface PlayedFrame { t: number; drawn: Blend; nobody: boolean }
/** `readings` holds one for every camera frame, also when the drawing was limited to fewer: it is what the drawing is judged against. */
export interface Played { readings: PlayedReading[]; frames: PlayedFrame[] }

const FRAME_MS = 1000 / 60;
/** The loop treats small clock values as "long ago", so a replay starts a little after zero. */
const CLOCK_START = 1000;

/** What the reader library returned for this frame, in its own form. */
function asResult(r: TakeReadings, f: TakeFrame) {
  if (!f.scores) return { faceBlendshapes: [], faceLandmarks: [], facialTransformationMatrixes: [] };
  const flat = f.points ?? [];
  const points = Array.from({ length: flat.length / 3 }, (_, i) => ({ x: flat[i * 3] ?? 0, y: flat[i * 3 + 1] ?? 0, z: flat[i * 3 + 2] ?? 0 }));
  return {
    faceBlendshapes: [{ categories: r.names.map((categoryName, i) => ({ categoryName, score: f.scores?.[i] ?? 0 })) }],
    faceLandmarks: [points],
    facialTransformationMatrixes: f.matrix ? [{ data: f.matrix }] : [],
  };
}

/** Newer page code reads the patch numbers of the shown picture and more; older code has no such fields and is left alone. */
function giveNewerParts(ctx: ReturnType<FaceCode['loop']['createCtx']>, code: FaceCode, setup: Setup, patches: () => number[] | null) {
  if ('readPatches' in ctx) ctx.readPatches = patches;
  if ('followScores' in ctx) ctx.followScores = true;
  if ('personal' in ctx) ctx.personal = setup.personal ?? code.personal?.newStranger() ?? ctx.personal;
  if ('headEffect' in ctx) ctx.headEffect = setup.headEffect ?? null;
}

/** Run the whole recording. `maxReadings` limits the readings a second, as a slower phone would. */
export function play(r: TakeReadings, code: FaceCode, setup: Setup, maxReadings = Infinity): Played {
  const limited = Number.isFinite(maxReadings);
  const out: Played = { readings: limited ? play(r, code, setup).readings : [], frames: [] };
  const last = r.frames[r.frames.length - 1];
  if (!last) return out;
  const ctx = code.loop.createCtx();
  ctx.profile = setup.profile;
  ctx.restTurn = setup.restTurn;
  let shown: TakeFrame | null = null;
  const video = { readyState: 4, currentTime: 0, videoWidth: r.width, videoHeight: r.height };
  ctx.landmarker = { detectForVideo: () => (shown ? asResult(r, shown) : {}), close: () => undefined } as Landmarker;
  giveNewerParts(ctx, code, setup, () => shown?.patches ?? null);
  let raw: Blend | null = null;
  ctx.recorder = (scores) => { raw = scores; };

  let next = 0;
  let lastPicture = -Infinity;
  let due = 0;
  const pause = limited ? 1000 / maxReadings : 0;
  for (let k = 0; k * FRAME_MS <= last.t + 1000; k++) {
    const t = k * FRAME_MS;
    const now = CLOCK_START + t;
    // The newest camera frame there is: two that arrive within one drawn frame leave only the later one, as on the page.
    while ((r.frames[next]?.t ?? Infinity) <= t) shown = r.frames[next++] ?? shown;
    // A hair of slack, or a limit of 30 would skip every other frame of a 30-a-second camera.
    if (shown && shown.t > lastPicture && t >= due - 1) {
      lastPicture = shown.t;
      // Counted on from when it was due: drawn frames come in steps of 17 ms, and waiting for the next one must not add up.
      due = Math.max(due, t - pause) + pause;
      video.currentTime = 1 + shown.t / 1000;
      const failure = code.loop.detectIfDue(ctx, video as unknown as HTMLVideoElement, now);
      if (failure) throw failure.error;
      if (!limited) out.readings.push(readingOf(code, setup, t, raw, shown));
    }
    code.loop.advanceFrame(ctx, FRAME_MS, now);
    out.frames.push({ t, drawn: ctx.current.amounts, nobody: code.loop.computeStats(ctx, now).noFace });
  }
  return out;
}

function readingOf(code: FaceCode, setup: Setup, t: number, raw: Blend | null, f: TakeFrame): PlayedReading {
  if (!raw) return { t, raw: null, direct: null, angles: null, depth: null };
  const turn = code.pose.quatFromMatrix(f.matrix ?? undefined);
  return {
    t, raw,
    direct: code.signal.toDrawn(raw, setup.profile, 'off', code.points.pointTrust(turn, setup.restTurn)),
    angles: turn && code.pose.anglesOf(code.pose.multiply(code.pose.inverse(setup.restTurn), turn)),
    depth: f.matrix?.[14] ?? null,
  };
}

/** As on the page: the first moments of a rest and of a movement belong to the reaction time. */
const REST_SKIP_MS = 500;
const BIGGEST_SKIP_MS = 500;
/** The picture must show the movement itself, not the way there. */
const SHOWN_SKIP_MS = 900;

/** What the page would know about this person after its own calibration, done on this recording. */
export function learnSetup(r: TakeReadings, marks: Mark[], prompts: TakePrompt[], code: FaceCode, name: SetupName): Setup {
  const empty: Setup = { profile: code.signal.EMPTY_PROFILE, restTurn: code.pose.NO_TURN };
  if (name === 'none') return empty;
  const raws = play(r, code, empty).readings;
  const within = (from: number, to: number) => raws.flatMap((x) => (x.raw && x.t >= from && x.t <= to ? [x.raw] : []));
  const rest = marks.find((m) => m.id === 'rest');
  if (!rest) throw new Error('This take has no resting face to learn from.');
  const still = within(rest.from + REST_SKIP_MS, rest.to);
  if (still.length < 5) throw new Error('The resting face of this take was not seen.');
  const turns = r.frames.flatMap((f) => {
    const q = f.t >= rest.from + REST_SKIP_MS && f.t <= rest.to ? code.pose.quatFromMatrix(f.matrix ?? undefined) : null;
    return q ? [q] : [];
  });
  let profile: Profile = { ...code.signal.measureRest(still), biggest: {} };
  if (name === 'biggest') {
    for (const m of marks) {
      const teaches = prompts.find((p) => p.id === m.id)?.teaches ?? [];
      if (teaches.length) profile = code.signal.learnBiggest(profile, within(m.from + BIGGEST_SKIP_MS, m.to), teaches);
    }
  }
  const restTurn = code.pose.meanQuat(turns);
  const shown: Shown = {};
  // Heads that move teach the pose, not the movement.
  const moving = new Set(prompts.filter((p) => p.kind === 'head' || p.id === 'nod').map((p) => p.id));
  for (const m of marks) {
    if (moving.has(m.id)) continue;
    shown[m.id] = r.frames.flatMap((f) => (f.patches && f.t >= m.from + SHOWN_SKIP_MS && f.t <= m.to ? [f.patches] : []));
  }
  const personal = name === 'biggest' && code.personal ? code.personal.learnPersonal(shown, restTurn) : null;
  const nod = marks.find((m) => m.id === 'nod');
  const nodding = !nod ? [] : r.frames.flatMap((f) => {
    const turn = f.t >= nod.from + BIGGEST_SKIP_MS && f.t <= nod.to ? code.pose.quatFromMatrix(f.matrix ?? undefined) : null;
    const s = f.scores;
    return turn && s ? [{ turn, scores: Object.fromEntries(r.names.map((n, i) => [n, s[i] ?? 0])) }] : [];
  });
  const headEffect = name === 'biggest' && code.effect ? code.effect.learnHeadEffect(nodding, profile.rest, restTurn) : null;
  return { profile, restTurn, personal, headEffect };
}

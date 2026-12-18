/**
 * @file score.ts
 * @description Judges a played recording prompt by prompt on the drawn amounts: shown, missed, false, wrong side, delay.
 * It compares the prompt with the drawing. Whether the person really did the movement is not in the numbers.
 */
import { DRAWN, MOVEMENTS, otherSide, type Blend } from '../movements';
import { clamp, median, quantile } from '../signal';
import type { Played, PlayedFrame } from './replay';
import type { Mark } from './take-file';
import type { TakePrompt } from './take-plan';

export const MISSED_UNDER = 0.2;
export const WRONG_SIDE_OVER = 0.1;
export const WRONG_SIDE_SHARE = 0.5;
/** Relaxed stretch before a prompt: after the last movement has gone, before this one is begun early. */
const BEFORE_MS = [1200, 200] as const;
/** A half-height crossing counts when it holds this long, so a single odd reading starts no clock. */
const STAYS_MS = 100;

export interface AskScore {
  name: string; before: number; held: number; peak: number; missed: boolean; delayMs: number | null;
  /** Missed even against the resting face at the start: people often begin early, and then "before" already shows it. */
  missedFromRest: boolean;
  /** The other side's rise, only for prompts about one side. */
  other: number | null;
  wrongSide: boolean;
}
export interface Rise { name: string; rise: number }
export type PromptScore = { id: string; unseen: number } & (
  | { kind: 'hold'; asks: AskScore[]; falseMost: Rise | null }
  | { kind: 'head'; angle: { pitch: number; yaw: number; roll: number; depth: number }; brow: Rise | null; rest: Rise | null }
  | { kind: 'blinks'; seen: number; drawn: number }
  | { kind: 'talk'; jaw: number | null; least: { name: string; kept: number } | null; delayMs: number | null }
  /** `leftWith`: the largest amount drawn at the moment of leaving. Already at rest, there is nothing to let go of. */
  | { kind: 'away'; emptyMs: number; leftWith: number; restAfterMs: number | null; saidNobody: boolean }
);

interface Point { t: number; v: number }
const between = <T extends { t: number }>(list: T[], from: number, to: number) => list.filter((x) => x.t >= from && x.t <= to);
const drawnOf = (frames: PlayedFrame[], name: string): Point[] => frames.map((f) => ({ t: f.t, v: f.drawn[name] ?? 0 }));
const values = (points: Point[]) => points.map((p) => p.v);
const largest = (rises: Rise[]): Rise | null => rises.reduce<Rise | null>((a, b) => (a && a.rise >= b.rise ? a : b), null);

/** People blink and look around all the time: neither is a false movement. */
const alwaysFree = (name: string) => name.startsWith('eyeBlink') || name.startsWith('eyeLook');

/** When a rise from `before` to `peak` passes half its height and stays there. Null: it was there from the start, or never. */
export function halfWay(points: Point[], before: number, peak: number): number | null {
  const half = before + (peak - before) / 2;
  if (!points[0] || points[0].v >= half) return null;
  return points.find((p) => p.v >= half && between(points, p.t, p.t + STAYS_MS).every((q) => q.v >= half))?.t ?? null;
}

/** The unsmoothed drawing held from reading to reading, at the times of the drawn frames. */
function directOn(played: Played, frames: PlayedFrame[], name: string): Point[] {
  let i = 0, v = 0;
  return frames.map(({ t }) => {
    for (let r = played.readings[i]; r && r.t <= t; r = played.readings[++i]) v = r.direct?.[name] ?? v;
    return { t, v };
  });
}

function beforeWindow(prompt: TakePrompt, mark: Mark, marks: Mark[]): [number, number] {
  const rest = marks.find((m) => m.id === 'rest');
  // A tip follows the one before it without a pause: the resting face is the only quiet stretch there is.
  if (prompt.readMs === 0 && rest) return [rest.from + 500, rest.to];
  return [mark.from - BEFORE_MS[0], mark.from - BEFORE_MS[1]];
}

function scoreHold(prompt: TakePrompt, mark: Mark, marks: Mark[], played: Played): PromptScore & { kind: 'hold' } {
  const quiet = between(played.frames, ...beforeWindow(prompt, mark, marks));
  const acting = between(played.frames, mark.from + prompt.ignoreMs, mark.to);
  const whole = between(played.frames, mark.from, mark.to);
  const level = (name: string) => median(values(drawnOf(quiet, name)));
  const rest = marks.find((m) => m.id === 'rest');
  const still = rest ? between(played.frames, rest.from + 500, rest.to) : quiet;
  const peakOf = (name: string) => quantile(values(drawnOf(acting, name)), 0.9);
  const riseOf = (name: string) => peakOf(name) - level(name);

  const asks = prompt.asks.map((name): AskScore => {
    const before = level(name), peak = peakOf(name), rise = peak - before;
    const missed = rise < MISSED_UNDER;
    const twin = otherSide(name);
    const other = twin && !prompt.asks.includes(twin) ? riseOf(twin) : null;
    const direct = directOn(played, whole, name);
    const started = halfWay(direct, before, quantile(values(between(direct, mark.from + prompt.ignoreMs, mark.to)), 0.9));
    const arrived = halfWay(drawnOf(whole, name), before, peak);
    return {
      name, before, missedFromRest: peak - median(values(drawnOf(still, name))) < MISSED_UNDER, held: median(values(drawnOf(acting, name))), peak, missed, other,
      wrongSide: other !== null && other > WRONG_SIDE_OVER && other >= WRONG_SIDE_SHARE * rise,
      delayMs: missed || started === null || arrived === null ? null : arrived - started,
    };
  });
  const twins = prompt.asks.map(otherSide);
  const counted = DRAWN.filter((n) => !alwaysFree(n) && !prompt.asks.includes(n) && !prompt.along.includes(n) && !twins.includes(n));
  return { id: mark.id, unseen: 0, kind: 'hold', asks, falseMost: largest(counted.map((name) => ({ name, rise: riseOf(name) }))) };
}

function scoreHead(prompt: TakePrompt, mark: Mark, marks: Mark[], played: Played): PromptScore & { kind: 'head' } {
  const quiet = between(played.frames, ...beforeWindow(prompt, mark, marks));
  const frames = between(played.frames, mark.from, mark.to);
  const seen = between(played.readings, mark.from, mark.to);
  const reach = (axis: 'pitch' | 'yaw' | 'roll') => quantile(seen.flatMap((r) => (r.angles ? [Math.abs(r.angles[axis])] : [])), 0.95);
  const depths = seen.flatMap((r) => (r.depth ? [Math.abs(r.depth)] : []));
  const most = (names: string[]) => largest(names.map((name) => ({
    name, rise: quantile(values(drawnOf(frames, name)), 0.95) - median(values(drawnOf(quiet, name))),
  })));
  const brow = (n: string) => n.startsWith('brow');
  return {
    id: mark.id, unseen: 0, kind: 'head',
    angle: {
      pitch: reach('pitch'), yaw: reach('yaw'), roll: reach('roll'),
      depth: depths.length ? quantile(depths, 0.95) / quantile(depths, 0.05) : 1,
    },
    brow: most(MOVEMENTS.filter(brow)), rest: most(DRAWN.filter((n) => !brow(n) && !alwaysFree(n))),
  };
}

const lids = (b: Blend | null) => (b ? Math.min(b.eyeBlinkLeft ?? 0, b.eyeBlinkRight ?? 0) : 0);
/** A smaller lift of both lids than this is no blink. */
const BLINK_LIFT = 0.15;
const CLOSED = 0.5;

/** Blinks the reader saw, and how many of them the avatar closed its eyes for, at least half way, within a quarter second. */
function scoreBlinks(mark: Mark, played: Played): PromptScore & { kind: 'blinks' } {
  const seen = between(played.readings, mark.from, mark.to).map((r) => ({ t: r.t, v: lids(r.raw) }));
  const open = median(values(seen)), top = quantile(values(seen), 0.98);
  const half = open + Math.max(BLINK_LIFT, (top - open) / 2);
  const starts = seen.filter((p, i) => p.v >= half && (seen[i - 1]?.v ?? 0) < half);
  const drawn = starts.filter((s) => between(played.frames, s.t - 50, s.t + 250).some((f) => lids(f.drawn) >= CLOSED));
  return { id: mark.id, unseen: 0, kind: 'blinks', seen: starts.length, drawn: drawn.length };
}

const spread = (v: number[]) => {
  const mean = v.reduce((a, b) => a + b, 0) / (v.length || 1);
  return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length || 1));
};
/** How much of `a` is found again in `b`: 1 all of it, 0 none, however much `b` moves on its own. */
function following(a: number[], b: number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
  return a.reduce((sum, v, i) => sum + (v - ma) * ((b[i] ?? 0) - mb), 0) / (a.length * spread(a) ** 2 || 1);
}
/** Movements that moved less than this in the unsmoothed drawing say nothing about what smoothing keeps. */
const TALK_MOVED = 0.03;
const LONGEST_DELAY_FRAMES = 24;
const GOOD_FIT = 0.97;

/**
 * How much of the up and down is left after smoothing and glide, and how late it comes. Each movement is compared at
 * the delay that suits it best, so being late is not counted twice. Moving out of step does not count as kept.
 */
function scoreTalk(mark: Mark, played: Played): PromptScore & { kind: 'talk' } {
  const frames = between(played.frames, mark.from, mark.to);
  const kept = (name: string): { kept: number; delayMs: number } | null => {
    const drawn = values(drawnOf(frames, name)), direct = values(directOn(played, frames, name));
    if (spread(direct) < TALK_MOVED) return null;
    const fits = Array.from({ length: LONGEST_DELAY_FRAMES }, (_, lag) => following(direct.slice(0, direct.length - lag), drawn.slice(lag)));
    const best = Math.max(...fits);
    // Evenly repeated words fit again a whole syllable later: the earliest good fit is the delay.
    return { kept: best, delayMs: (fits.findIndex((v) => v >= best * GOOD_FIT) * 1000) / 60 };
  };
  const lips = MOVEMENTS.filter((n) => n.startsWith('mouth')).flatMap((name) => {
    const k = kept(name);
    return k ? [{ name, kept: k.kept }] : [];
  });
  const jaw = kept('jawOpen');
  return { id: mark.id, unseen: 0, kind: 'talk', jaw: jaw?.kept ?? null, least: lips.sort((a, b) => a.kept - b.kept)[0] ?? null, delayMs: jaw?.delayMs ?? null };
}

export const AT_REST = 0.05;

function scoreAway(mark: Mark, marks: Mark[], played: Played): PromptScore & { kind: 'away' } {
  const back = marks[marks.indexOf(mark) + 1];
  // The longest stretch without a face: one lost reading before or after it is not part of being away.
  let gone: number[] = [], run: number[] = [];
  const readings = between(played.readings, mark.from, back?.to ?? mark.to);
  for (const r of readings) {
    run = r.raw === null ? [...run, r.t] : [];
    if (run.length > gone.length) gone = run;
  }
  const from = gone[0], to = gone[gone.length - 1];
  const none = { id: mark.id, unseen: 0, kind: 'away' as const, emptyMs: 0, leftWith: 0, restAfterMs: null, saidNobody: false };
  if (from === undefined || to === undefined) return none;
  // Away until the face is read again, not only until the last empty reading.
  const seenAgain = readings.find((r) => r.t > to)?.t ?? Infinity;
  const frames = played.frames.filter((f) => f.t >= from && f.t < seenAgain && f.t <= (back?.to ?? mark.to));
  const most = (f: PlayedFrame | undefined) => Math.max(...MOVEMENTS.map((n) => f?.drawn[n] ?? 0));
  const leftWith = most(frames[0]);
  const still = frames.find((f) => most(f) <= AT_REST);
  return {
    ...none, emptyMs: to - from, leftWith,
    restAfterMs: still ? still.t - from : null, saidNobody: frames.some((f) => f.nobody),
  };
}

function scorePrompt(prompt: TakePrompt, mark: Mark, marks: Mark[], played: Played): PromptScore | null {
  switch (prompt.kind) {
    case 'hold': case 'tip': return scoreHold(prompt, mark, marks, played);
    case 'head': return scoreHead(prompt, mark, marks, played);
    case 'blinks': return scoreBlinks(mark, played);
    case 'talk': return scoreTalk(mark, played);
    case 'away': return scoreAway(mark, marks, played);
    default: return null;
  }
}

export function scoreTake(prompts: TakePrompt[], marks: Mark[], played: Played): PromptScore[] {
  return marks.flatMap((mark) => {
    const prompt = prompts.find((p) => p.id === mark.id);
    const score = prompt ? scorePrompt(prompt, mark, marks, played) : null;
    if (!score) return [];
    const seen = between(played.readings, mark.from, mark.to);
    return [{ ...score, unseen: seen.length ? seen.filter((r) => r.raw === null).length / seen.length : 1 }];
  });
}

export interface CameraRate { perSecond: number; worstSecond: number; longestGapMs: number; frames: number }

/** The camera's real rate, from the time stamps in the video. */
export function cameraRate(times: number[]): CameraRate {
  const first = times[0] ?? 0, last = times[times.length - 1] ?? 0;
  const gaps = times.slice(1).map((t, i) => t - (times[i] ?? t));
  const starts = times.filter((t) => t + 1000 <= last);
  return {
    frames: times.length,
    perSecond: last > first ? clamp(((times.length - 1) * 1000) / (last - first), 0, 1000) : 0,
    worstSecond: starts.length ? Math.min(...starts.map((s) => times.filter((t) => t >= s && t < s + 1000).length)) : times.length,
    longestGapMs: Math.max(0, ...gaps),
  };
}

/**
 * @file quiet-rest.ts
 * @description Keeps the resting face of the personal signals up to date while the page is used. Light, glasses and the
 * way a phone is held change between a setup and the next use, and the picture numbers change with them. The first calm
 * second sets the resting face; after that it follows slowly, so that no single reading moves it. Pure functions.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads */
import { POINT_PREFIX, type Blend } from './movements';
import { SIZE_AT, isStranger, mouthOf, preparedPatches, strengths, type Personal } from './personal';
import { angleOf, inverse, meanQuat, multiply, turnToward, type Quat } from './pose';
import { median, measureRest, rangeTrust, type Profile } from './signal';

export interface QuietRest { first: number[][]; settled: boolean; lastMs: number | null; scores: Blend[]; scoresSettled: boolean; scoresMs: number | null; turns: Quat[]; turnSettled: boolean; turnMs: number | null; usual: Blend; watched: number[][]; calmSeen: number; watchedMs: number }
export const newQuietRest = (): QuietRest => ({ first: [], settled: false, lastMs: null, scores: [], scoresSettled: false, scoresMs: null, turns: [], turnSettled: false, turnMs: null, usual: {}, watched: [], calmSeen: 0, watchedMs: 0 });

/** Calm readings that make the first resting face: a second or two, enough for a median that ignores a blink. */
export const FIRST_READINGS = 20;
const FOLLOW_MS = 20_000;
/** While a learned movement shows, its picture must not become "rest"; but a lasting change still has to, in the end. */
const FOLLOW_SHOWN_MS = 120_000;
const SHOWN = 0.3;
/** A score this far above rest is a movement being held (a long frown), not a resting face that changed. */
const HELD_LIFT = 0.25;
/** A gap in the readings counts as no more than this. */
const MAX_STEP_MS = 200;

/** Scores above these mean the face is doing something. They are the ones that work on every face. */
const CALM: [string, number][] = [
  ['jawOpen', 0.12], ['mouthSmileLeft', 0.3], ['mouthSmileRight', 0.3], ['eyeBlinkLeft', 0.45], ['eyeBlinkRight', 0.45],
  ['browOuterUpLeft', 0.35], ['browOuterUpRight', 0.35], ['browInnerUp', 0.4], ['mouthLeft', 0.3], ['mouthRight', 0.3],
];
/** On a face that rests above a limit, calm means no more than this above its own usual value. */
const CALM_ROOM = 0.15;
export const isCalm = (scores: Blend, usual: Blend = {}): boolean =>
  CALM.every(([name, most]) => (scores[name] ?? 0) <= Math.max(most, (usual[name] ?? 0) + CALM_ROOM));

/** Watched this long with hardly a calm reading: the limits do not fit this face, or the way the camera sees it. */
const WATCH_MS = 20_000;
const HARDLY = 0.05;
/** The low end of what was seen: somebody who talks closes the mouth again and again, a raised resting brow never comes down. */
const LOW_END = 0.2;

/** Some faces read as raised brows or a smile when relaxed. Without this nothing would ever be learned about them. */
export function noticeUsual(q: QuietRest, scores: Blend, sinceMs: number): void {
  q.watchedMs += Math.min(MAX_STEP_MS, Math.max(0, sinceMs));
  q.watched.push(CALM.map(([name]) => scores[name] ?? 0));
  if (isCalm(scores, q.usual)) q.calmSeen += 1;
  if (q.watchedMs < WATCH_MS) return;
  if (q.calmSeen < q.watched.length * HARDLY) {
    const low = (i: number) => q.watched.map((r) => r[i]!).sort((a, b) => a - b)[Math.floor(q.watched.length * LOW_END)]!;
    q.usual = Object.fromEntries(CALM.map(([name], i) => [name, low(i)]));
  }
  q.watched = [];
  q.calmSeen = 0;
  q.watchedMs = 0;
}

/** What a setup taught holds for the distance it was taught at; without one the usual distance follows the person. */
const withRest = (p: Personal, rest: number[]): Personal => ({ ...p, rest, restSize: isStranger(p) ? rest[SIZE_AT]! : p.restSize });

/** Take one reading in. Returns the person's numbers with the resting face to use from now on; `q` is changed in place. */
export function followRest(q: QuietRest, p: Personal, patches: number[], scores: Blend, turn: Quat | null, nowMs: number): Personal {
  const dt = q.lastMs === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, nowMs - q.lastMs));
  q.lastMs = nowMs;
  if (!turn || !isCalm(scores, q.usual)) return p;
  const now = preparedPatches(patches);
  if (!q.settled) {
    q.first.push(now);
    if (q.first.length < FIRST_READINGS) return p;
    const rest = now.map((_, i) => median(q.first.map((r) => r[i]!)));
    q.first = [];
    // Always taken, even where it looks like a movement: the light since the setup changes the picture just as much, and
    // waiting for a better moment lost far more on the recordings.
    q.settled = true;
    return withRest(p, rest);
  }
  if (!p.rest.length) return withRest(p, now);
  const shown = Math.max(0, ...Object.values(strengths(p, patches, turn, mouthOf(scores)))) > SHOWN;
  const step = 1 - Math.exp(-dt / (shown ? FOLLOW_SHOWN_MS : FOLLOW_MS));
  return withRest(p, p.rest.map((v, i) => v + (now[i]! - v) * step));
}

/** Nobody asked for a resting face: take it from the first calm readings, then follow slowly. The noise stays as measured. */
export function followProfile(q: QuietRest, p: Profile, scores: Blend, nowMs: number): Profile {
  const dt = q.scoresMs === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, nowMs - q.scoresMs));
  q.scoresMs = nowMs;
  if (!isCalm(scores, q.usual)) return p;
  if (!q.scoresSettled) {
    q.scores.push(scores);
    if (q.scores.length < FIRST_READINGS) return p;
    const measured = measureRest(q.scores);
    q.scores = [];
    q.scoresSettled = true;
    // A resting face that was measured before knows better than a movement somebody happens to hold now.
    const held = (name: string, v: number) => v - (p.rest[name] ?? v) > HELD_LIFT;
    const rest = Object.fromEntries(Object.entries(measured.rest).map(([name, v]) => [name, held(name, v) ? p.rest[name]! : v]));
    return { ...p, rest: { ...p.rest, ...rest }, noise: { ...measured.noise, ...p.noise } };
  }
  const step = 1 - Math.exp(-dt / FOLLOW_MS), slow = 1 - Math.exp(-dt / FOLLOW_SHOWN_MS);
  const rest = Object.fromEntries(Object.entries(p.rest).map(([name, v]) => {
    const lift = (scores[name] ?? v) - v;
    return [name, v + lift * (lift > HELD_LIFT ? slow : step)];
  }));
  return { ...p, rest };
}

/** Near the usual direction the resting head follows at this pace; a look to the side may last much longer. */
const TURN_MS = 30_000;
const TURN_AWAY_MS = 120_000;
const NEAR_DEG = 10;

/** The way this person usually holds the head against the camera: the first calm readings, then followed slowly. */
export function followTurn(q: QuietRest, rest: Quat, scores: Blend, turn: Quat | null, nowMs: number): Quat {
  const dt = q.turnMs === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, nowMs - q.turnMs));
  q.turnMs = nowMs;
  if (!turn || !isCalm(scores, q.usual)) return rest;
  if (!q.turnSettled) {
    q.turns.push(turn);
    if (q.turns.length < FIRST_READINGS) return rest;
    const first = meanQuat(q.turns);
    q.turns = [];
    q.turnSettled = true;
    return first;
  }
  const near = angleOf(multiply(inverse(rest), turn)) <= NEAR_DEG;
  return turnToward(rest, turn, 1 - Math.exp(-dt / (near ? TURN_MS : TURN_AWAY_MS)));
}

/** One reading may widen a range by no more than this share of it, and a steady stream by about this much per 66 ms. */
export const MOST_WIDER = 0.05;
const WIDEN_PER_MS = 0.04 / 66;

/**
 * Someone who shows more than in the setup widens that movement's range, so that it stops drawing as full too early.
 * Ranges only widen: narrowing them, or starting one without a setup, added false movement and showed nothing more.
 * Only scores with a range that stood clear of the noise; the points signals wander too much as the head turns.
 */
export function followRanges(p: Profile, scores: Blend, sinceMs: number): Profile {
  const most = Math.min(MOST_WIDER, WIDEN_PER_MS * Math.max(0, sinceMs));
  let biggest: Blend | null = null;
  for (const [name, range] of Object.entries(p.biggest)) {
    const lift = (scores[name] ?? 0) - (p.rest[name] ?? 0);
    if (name.startsWith(POINT_PREFIX) || lift <= range || rangeTrust(name, p) < 1) continue;
    biggest ??= { ...p.biggest };
    biggest[name] = Math.min(lift, range * (1 + most));
  }
  return biggest ? { ...p, biggest } : p;
}

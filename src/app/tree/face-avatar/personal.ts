/**
 * @file personal.ts
 * @description What one person's setup teaches about the movements the face reader misses: nose wrinkle, cheeks, tongue
 * and lowered brows. A small linear fit from the picture numbers (patches.ts) of the setup's prompts to "how much of
 * this movement". Pure functions; only numbers are kept, never a picture. Left and right cheeks are fitted apart.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import { TONGUE, type Blend } from './movements';
import { PATCH_NAMES } from './patches';
import { NO_TURN, anglesOf, inverse, multiply, type Quat } from './pose';
import { clamp, median, smoothstep } from './signal';

export type Learned = 'tongue' | 'nose' | 'cheekLeft' | 'cheekRight' | 'browsDown';

interface Plan {
  /** Setup prompts that show this movement. */
  shownBy: string[];
  /** Prompts where it may or may not move along: they teach nothing either way. */
  unsure: string[];
  /** The only patches the fit may look at, so that it cannot learn from something far away that happened to change. */
  patches: string[];
  draws: string[];
}

export const PLANS: Record<Learned, Plan> = {
  tongue: { shownBy: ['tongue'], unsure: [], patches: ['mouth', 'below', 'lips'], draws: [TONGUE] },
  nose: {
    shownBy: ['nose'], unsure: ['browsDown'],
    patches: ['glab', 'root', 'bridge', 'sideL', 'sideR', 'foldL', 'foldR'], draws: ['noseSneerLeft', 'noseSneerRight'],
  },
  cheekLeft: {
    shownBy: ['squeezeLeft'], unsure: ['widestSmile', 'nose', 'squeezeRight'],
    patches: ['lidL', 'cheekL', 'foldL', 'crowL', 'sideL'], draws: ['cheekSquintLeft'],
  },
  cheekRight: {
    shownBy: ['squeezeRight'], unsure: ['widestSmile', 'nose', 'squeezeLeft'],
    patches: ['lidR', 'cheekR', 'foldR', 'crowR', 'sideR'], draws: ['cheekSquintRight'],
  },
  browsDown: {
    shownBy: ['browsDown'], unsure: ['nose', 'squeezeLeft', 'squeezeRight'],
    patches: ['glab', 'root', 'lidL', 'lidR', 'bridge'], draws: ['browDownLeft', 'browDownRight'],
  },
};
const ALL = Object.keys(PLANS) as Learned[];
/** A wrinkled nose pulls the brows down with it, so these two never argue each other away. */
const TOGETHER: Learned[] = ['nose', 'browsDown'];

/** How strongly the fit is held back from trusting any single number. Chosen on the first take, checked on the second. */
const HOLD_BACK = 0.5;
/** A shown movement weighs as much as four prompts without it: most prompts are without it. */
const SHOWN_WEIGHT = 4;
/** Fewer readings than this in a prompt teach nothing. */
export const MIN_READINGS = 5;
/** Below the first share nothing is drawn (other movements reach that far), from the second on it is a full movement. */
export const DRAWN_FROM = [0.3, 0.75] as const;

export const SIZE_AT = PATCH_NAMES.indexOf('size');
const columnsOf = (patches: string[]) => PATCH_NAMES.flatMap((n, i) => (patches.includes(n.split('.')[0]!) ? [i] : []));
export const COLUMNS = Object.fromEntries(ALL.map((m) => [m, columnsOf(PLANS[m].patches)])) as Record<Learned, number[]>;

/** Edges grow by shares, so their logarithm is used; colour shares move little, so they count for more. */
const TAKE: ((v: number) => number)[] = PATCH_NAMES.map((name) => {
  const kind = name.split('.')[1] ?? '';
  if (/^[hv]\d$/.test(kind)) return (v) => Math.log(Math.max(v, 0) + 0.05);
  return kind === 'r' || kind === 'g' ? (v) => v * 8 : (v) => v;
});
/** The numbers as the fit uses them. */
export const preparedPatches = (patches: number[]) => patches.map((v, i) => TAKE[i]!(v));

export interface Personal {
  /** The resting face, prepared like every later reading. */
  rest: number[];
  restSize: number;
  restTurn: Quat;
  weights: Partial<Record<Learned, number[]>>;
  /** Taken off a movement's strength: a general rule is less exact than a learned one and has to clear more. */
  less: Partial<Record<Learned, number>>;
}
/**
 * The tongue, for everybody: it stood further apart from other movements than a rule learned in the setup did. Over the lower lip and chin it brings upright edges, hides the line under the lip and
 * takes red out of that patch; together these stood apart from every other movement in all recordings (glasses, no
 * glasses, dim light). Found on one face: whether it holds for others is not known yet. No such rule held for the nose.
 */
const TONGUE_RULE: Record<string, number> = { 'lips.v1': 1, 'below.h0': -1, 'below.r': -2 };
const TONGUE_LESS = 0.5;
/** A wide smile also bares the lower lip and looks a little like a tongue, so it raises the bar by up to this much. */
const TONGUE_SMILE = 0.3;
/**
 * No tongue comes out of a closed mouth. Another light or distance than the resting face was taken in can look like a
 * tongue for minutes; the reader's own jaw value does not depend on that. With the tongue fully out it reads 0.6 to 0.7.
 */
const JAW_OPENS = [0.06, 0.2] as const;
/** The reader's scores for the mouth, 0..1: what the picture rule for the tongue is checked against. */
export interface Mouth { smile: number; jaw: number }
export const mouthOf = (scores: Blend): Mouth =>
  ({ smile: Math.max(scores.mouthSmileLeft ?? 0, scores.mouthSmileRight ?? 0), jaw: scores.jawOpen ?? 0 });
const tongueRule = () => COLUMNS.tongue.map((c) => TONGUE_RULE[PATCH_NAMES[c]!] ?? 0);

/** What is known about somebody who did no setup. The resting face is still empty: the first calm readings fill it. */
export const newStranger = (): Personal =>
  ({ rest: [], restSize: 0, restTurn: NO_TURN, weights: { tongue: tongueRule() }, less: { tongue: TONGUE_LESS } });

/** Only the general rule, nothing this person taught: the distance they sit at is then simply the one they sit at now. */
export const isStranger = (p: Personal): boolean => Object.keys(p.weights).every((m) => m === 'tongue' && p.less.tongue !== undefined);

/** The picture numbers read while each prompt was held, by prompt id. `rest` must be among them. */
export type Shown = Record<string, number[][]>;

/** Solve (A + keep) x = b for a symmetric, positive matrix, by elimination. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const x = [...b];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const f = a[j]![i]! / a[i]![i]!;
      if (!f) continue;
      for (let k = i; k < n; k++) a[j]![k]! -= f * a[i]![k]!;
      x[j]! -= f * x[i]!;
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i]! -= a[i]![k]! * x[k]!;
    x[i]! /= a[i]![i]!;
  }
  return x;
}

interface Row { lift: number[]; shown: number; weight: number }

function rowsOf(movement: Learned, shown: Shown, rest: number[]): Row[] {
  const plan = PLANS[movement];
  return Object.entries(shown).flatMap(([prompt, readings]) => {
    if (plan.unsure.includes(prompt) || readings.length < MIN_READINGS) return [];
    const on = plan.shownBy.includes(prompt);
    const weight = (on ? SHOWN_WEIGHT : 1) / readings.length;
    return readings.map((r) => {
      const p = preparedPatches(r);
      return { lift: COLUMNS[movement].map((c) => p[c]! - rest[c]!), shown: on ? 1 : 0, weight };
    });
  });
}

function fit(rows: Row[], size: number): number[] {
  const total = rows.reduce((sum, r) => sum + r.weight, 0);
  const scale = Array.from({ length: size }, (_, i) => Math.sqrt(rows.reduce((s, r) => s + r.weight * r.lift[i]! ** 2, 0) / total) + 0.05);
  const a = Array.from({ length: size }, (_, i) => Array.from({ length: size }, (_unused, j) => (i === j ? HOLD_BACK * total : 0)));
  const b = new Array<number>(size).fill(0);
  for (const r of rows) {
    const z = r.lift.map((v, i) => v / scale[i]!);
    for (let i = 0; i < size; i++) {
      b[i]! += r.weight * z[i]! * r.shown;
      for (let j = 0; j < size; j++) a[i]![j]! += r.weight * z[i]! * z[j]!;
    }
  }
  return solve(a, b).map((w, i) => w / scale[i]!);
}

/** Learn from one setup. Null when the resting face was not read. A movement whose prompt was missed is left out. */
export function learnPersonal(shown: Shown, restTurn: Quat): Personal | null {
  const still = shown.rest ?? [];
  if (still.length < MIN_READINGS) return null;
  const rows = still.map(preparedPatches);
  const rest = PATCH_NAMES.map((_, i) => median(rows.map((r) => r[i]!)));
  const weights: Personal['weights'] = {};
  for (const m of ALL) {
    if (m === 'tongue' || !PLANS[m].shownBy.some((p) => (shown[p]?.length ?? 0) >= MIN_READINGS)) continue;
    weights[m] = fit(rowsOf(m, shown, rest), COLUMNS[m].length);
  }
  weights.tongue = tongueRule();
  return { rest, restSize: rest[SIZE_AT]!, restTurn, weights, less: { tongue: TONGUE_LESS } };
}

/** 1 near the pose and distance of the setup, 0 where the setup never was: there the numbers mean something else. */
function knownView(p: Personal, size: number, turn: Quat | null): number {
  if (!turn || !(size > 0)) return 0;
  const { yaw, pitch } = anglesOf(multiply(inverse(p.restTurn), turn));
  const within = (v: number, full: number, none: number) => clamp(1 - (Math.abs(v) - full) / (none - full), 0, 1);
  return within(yaw, 12, 28) * within(pitch, 14, 30) * within(Math.log(size / p.restSize), 0.3, 0.7);
}

/** How much of each learned movement a reading shows: about 0 at rest, about 1 as in the setup. */
export function strengths(p: Personal, patches: number[], turn: Quat | null, mouth: Mouth): Partial<Record<Learned, number>> {
  if (!p.rest.length) return {};
  const now = preparedPatches(patches);
  const view = knownView(p, patches[SIZE_AT]!, turn);
  const raw: Partial<Record<Learned, number>> = {};
  for (const m of ALL) {
    const w = p.weights[m];
    if (w) raw[m] = Math.max(0, view * COLUMNS[m].reduce((sum, c, i) => sum + w[i]! * (now[c]! - p.rest[c]!), 0) - (p.less[m] ?? 0));
  }
  if (raw.tongue) raw.tongue = Math.max(0, raw.tongue - TONGUE_SMILE * mouth.smile) * smoothstep(...JAW_OPENS, mouth.jaw);
  const out: Partial<Record<Learned, number>> = {};
  for (const m of ALL) {
    if (raw[m] === undefined) continue;
    const rivals = ALL.filter((n) => n !== m && !(TOGETHER.includes(m) && TOGETHER.includes(n))).map((n) => raw[n] ?? 0);
    // Where another movement is the stronger explanation, this one is most likely only its echo.
    out[m] = raw[m] - Math.max(0, Math.max(0, ...rivals) - raw[m]);
  }
  return out;
}

/** The same, as amounts 0..1 by movement name, ready to be drawn. */
export function personalAmounts(p: Personal, patches: number[], turn: Quat | null, mouth: Mouth): Blend {
  const out: Blend = {};
  for (const [m, v] of Object.entries(strengths(p, patches, turn, mouth)) as [Learned, number][]) {
    for (const name of PLANS[m].draws) out[name] = smoothstep(...DRAWN_FROM, v);
  }
  return out;
}

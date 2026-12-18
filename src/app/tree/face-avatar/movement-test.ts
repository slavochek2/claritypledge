/**
 * @file movement-test.ts
 * @description The guided movement test: the list of rows, the classifier that turns one row's rest and hold readings
 * into works / weak / not seen / try again, and the plain-text results for copying. Pure functions, no React.
 */
import { MOVEMENTS, POINT_MOVEMENTS, otherSide, pointName, type Blend } from './movements';
import { MIN_NOISE, measureRest, quantile } from './signal';

export type Verdict = 'works' | 'weak' | 'not seen' | 'try again';
/** One reading as the recorder hands it over: the raw scores, or null when no face was in view. */
export type Sample = Blend | null;

export interface MovementRowDef {
  id: string;
  label: string;
  instruction: string;
  /** Scores the row is judged on; a row with two is judged on the weaker one. Empty for tongue out. */
  targets: string[];
  /** Only left/right rows have an "other side" to compare with. */
  sided?: boolean;
  tongue?: boolean;
}

const side = (id: string, label: string, instruction: string, target: string): MovementRowDef =>
  ({ id, label, instruction, targets: [target], sided: true });
const solo = (id: string, label: string, instruction: string, ...targets: string[]): MovementRowDef =>
  ({ id, label, instruction, targets });

export const MOVEMENT_ROWS: MovementRowDef[] = [
  side('squintL', 'Left eye squint', 'Squint your left eye', 'eyeSquintLeft'),
  side('squintR', 'Right eye squint', 'Squint your right eye', 'eyeSquintRight'),
  side('closedL', 'Left eye closed', 'Close your left eye', 'eyeBlinkLeft'),
  side('closedR', 'Right eye closed', 'Close your right eye', 'eyeBlinkRight'),
  side('browL', 'Left brow raised', 'Raise your left brow', 'browOuterUpLeft'),
  side('browR', 'Right brow raised', 'Raise your right brow', 'browOuterUpRight'),
  solo('innerBrows', 'Inner brows up', 'Raise the inner ends of both brows', 'browInnerUp'),
  solo('browsDown', 'Brows down', 'Pull both brows down', 'browDownLeft', 'browDownRight'),
  side('noseL', 'Nose wrinkle left', 'Wrinkle the left side of your nose', 'noseSneerLeft'),
  side('noseR', 'Nose wrinkle right', 'Wrinkle the right side of your nose', 'noseSneerRight'),
  side('cheekL', 'Left cheek raised', 'Raise your left cheek', 'cheekSquintLeft'),
  side('cheekR', 'Right cheek raised', 'Raise your right cheek', 'cheekSquintRight'),
  solo('puff', 'Cheeks puffed', 'Puff out your cheeks', 'cheekPuff'),
  side('smileL', 'Smile left side', 'Smile with the left side only', 'mouthSmileLeft'),
  side('smileR', 'Smile right side', 'Smile with the right side only', 'mouthSmileRight'),
  solo('pressed', 'Lips pressed', 'Press your lips together', 'mouthPressLeft', 'mouthPressRight'),
  solo('pucker', 'Lips puckered', 'Pucker your lips', 'mouthPucker'),
  solo('funnel', 'Lips funnelled', 'Make an "oh" shape with your lips', 'mouthFunnel'),
  solo('upperLip', 'Upper lip up', 'Lift your upper lip', 'mouthUpperUpLeft', 'mouthUpperUpRight'),
  solo('lowerLip', 'Lower lip down', 'Pull your lower lip down', 'mouthLowerDownLeft', 'mouthLowerDownRight'),
  solo('jawL', 'Jaw to the left', 'Move your jaw to the left', 'jawLeft'),
  solo('jawR', 'Jaw to the right', 'Move your jaw to the right', 'jawRight'),
  solo('jawFwd', 'Jaw forward', 'Push your jaw forward', 'jawForward'),
  solo('lookL', 'Look left', 'Look to your left, head still', 'eyeLookOutLeft', 'eyeLookInRight'),
  solo('lookR', 'Look right', 'Look to your right, head still', 'eyeLookOutRight', 'eyeLookInLeft'),
  solo('lookUp', 'Look up', 'Look up, head still', 'eyeLookUpLeft', 'eyeLookUpRight'),
  solo('lookDown', 'Look down', 'Look down, head still', 'eyeLookDownLeft', 'eyeLookDownRight'),
  { id: 'tongue', label: 'Tongue out', instruction: 'Stick your tongue out', targets: [], tongue: true },
];

export const REST_MS = 1000;
export const HOLD_MS = 2000;
/** People need time to react to the instruction. */
export const HOLD_IGNORE_MS = 400;

export const MIN_REST_SAMPLES = 4;
export const MIN_HOLD_SAMPLES = 6;
export const MAX_MISSING_SHARE = 1 / 3;
export const WORKS_LIFT = 0.15;
export const SEEN_LIFT = 0.03;
export const NOISE_TIMES = 3;

export interface Numbers { rest: number; noise: number; lift: number; otherLift: number | null }
export interface Classified {
  verdict: Verdict;
  score: Numbers | null;
  points: Numbers | null;
  /** Tongue out only: the mouth or jaw score that rose most. */
  moved?: { name: string; lift: number };
}

const faces = (samples: Sample[]): Blend[] => samples.filter((s): s is Blend => s !== null);
const valuesOf = (blends: Blend[], name: string) =>
  blends.flatMap((b) => (b[name] !== undefined && Number.isFinite(b[name]) ? [b[name]] : []));

function missingShare(samples: Sample[]): number {
  return samples.length === 0 ? 1 : (samples.length - faces(samples).length) / samples.length;
}

function numbersFor(
  name: string, other: string | null, rest: ReturnType<typeof measureRest>, holds: Blend[],
): Numbers | null {
  const held = valuesOf(holds, name);
  if (rest.rest[name] === undefined || held.length === 0) return null;
  const lift = quantile(held, 0.9) - rest.rest[name];
  const heldOther = other ? valuesOf(holds, other) : [];
  const otherLift = other && rest.rest[other] !== undefined && heldOther.length
    ? quantile(heldOther, 0.9) - rest.rest[other]
    : null;
  return { rest: rest.rest[name], noise: rest.noise[name] ?? MIN_NOISE, lift, otherLift };
}

/** The weaker of several targets: the one that lifted least. */
const weakest = (list: Numbers[]): Numbers | null =>
  list.length === 0 ? null : list.reduce((a, b) => (b.lift < a.lift ? b : a));

export function verdictOf(n: Numbers): 'works' | 'weak' | 'not seen' {
  if (n.lift < SEEN_LIFT || n.lift < NOISE_TIMES * n.noise) return 'not seen';
  const alone = n.otherLift === null || n.otherLift < n.lift / 2;
  return n.lift >= WORKS_LIFT && alone ? 'works' : 'weak';
}

const RANK: Record<'works' | 'weak' | 'not seen', number> = { works: 2, weak: 1, 'not seen': 0 };

function tongueResult(rest: ReturnType<typeof measureRest>, holds: Blend[]): Classified {
  let best: { name: string; lift: number } | null = null;
  for (const name of MOVEMENTS.filter((m) => m.startsWith('mouth') || m.startsWith('jaw'))) {
    const held = valuesOf(holds, name);
    if (!held.length) continue;
    const lift = quantile(held, 0.9) - (rest.rest[name] ?? 0);
    if (!best || lift > best.lift) best = { name, lift };
  }
  const score = best
    ? { rest: rest.rest[best.name] ?? 0, noise: rest.noise[best.name] ?? MIN_NOISE, lift: best.lift, otherLift: null }
    : null;
  return { verdict: 'not seen', score, points: null, ...(best ? { moved: best } : {}) };
}

export function classifyMovement(row: MovementRowDef, restSamples: Sample[], holdSamples: Sample[]): Classified {
  const restBlends = faces(restSamples);
  const holdBlends = faces(holdSamples);
  const tooFew = restBlends.length < MIN_REST_SAMPLES || holdBlends.length < MIN_HOLD_SAMPLES
    || missingShare(restSamples) > MAX_MISSING_SHARE || missingShare(holdSamples) > MAX_MISSING_SHARE;
  if (tooFew) return { verdict: 'try again', score: null, points: null };

  const rest = measureRest(restBlends);
  if (row.tongue) return tongueResult(rest, holdBlends);

  const other = (t: string) => (row.sided ? otherSide(t) : null);
  const score = weakest(row.targets.flatMap((t) => numbersFor(t, other(t), rest, holdBlends) ?? []));
  if (!score) return { verdict: 'try again', score: null, points: null };

  // The points signal is only defined for these movements and only as an offset over its resting value.
  const hasPoints = row.targets.every((t) => (POINT_MOVEMENTS as readonly string[]).includes(t));
  const points = hasPoints
    ? weakest(row.targets.flatMap((t) => {
      const o = other(t);
      return numbersFor(pointName(t), o ? pointName(o) : null, rest, holdBlends) ?? [];
    }))
    : null;

  const fromScore = verdictOf(score);
  const fromPoints = points ? verdictOf(points) : 'not seen';
  return { verdict: RANK[fromPoints] > RANK[fromScore] ? fromPoints : fromScore, score, points };
}

export interface RowResult extends Classified { skipped?: boolean }

/** Two decimals, '-' for nothing measured, and never "-0.00". */
export const num = (v: number | null | undefined) => (v === null || v === undefined ? '-' : v.toFixed(2).replace(/^-0\.00$/, '0.00'));

export interface CopyMeta { userAgent: string; readingsPerSecond: number; light: boolean }

/** Plain text for pasting under Results: one line about the phone, a header, then one tab-separated line per row. */
export function formatResults(rows: MovementRowDef[], results: Record<string, RowResult | undefined>, meta: CopyMeta): string {
  const first = `${meta.userAgent}\t${meta.readingsPerSecond} readings/s\tlight mode ${meta.light ? 'on' : 'off'}`;
  const header = ['Movement', 'Verdict', 'Score lift', 'Other side', 'Points lift'].join('\t');
  const lines = rows.map((row) => {
    const r = results[row.id];
    if (!r) return [row.label, 'not run', '-', '-', '-'].join('\t');
    const verdict = r.skipped ? 'skipped' : r.moved ? `${r.verdict} (most moved: ${r.moved.name} ${num(r.moved.lift)})` : r.verdict;
    return [row.label, verdict, num(r.score?.lift), num(r.score?.otherLift), num(r.points?.lift)].join('\t');
  });
  return [first, header, ...lines].join('\n');
}

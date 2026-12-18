/**
 * @file signal.ts
 * @description The signal path from raw reader scores to the amounts an avatar draws. Order, for every movement:
 * noise-aware smoothing, minus the resting value, noise floor, shared personal range, the stronger of score and points
 * signal, Amplify. Pure functions; left and right are never mixed.
 */
import { DRAWN, POINT_PREFIX, MOVEMENTS, otherSide, pointName, type Blend } from './movements';

/** What the page knows about one person's face. Keys are movement names and prefixed points-signal names. */
export interface Profile {
  rest: Blend;
  /** Standard deviation of the resting face, per name. */
  noise: Blend;
  /** The biggest lift above rest the person showed, per name, however small (rangeTrust weighs it). Missing: not shown. */
  biggest: Blend;
}
export const EMPTY_PROFILE: Profile = { rest: {}, noise: {}, biggest: {} };

/** Assumed noise before calibration, and the least noise ever believed (a score stuck at 0 shows none). */
export const DEFAULT_NOISE = 0.015;
export const MIN_NOISE = 0.003;
/** The smallest lift a full movement is ever stretched from, so nothing is drawn at more than 25 times its size. */
export const MIN_RANGE = 0.04;
/** Below the first number of noise widths a biggest lift counts for nothing, from the second on it is this person's range. */
export const RANGE_NOISE = [4, 8] as const;

/**
 * A smile also lifts the nose wing and the cheek: on the test head, several times as far as a wrinkle does. Its share,
 * measured there with known expressions, is taken out so that a one-sided smile is not drawn as a wrinkled nose.
 */
export const SMILE_SHARE = 0.7;

export type AmplifyLevel = 'off' | 'medium' | 'strong';
export const GAMMA: Record<AmplifyLevel, number> = { off: 1, medium: 0.6, strong: 0.4 };

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const lo = sorted[Math.floor(at)] ?? 0;
  return lo + ((sorted[Math.ceil(at)] ?? lo) - lo) * (at - Math.floor(at));
}
export const median = (values: number[]) => quantile(values, 0.5);

const namesIn = (samples: Blend[]) => new Set(samples.flatMap((s) => Object.keys(s)));

/** Resting value (median) and noise (median deviation, scaled to a standard deviation) of every name. */
export function measureRest(samples: Blend[]): Pick<Profile, 'rest' | 'noise'> {
  const rest: Blend = {};
  const noise: Blend = {};
  for (const name of namesIn(samples)) {
    const values = samples.flatMap((s) => (s[name] === undefined ? [] : [s[name]]));
    const mid = median(values);
    rest[name] = mid;
    noise[name] = Math.max(MIN_NOISE, 1.4826 * median(values.map((v) => Math.abs(v - mid))));
  }
  return { rest, noise };
}

const noiseOf = (p: Profile, name: string) => p.noise[name] ?? DEFAULT_NOISE;

/** One reading through the noise-aware smoother: steps the size of the noise are damped, anything clearly larger passes. */
export function steady(prev: Blend | null, raw: Blend, p: Profile): Blend {
  if (!prev) return raw;
  const out: Blend = {};
  for (const [name, v] of Object.entries(raw)) {
    const was = prev[name] ?? v;
    const step = Math.abs(v - was) / noiseOf(p, name);
    out[name] = was + (v - was) * (0.3 + 0.7 * smoothstep(1.5, 4, step));
  }
  return out;
}

/** Lift above rest with the noise floor applied: nothing under 2 noise widths, everything from 4 up. */
export function liftOf(name: string, value: number, p: Profile): number {
  const lift = value - (p.rest[name] ?? 0);
  return lift <= 0 ? 0 : lift * smoothstep(2, 4, lift / noiseOf(p, name));
}

const pairOf = (name: string) => [name, otherSide(name) ?? name];
/** A left/right pair shares the larger side's biggest lift, so the stronger side stays stronger. */
const biggestOf = (name: string, p: Profile) => Math.max(0, ...pairOf(name).map((n) => p.biggest[n] ?? 0));

/** How far (0..1) the biggest lift shown counts as this person's range: it must stand clear of the noisier side's noise. */
export function rangeTrust(name: string, p: Profile): number {
  return smoothstep(...RANGE_NOISE, biggestOf(name, p) / Math.max(...pairOf(name).map((n) => noiseOf(p, n))));
}

/** The lift that draws as a full movement: from the standard range to the person's own as that one becomes trustworthy. */
export function fullLift(name: string, p: Profile): number {
  // A points signal is already in shares of a strong movement; only a score has a ceiling of 1 to measure from.
  const standard = name.startsWith(POINT_PREFIX) ? 1 : Math.max(0.05, ...pairOf(name).map((n) => 1 - (p.rest[n] ?? p.rest[name] ?? 0)));
  const trust = rangeTrust(name, p);
  // Blended as drawing strength (one over the range), so the drawn size changes evenly with the trust.
  return 1 / ((1 - trust) / standard + trust / Math.max(biggestOf(name, p), MIN_RANGE));
}

const share = (name: string, v: Blend, p: Profile) =>
  (v[name] === undefined ? 0 : clamp(liftOf(name, v[name], p) / fullLift(name, p), 0, 1));

/**
 * The points signals with the smile share counted from rest. The reader takes out the share of the whole smile, so a
 * face calibrated while smiling would seem to wrinkle its nose as soon as the smile ends.
 */
function fromRestingSmile(v: Blend, p: Profile): Blend {
  const out = { ...v };
  for (const side of ['Left', 'Right']) {
    const smile = `mouthSmile${side}`;
    const ended = Math.max(0, (p.rest[smile] ?? 0) - (v[smile] ?? 0));
    for (const name of [pointName(`noseSneer${side}`), pointName(`cheekSquint${side}`)]) {
      if (out[name] !== undefined) out[name] -= SMILE_SHARE * ended;
    }
  }
  return out;
}

/** Amounts to draw, 0..1 per movement. `pointTrust` fades the points signals out as the head turns away from rest. */
export function toDrawn(scores: Blend, p: Profile, level: AmplifyLevel, pointTrust: number): Blend {
  const v = fromRestingSmile(scores, p);
  const out: Blend = {};
  for (const name of MOVEMENTS) {
    // Points signals are distances: without a measured resting distance they mean nothing.
    const pt = pointName(name);
    const points = p.rest[pt] === undefined ? 0 : share(pt, v, p) * pointTrust;
    const amount = Math.max(share(name, v, p), points);
    // An amplified blink makes the eyes look half shut.
    out[name] = name.startsWith('eyeBlink') ? amount : amount ** GAMMA[level];
  }
  return out;
}

/** Record the biggest lifts of one prompt, only for the names that prompt is about. Nothing read: nothing changes. A lift is
 * kept at any size; a cut-off here would make the drawing jump between two almost equal movements. */
export function learnBiggest(p: Profile, holds: Blend[], targets: string[], keepLarger = false): Profile {
  const biggest = new Map(Object.entries(p.biggest));
  for (const name of targets.flatMap((t) => [t, pointName(t)])) {
    const values = holds.flatMap((h) => (h[name] === undefined ? [] : [h[name]]));
    if (!values.length) continue;
    const lift = Math.max(0, quantile(values, 0.9) - (p.rest[name] ?? 0));
    biggest.set(name, keepLarger ? Math.max(lift, biggest.get(name) ?? 0) : lift);
  }
  return { ...p, biggest: Object.fromEntries(biggest) };
}

/** Glide every value toward its target: alpha = 1 - exp(-dt / tau). */
export function glide(prev: Blend, target: Blend, dtMs: number, tauMs: number): Blend {
  const alpha = 1 - Math.exp(-Math.max(dtMs, 0) / tauMs);
  const out: Blend = {};
  for (const name of DRAWN) {
    const from = prev[name] ?? 0;
    out[name] = from + ((target[name] ?? 0) - from) * alpha;
  }
  return out;
}

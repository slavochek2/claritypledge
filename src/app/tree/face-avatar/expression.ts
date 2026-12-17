/**
 * @file expression.ts
 * @description Pure functions for the face-avatar prototype: blendshape scores to avatar Expression, resting-face
 * calibration, amplification, head pose, smoothing and a rate meter. No DOM, no React.
 */

export type Blend = Record<string, number>;

/** All 0..1 unless noted. L/R = SCREEN side (mirror view: the person's own left shows on the screen-left). */
export interface Expression {
  browUpL: number; browUpR: number; browDownL: number; browDownR: number;
  eyeOpenL: number; eyeOpenR: number;
  smileL: number; smileR: number; frownL: number; frownR: number;
  jawOpen: number; pucker: number; press: number; cheekPuff: number;
  yaw: number; pitch: number; roll: number;
}

export const NEUTRAL: Expression = {
  browUpL: 0, browUpR: 0, browDownL: 0, browDownR: 0,
  eyeOpenL: 1, eyeOpenR: 1,
  smileL: 0, smileR: 0, frownL: 0, frownR: 0,
  jawOpen: 0, pucker: 0, press: 0, cheekPuff: 0,
  yaw: 0, pitch: 0, roll: 0,
};

// Measured with a fake camera: the avatar behaves like a mirror. MediaPipe's image Y points up, so a raw roll is
// positive for a counter-clockwise tilt in the raw image, which a mirrored view shows clockwise, and a positive SVG
// rotate() is clockwise. Roll therefore passes through unchanged; yaw flips (turning left shows on the screen-left).
export const MIRROR_YAW = -1;
export const MIRROR_ROLL = 1;
export const PITCH_SIGN = 1;
export const POSE_LIMIT_DEG = 30;
export const EYE_OPEN_MAX = 1.3;
export const LIGHT_MIN_INTERVAL_MS = 80;
export const AMPLIFY_DEADZONE = 0.06;
export const TAU_NORMAL_MS = 60;
export const TAU_LIGHT_MS = 110;

export type AmplifyLevel = 'off' | 'medium' | 'strong';
export const GAMMA: Record<AmplifyLevel, number> = { off: 1, medium: 0.6, strong: 0.4 };

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function medianOf(values: number[]): number {
  const vals = [...values].sort((a, b) => a - b);
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 ? (vals[mid] ?? 0) : ((vals[mid - 1] ?? 0) + (vals[mid] ?? 0)) / 2;
}

/** Per-name median over the samples (robust to a stray outlier frame). */
export function calibrate(samples: Blend[]): Blend {
  const names = new Set<string>();
  for (const s of samples) for (const k of Object.keys(s)) names.add(k);
  const out: Blend = {};
  for (const name of names) out[name] = medianOf(samples.map((s) => s[name] ?? 0));
  return out;
}

/** Score relative to the resting face: v' = clamp((b - base) / max(1 - base, 0.05), 0, 1). */
export function applyBaseline(b: Blend, base: Blend): Blend {
  const out: Blend = {};
  for (const [name, v] of Object.entries(b)) {
    const r = base[name] ?? 0;
    out[name] = clamp((v - r) / Math.max(1 - r, 0.05), 0, 1);
  }
  return out;
}

/** v'' = v' ** gamma on every score except eyeBlink* (amplified blinks make the eyes look half shut). */
/** Frame noise at rest must not be lifted by the gamma curve: scores under the dead zone read as 0. */
function removeDeadzone(v: number): number {
  return Math.max(0, (v - AMPLIFY_DEADZONE) / (1 - AMPLIFY_DEADZONE));
}

export function amplify(b: Blend, level: AmplifyLevel): Blend {
  const gamma = GAMMA[level];
  if (gamma === 1) return { ...b };
  const out: Blend = {};
  for (const [name, v] of Object.entries(b)) {
    out[name] = name.startsWith('eyeBlink') ? v : removeDeadzone(clamp(v, 0, 1)) ** gamma;
  }
  return out;
}

function eyeOpen(b: Blend, side: 'Left' | 'Right'): number {
  const v = 1 - (b[`eyeBlink${side}`] ?? 0) + 0.6 * (b[`eyeWide${side}`] ?? 0) - 0.5 * (b[`eyeSquint${side}`] ?? 0);
  return clamp(v, 0, EYE_OPEN_MAX);
}

/** Blendshape scores to Expression (pose left at 0). `...Left` maps to screen-left: do not swap. */
export function blendToExpression(b: Blend): Expression {
  const g = (n: string) => b[n] ?? 0;
  return {
    browUpL: Math.max(g('browOuterUpLeft'), g('browInnerUp')),
    browUpR: Math.max(g('browOuterUpRight'), g('browInnerUp')),
    browDownL: g('browDownLeft'),
    browDownR: g('browDownRight'),
    eyeOpenL: eyeOpen(b, 'Left'),
    eyeOpenR: eyeOpen(b, 'Right'),
    smileL: g('mouthSmileLeft'),
    smileR: g('mouthSmileRight'),
    frownL: g('mouthFrownLeft'),
    frownR: g('mouthFrownRight'),
    jawOpen: g('jawOpen'),
    pucker: g('mouthPucker'),
    press: Math.max(g('mouthPressLeft'), g('mouthPressRight')),
    cheekPuff: g('cheekPuff'),
    yaw: 0, pitch: 0, roll: 0,
  };
}

export interface Pose { yaw: number; pitch: number; roll: number }
export const ZERO_POSE: Pose = { yaw: 0, pitch: 0, roll: 0 };

/** Raw head rotation in degrees from a column-major 4x4 matrix (R[row][col] = m[col*4+row]). No mirroring, no clamp. */
export function rawPose(m: ArrayLike<number>): Pose {
  const deg = 180 / Math.PI;
  const r = (row: number, col: number) => m[col * 4 + row] ?? 0;
  // The matrix may carry a uniform scale: normalise by the first column's length so asin stays in range and unbiased.
  const scale = Math.hypot(r(0, 0), r(1, 0), r(2, 0)) || 1;
  return {
    pitch: Math.atan2(r(2, 1), r(2, 2)) * deg,
    yaw: Math.asin(clamp(-r(2, 0) / scale, -1, 1)) * deg,
    roll: Math.atan2(r(1, 0), r(0, 0)) * deg,
  };
}

/** Display pose: mirrored where needed and clamped to +-30 degrees. */
export function headPose(m: ArrayLike<number> | undefined, poseBase: Pose = ZERO_POSE): Pose {
  if (!m || m.length < 16) return { yaw: 0, pitch: 0, roll: 0 };
  const p = rawPose(m);
  const lim = (v: number) => clamp(v, -POSE_LIMIT_DEG, POSE_LIMIT_DEG);
  return {
    yaw: lim((p.yaw - poseBase.yaw) * MIRROR_YAW) || 0,
    pitch: lim((p.pitch - poseBase.pitch) * PITCH_SIGN) || 0,
    roll: lim((p.roll - poseBase.roll) * MIRROR_ROLL) || 0,
  };
}

/** Per-axis median of raw resting poses (the angle the head rests at, so a phone held low does not read as looking down). */
export function medianPose(samples: Pose[]): Pose {
  if (samples.length === 0) return ZERO_POSE;
  const med = (pick: (p: Pose) => number) => medianOf(samples.map(pick));
  return { yaw: med((p) => p.yaw), pitch: med((p) => p.pitch), roll: med((p) => p.roll) };
}

/** Full pipeline for one detection: baseline, amplify, map, attach pose relative to the resting pose. */
export function toExpression(
  b: Blend, base: Blend, level: AmplifyLevel, matrix?: ArrayLike<number>, poseBase: Pose = ZERO_POSE,
): Expression {
  const e = blendToExpression(amplify(applyBaseline(b, base), level));
  return { ...e, ...headPose(matrix, poseBase) };
}

/** Exponential smoothing toward the target: alpha = 1 - exp(-dt / tau). */
export function smooth(prev: Expression, target: Expression, dtMs: number, tauMs: number): Expression {
  const alpha = 1 - Math.exp(-Math.max(dtMs, 0) / tauMs);
  const out = { ...prev };
  for (const k of Object.keys(prev) as (keyof Expression)[]) {
    out[k] = prev[k] + (target[k] - prev[k]) * alpha;
    // (keys come from Expression itself, so every field is a number)
  }
  return out;
}

/** Events in the last 1000 ms. */
export class RateMeter {
  private times: number[] = [];

  tick(nowMs: number): void {
    this.times.push(nowMs);
    this.trim(nowMs);
  }

  perSecond(nowMs: number): number {
    this.trim(nowMs);
    return this.times.length;
  }

  private trim(nowMs: number): void {
    while (this.times.length && nowMs - (this.times[0] ?? nowMs) >= 1000) this.times.shift();
  }
}

/**
 * @file point-signals.ts
 * @description Six movement amounts measured on the face points, as a second opinion where the reader's scores are weak:
 * each eye's squeeze, each side's nose wrinkle, each cheek raise. Only these amounts leave the reader, never the points.
 */
import { pointName, type Blend } from './movements';
import { angleOf, inverse, multiply, type Quat } from './pose';
import { SMILE_SHARE, smoothstep } from './signal';

export interface FacePoint { x: number; y: number; z: number }
type V3 = [number, number, number];

/** Indices in the reader's 478-point layout, by the person's own side. */
const SIDES = [
  { side: 'Left', outer: 263, inner: 362, lower: 374, wing: 358, cheek: 280 },
  { side: 'Right', outer: 33, inner: 133, lower: 145, wing: 129, cheek: 50 },
] as const;
const FOREHEAD = 10;

/** Share of the eye-to-eye width a strong movement changes the distance by; divides each change into the 0..1 of a score. */
const FULL_CHANGE = { eyeSquint: 0.04, noseSneer: 0.06, cheekSquint: 0.08 };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/**
 * Raw points signals, growing as the movement grows. They are offsets until a resting value is subtracted, so the
 * signal path ignores them before calibration. x and y arrive as shares of width and height, z in the scale of x.
 */
export function pointSignals(points: FacePoint[] | undefined, width: number, height: number, scores: Blend = {}): Blend {
  if (!points || points.length < 468 || !width || !height) return {};
  const at = (i: number): V3 => {
    const p = points[i] ?? { x: 0, y: 0, z: 0 };
    return [p.x * width, -p.y * height, -p.z * width];
  };
  const across = sub(at(263), at(33));
  const size = Math.hypot(...across);
  if (!size) return {};
  const ax = along([0, 0, 0], across, 1 / size);
  // "Up" in the face's own axes: toward the forehead, with the part along the eye line removed.
  const toTop = sub(at(FOREHEAD), along(at(33), across, 0.5));
  const flat = along(toTop, ax, -dot(toTop, ax));
  const up = along([0, 0, 0], flat, 1 / (Math.hypot(...flat) || 1));
  const out: Blend = {};
  for (const s of SIDES) {
    const corners = along(at(s.outer), sub(at(s.inner), at(s.outer)), 0.5);
    // A squeeze pushes the lower lid up toward the line between the eye corners. So does a hard blink.
    const lidRise = dot(sub(at(s.lower), corners), up) / size;
    const smile = SMILE_SHARE * (scores[`mouthSmile${s.side}`] ?? 0);
    const noseGap = Math.hypot(...sub(at(s.inner), at(s.wing))) / size;
    const cheekGap = dot(sub(corners, at(s.cheek)), up) / size;
    out[pointName(`eyeSquint${s.side}`)] = lidRise / FULL_CHANGE.eyeSquint;
    out[pointName(`noseSneer${s.side}`)] = -noseGap / FULL_CHANGE.noseSneer - smile;
    out[pointName(`cheekSquint${s.side}`)] = -cheekGap / FULL_CHANGE.cheekSquint - smile;
  }
  return out;
}

/** Full trust up to 5 degrees from the resting head, none from 15: depth of the points is an estimate. */
export function pointTrust(now: Quat | null, rest: Quat): number {
  return now ? 1 - smoothstep(5, 15, angleOf(multiply(inverse(rest), now))) : 0;
}

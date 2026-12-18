/**
 * @file pose.ts
 * @description Head rotation as a quaternion: read from the reader's matrix, taken relative to the resting head, and
 * mirrored for display. Axes are the reader's and three.js's alike: X right in the picture, Y up, Z toward the viewer.
 */

export type Quat = readonly [x: number, y: number, z: number, w: number];
export const NO_TURN: Quat = [0, 0, 0, 1];

const normalise = (q: Quat): Quat => {
  const l = Math.hypot(...q) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};

export function multiply(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** Rotation part of a column-major 4x4 matrix (R[row][col] = m[col * 4 + row]); a uniform scale is divided out. */
export function quatFromMatrix(m: ArrayLike<number> | undefined): Quat | null {
  if (!m || m.length < 16) return null;
  const s = Math.hypot(m[0] ?? 0, m[1] ?? 0, m[2] ?? 0);
  if (!s) return null;
  const r = (row: number, col: number) => (m[col * 4 + row] ?? 0) / s;
  const [xx, yy, zz] = [r(0, 0), r(1, 1), r(2, 2)];
  // The largest component is found first, so the division below is never by a number near zero.
  const x = Math.sqrt(Math.max(0, 1 + xx - yy - zz)) / 2;
  const y = Math.sqrt(Math.max(0, 1 - xx + yy - zz)) / 2;
  const z = Math.sqrt(Math.max(0, 1 - xx - yy + zz)) / 2;
  const w = Math.sqrt(Math.max(0, 1 + xx + yy + zz)) / 2;
  const top = Math.max(x, y, z, w);
  if (top === w) return normalise([(r(2, 1) - r(1, 2)) / (4 * w), (r(0, 2) - r(2, 0)) / (4 * w), (r(1, 0) - r(0, 1)) / (4 * w), w]);
  if (top === x) return normalise([x, (r(0, 1) + r(1, 0)) / (4 * x), (r(0, 2) + r(2, 0)) / (4 * x), (r(2, 1) - r(1, 2)) / (4 * x)]);
  if (top === y) return normalise([(r(0, 1) + r(1, 0)) / (4 * y), y, (r(1, 2) + r(2, 1)) / (4 * y), (r(0, 2) - r(2, 0)) / (4 * y)]);
  return normalise([(r(0, 2) + r(2, 0)) / (4 * z), (r(1, 2) + r(2, 1)) / (4 * z), z, (r(1, 0) - r(0, 1)) / (4 * z)]);
}

/**
 * The turn away from the resting head, in the resting head's own axes (rest⁻¹ · now), then mirrored left to right.
 * Mirroring a rotation across the vertical middle plane keeps nodding (X) and flips turning (Y) and tilting (Z).
 */
export function mirroredTurn(now: Quat, rest: Quat): Quat {
  const [x, y, z, w] = multiply(inverse(rest), now);
  return w < 0 ? [-x, y, z, -w] : [x, -y, -z, w];
}

export const angleOf = (q: Quat): number => (2 * Math.acos(Math.min(1, Math.abs(q[3]))) * 180) / Math.PI;

/** Average of similar rotations: signs aligned to the first, summed, normalised. */
export function meanQuat(list: Quat[]): Quat {
  const first = list[0];
  if (!first) return NO_TURN;
  const sum = [0, 0, 0, 0];
  for (const q of list) {
    const sign = q[0] * first[0] + q[1] * first[1] + q[2] * first[2] + q[3] * first[3] < 0 ? -1 : 1;
    q.forEach((v, i) => { sum[i] = (sum[i] ?? 0) + sign * v; });
  }
  return normalise(sum as unknown as Quat);
}

/** Move from a toward b by t (0..1). Normalised linear blend: exact enough for the small steps between frames. */
export function turnToward(a: Quat, b: Quat, t: number): Quat {
  const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return normalise([
    a[0] + (sign * b[0] - a[0]) * t, a[1] + (sign * b[1] - a[1]) * t,
    a[2] + (sign * b[2] - a[2]) * t, a[3] + (sign * b[3] - a[3]) * t,
  ]);
}

export interface Angles { yaw: number; pitch: number; roll: number }

/** Degrees about Y (yaw), X (pitch) and Z (roll) for R = Rz · Ry · Rx. */
export function anglesOf([x, y, z, w]: Quat): Angles {
  const deg = 180 / Math.PI;
  return {
    pitch: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * deg,
    yaw: Math.asin(Math.min(1, Math.max(-1, 2 * (w * y - z * x)))) * deg,
    roll: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * deg,
  };
}

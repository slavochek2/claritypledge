/**
 * @file test-rotations.ts
 * @description Test helpers: rotation matrices built from known angles, in the reader's column-major 4x4 layout.
 */

export type M3 = number[][];

const rad = (deg: number) => (deg * Math.PI) / 180;

export function rotX3(deg: number): M3 {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return [[1, 0, 0], [0, c, -s], [0, s, c]];
}
export function rotY3(deg: number): M3 {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
}
export function rotZ3(deg: number): M3 {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

export function mul3(a: M3, b: M3): M3 {
  return [0, 1, 2].map((r) => [0, 1, 2].map((c) => (a[r]?.[0] ?? 0) * (b[0]?.[c] ?? 0) + (a[r]?.[1] ?? 0) * (b[1]?.[c] ?? 0) + (a[r]?.[2] ?? 0) * (b[2]?.[c] ?? 0)));
}

/** Column-major 4x4: m[col * 4 + row] = r[row][col]. */
export function toMatrix4(r: M3): number[] {
  const m = new Array<number>(16).fill(0);
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) m[col * 4 + row] = r[row]?.[col] ?? 0;
  m[15] = 1;
  return m;
}

export const rotX = (deg: number) => toMatrix4(rotX3(deg));
export const rotY = (deg: number) => toMatrix4(rotY3(deg));
export const rotZ = (deg: number) => toMatrix4(rotZ3(deg));
export const IDENTITY = toMatrix4(rotX3(0));

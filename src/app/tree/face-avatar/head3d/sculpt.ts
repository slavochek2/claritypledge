/**
 * @file sculpt.ts
 * @description A sculpted head as plain arrays: resting points, one sparse set of offsets per movement, and the maths to
 * add movements up and to find the surface direction again. No 3D library, so all of it runs in unit tests.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */

export type Vec3 = [number, number, number];
export interface Shape { at: Uint32Array; by: Float32Array }
export interface Sculpt {
  count: number;
  rest: Float32Array;
  shapes: Record<string, Shape>;
  index: Uint32Array;
  /** For each point, the first point at the same place: seams in the file would otherwise show as creases. */
  weld: Uint32Array;
  uv: Float32Array | null;
}

/** The first point at each place, to the given precision. */
export function weldOf(rest: Float32Array, precision = 5000): Uint32Array {
  const first = new Map<string, number>();
  const weld = new Uint32Array(rest.length / 3);
  for (let i = 0; i < weld.length; i++) {
    const key = [0, 1, 2].map((a) => Math.round((rest[i * 3 + a] ?? 0) * precision)).join();
    const found = first.get(key);
    if (found === undefined) first.set(key, i);
    weld[i] = found ?? i;
  }
  return weld;
}

/** Which separate piece of the surface each point belongs to, biggest piece first (0). */
export function piecesOf(index: Uint32Array, weld: Uint32Array): Uint32Array {
  const parent = Uint32Array.from(weld);
  const root = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; }
    return i;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = root(index[t]!);
    parent[root(index[t + 1]!)] = a;
    parent[root(index[t + 2]!)] = a;
  }
  const size = new Map<number, number>();
  for (let i = 0; i < weld.length; i++) size.set(root(i), (size.get(root(i)) ?? 0) + 1);
  const rank = new Map([...size].sort((a, b) => b[1] - a[1]).map(([r], k) => [r, k]));
  return weld.map((_, i) => rank.get(root(i))!);
}

/** Keep only the points a movement really moves. `full` holds an offset for every point. */
export function sparse(full: Float32Array, least = 1e-4): Shape {
  const at: number[] = [];
  const by: number[] = [];
  for (let i = 0; i < full.length; i += 3) {
    const [x, y, z] = [full[i] ?? 0, full[i + 1] ?? 0, full[i + 2] ?? 0];
    if (Math.hypot(x, y, z) > least) { at.push(i / 3); by.push(x, y, z); }
  }
  return { at: Uint32Array.from(at), by: Float32Array.from(by) };
}

/** Resting points plus every movement times its amount. */
export function addShapes(s: Sculpt, amounts: Record<string, number>, out: Float32Array): void {
  out.set(s.rest);
  for (const name in amounts) {
    const shape = s.shapes[name];
    const k = amounts[name];
    if (!shape || !k) continue;
    const { at, by } = shape;
    for (let j = 0; j < at.length; j++) {
      const i = at[j]! * 3;
      out[i]! += k * by[j * 3]!;
      out[i + 1]! += k * by[j * 3 + 1]!;
      out[i + 2]! += k * by[j * 3 + 2]!;
    }
  }
}

/** Surface direction at every point of the skin (props after it keep theirs), so light falls into the creases a movement makes. */
export function surfaceNormals(index: Uint32Array, weld: Uint32Array, p: Float32Array, out: Float32Array): void {
  out.fill(0, 0, weld.length * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t]! * 3, b = index[t + 1]! * 3, c = index[t + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const q = weld[index[t + k]!]! * 3;
      out[q]! += x; out[q + 1]! += y; out[q + 2]! += z;
    }
  }
  for (let i = 0; i < weld.length; i++) {
    const q = weld[i]! * 3, o = i * 3;
    if (q === o) {
      const l = Math.hypot(out[o]!, out[o + 1]!, out[o + 2]!) || 1;
      out[o]! /= l; out[o + 1]! /= l; out[o + 2]! /= l;
    } else {
      // The first point of a weld always comes earlier, so it is already normalised here.
      out[o] = out[q]!; out[o + 1] = out[q + 1]!; out[o + 2] = out[q + 2]!;
    }
  }
}

/** How strongly each point takes part in the named movements, 0..1. Used to find lips, brows and cheeks without a map. */
export function maskOf(s: Sculpt, names: string[]): Float32Array {
  const mask = new Float32Array(s.count);
  for (const name of names) {
    const shape = s.shapes[name];
    if (!shape) continue;
    let top = 0;
    const size = Array.from(shape.at, (_, j) => Math.hypot(shape.by[j * 3]!, shape.by[j * 3 + 1]!, shape.by[j * 3 + 2]!));
    for (const v of size) top = Math.max(top, v);
    size.forEach((v, j) => { mask[shape.at[j]!] = Math.max(mask[shape.at[j]!]!, v / top); });
  }
  return mask;
}

import { describe, expect, it } from 'vitest';
import { ridePoint, riderAt } from './props';
import type { Vec3 } from './sculpt';

/** A flat 5 x 5 patch of skin, 0.05 apart. */
const patch = (() => {
  const v: number[] = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) v.push(i * 0.05, j * 0.05, 0);
  return Float32Array.from(v);
})();
const SPOT: Vec3 = [0.1, 0.1, 0];

const shifted = (points: Float32Array, by: Vec3) => points.map((v, i) => v + by[i % 3]!);

describe('riderAt', () => {
  it('weights sum to 1', () => {
    const r = riderAt(patch, SPOT);
    expect(Array.from(r.weight).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  });

  it('uses at most 14 nearby points, each once, with positive weights', () => {
    const r = riderAt(patch, SPOT, 10);
    expect(r.at.length).toBe(14);
    expect(new Set(r.at).size).toBe(14);
    expect(r.weight.every((w) => w > 0)).toBe(true);
    expect(r.at.length).toBe(r.weight.length);
  });

  it('gives the closest point the biggest weight', () => {
    const r = riderAt(patch, SPOT);
    const top = r.weight.indexOf(Math.max(...r.weight));
    expect(r.at[top]).toBe(12);
  });

  it('a spot far from every other point sits on the closest one alone', () => {
    const lone = Float32Array.from([0, 0, 0, 5, 5, 5, 6, 6, 6]);
    const r = riderAt(lone, [0, 0, 0], 0.12);
    expect(Array.from(r.at)).toEqual([0]);
    expect(r.weight[0]).toBeCloseTo(1);
  });
});

describe('ridePoint', () => {
  const r = riderAt(patch, [0.11, 0.09, 0]);

  it('at rest it lands near the spot', () => {
    const p = ridePoint(r, patch);
    expect(Math.hypot(p[0] - 0.11, p[1] - 0.09, p[2])).toBeLessThan(0.05);
  });

  it('moves with the skin by the same shift', () => {
    const before = ridePoint(r, patch);
    const after = ridePoint(r, shifted(patch, [0.3, -0.2, 0.1]));
    expect(after[0] - before[0]).toBeCloseTo(0.3, 5);
    expect(after[1] - before[1]).toBeCloseTo(-0.2, 5);
    expect(after[2] - before[2]).toBeCloseTo(0.1, 5);
  });

  it('one stray point moves it only by that point\'s weight', () => {
    const moved = Float32Array.from(patch);
    const k = r.at[0]! * 3 + 2;
    moved[k] = moved[k]! + 1;
    expect(ridePoint(r, moved)[2]).toBeCloseTo(r.weight[0]!, 5);
    expect(r.weight[0]!).toBeLessThan(0.5);
  });
});

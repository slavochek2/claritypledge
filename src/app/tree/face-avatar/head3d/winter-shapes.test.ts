import { describe, expect, it } from 'vitest';
import { furred } from './character-model';
import { CHARACTERS } from './characters';
import { weldOf } from './sculpt';
import type { Spot } from './character-kit';
import { braidShape, crestPattern, crestShape, ringShape, type RawShape } from './winter-shapes';

/** Six times the volume inside the triangles: positive only when they face outward, which fur needs to grow outward. */
const volume = ({ points: p, index }: RawShape) => {
  let sum = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p.slice(index[t + k]! * 3, index[t + k]! * 3 + 3)) as [number[], number[], number[]];
    sum += a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!);
  }
  return sum;
};

describe.each([['ring', ringShape], ['crest', crestShape], ['braid', braidShape]])('%s', (_, make) => {
  const shape = make();

  it('has one colour mix per point, between 0 and 1', () => {
    expect(shape.mix).toHaveLength(shape.points.length / 3);
    expect(shape.mix.every((m) => m >= 0 && m <= 1)).toBe(true);
  });

  it('has only real points, and triangles that use them', () => {
    expect(shape.points.every(Number.isFinite)).toBe(true);
    expect(shape.index.length % 3).toBe(0);
    expect(shape.index.every((i) => i >= 0 && i < shape.points.length / 3)).toBe(true);
  });

  it('is closed: every edge belongs to exactly two triangles', () => {
    const weld = weldOf(Float32Array.from(shape.points));
    const edges = new Map<string, number>();
    for (let t = 0; t < shape.index.length; t += 3) {
      const tri = [0, 1, 2].map((k) => weld[shape.index[t + k]!]!);
      // A triangle flattened to a line at a closed end has no surface.
      if (new Set(tri).size < 3) continue;
      for (let k = 0; k < 3; k++) { const e = [tri[k]!, tri[(k + 1) % 3]!].sort((a, b) => a - b).join(); edges.set(e, (edges.get(e) ?? 0) + 1); }
    }
    expect([...edges.values()].filter((n) => n % 2 !== 0)).toHaveLength(0);
  });

  it('faces outward', () => expect(volume(shape)).toBeGreaterThan(0));
});

it('the headdress pattern is the same left and right, light at its border and dark between the dots', () => {
  for (const a of [0.1, 0.29, 0.6, 1.2]) for (const v of [0.3, 0.5, 0.7]) expect(crestPattern(a, v)).toBeCloseTo(crestPattern(-a, v), 6);
  expect(crestPattern(0.7, 0.98)).toBeCloseTo(1);
  expect(crestPattern(0.435, 0.5)).toBeCloseTo(0);
});

it('only triangles that carry fur are drawn in the fur layers', () => {
  expect(furred([0, 1, 2, 2, 3, 4, 3, 4, 5], Float32Array.from([0.1, 0, 0, 0, 0, 0]))).toEqual([0, 1, 2]);
});

describe('the beard', () => {
  const grow = CHARACTERS.dedMoroz.grow!;
  const spot = (lips: number): Spot => ({ part: 'skin', lash: 0, lips, eye: 0 });

  it('hangs down from the chin', () => expect(grow([0, -0.9, 0.6], spot(0))[1]).toBeLessThan(-0.4));
  it('never grows on the lips or above them', () => {
    expect(Math.hypot(...grow([0, -0.47, 0.64], spot(1)))).toBeCloseTo(0);
    expect(Math.hypot(...grow([0, -0.2, 0.75], spot(0)))).toBeCloseTo(0);
  });
});

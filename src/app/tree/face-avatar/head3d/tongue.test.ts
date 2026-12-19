import { describe, expect, it } from 'vitest';
import { JAW_FLOOR, MOUTH_SHOWS_FROM, RINGS, SIDES, TONGUE_VISIBLE_FROM, liftClear, tongueIndex, tonguePoints, withJawFloor } from './tongue';

const tip = (p: Float32Array) => {
  // The last ring is a point: its first vertex is the tip.
  const o = (RINGS - 1) * SIDES * 3;
  return [p[o]!, p[o + 1]!, p[o + 2]!];
};

describe('withJawFloor', () => {
  it('lifts the jaw to a floor proportional to the tongue, never lowers it', () => {
    expect(withJawFloor({ tongueOut: 1 }).jawOpen).toBeCloseTo(JAW_FLOOR);
    expect(withJawFloor({ tongueOut: 0.5 }).jawOpen).toBeCloseTo(JAW_FLOOR * 0.5);
    expect(withJawFloor({ tongueOut: 1, jawOpen: 0.9 }).jawOpen).toBe(0.9);
  });
  it('changes nothing without a tongue, and returns the same object', () => {
    const a = { jawOpen: 0.2, browInnerUp: 0.4 };
    expect(withJawFloor(a)).toBe(a);
    expect(withJawFloor({ tongueOut: 0 })).toEqual({ tongueOut: 0 });
  });
  it('holds the tongue amount to 0..1 before taking its share', () => {
    expect(withJawFloor({ tongueOut: 4 }).jawOpen).toBeCloseTo(JAW_FLOOR);
    expect(withJawFloor({ tongueOut: -1 }).jawOpen).toBeUndefined();
  });
  it('does not touch the amounts it was given', () => {
    const a = { tongueOut: 1 };
    withJawFloor(a);
    expect(a).toEqual({ tongueOut: 1 });
  });
});

describe('tonguePoints', () => {
  it('is hidden (null) while the mouth is closed and it is not out', () => {
    expect(tonguePoints(0, 0)).toBeNull();
    expect(tonguePoints(TONGUE_VISIBLE_FROM / 2, MOUTH_SHOWS_FROM / 2)).toBeNull();
  });
  // The front of the human head's lower lip is at z = 0.66.
  it('lies in an open mouth, behind the lip, and slides out of it without a jump', () => {
    const z = (a: number) => tip(tonguePoints(a, 0.5)!)[2]!;
    expect(z(0)).toBeLessThan(0.62);
    for (let a = 0; a < 1; a += 0.01) expect(z(a + 0.01) - z(a)).toBeLessThan(0.03);
  });
  it('has one point per ring and side, all finite', () => {
    const p = tonguePoints(1, 0)!;
    expect(p.length).toBe(RINGS * SIDES * 3);
    expect(Array.from(p).every(Number.isFinite)).toBe(true);
  });
  it('comes further out as the amount grows, and stops at full', () => {
    const z = (a: number) => tip(tonguePoints(a, 0)!)[2]!;
    expect(z(0.3)).toBeLessThan(z(0.6));
    expect(z(0.6)).toBeLessThan(z(1));
    expect(z(7)).toBeCloseTo(z(1));
  });
  it('the full tongue comes down over the lower lip', () => {
    const t = tip(tonguePoints(1, 0)!);
    const root = [tonguePoints(1, 0)![0]!, tonguePoints(1, 0)![1]!, tonguePoints(1, 0)![2]!];
    expect(t[1]!).toBeLessThan(root[1]! - 0.05);
  });
  it('is as wide on one side as on the other', () => {
    const p = tonguePoints(1, 0)!;
    let lo = 9, hi = -9;
    for (let i = 0; i < p.length; i += 3) { lo = Math.min(lo, p[i]!); hi = Math.max(hi, p[i]!); }
    expect(lo + hi).toBeCloseTo(0, 5);
  });
});

describe('tongueIndex', () => {
  it('only names points that exist, in whole triangles', () => {
    const idx = tongueIndex();
    expect(idx.length % 3).toBe(0);
    expect(Math.max(...idx)).toBeLessThan(RINGS * SIDES);
  });
});

/** A made-up lower lip and teeth: a block whose top is the crest and whose front wall is at z = 0.66, like the human head. */
const BLOCK = { top: -0.43, bottom: -0.62, back: 0.45, front: 0.66, half: 0.35 };
function blockPoints(drop: number): Float32Array {
  const out: number[] = [];
  for (let x = -BLOCK.half; x <= BLOCK.half + 1e-9; x += 0.025) {
    for (let y = BLOCK.bottom; y <= BLOCK.top + 1e-9; y += 0.0125) {
      for (let z = BLOCK.back; z <= BLOCK.front + 1e-9; z += 0.0125) out.push(x, y - drop, z);
    }
  }
  return Float32Array.from(out);
}
const insideBlock = (x: number, y: number, z: number, drop: number) =>
  Math.abs(x) <= BLOCK.half && y < BLOCK.top - drop - 1e-6 && y > BLOCK.bottom - drop && z > BLOCK.back && z < BLOCK.front - 1e-6;

describe('liftClear', () => {
  const cases = [0.3, 0.6, 1].flatMap((a) => [0, 0.1, 0.25].map((drop) => [a, drop] as const));

  it.each(cases)('amount %s, lip dropped by %s: no tongue point is inside the lip or behind its front wall', (a, drop) => {
    const tongue = tonguePoints(a, 0)!;
    // The jaw carries the tongue down with the lip, as the model does before the lift.
    for (let i = 1; i < tongue.length; i += 3) tongue[i]! -= drop;
    liftClear(tongue, blockPoints(drop));
    for (let i = 0; i < tongue.length; i += 3) {
      expect(insideBlock(tongue[i]!, tongue[i + 1]!, tongue[i + 2]!, drop)).toBe(false);
    }
  });

  it('lies over the crest in the middle strip where it crosses the lip, and hangs in front of the wall beyond it', () => {
    const tongue = tonguePoints(1, 0)!;
    liftClear(tongue, blockPoints(0));
    let crossing = 0;
    for (let i = 0; i < tongue.length; i += 3) {
      if (Math.abs(tongue[i]!) < 0.05 && tongue[i + 2]! > BLOCK.back && tongue[i + 2]! < BLOCK.front) {
        crossing++;
        expect(tongue[i + 1]!).toBeGreaterThanOrEqual(BLOCK.top);
      }
    }
    expect(crossing).toBeGreaterThan(0);
  });

  it('changes nothing when the tongue is already clear', () => {
    const tongue = tonguePoints(1, 0)!;
    const before = Float32Array.from(tongue);
    liftClear(tongue, Float32Array.from([5, 5, 5]));
    expect(Array.from(tongue)).toEqual(Array.from(before));
  });

  it('never moves a point sideways or backward, only up', () => {
    const tongue = tonguePoints(0.6, 0)!;
    const before = Float32Array.from(tongue);
    liftClear(tongue, blockPoints(0));
    for (let i = 0; i < tongue.length; i += 3) {
      expect(tongue[i]).toBe(before[i]);
      expect(tongue[i + 2]).toBe(before[i + 2]);
      expect(tongue[i + 1]!).toBeGreaterThanOrEqual(before[i + 1]!);
    }
  });
});

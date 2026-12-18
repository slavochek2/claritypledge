import { describe, expect, it } from 'vitest';
import { bigEyes, flattenEars, pushBoth, squashAbove, squashBelow } from './bends';
import type { Vec3 } from './sculpt';

const run = (bend: (q: Vec3) => void, q: Vec3): Vec3 => { const p: Vec3 = [...q]; bend(p); return p; };

describe('pushBoth', () => {
  const bend = pushBoth([0.4, 0.2, 0.5], [0.3, 0.3, 0.3], [0.2, 0.1, -0.05]);
  const points: Vec3[] = [[0.4, 0.2, 0.5], [0.3, 0.25, 0.45], [-0.5, 0.1, 0.55], [0.05, 0.2, 0.5], [2, 2, 2]];

  it('is mirror symmetric: a point and its mirror image move by mirrored amounts', () => {
    for (const q of points) {
      const a = run(bend, q), b = run(bend, [-q[0], q[1], q[2]]);
      expect(b[0] - -q[0]).toBeCloseTo(-(a[0] - q[0]));
      expect(b[1]).toBeCloseTo(a[1]);
      expect(b[2]).toBeCloseTo(a[2]);
    }
  });

  it('pushes the centre of each side outward and the other way on the other side', () => {
    expect(run(bend, [0.4, 0.2, 0.5])[0]).toBeGreaterThan(0.4);
    expect(run(bend, [-0.4, 0.2, 0.5])[0]).toBeLessThan(-0.4);
  });

  it('leaves a far point alone', () => {
    expect(run(bend, [5, 5, 5])).toEqual([5, 5, 5]);
  });
});

describe('bigEyes', () => {
  const eyes: Vec3[] = [[0.3, 0.2, 0.4], [-0.3, 0.2, 0.4]];

  it('is a pure zoom about the eye inside inner when tall is 0', () => {
    const bend = bigEyes(eyes, 0.2, 0.5, 1.5, 0, [0, 0, 0]);
    const out = run(bend, [0.35, 0.23, 0.38]);
    expect(out[0]).toBeCloseTo(0.3 + 0.05 * 1.5);
    expect(out[1]).toBeCloseTo(0.2 + 0.03 * 1.5);
    expect(out[2]).toBeCloseTo(0.4 + -0.02 * 1.5);
  });

  it('zooms the other eye the same way', () => {
    const out = run(bigEyes(eyes, 0.2, 0.5, 1.5, 0, [0, 0, 0]), [-0.35, 0.23, 0.38]);
    expect(out[0]).toBeCloseTo(-0.3 + -0.05 * 1.5);
  });

  it('tall adds height only', () => {
    const out = run(bigEyes(eyes, 0.2, 0.5, 1.5, 0.2, [0, 0, 0]), [0.35, 0.23, 0.38]);
    expect(out[0]).toBeCloseTo(0.3 + 0.05 * 1.5);
    expect(out[1]).toBeCloseTo(0.2 + 0.03 * (1.5 + 1.5 * 0.2));
  });

  it('move shifts each eye outward by its own side', () => {
    const bend = bigEyes(eyes, 0.2, 0.5, 1, 0, [0.1, 0, 0]);
    expect(run(bend, [0.3, 0.2, 0.4])[0]).toBeCloseTo(0.4);
    expect(run(bend, [-0.3, 0.2, 0.4])[0]).toBeCloseTo(-0.4);
  });

  it('leaves points outside outer alone', () => {
    expect(run(bigEyes(eyes, 0.2, 0.5, 2, 0.3, [0.1, 0.1, 0.1]), [0, -0.9, 0.8])).toEqual([0, -0.9, 0.8]);
  });
});

describe('flattenEars', () => {
  const bend = flattenEars(0.8, 0.5);

  it('pulls points beyond the limit and behind z 0.2 toward the head, on both sides', () => {
    expect(run(bend, [1, 0.3, 0.1])).toEqual([0.9, 0.3, 0.1]);
    expect(run(bend, [-1, 0.3, 0.1])).toEqual([-0.9, 0.3, 0.1]);
  });

  it('touches only |x| over the limit with z under 0.2', () => {
    expect(run(bend, [1, 0.3, 0.5])).toEqual([1, 0.3, 0.5]);
    expect(run(bend, [1, 0.3, 0.2])).toEqual([1, 0.3, 0.2]);
    expect(run(bend, [0.5, 0.3, 0])).toEqual([0.5, 0.3, 0]);
    expect(run(bend, [0.8, 0.3, 0])).toEqual([0.8, 0.3, 0]);
  });
});

describe('squashAbove and squashBelow', () => {
  it('squashAbove scales the distance above the height and leaves the rest alone', () => {
    const bend = squashAbove(0.2, 0.5);
    expect(run(bend, [0.1, 1.2, 0.3])).toEqual([0.1, 0.7, 0.3]);
    expect(run(bend, [0.1, -1, 0.3])).toEqual([0.1, -1, 0.3]);
    expect(run(bend, [0.1, 0.2, 0.3])).toEqual([0.1, 0.2, 0.3]);
  });

  it('squashBelow scales the distance below the height and leaves the rest alone', () => {
    const bend = squashBelow(-0.2, 0.5);
    expect(run(bend, [0.1, -1.2, 0.3])).toEqual([0.1, -0.7, 0.3]);
    expect(run(bend, [0.1, 1, 0.3])).toEqual([0.1, 1, 0.3]);
  });
});

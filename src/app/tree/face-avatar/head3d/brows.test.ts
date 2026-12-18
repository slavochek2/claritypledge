import { describe, expect, it } from 'vitest';
import { NO_ACT, browShift, depthAt, inFrontOf, lowestFor } from './brows';

const eye = { centre: [0.3, 0.25, 0.2] as [number, number, number], radius: 0.2, side: 'right' as const };

describe('what a brow does', () => {
  it('stays where the skin is at rest', () => {
    for (let j = 0; j < 5; j++) expect(browShift(NO_ACT, j, 1).up).toBeCloseTo(0, 10);
  });
  it('drops the inner end most in a frown and draws it toward the nose', () => {
    const at = (j: number) => browShift({ down: 1, inner: 0, outer: 0 }, j, 1);
    expect(at(0).up).toBeLessThan(at(2).up);
    expect(at(2).up).toBeLessThan(at(4).up + 1e-9);
    expect(at(0).inward).toBeGreaterThan(0);
  });
  it('lifts the inner end in worry and the outer part in surprise', () => {
    expect(browShift({ down: 0, inner: 1, outer: 0 }, 0, 1).up).toBeGreaterThan(browShift({ down: 0, inner: 1, outer: 0 }, 4, 1).up);
    expect(browShift({ down: 0, inner: 0, outer: 1 }, 3, 1).up).toBeGreaterThan(browShift({ down: 0, inner: 0, outer: 1 }, 0, 1).up);
  });
  it('grows evenly with the amount', () => {
    const at = (v: number) => browShift({ down: v, inner: 0, outer: 0 }, 0, 1).up;
    expect(at(0.5)).toBeCloseTo(at(1) / 2, 10);
  });
});

describe('a brow and the eye under it', () => {
  it('may cover the top of the eye and not its middle; one that rests lower is not pushed up', () => {
    expect(lowestFor(eye, 0.3, 0.5)).toBeGreaterThan(0.25);
    expect(lowestFor(eye, 0.3, 0.5)).toBeLessThan(0.45);
    expect(lowestFor(eye, 0.3, 0.3)).toBe(0.3);
    expect(lowestFor(eye, 0.9, 0.5)).toBe(-Infinity);
  });
  it('has no step where the eye ends', () => {
    expect(lowestFor(eye, 0.3 - 0.2 * 1.1 * 0.999, 0.9)).toBeLessThan(0.07);
  });
  it('passes in front of the eyeball', () => {
    expect(inFrontOf(eye, 0.3, 0.4, 0.03)).toBeGreaterThan(0.2 + Math.sqrt(0.2 ** 2 - 0.15 ** 2));
    expect(inFrontOf(eye, 0.3, 0.6, 0.03)).toBe(-Infinity);
    expect(inFrontOf(undefined, 0.3, 0.4, 0.03)).toBe(-Infinity);
  });
});

describe('the skin a brow slides over', () => {
  it('follows a slope, without steps', () => {
    const skin: number[] = [];
    for (let x = -0.3; x <= 0.31; x += 0.05) for (let y = 0; y <= 0.61; y += 0.05) skin.push(x, y, 1 - y);
    const points = Float32Array.from(skin), all = Array.from({ length: skin.length / 3 }, (_, i) => i);
    expect(depthAt(points, all, 0, 0.2)).toBeCloseTo(0.8, 2);
    expect(depthAt(points, all, 0, 0.4)).toBeCloseTo(0.6, 2);
    expect(Math.abs(depthAt(points, all, 0, 0.3) - depthAt(points, all, 0, 0.301))).toBeLessThan(0.005);
  });
});

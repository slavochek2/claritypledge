import { describe, expect, it } from 'vitest';
import { CREASES, applyCreases, buildCreases, creaseAmounts, falloff, scaled, type CreaseDef } from './creases';
import type { Vec3 } from './sculpt';

/** A flat sheet of skin facing the viewer: points 0.05 apart from x -1 to 1 and y -0.5 to 0.5, all at z 0. */
const SHEET = (() => {
  const v: number[] = [];
  for (let x = -1; x <= 1.0001; x += 0.05) for (let y = -0.5; y <= 0.5001; y += 0.05) v.push(x, y, 0);
  return Float32Array.from(v);
})();
const COUNT = SHEET.length / 3;
const NORMALS = Float32Array.from({ length: SHEET.length }, (_, i) => (i % 3 === 2 ? 1 : 0));
const upright = (x: number): Vec3[] => [[x, -0.4, 0], [x, 0.4, 0]];

const left: CreaseDef = { drivers: ['browDownLeft'], line: upright(-0.5), width: 0.2, depth: 0.1, shade: 0.5 };
const right: CreaseDef = { drivers: ['browDownRight'], line: upright(0.5), width: 0.2, depth: 0.1, shade: 0.5 };
const shared: CreaseDef = { drivers: ['mouthSmileLeft', 'cheekSquintLeft'], line: upright(0), width: 0.2, depth: 0.1, shade: 0.5 };

function run(defs: CreaseDef[], drawn: Record<string, number>) {
  const c = buildCreases(defs, SHEET);
  const moved = Float32Array.from(SHEET), shade = new Float32Array(COUNT);
  const active = applyCreases(c, creaseAmounts(c, drawn), NORMALS, moved, shade);
  return { moved, shade, active, c };
}
const changed = (moved: Float32Array) => Array.from({ length: COUNT }, (_, i) => i).filter((i) => moved[i * 3 + 2] !== 0);
const deepest = (moved: Float32Array) => Math.max(...Array.from({ length: COUNT }, (_, i) => -moved[i * 3 + 2]!));

describe('creases at rest', () => {
  it('zero amounts change nothing: no point moves, no shade, and it says it did nothing', () => {
    const { moved, shade, active } = run([left, right, shared], {});
    expect(active).toBe(false);
    expect(Array.from(moved)).toEqual(Array.from(SHEET));
    expect(shade.every((v) => v === 0)).toBe(true);
  });
  it('amounts of 0 given by name are the same as none', () => {
    const { moved, active } = run([left, right], { browDownLeft: 0, browDownRight: 0 });
    expect(active).toBe(false);
    expect(Array.from(moved)).toEqual(Array.from(SHEET));
  });
});

describe('creases keep the sides apart', () => {
  it('a left amount presses in points on the left only', () => {
    const { moved, shade } = run([left, right], { browDownLeft: 0.8 });
    const hit = changed(moved);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((i) => SHEET[i * 3]! < 0)).toBe(true);
    expect(Array.from({ length: COUNT }, (_, i) => i).filter((i) => shade[i]! > 0).every((i) => SHEET[i * 3]! < 0)).toBe(true);
  });
  it('a right amount presses in points on the right only', () => {
    const { moved } = run([left, right], { browDownRight: 0.8 });
    expect(changed(moved).every((i) => SHEET[i * 3]! > 0)).toBe(true);
  });
  it('mirrored table entries drive the other side by name', () => {
    for (const defs of Object.values(CREASES)) {
      const sided = defs.filter((d) => d.drivers.some((n) => n.endsWith('Left')));
      expect(sided.length).toBe(defs.length / 2);
      for (const d of sided) expect(d.line.every(([x]) => x < 0)).toBe(true);
      for (const d of defs.filter((e) => e.drivers.some((n) => n.endsWith('Right')))) expect(d.line.every(([x]) => x > 0)).toBe(true);
    }
  });
});

describe('creases grow with the amount', () => {
  it('both the press and the shade rise at every step', () => {
    const steps = [0.05, 0.1, 0.2, 0.4, 0.7, 1].map((a) => run([left], { browDownLeft: a }));
    for (let k = 1; k < steps.length; k++) {
      expect(deepest(steps[k]!.moved)).toBeGreaterThan(deepest(steps[k - 1]!.moved));
      expect(Math.max(...steps[k]!.shade)).toBeGreaterThan(Math.max(...steps[k - 1]!.shade));
    }
  });
  it('is deepest on the line and gone by the edge of its width', () => {
    const { moved } = run([left], { browDownLeft: 1 });
    const at = (x: number, y: number) => {
      const i = Array.from({ length: COUNT }, (_, k) => k).find((k) => Math.abs(SHEET[k * 3]! - x) < 1e-3 && Math.abs(SHEET[k * 3 + 1]! - y) < 1e-3)!;
      return -moved[i * 3 + 2]!;
    };
    expect(at(-0.5, 0)).toBeCloseTo(0.1, 5);
    expect(at(-0.4, 0)).toBeLessThan(at(-0.5, 0));
    expect(at(-0.3, 0)).toBeCloseTo(0, 8);
  });
  it('the falloff is 1 on the line, 0 at the width and smooth between', () => {
    expect(falloff(0, 0.2)).toBe(1);
    expect(falloff(0.2, 0.2)).toBe(0);
    expect(falloff(0.1, 0.2)).toBeGreaterThan(falloff(0.15, 0.2));
  });
});

describe('creases never go past their depth', () => {
  it('amounts above 1 press in exactly as much as 1', () => {
    const one = run([left, shared], { browDownLeft: 1, mouthSmileLeft: 1 });
    const many = run([left, shared], { browDownLeft: 7, mouthSmileLeft: 30 });
    expect(Array.from(many.moved)).toEqual(Array.from(one.moved));
    expect(deepest(many.moved)).toBeLessThanOrEqual(0.1 + 1e-6);
  });
  it('negative amounts are nothing', () => {
    expect(run([left], { browDownLeft: -3 }).active).toBe(false);
  });
});

describe('two movements on one line', () => {
  it('take the stronger, not the sum', () => {
    const a = run([shared], { mouthSmileLeft: 0.3, cheekSquintLeft: 0.6 });
    const strong = run([shared], { cheekSquintLeft: 0.6 });
    expect(Array.from(a.moved)).toEqual(Array.from(strong.moved));
    const both = run([shared], { mouthSmileLeft: 0.5, cheekSquintLeft: 0.5 });
    const one = run([shared], { mouthSmileLeft: 0.5 });
    expect(deepest(both.moved)).toBeCloseTo(deepest(one.moved), 8);
    expect(deepest(both.moved)).toBeLessThan(0.1 * 0.51);
  });
  it('overlapping lines of different movements also take the deeper, not the sum', () => {
    const near: CreaseDef = { ...shared, drivers: ['noseSneerLeft'], line: upright(-0.05) };
    const both = run([shared, near], { mouthSmileLeft: 1, noseSneerLeft: 1 });
    expect(deepest(both.moved)).toBeLessThanOrEqual(0.1 + 1e-6);
  });
});

describe('the tables', () => {
  it('give every character head a table of folds with positive size', () => {
    for (const defs of Object.values(CREASES)) {
      expect(defs.length).toBeGreaterThanOrEqual(8);
      for (const d of defs) expect([d.width, d.depth, d.shade].every((v) => v > 0)).toBe(true);
    }
  });
  it('scaled multiplies depth and shade and keeps shade below 1', () => {
    const s = scaled([left], 2, 10);
    expect(s[0]!.depth).toBeCloseTo(0.2);
    expect(s[0]!.shade).toBeLessThan(1);
  });
});

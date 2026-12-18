import { describe, expect, it } from 'vitest';
import { addShapes, maskOf, piecesOf, sparse, surfaceNormals, weldOf, type Sculpt } from './sculpt';

const f = (...v: number[]) => Float32Array.from(v);
const u = (...v: number[]) => Uint32Array.from(v);

function headOf(rest: Float32Array, shapes: Sculpt['shapes'] = {}): Sculpt {
  return { count: rest.length / 3, rest, shapes, index: u(), weld: weldOf(rest), uv: null };
}

describe('weldOf', () => {
  it('points at the same place share the first one', () => {
    const w = weldOf(f(0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0));
    expect(Array.from(w)).toEqual([0, 1, 0, 1, 0]);
  });

  it('points a hair apart still weld, points further apart do not', () => {
    const w = weldOf(f(0, 0, 0, 0.00001, 0, 0, 0.01, 0, 0));
    expect(Array.from(w)).toEqual([0, 0, 2]);
  });

  it('a coarser precision welds points that a finer one keeps apart', () => {
    const rest = f(0, 0, 0, 0.04, 0, 0);
    expect(Array.from(weldOf(rest, 5000))).toEqual([0, 1]);
    expect(Array.from(weldOf(rest, 10))).toEqual([0, 0]);
  });
});

describe('piecesOf', () => {
  it('ranks the separate pieces biggest first', () => {
    // A small triangle (points 0-2) and a bigger quad (points 3-6) far away.
    const rest = f(0, 0, 0, 1, 0, 0, 0, 1, 0, 10, 0, 0, 11, 0, 0, 10, 1, 0, 11, 1, 0);
    const index = u(0, 1, 2, 3, 4, 5, 4, 6, 5);
    const piece = piecesOf(index, weldOf(rest));
    expect(Array.from(piece)).toEqual([1, 1, 1, 0, 0, 0, 0]);
  });

  it('joins pieces across a welded seam', () => {
    // Points 3-5 are a second triangle whose first point sits where point 1 is: one piece, not two.
    const rest = f(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 1, 1, 0, 50, 50, 50, 51, 50, 50, 50, 51, 50);
    const index = u(0, 1, 2, 3, 4, 5, 6, 7, 8);
    const weld = weldOf(rest);
    expect(weld[3]).toBe(1);
    const piece = piecesOf(index, weld);
    expect(Array.from(piece)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1]);
  });

  it('without the weld the same seam leaves two pieces', () => {
    const piece = piecesOf(u(0, 1, 2, 3, 4, 5), u(0, 1, 2, 3, 4, 5));
    expect(new Set(piece).size).toBe(2);
    expect(piece[0]).not.toBe(piece[3]);
  });
});

describe('sparse', () => {
  it('keeps only the points that really move, with their offsets', () => {
    const s = sparse(f(0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, -1, 2));
    expect(Array.from(s.at)).toEqual([1, 3]);
    expect(Array.from(s.by)).toEqual([0.5, 0, 0, 0, -1, 2]);
  });

  it('drops offsets at or below the least', () => {
    expect(sparse(f(1e-5, 0, 0)).at.length).toBe(0);
    expect(sparse(f(0.2, 0, 0), 0.5).at.length).toBe(0);
    expect(sparse(f(0.6, 0, 0), 0.5).at.length).toBe(1);
  });
});

describe('addShapes', () => {
  const rest = f(0, 0, 0, 1, 1, 1, 2, 2, 2);
  const shapes = {
    a: { at: u(0, 2), by: f(1, 0, 0, 0, 0, 3) },
    b: { at: u(2), by: f(0, 1, 0) },
  };
  const s = headOf(rest, shapes);

  it('with no amounts gives the resting points', () => {
    const out = new Float32Array(9).fill(9);
    addShapes(s, {}, out);
    expect(Array.from(out)).toEqual(Array.from(rest));
  });

  it('adds each movement times its amount', () => {
    const out = new Float32Array(9);
    addShapes(s, { a: 0.5, b: 2 }, out);
    expect(Array.from(out)).toEqual([0.5, 0, 0, 1, 1, 1, 2, 4, 3.5]);
  });

  it('ignores unknown names and zero amounts, and never touches the resting points', () => {
    const out = new Float32Array(9);
    addShapes(s, { nothing: 1, a: 0, b: 0 }, out);
    expect(Array.from(out)).toEqual(Array.from(rest));
    addShapes(s, { a: 1 }, out);
    expect(Array.from(rest)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
  });

  it('start afresh on every call', () => {
    const out = new Float32Array(9);
    addShapes(s, { a: 1 }, out);
    addShapes(s, { a: 1 }, out);
    expect(out[0]).toBe(1);
  });
});

describe('surfaceNormals', () => {
  // A flat square in the XY plane, counter-clockwise seen from +z, plus two extra points that belong to a prop.
  const rest = f(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0);
  const index = u(0, 1, 2, 0, 2, 3);

  it('a flat patch points to +z', () => {
    const out = new Float32Array(12);
    surfaceNormals(index, weldOf(rest), rest, out);
    for (let i = 0; i < 4; i++) {
      expect(out[i * 3]).toBeCloseTo(0);
      expect(out[i * 3 + 1]).toBeCloseTo(0);
      expect(out[i * 3 + 2]).toBeCloseTo(1);
    }
  });

  it('flipping the winding flips the direction', () => {
    const out = new Float32Array(12);
    surfaceNormals(u(0, 2, 1, 0, 3, 2), weldOf(rest), rest, out);
    expect(out[2]).toBeCloseTo(-1);
  });

  it('values after the skin points in a longer array are left alone', () => {
    const out = new Float32Array(18).fill(7);
    surfaceNormals(index, weldOf(rest), rest, out);
    expect(Array.from(out.slice(12))).toEqual([7, 7, 7, 7, 7, 7]);
    expect(out[2]).toBeCloseTo(1);
  });

  it('a welded copy of a point gets the same normal, so a seam shows no crease', () => {
    // Point 4 is a copy of point 0 and belongs to a second triangle that tilts the surface.
    const bent = f(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, -1, 1, 1, -1, 1);
    const weld = weldOf(bent);
    const out = new Float32Array(bent.length);
    surfaceNormals(u(0, 1, 2, 0, 2, 3, 4, 6, 5), weld, bent, out);
    expect(weld[4]).toBe(0);
    expect(Array.from(out.slice(12, 15))).toEqual(Array.from(out.slice(0, 3)));
    expect(Math.hypot(out[0]!, out[1]!, out[2]!)).toBeCloseTo(1);
    // The tilted triangle pulls the shared normal away from straight +z.
    expect(out[1]).not.toBeCloseTo(0);
  });
});

describe('maskOf', () => {
  const s = headOf(f(0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0), {
    one: { at: u(0, 1), by: f(2, 0, 0, 1, 0, 0) },
    two: { at: u(1, 2), by: f(0, 4, 0, 0, 2, 0) },
  });

  it('is 1 where a movement moves most, scaled down where it moves less, 0 elsewhere', () => {
    expect(Array.from(maskOf(s, ['one']))).toEqual([1, 0.5, 0, 0]);
  });

  it('takes the strongest of several movements per point', () => {
    expect(Array.from(maskOf(s, ['one', 'two']))).toEqual([1, 1, 0.5, 0]);
  });

  it('skips names the head does not have', () => {
    expect(Array.from(maskOf(s, ['nope']))).toEqual([0, 0, 0, 0]);
  });
});

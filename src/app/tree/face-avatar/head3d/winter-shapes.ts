/**
 * @file winter-shapes.ts
 * @description Prop shapes drawn by hand: a tall festive headdress, a plaited braid and a ring (fur trim, scarf).
 * Plain arrays in a unit-sized space; props.ts scales, turns and colours them.
 */
import { smoothstep } from '../signal';
import type { Vec3 } from './sculpt';

/** `mix` picks the colour of each point: 0 the prop's own, 1 its `inner`. */
export interface RawShape { points: number[]; index: number[]; mix: number[] }

const TURN = Math.PI * 2;

const addTo = (list: number[], more: number[]) => { for (const v of more) list.push(v); };

/** Joins a grid of `rows` x `cols` points, the first of which is point `from`. */
function gridIndex(from: number, rows: number, cols: number): number[] {
  const index: number[] = [];
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const a = from + r * cols + c, b = a + 1, d = a + cols, e = d + 1;
    index.push(a, d, b, b, d, e);
  }
  return index;
}

/** A tube round the line `at(t)`, t from 0 to 1. `radius` may change along it. */
function tube(out: RawShape, at: (t: number) => Vec3, radius: (t: number) => number, steps: number, sides: number): void {
  const from = out.points.length / 3;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, p = at(t), r = radius(t);
    const a = at(Math.max(0, t - 0.002)), b = at(Math.min(1, t + 0.002));
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
    const d: Vec3 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
    // The line always runs mostly downward, so the z axis is never along it.
    const k = Math.hypot(d[1], d[0]) || 1;
    const u: Vec3 = [-d[1] / k, d[0] / k, 0];
    const v: Vec3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    for (let j = 0; j <= sides; j++) {
      const w = (j / sides) * TURN, c = Math.cos(w) * r, s = Math.sin(w) * r;
      out.points.push(p[0] + u[0] * c + v[0] * s, p[1] + u[1] * c + v[1] * s, p[2] + u[2] * c + v[2] * s);
      out.mix.push(0);
    }
  }
  addTo(out.index, gridIndex(from, steps + 1, sides + 1).reverse());
}

/** Three strands crossing over each other, closed at both ends, hanging from (0, 0, 0) to (0, -1, 0) and thinner toward the end. */
export function braidShape(crossings = 4): RawShape {
  const out: RawShape = { points: [], index: [], mix: [] };
  for (let strand = 0; strand < 3; strand++) {
    const shift = (strand / 3) * TURN;
    const thin = (t: number) => 1 - 0.45 * t;
    tube(out, (t) => {
      const w = t * crossings * TURN + shift;
      return [0.085 * Math.sin(w) * thin(t), -t, 0.05 * Math.sin(2 * w) * thin(t)];
    }, (t) => 0.078 * thin(t) * Math.sqrt(Math.min(1, 16 * t, 12 * (1 - t))), 120, 10);
  }
  return out;
}

/** A ring of radius 1 lying flat round the y axis. `thick` is the radius of its body. */
export function ringShape(thick = 0.2): RawShape {
  const points: number[] = [], mix: number[] = [];
  const around = 64, sides = 16;
  for (let i = 0; i <= around; i++) for (let j = 0; j <= sides; j++) {
    const a = (i / around) * TURN, b = (j / sides) * TURN, r = 1 + thick * Math.cos(b);
    points.push(Math.sin(a) * r, thick * Math.sin(b), Math.cos(a) * r);
    // Stripes across the ring, seen only when the prop has an `inner` colour.
    mix.push(Math.floor((i / around) * 16) % 2);
  }
  return { points, mix, index: gridIndex(0, around + 1, sides + 1) };
}

const CREST_HALF_ANGLE = 1.45;
const CREST_THICK = 0.035;

/** How far the headdress reaches out at angle `a` from its middle: highest and softly pointed in the middle. */
const crestReach = (a: number) => 1.18 + 0.5 * Math.cos(a * 0.95) + 0.12 * Math.exp(-((a / 0.22) ** 2));

/** 1 inside a drawn edge, 0 outside, with a soft step so that the points of the plate do not show as teeth. */
const soft = (inside: number) => smoothstep(-0.018, 0.018, inside);

/** The embroidery, 1 where it is light: two borders, a row of dots and a snowflake of six rays. `a` angle, `v` height. */
export function crestPattern(a: number, v: number): number {
  const borders = Math.max(soft(v - 0.86), soft(0.14 - v));
  const step = 0.29, x = a * 1.35, y = (v - 0.55) * 0.75;
  const k = Math.round(a / step);
  // The middle belongs to the snowflake.
  const dot = k === 0 ? 0 : soft(0.055 - Math.hypot((a - k * step) * 1.25, (v - 0.5) * 0.5));
  const r = Math.hypot(x, y), ray = Math.abs(Math.sin(3 * Math.atan2(x, y))) * r;
  const flake = Math.max(soft(0.055 - r), soft(0.024 - ray) * soft(0.2 - r));
  return Math.max(borders, dot, flake);
}

/** A headdress plate standing round the forehead: an arch from ear to ear, leaning back toward its ends. */
export function crestShape(): RawShape {
  const out: RawShape = { points: [], index: [], mix: [] };
  for (const face of [1, -1]) {
    const cols = 141, rows = 49;
    const from = out.points.length / 3;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const v = r / (rows - 1), u = (c / (cols - 1)) * 2 - 1, a = u * CREST_HALF_ANGLE;
      const reach = 1 + (crestReach(a) - 1) * v;
      // Round edges: both faces meet all the way round, so the plate is closed.
      const edge = Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 12) * Math.max(0, 1 - u ** 40));
      out.points.push(Math.sin(a) * reach, Math.cos(a) * reach, -0.45 * (1 - Math.cos(a)) + face * CREST_THICK * edge);
      out.mix.push(face > 0 ? crestPattern(a, v) : 0);
    }
    const index = gridIndex(from, rows, cols);
    addTo(out.index, face > 0 ? index.reverse() : index);
  }
  return out;
}

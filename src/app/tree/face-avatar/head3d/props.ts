/**
 * @file props.ts
 * @description Ears, horns, noses and hats: simple shapes that ride on a spot of the skin and move with it.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import { blend, rgb, type Prop } from './character-kit';
import { surfaceNormals, weldOf, type Vec3 } from './sculpt';
import type { Three } from './three-loader';
import { braidShape, crestShape, ringShape, type RawShape } from './winter-shapes';

/** A spot on the skin as a weighted average of nearby points, so one stray point cannot make a prop tremble. */
export interface Rider { at: Uint32Array; weight: Float32Array }

export function riderAt(rest: Float32Array, spot: Vec3, reach = 0.12): Rider {
  const near: { i: number; d: number }[] = [];
  for (let i = 0; i < rest.length / 3; i++) {
    near.push({ i, d: Math.hypot(rest[i * 3]! - spot[0], rest[i * 3 + 1]! - spot[1], rest[i * 3 + 2]! - spot[2]) });
  }
  near.sort((a, b) => a.d - b.d);
  const closest = near[0]?.d ?? 0;
  const used = near.slice(0, 14).filter((n) => n.d <= closest + reach);
  const raw = used.map((n) => Math.exp(-(((n.d - closest) / (reach * 0.6)) ** 2)));
  const sum = raw.reduce((a, b) => a + b, 0);
  return { at: Uint32Array.from(used.map((n) => n.i)), weight: Float32Array.from(raw.map((w) => w / sum)) };
}

export function ridePoint(r: Rider, points: Float32Array): Vec3 {
  const out: Vec3 = [0, 0, 0];
  r.at.forEach((i, j) => { for (let a = 0; a < 3; a++) out[a]! += points[i * 3 + a]! * r.weight[j]!; });
  return out;
}

export interface PropMesh { points: Float32Array; normals: Float32Array; index: Uint32Array; colours: Float32Array; fur: Float32Array; gloss: number; spot: Vec3; ride: number }

const DRAWN: Partial<Record<Prop['kind'], () => RawShape>> = { ring: ringShape, crest: crestShape, braid: braidShape };

function drawnShape(THREE: Three, raw: RawShape): Three {
  const g = new THREE.BufferGeometry();
  const points = Float32Array.from(raw.points), normals = new Float32Array(points.length);
  // Points at the same place share one direction, so no seam shows where a ring closes.
  surfaceNormals(Uint32Array.from(raw.index), weldOf(points), points, normals);
  g.setAttribute('position', new THREE.BufferAttribute(points, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setIndex(raw.index);
  return g;
}

function shapeOf(THREE: Three, p: Prop, raw: RawShape | undefined): Three {
  if (raw) return drawnShape(THREE, raw);
  if (p.kind === 'ball') return new THREE.SphereGeometry(1, 28, 20);
  if (p.kind === 'dome') return new THREE.SphereGeometry(1, 40, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  if (p.kind === 'hat') return new THREE.ConeGeometry(1, 1, 40, 12, true);
  // A horn is a cone that curls backward as it rises.
  const g = new THREE.ConeGeometry(1, 1, 24, 14);
  if (p.kind === 'horn') {
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) { const t = pos.getY(i) + 0.5; pos.setZ(i, pos.getZ(i) - 4.2 * t * t); pos.setX(i, pos.getX(i) + 0.9 * t * t); }
    g.computeVertexNormals();
  }
  return g;
}

/** Whether a point of a library shape belongs to the prop's `inner` patch. */
function isInnerAt(p: Prop, x: number, y: number, z: number): boolean {
  if (p.kind === 'hat') return y < -0.36;
  const r = Math.hypot(x, p.kind === 'ball' ? y : y + 0.25);
  return z > 0.05 && r < (p.kind === 'ball' ? 0.62 : 0.5) && p.inner !== undefined;
}

/** Colour and fur of every point, from where it lies on the unscaled shape. */
function colourProp(p: Prop, local: Three, raw: RawShape | undefined): { colours: Float32Array; fur: Float32Array } {
  const n = local.count;
  const colours = new Float32Array(n * 3), fur = new Float32Array(n);
  const outer = rgb(p.colour), inner = rgb(p.inner ?? p.colour);
  for (let i = 0; i < n; i++) {
    const y = local.getY(i);
    const isInner = !raw && isInnerAt(p, local.getX(i), y, local.getZ(i));
    let colour = isInner ? inner : outer;
    if (raw) colour = blend(outer, inner, raw.mix[i]!);
    else if (p.kind === 'ball' && p.tip !== undefined && y > 0.62) colour = rgb(p.tip);
    colours.set(colour, i * 3);
    fur[i] = (p.fur ?? 0) * (isInner ? 0.3 : 1);
  }
  return { colours, fur };
}

/** One prop (two when it sits on both sides) as plain arrays around its spot. */
export function buildProp(THREE: Three, p: Prop): PropMesh[] {
  return (p.both ? [1, -1] : [1]).map((side) => {
    const raw = DRAWN[p.kind]?.();
    const g = shapeOf(THREE, p, raw);
    const turn = p.turn ?? [0, 0, 0];
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.shift[0] * side, p.shift[1], p.shift[2]),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(turn[0], turn[1] * side, turn[2] * side)),
      new THREE.Vector3(p.size[0] * (p.kind === 'horn' ? side : 1), p.size[1], p.size[2]),
    );
    const local = g.attributes.position.clone();
    g.applyMatrix4(m);
    const { colours, fur } = colourProp(p, local, raw);
    const index = Uint32Array.from(g.index.array as ArrayLike<number>);
    // A mirrored horn is turned inside out, so its triangles are wound the other way.
    if (p.kind === 'horn' && side < 0) for (let t = 0; t < index.length; t += 3) { const k = index[t]!; index[t] = index[t + 1]!; index[t + 1] = k; }
    return {
      points: Float32Array.from(g.attributes.position.array as ArrayLike<number>), normals: Float32Array.from(g.attributes.normal.array as ArrayLike<number>),
      index, colours, fur, gloss: p.gloss ?? 0, spot: [p.at[0] * side, p.at[1], p.at[2]] as Vec3, ride: p.ride ?? 1,
    };
  });
}

/**
 * @file brows.ts
 * @description Two brow ribbons that follow the skin, so a raised or lowered brow is readable under fur and scales.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { Character } from './character-kit';
import type { Vec3 } from './sculpt';
import { ridePoint, riderAt, type Rider } from './props';
import type { Three } from './three-loader';

interface Brow { riders: Rider[]; near: number[]; mesh: Three; points: Float32Array; side: 'left' | 'right' }
interface Eye { centre: Vec3; radius: number; side: 'left' | 'right' }

/** One brow's own movements, 0..1. */
export interface BrowAct { down: number; inner: number; outer: number }
export const NO_ACT: BrowAct = { down: 0, inner: 0, outer: 0 };

/**
 * How far each of the five points of a brow goes, nose end first, at a full movement. The skin under a stylised head's
 * brow moves too little to be read at the size of a call tile, so the ribbon goes further by itself: a frown drops the
 * inner end, worry lifts it, surprise lifts the rest.
 */
const DOWN = [-0.15, -0.115, -0.07, -0.025, 0];
const INNER = [0.08, 0.05, 0.02, 0, 0];
const OUTER = [0.02, 0.04, 0.06, 0.07, 0.05];
/** A frown also draws the brows together. */
const TOGETHER = [0.05, 0.035, 0.02, 0.01, 0];

/** Height and sideways shift (toward the nose) of brow point `j`. `reach` is the character's own strength. */
export function browShift(act: BrowAct, j: number, reach: number): { up: number; inward: number } {
  return { up: reach * (act.down * DOWN[j]! + act.inner * INNER[j]! + act.outer * OUTER[j]!), inward: reach * act.down * TOGETHER[j]! };
}

/** A brow may come down over the top of the eye, as a frown does, but no lower than this share of the eyeball above its middle. */
const LOWEST_ON_EYE = 0.55;
/** The lowest a shifted brow point may be drawn. A point that rests lower already stays where it is. */
export function lowestFor(eye: Eye | undefined, x: number, restY: number): number {
  const across = eye ? (x - eye.centre[0]) / (eye.radius * 1.1) : 1;
  // Round like the eye, so that the limit has no step where the eye ends and both brows frown alike.
  return eye && across * across < 1 ? Math.min(restY, eye.centre[1] + eye.radius * ((1 + LOWEST_ON_EYE) * Math.sqrt(1 - across * across) - 1)) : -Infinity;
}

/** How far forward a brow of half thickness `thick` must lie at (x, y) to pass in front of the eyeball and its lid. */
export function inFrontOf(eye: Eye | undefined, x: number, y: number, thick: number): number {
  if (!eye) return -Infinity;
  const r = eye.radius * 1.1, off = Math.hypot(x - eye.centre[0], y - eye.centre[1]);
  return off >= r ? -Infinity : eye.centre[2] + Math.sqrt(r * r - off * off) + thick;
}

/** The skin one brow slides over: points of the resting head around it, on its own side and a little across the middle. */
const SLIDES_OVER = (x: number, y: number, z: number, side: number) => x * side > -0.15 && x * side < 0.75 && y > 0.1 && y < 1.1 && z > 0;
const SLIDE_WIDTH = 0.06;

/** Depth of the skin at (x, y): an average of the points around it, the nearer the heavier, so it changes without steps. */
export function depthAt(skin: Float32Array, near: ArrayLike<number>, x: number, y: number): number {
  let sum = 0, weights = 0;
  for (let j = 0; j < near.length; j++) {
    const i = near[j]! * 3, dx = skin[i]! - x, dy = skin[i + 1]! - y;
    const w = Math.exp(-(dx * dx + dy * dy) / (2 * SLIDE_WIDTH * SLIDE_WIDTH)) + 1e-12;
    sum += w * skin[i + 2]!; weights += w;
  }
  return weights ? sum / weights : 0;
}

const BROW_X = [0.17, 0.27, 0.37, 0.47, 0.57];
const BROW_Y = [0.56, 0.6, 0.6, 0.56, 0.48];
const BROW_ROUND = 8;

export class Brows {
  readonly group: Three;
  private readonly brows: Brow[] = [];
  private readonly owned: Three[] = [];

  constructor(THREE: Three, rest: Float32Array, private readonly look: NonNullable<Character['brows']>) {
    this.group = new THREE.Group();
    const material = this.own(new THREE.MeshStandardMaterial({ color: look.colour, roughness: 0.9, side: THREE.DoubleSide }));
    const rings = BROW_X.length;
    const index: number[] = [];
    for (let r = 0; r < rings - 1; r++) for (let k = 0; k < BROW_ROUND; k++) {
      const a = r * BROW_ROUND + k, b = r * BROW_ROUND + ((k + 1) % BROW_ROUND);
      index.push(a, b, a + BROW_ROUND, b, b + BROW_ROUND, a + BROW_ROUND);
    }
    for (const side of [-1, 1]) {
      const g = this.own(new THREE.BufferGeometry());
      const points = new Float32Array(rings * BROW_ROUND * 3);
      const near: number[] = [];
      for (let i = 0; i < rest.length / 3; i++) if (SLIDES_OVER(rest[i * 3]!, rest[i * 3 + 1]!, rest[i * 3 + 2]!, side)) near.push(i);
      g.setAttribute('position', new THREE.BufferAttribute(points, 3));
      g.setIndex(index);
      const mesh = new THREE.Mesh(g, material);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.brows.push({ riders: BROW_X.map((x, j) => riderAt(rest, [x * side, BROW_Y[j]! - (look.drop ?? 0), 0.5], 0.08)), near, mesh, points, side: side < 0 ? 'left' : 'right' });
    }
  }

  /** Lay both brows on the skin as it is now, moved further by what each is doing. */
  place(skin: Float32Array, eyes: Eye[] = [], act: Record<'left' | 'right', BrowAct> = { left: NO_ACT, right: NO_ACT }): void {
    const { thick, lift, reach = 1 } = this.look;
    for (const b of this.brows) {
      const line: Vec3[] = b.riders.map((r) => ridePoint(r, skin));
      const eye = eyes.find((e) => e.side === b.side);
      const a = act[b.side];
      if (a.down > 0 || a.inner > 0 || a.outer > 0) {
        line.forEach((p, j) => {
          const { up, inward } = browShift(a, j, reach);
          const was = reach ? depthAt(skin, b.near, p[0], p[1]) : 0;
          p[0] -= Math.sign(p[0]) * Math.min(inward, Math.abs(p[0]));
          p[1] = Math.max(p[1] + up, lowestFor(eye, p[0], p[1]));
          p[2] = Math.max(p[2] + (reach ? depthAt(skin, b.near, p[0], p[1]) - was : 0), inFrontOf(eye, p[0], p[1], thick) - lift);
        });
      }
      line.forEach((p, j) => {
        const before = line[Math.max(0, j - 1)]!, after = line[Math.min(line.length - 1, j + 1)]!;
        const dx = after[0] - before[0], dy = after[1] - before[1], l = Math.hypot(dx, dy) || 1;
        const size = thick * [0.95, 1.15, 1.05, 0.8, 0.3][j]!;
        for (let k = 0; k < BROW_ROUND; k++) {
          const t = (k / BROW_ROUND) * Math.PI * 2, u = Math.cos(t) * size, v = Math.sin(t) * size * 0.8;
          b.points.set([p[0] - (dy / l) * u, p[1] + (dx / l) * u, p[2] + lift + v], (j * BROW_ROUND + k) * 3);
        }
      });
      b.mesh.geometry.attributes.position.needsUpdate = true;
      b.mesh.geometry.computeVertexNormals();
    }
  }

  private own<T>(thing: T): T { this.owned.push(thing); return thing; }

  dispose(): void { for (const thing of this.owned) thing.dispose(); }
}

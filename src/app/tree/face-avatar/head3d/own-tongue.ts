/**
 * @file own-tongue.ts
 * @description A tongue of our own, for a head whose file has no tongue that moves. It follows the lower lip, so the jaw
 * carries it. Its shape is in tongue.ts.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { Bend } from './bends';
import { ridePoint, riderAt, type Rider } from './props';
import type { Sculpt, Vec3 } from './sculpt';
import type { Three } from './three-loader';
import { liftClear, tongueColours, tongueIndex, tonguePoints } from './tongue';

/** The middle of the lower lip on the resting human head. */
const LOWER_LIP: Vec3 = [0, -0.47, 0.64];
/** What the tongue must lie over: points of the lower jaw (those the jaw moves most) near the middle, in front of the throat. */
const JAW_PART = 0.3;
const JAW_SIDE = 0.3;

export class OwnTongue {
  readonly mesh: Three;
  private readonly geometry: Three;
  private readonly material: Three;
  private readonly rider: Rider;
  private readonly rest: Vec3;
  private readonly jaw: Uint32Array;
  private readonly obstacle: Float32Array;

  constructor(THREE: Three, s: Sculpt, jawShape: string) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tongueColours().length), 3));
    g.setAttribute('color', new THREE.BufferAttribute(tongueColours(), 3));
    g.setIndex(tongueIndex());
    this.geometry = g;
    this.material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.35 });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.rider = riderAt(s.rest, LOWER_LIP);
    this.rest = ridePoint(this.rider, s.rest);
    const jaw = s.shapes[jawShape]!;
    const sizes = Array.from(jaw.at, (_, j) => Math.hypot(jaw.by[j * 3]!, jaw.by[j * 3 + 1]!, jaw.by[j * 3 + 2]!));
    const top = Math.max(...sizes);
    const near = jaw.at.filter((i, j) => sizes[j]! >= JAW_PART * top && Math.abs(s.rest[i * 3]!) < JAW_SIDE && s.rest[i * 3 + 1]! < -0.4);
    this.jaw = Uint32Array.from(near);
    this.obstacle = new Float32Array(near.length * 3);
  }

  /** Lay the tongue where the lower lip now is (the jaw carries it), then bend it into the character like the skin. */
  place(amount: number, jawOpen: number, moved: Float32Array, points: Float32Array, bend: Bend): void {
    const rest = tonguePoints(amount, jawOpen);
    this.mesh.visible = rest !== null;
    if (!rest) return;
    const now = ridePoint(this.rider, moved);
    const by = [now[0] - this.rest[0], now[1] - this.rest[1], now[2] - this.rest[2]];
    const position = this.geometry.attributes.position;
    const q: Vec3 = [0, 0, 0];
    for (let i = 0; i < rest.length; i += 3) {
      q[0] = rest[i]! + by[0]!; q[1] = rest[i + 1]! + by[1]!; q[2] = rest[i + 2]! + by[2]!;
      bend(q);
      rest.set(q, i);
    }
    // The bends moved the lip and the tongue alike but not exactly: lay the tongue over the lip as it is drawn.
    this.jaw.forEach((i, j) => this.obstacle.set(points.subarray(i * 3, i * 3 + 3), j * 3));
    liftClear(rest, this.obstacle);
    position.array.set(rest);
    position.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  dispose(): void { this.geometry.dispose(); this.material.dispose(); }
}

/**
 * @file character-model.ts
 * @description One character, ready to draw. Every frame: add the movements up on the sculpted face, bend the moved face
 * into the character, find the surface again, then place eyeballs, brows, teeth and props on it.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { AvatarFrame } from '../expression';
import { clamp } from '../signal';
import type { Blend } from '../movements';
import { shapeAmounts, strengthen } from './amounts';
import { all, type Bend } from './bends';
import { Brows, type BrowAct } from './brows';
import type { Character } from './character-kit';
import { CHARACTERS, type CharacterId } from './characters';
import { Folds } from './folds';
import { eyeTexture, furMaterial, skinMaterial } from './materials';
import { TONGUE } from '../movements';
import { gazeOf, mirrorMap, type MirrorMap } from './mirror-map';
import { OwnTongue } from './own-tongue';
import { buildProp, ridePoint, riderAt, type PropMesh, type Rider } from './props';
import type { Head } from './read-head';
import { addShapes, surfaceNormals, type Vec3 } from './sculpt';
import { TEETH, paintSkin } from './skin-paint';
import { withJawFloor } from './tongue';
import type { Three } from './three-loader';

const FUR_LAYERS = 18;
const FUR_LAYERS_LIGHT = 9;
const MAX_TURN = 0.5;
const MAX_NOD = 0.38;

interface Ball { mesh: Three; centre: Vec3; radius: number; side: 'left' | 'right' }
interface Riding { mesh: PropMesh; rider: Rider; home: Vec3 | null; from: number }

/** Only the teeth in front are kept: both rows curl back along the cheeks and look like fangs from the side. */
const TEETH_FROM_Z = 0.36;

/** The triangles with fur on at least one corner. */
export function furred(index: ArrayLike<number>, fur: Float32Array): number[] {
  const out: number[] = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t]!, b = index[t + 1]!, c = index[t + 2]!;
    if (fur[a]! > 0 || fur[b]! > 0 || fur[c]! > 0) out.push(a, b, c);
  }
  return out;
}

export class CharacterModel {
  readonly group: Three;
  /** Skin first, then the props, as drawn. For tests and for the props that ride on it. */
  readonly points: Float32Array;
  readonly skinCount: number;
  readonly eyes: Ball[] = [];
  private readonly normals: Float32Array;
  private readonly moved: Float32Array;
  private readonly neck: Three;
  private readonly bend: Bend;
  private readonly map: MirrorMap;
  private readonly c: Character;
  private readonly lidded: { i: number; eye: number }[] = [];
  private readonly brows: Brows | null = null;
  private readonly props: Riding[] = [];
  private geometry: Three;
  private colour: Float32Array = new Float32Array(0);
  private readonly tongue: OwnTongue | null = null;
  private readonly folds: Folds;
  private fur: Three = null;
  private grown: Float32Array | null = null;
  private readonly owned: Three[] = [];

  constructor(private readonly THREE: Three, private readonly head: Head, id: CharacterId, light = false) {
    const c: Character = CHARACTERS[id];
    this.c = c;
    this.group = new THREE.Group();
    this.neck = new THREE.Vector3(0, -0.55 / c.frame.scale, -0.3 / c.frame.scale);
    this.bend = all(c.bends);
    this.map = mirrorMap(head.sculpt);
    const s = head.sculpt;
    const props = c.props.flatMap((p) => buildProp(THREE, p));
    this.skinCount = s.count;
    const total = props.reduce((n, p) => n + p.points.length / 3, s.count);
    this.points = new Float32Array(total * 3);
    this.normals = new Float32Array(total * 3);
    this.moved = new Float32Array(s.count * 3);
    this.geometry = this.buildSkin(props, total);
    this.buildEyes();
    if (c.brows) {
      this.brows = this.own(new Brows(THREE, head.sculpt.rest, c.brows));
      this.group.add(this.brows.group);
    }
    this.folds = new Folds(head.sculpt, c, this.colour, this.geometry.attributes.color);
    this.buildTeeth();
    if (!this.map[TONGUE]) {
      this.tongue = this.own(new OwnTongue(THREE, head.sculpt, this.map.jawOpen!));
      this.group.add(this.tongue.mesh);
    }
    this.buildExtras();
    this.setLight(light);
    this.update({ amounts: {}, turn: [0, 0, 0, 1] });
  }

  private own<T>(thing: T): T { this.owned.push(thing); return thing; }

  private buildSkin(props: PropMesh[], total: number): Three {
    const { THREE, c } = this;
    const s = this.head.sculpt;
    const g = this.own(new THREE.BufferGeometry());
    const put = (name: string, array: Float32Array, size: number) => g.setAttribute(name, new THREE.BufferAttribute(array, size));
    put('position', this.points, 3);
    put('normal', this.normals, 3);
    const skinPaint = paintSkin(this.head, this.map, c);
    const { index } = skinPaint;
    this.grown = skinPaint.grown;
    const colour = new Float32Array(total * 3), fur = new Float32Array(total), plain = new Float32Array(total), rest = new Float32Array(total * 3);
    colour.set(skinPaint.colour); fur.set(skinPaint.fur); plain.set(skinPaint.plain); rest.set(s.rest);
    let from = s.count;
    for (const mesh of props) {
      for (const i of mesh.index) index.push(i + from);
      colour.set(mesh.colours, from * 3);
      fur.set(mesh.fur, from);
      plain.fill(1, from, from + mesh.fur.length);
      rest.set(mesh.points, from * 3);
      this.normals.set(mesh.normals, from * 3);
      const rider = riderAt(s.rest, mesh.spot);
      this.props.push({ mesh, rider, home: null, from });
      from += mesh.points.length / 3;
    }
    this.colour = colour;
    put('color', colour, 3); put('aFur', fur, 1); put('aPlain', plain, 1); put('aRest', rest, 3);
    g.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
    let material: Three;
    if (!c.picture) {
      material = this.own(skinMaterial(THREE, c));
    } else {
      if (s.uv) put('uv', s.uv, 2);
      material = this.own(new THREE.MeshPhysicalMaterial({
        map: this.head.material.map, vertexColors: true, roughness: c.rough, clearcoat: c.coat, clearcoatRoughness: 0.4, side: THREE.DoubleSide,
      }));
    }
    const skin = new THREE.Mesh(g, material);
    skin.frustumCulled = false;
    this.group.add(skin);
    if (fur.some((v) => v > 0)) {
      const shells = this.own(new THREE.InstancedBufferGeometry());
      for (const name of ['position', 'normal', 'color', 'aFur', 'aRest']) shells.setAttribute(name, g.attributes[name]);
      // Only what carries fur is drawn again in every layer.
      shells.setIndex(furred(index, fur));
      shells.setAttribute('aLayer', new THREE.InstancedBufferAttribute(new Float32Array(FUR_LAYERS), 1));
      this.fur = new THREE.Mesh(shells, this.own(furMaterial(THREE, c.rough)));
      this.fur.frustumCulled = false;
      this.group.add(this.fur);
    }
    return g;
  }

  /** Fewer fur layers on a slow phone. */
  setLight(light: boolean): void {
    if (!this.fur) return;
    const n = light ? FUR_LAYERS_LIGHT : FUR_LAYERS;
    const layers = this.fur.geometry.attributes.aLayer;
    for (let i = 0; i < n; i++) layers.setX(i, (i + 1) / n);
    layers.needsUpdate = true;
    this.fur.geometry.instanceCount = n;
  }

  private buildEyes(): void {
    const { THREE, c } = this;
    if (!c.eye) return;
    const texture = this.own(eyeTexture(THREE, c.eye));
    const material = this.own(new THREE.MeshPhysicalMaterial({ map: texture, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.04 }));
    const ball = this.own(new THREE.SphereGeometry(1, 40, 28));
    ball.rotateY(-Math.PI / 2);
    this.head.eyes.forEach((e, k) => {
      const centre: Vec3 = [...e.centre], edge: Vec3 = [e.centre[0] + 0.1, e.centre[1], e.centre[2]];
      this.bend(centre); this.bend(edge);
      const radius = e.radius * 1.06 * (Math.hypot(edge[0] - centre[0], edge[1] - centre[1], edge[2] - centre[2]) / 0.1);
      const mesh = new THREE.Mesh(ball, material);
      mesh.position.set(...centre); mesh.scale.setScalar(radius);
      this.group.add(mesh);
      this.eyes.push({ mesh, centre, radius, side: k === 0 ? 'left' : 'right' });
      for (let i = 0; i < this.skinCount; i++) {
        const r = this.head.sculpt.rest;
        if (r[i * 3 + 2]! > e.centre[2] && Math.hypot(r[i * 3]! - e.centre[0], r[i * 3 + 1]! - e.centre[1], r[i * 3 + 2]! - e.centre[2]) < e.radius * 1.7) this.lidded.push({ i, eye: k });
      }
    });
  }

  /** Lids rest on the eyeball: a point that would sink into it is laid just outside, keeping inner and outer lid apart. */
  private liftLids(): void {
    for (const { i, eye } of this.lidded) {
      const { centre, radius } = this.eyes[eye]!;
      const o = i * 3;
      const d: Vec3 = [this.points[o]! - centre[0], this.points[o + 1]! - centre[1], this.points[o + 2]! - centre[2]];
      const r = Math.hypot(...d), near = 1.16 * radius;
      if (r >= near || r === 0 || d[2] < 0) continue;
      const out = radius * (1.045 + 0.115 * (r / near) ** 3) / r;
      for (let a = 0; a < 3; a++) this.points[o + a] = centre[a]! + d[a]! * out;
    }
  }

  private buildTeeth(): void {
    const { THREE, c } = this;
    const t = this.head.teeth;
    if (!t) return;
    const rest = Float32Array.from(t.points);
    if (c.teeth) for (let i = 1; i < rest.length; i += 3) rest[i] = -0.28 + (rest[i]! + 0.28) * c.teeth.tall;
    const geometry = this.own(new THREE.BufferGeometry());
    const points = new Float32Array(rest.length), normals = new Float32Array(rest.length);
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    const front: number[] = [];
    for (let i = 0; i < t.index.length; i += 3) {
      const tri = [t.index[i]!, t.index[i + 1]!, t.index[i + 2]!];
      if (tri.every((p) => t.points[p * 3 + 2]! > TEETH_FROM_Z)) front.push(...tri);
    }
    geometry.setIndex(front);
    const mesh = new THREE.Mesh(geometry, this.own(new THREE.MeshPhysicalMaterial({ color: c.teeth?.colour ?? TEETH, roughness: 0.3, clearcoat: 0.5 })));
    mesh.frustumCulled = false;
    this.group.add(mesh);
    const q: Vec3 = [0, 0, 0];
    for (let i = 0; i < rest.length; i += 3) {
      q[0] = rest[i]!; q[1] = rest[i + 1]!; q[2] = rest[i + 2]!;
      this.bend(q);
      points.set(q, i);
    }
    geometry.computeVertexNormals();
  }

  private browAct(amounts: Blend, side: 'Left' | 'Right'): BrowAct {
    const of = (name: string) => strengthen(amounts[name] ?? 0, this.c.gain[name] ?? 1);
    return { down: of(`browDown${side}`), inner: of('browInnerUp'), outer: of(`browOuterUp${side}`) };
  }

  private buildExtras(): void {
    const { THREE } = this;
    for (const e of this.head.extras) {
      const g = this.own(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(e.points, 3));
      if (e.uv) g.setAttribute('uv', new THREE.BufferAttribute(e.uv, 2));
      g.setIndex(new THREE.BufferAttribute(e.index, 1));
      g.computeVertexNormals();
      this.group.add(new THREE.Mesh(g, this.own(new THREE.MeshStandardMaterial({ map: e.material.map, roughness: 0.7, side: THREE.DoubleSide }))));
    }
  }

  update(frame: AvatarFrame): void {
    const s = this.head.sculpt;
    // A tongue that is out needs the mouth a little open, whichever head draws it.
    const amounts = withJawFloor(frame.amounts);
    addShapes(s, shapeAmounts(amounts, this.map, this.c), this.moved);
    this.folds.press(frame.amounts, this.moved);
    const q: Vec3 = [0, 0, 0];
    for (let i = 0; i < s.count * 3; i += 3) {
      q[0] = this.moved[i]!; q[1] = this.moved[i + 1]!; q[2] = this.moved[i + 2]!;
      this.bend(q);
      this.points[i] = q[0]; this.points[i + 1] = q[1]; this.points[i + 2] = q[2];
    }
    const { grown } = this;
    if (grown) for (let i = 0; i < grown.length; i++) this.points[i]! += grown[i]!;
    if (this.eyes.length) this.liftLids();
    surfaceNormals(s.index, s.weld, this.points, this.normals);
    for (const p of this.props) {
      const now = ridePoint(p.rider, this.points);
      const home = p.home ??= now;
      for (let i = 0; i < p.mesh.points.length; i += 3) for (let a = 0; a < 3; a++) {
        this.points[(p.from * 3) + i + a] = p.mesh.points[i + a]! + home[a]! + (now[a]! - home[a]!) * p.mesh.ride;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
    this.tongue?.place(frame.amounts[TONGUE] ?? 0, amounts.jawOpen ?? 0, this.moved, this.points, this.bend);
    this.brows?.place(this.points, this.eyes, { left: this.browAct(amounts, 'Left'), right: this.browAct(amounts, 'Right') });
    for (const e of this.eyes) {
      const g = gazeOf(amounts, e.side);
      e.mesh.rotation.set(clamp(g.nod, -1, 1) * MAX_NOD, clamp(g.turn, -1, 1) * MAX_TURN, 0, 'YXZ');
    }
    // The head turns on its neck, below and behind the middle of the face.
    this.group.quaternion.set(...frame.turn);
    this.group.position.copy(this.neck).applyQuaternion(this.group.quaternion).negate().add(this.neck);
  }

  dispose(): void { for (const thing of this.owned) thing.dispose(); }
}

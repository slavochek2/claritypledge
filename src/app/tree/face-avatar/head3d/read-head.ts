/**
 * @file read-head.ts
 * @description Turns a loaded glTF head into plain arrays in one shared space: X right on screen, Y up, Z to the viewer.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import { keepSidesApart } from './mirror-map';
import { sparse, weldOf, type Sculpt, type Shape, type Vec3 } from './sculpt';
import type { Three } from './three-loader';

export interface Eyeball { centre: Vec3; radius: number }
export interface HeadPart { points: Float32Array; index: Uint32Array; uv: Float32Array | null; material: Three }
export interface Head {
  sculpt: Sculpt;
  material: Three;
  /** Separate eyeballs, screen-left first. Empty when the eyes are part of the face. */
  eyes: Eyeball[];
  teeth: HeadPart | null;
  /** Other parts that only follow the head (ears, hair). */
  extras: HeadPart[];
}

function placed(THREE: Three, mesh: Three): Float32Array {
  const pos = mesh.geometry.attributes.position;
  const v = new THREE.Vector3();
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray(out, i * 3);
  return out;
}

function offsets(THREE: Three, mesh: Three, target: Three): Shape {
  const turn = new THREE.Matrix3().setFromMatrix4(mesh.matrixWorld);
  const v = new THREE.Vector3();
  const out = new Float32Array(target.count * 3);
  for (let i = 0; i < target.count; i++) v.fromBufferAttribute(target, i).applyMatrix3(turn).toArray(out, i * 3);
  return sparse(out);
}

/** Texture coordinates with the file's own offset and scale applied, so the numbers can be used directly. */
function readUv(mesh: Three): Float32Array | null {
  const uv = mesh.geometry.attributes.uv;
  if (!uv) return null;
  const out = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) { out[i * 2] = uv.getX(i); out[i * 2 + 1] = uv.getY(i); }
  return out;
}

function part(THREE: Three, mesh: Three): HeadPart {
  return { points: placed(THREE, mesh), index: Uint32Array.from(mesh.geometry.index.array), uv: readUv(mesh), material: mesh.material };
}

function ballOf(points: Float32Array): Eyeball {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  points.forEach((v, i) => { const a = i % 3; lo[a] = Math.min(lo[a]!, v); hi[a] = Math.max(hi[a]!, v); });
  const size = [0, 1, 2].map((a) => hi[a]! - lo[a]!);
  return { centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], radius: Math.max(...size) / 2 };
}

export function readHead(THREE: Three, scene: Three): Head {
  scene.updateMatrixWorld(true);
  let face: Three = null;
  const others: Three[] = [];
  scene.traverse((o: Three) => {
    if (!o.isMesh) return;
    if (o.morphTargetDictionary) face = o; else others.push(o);
  });
  if (!face) throw new Error('The head file has no face movements.');
  const rest = placed(THREE, face);
  const shapes: Record<string, Shape> = {};
  for (const [name, k] of Object.entries(face.morphTargetDictionary as Record<string, number>)) {
    shapes[name] = offsets(THREE, face, face.geometry.morphAttributes.position[k]);
  }
  const named = (o: Three) => `${o.name} ${o.parent?.name ?? ''}`.toLowerCase();
  const eyes = others.filter((o) => named(o).includes('eye')).map((o) => ballOf(placed(THREE, o)));
  const teeth = others.find((o) => named(o).includes('teeth'));
  const sculpt = { count: rest.length / 3, rest, shapes, index: Uint32Array.from(face.geometry.index.array), weld: weldOf(rest), uv: readUv(face) };
  keepSidesApart(sculpt);
  return {
    sculpt,
    material: face.material,
    // Told apart by where they sit: in one of the files the names are on the wrong sides.
    eyes: eyes.sort((a, b) => a.centre[0] - b.centre[0]),
    teeth: teeth ? part(THREE, teeth) : null,
    extras: others.filter((o) => o !== teeth && !named(o).includes('eye')).map((o) => part(THREE, o)),
  };
}

/**
 * @file mirror-map.ts
 * @description Which of a head's shapes copies which of the person's movements, as in a mirror. The sides are measured
 * on the loaded head, never taken from names. Axes: X right on screen, Y up, Z toward the viewer.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import { MOVEMENTS, TONGUE, otherSide } from '../movements';
import { smoothstep } from '../signal';
import type { Sculpt } from './sculpt';

export type MirrorMap = Record<string, string>;

/** A movement is clearly one-sided when one half moves at least this many times as much as the other. */
const CLEAR = 1.5;
const SEPARATE = 4;
/** These move the whole mouth or jaw one way, so their direction tells them apart, not the half that moves. */
const SIDEWAYS = ['jawLeft', 'jawRight', 'mouthLeft', 'mouthRight'];

/** The file's spelling of a reader name: the same, or with _L/_R for Left/Right. */
function spelled(s: Sculpt, name: string): string | null {
  const short = name.replace(/Left$/, '_L').replace(/Right$/, '_R');
  return [name, short].find((n) => s.shapes[n]) ?? null;
}

function halves(s: Sculpt, shape: string): { left: number; right: number; across: number } {
  const { at, by } = s.shapes[shape]!;
  let left = 0, right = 0, across = 0;
  for (let j = 0; j < at.length; j++) {
    const size = Math.hypot(by[j * 3]!, by[j * 3 + 1]!, by[j * 3 + 2]!);
    if (s.rest[at[j]! * 3]! < 0) left += size; else right += size;
    across += by[j * 3]!;
  }
  return { left, right, across };
}

function screenSideOf(s: Sculpt, name: string, shape: string): 'left' | 'right' {
  const h = halves(s, shape);
  if (SIDEWAYS.includes(name)) {
    if (Math.abs(h.across) < 0.2 * (h.left + h.right)) throw new Error(`Cannot tell which way "${shape}" moves.`);
    return h.across < 0 ? 'left' : 'right';
  }
  if (Math.max(h.left, h.right) < CLEAR * Math.min(h.left, h.right)) throw new Error(`Cannot tell which side "${shape}" moves.`);
  return h.left > h.right ? 'left' : 'right';
}

/**
 * Some one-sided shapes pull the other half along (the raccoon's nose wrinkle). One side must stay readable on its own,
 * so such a shape is faded out across the middle of the face. Shapes that are already one-sided are left as sculpted.
 */
export function keepSidesApart(s: Sculpt): void {
  let reach = 0;
  for (let i = 0; i < s.rest.length; i += 3) reach = Math.max(reach, Math.abs(s.rest[i]!));
  const soft = 0.04 * reach;
  for (const name of MOVEMENTS) {
    const shape = spelled(s, name);
    if (!shape || !otherSide(name) || SIDEWAYS.includes(name)) continue;
    const { left, right } = halves(s, shape);
    if (Math.max(left, right) >= SEPARATE * Math.min(left, right)) continue;
    const sign = left > right ? -1 : 1;
    const { at, by } = s.shapes[shape]!;
    at.forEach((point, j) => {
      const keep = smoothstep(-soft, soft, s.rest[point * 3]! * sign);
      for (let a = 0; a < 3; a++) by[j * 3 + a]! *= keep;
    });
  }
}

/** The person's own left shows on the screen-left, whatever the head's file calls that side. */
export function mirrorMap(s: Sculpt): MirrorMap {
  const map: MirrorMap = {};
  for (const name of MOVEMENTS) {
    const same = spelled(s, name);
    if (!same) throw new Error(`The head has no shape for "${name}".`);
    const twin = otherSide(name);
    if (!twin) { map[name] = same; continue; }
    const other = spelled(s, twin);
    if (!other) throw new Error(`The head has no shape for "${twin}".`);
    const want = name.endsWith('Left') ? 'left' : 'right';
    const fits = [same, other].filter((shape) => screenSideOf(s, name, shape) === want);
    if (fits.length !== 1) throw new Error(`The head's shapes for "${name}" and "${twin}" move the same side.`);
    map[name] = fits[0]!;
  }
  // The tongue has no twin, and a head whose file has the shape but moves no point by it gets a drawn tongue instead.
  const tongue = spelled(s, TONGUE);
  if (tongue && s.shapes[tongue]!.at.length > 0) map[TONGUE] = tongue;
  return map;
}

export interface Gaze { turn: number; nod: number }

/** How far each eyeball turns, by screen side: turn is positive toward the screen-right, nod is positive downward. */
export function gazeOf(amounts: Record<string, number>, side: 'left' | 'right'): Gaze {
  const name = side === 'left' ? 'Left' : 'Right';
  const g = (what: string) => amounts[`eyeLook${what}${name}`] ?? 0;
  const outward = g('Out') - g('In');
  return { turn: side === 'left' ? -outward : outward, nod: g('Down') - g('Up') };
}

/**
 * @file skin-paint.ts
 * @description Colour and fur length for every point of the skin, and which triangles of it are drawn.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import { smoothstep } from '../signal';
import { rgb, type Character, type Spot } from './character-kit';
import type { MirrorMap } from './mirror-map';
import type { Head } from './read-head';
import { maskOf, piecesOf, type Vec3 } from './sculpt';

/** Only the teeth in front are kept: both rows curl back along the cheeks and look like fangs from the side. */
const LOWER_TEETH_FROM_Z = 0.46;
/** Where the lids lie in front of the eyeballs, measured on the human head, the only one that is painted here. */
const EYE_FRONT_Z = 0.42;
export const TEETH = '#f3ecdf';

export interface SkinPaint {
  /** Per point: red, green, blue. White where the head keeps its own picture. */
  colour: Float32Array;
  fur: Float32Array;
  /** 1 where the surface is smooth (teeth, inside of the mouth), so it gets no scales. */
  plain: Float32Array;
  index: number[];
  /** Per point: how far the character's own hair stands out from the skin; null when it has none. */
  grown: Float32Array | null;
}

function spotsOf(head: Head, map: MirrorMap): Spot[] {
  const s = head.sculpt;
  const lips = maskOf(s, ['mouthRollUpper', 'mouthRollLower']).map((v, i) => {
    // Rolling the lips in also pulls on the chin, which is not lip.
    const x = Math.abs(s.rest[i * 3]!), y = s.rest[i * 3 + 1]!;
    return v * (1 - smoothstep(0.1, 0.17, Math.abs(y + 0.41))) * (1 - smoothstep(0.24, 0.32, x));
  });
  const lid = maskOf(s, [map.eyeBlinkLeft!, map.eyeBlinkRight!]);
  // The human head's pieces: the skin, then the mouth lining, then the single lower teeth.
  const piece = piecesOf(s.index, s.weld);
  return Array.from({ length: s.count }, (_, i) => {
    const p = [s.rest[i * 3]!, s.rest[i * 3 + 1]!, s.rest[i * 3 + 2]!];
    const near = Math.max(0, ...head.eyes.map((e) => 1 - Math.hypot((p[0]! - e.centre[0]) * 0.9, (p[1]! - e.centre[1]) * 1.15, (p[2]! - EYE_FRONT_Z) * 0.6) * 1.9));
    return { lash: lid[i]!, lips: lips[i]!, part: piece[i] === 0 ? 'skin' : piece[i] === 1 ? 'mouth' : 'teeth', eye: Math.max(near, lid[i]! > 0.3 ? 0.9 : 0) };
  });
}

/** The edge of the upper lid travels furthest when the eye closes: drawn dark, a closed eye reads as a line. */
function lashed(c: Character, skin: Vec3, lash: number): Vec3 {
  if (!c.lashes) return skin;
  const dark = rgb(c.lashes), t = smoothstep(0.72, 0.92, lash);
  return [0, 1, 2].map((a) => skin[a]! + (dark[a]! - skin[a]!) * t) as Vec3;
}

export function paintSkin(head: Head, map: MirrorMap, c: Character): SkinPaint {
  const s = head.sculpt;
  const out: SkinPaint = { colour: new Float32Array(s.count * 3).fill(1), fur: new Float32Array(s.count), plain: new Float32Array(s.count), index: Array.from(s.index), grown: c.grow ? new Float32Array(s.count * 3) : null };
  if (!c.paint && !c.grow) return out;
  const spots = spotsOf(head, map);
  spots.forEach((spot, i) => {
    const p: Vec3 = [s.rest[i * 3]!, s.rest[i * 3 + 1]!, s.rest[i * 3 + 2]!];
    if (spot.part === 'skin') {
      if (c.paint) { out.colour.set(lashed(c, c.paint(p, spot), spot.lash), i * 3); out.fur[i] = c.fur(p, spot); }
      if (c.grow) out.grown!.set(c.grow(p, spot), i * 3);
    } else if (c.paint) {
      out.colour.set(rgb(spot.part === 'mouth' ? c.mouth : c.teeth?.colour ?? TEETH), i * 3);
      out.plain[i] = 1;
    }
  });
  if (!c.paint) return out;
  const back = (i: number) => spots[i]!.part === 'teeth' && s.rest[i * 3 + 2]! < LOWER_TEETH_FROM_Z;
  out.index = [];
  for (let t = 0; t < s.index.length; t += 3) if (!back(s.index[t]!)) out.index.push(s.index[t]!, s.index[t + 1]!, s.index[t + 2]!);
  return out;
}

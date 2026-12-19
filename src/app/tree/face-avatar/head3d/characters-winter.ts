/**
 * @file characters-winter.ts
 * @description The two winter characters from folklore, described like the others in characters.ts.
 */
import { smoothstep } from '../signal';
import { bigEyes, push, pushBoth, squashAbove, squashBelow, widen } from './bends';
import { EYES, blend, rgb, type Character, type Rgb } from './character-kit';
import type { Vec3 } from './sculpt';

/** 1 on the scalp, 0 on the face, with an even hairline. */
const hairline = (p: Vec3) => {
  const line = p[2] > 0.1 ? 0.88 - 0.6 * Math.max(0, Math.abs(p[0]) - 0.4) : 0.88 - 1.6 * Math.min(0.85, 0.1 - p[2]);
  return smoothstep(line - 0.04, line + 0.06, p[1]);
};
const cheeks = (p: Vec3) => smoothstep(0.32, 0.04, Math.hypot(Math.abs(p[0]) - 0.46, (p[1] + 0.16) * 1.1)) * smoothstep(0, 0.3, p[2]);
export const rosy = (c: Rgb, p: Vec3, colour: string, much: number) => blend(c, rgb(colour), much * cheeks(p));

export const snegurochka: Character = {
  head: 'human', label: 'Snegurochka', mouth: '#7a2630',
  bends: [
    push([0, -0.04, 0.86], [0.16, 0.2, 0.26], [0, 0.03, -0.1]), pushBoth([0.48, -0.2, 0.5], [0.28, 0.26, 0.4], [0.05, 0.01, 0.05]),
    squashBelow(-0.6, 0.78), squashAbove(0.7, 0.85), bigEyes(EYES, 0.26, 0.66, 1.22, 0.26, [0.02, 0.0, 0.02]),
  ],
  paint: (p, s) => {
    let c = rosy(rgb('#f9d8c6'), p, '#ee7f86', 0.8);
    c = blend(c, rgb('#d9596a'), smoothstep(0.35, 0.8, s.lips));
    return blend(c, rgb('#e8c274'), hairline(p));
  },
  fur: (p) => 0.05 * hairline(p), rough: 0.5, coat: 0.15,
  eye: { light: '#8fd0f5', dark: '#2f78bd', slit: false, pupil: 0.42, white: '#fbfcff', iris: 1.2 },
  lashes: '#4a3424', brows: { colour: '#b98a4c', thick: 0.024, lift: 0.045, drop: 0.07, reach: 0.7 },
  props: [
    { kind: 'crest', at: [0, 1.0, 0.35], shift: [0, -0.7, 0.02], size: [0.79, 0.74, 1], turn: [-0.14, 0, 0], colour: '#2c6fc4', inner: '#f7fbff', ride: 0 },
    { kind: 'braid', at: [0.78, -0.1, -0.2], shift: [0.12, -0.1, 0.25], size: [1.35, 1.35, 1.35], turn: [-0.1, 0, 0.06], colour: '#e8c274', ride: 0 },
    { kind: 'ball', at: [0.78, -0.1, -0.2], shift: [0.2, -1.36, 0.39], size: [0.1, 0.06, 0.1], colour: '#2c6fc4', ride: 0 },
  ],
  resting: { eyeWideLeft: 0.25, eyeWideRight: 0.25, browInnerUp: 0.3, mouthSmileLeft: 0.12, mouthSmileRight: 0.12 },
  gain: { browDownLeft: 1.3, browDownRight: 1.3, cheekSquintLeft: 1.6, cheekSquintRight: 1.6, eyeSquintLeft: 1.5, eyeSquintRight: 1.5, mouthSmileLeft: 1.3, mouthSmileRight: 1.3, noseSneerLeft: 1.6, noseSneerRight: 1.6 },
  past: { noseSneer: 2, cheekSquint: 1.5, browDown: 1.4, browInnerUp: 1.4, browOuterUp: 1.4 }, creases: { depth: 1.1, shade: 1.2 }, frame: { scale: 0.92, y: 0.2 },
};

/** Where the beard grows: below the cheeks and round the chin, never on the lips. */
const beardAt = (p: Vec3, lips: number) => {
  const side = smoothstep(0.3, 0.62, Math.abs(p[0]));
  const top = -0.62 + 0.5 * side;
  return smoothstep(top + 0.05, top - 0.06, p[1]) * (1 - smoothstep(0.02, 0.2, lips)) * smoothstep(-0.75, -0.35, p[2]);
};

export const dedMoroz: Character = {
  head: 'human', label: 'Ded Moroz', mouth: '#5e1a20',
  bends: [
    push([0, -0.05, 0.86], [0.17, 0.16, 0.26], [0, 0.02, 0.1]), widen(-0.04, 0.14, 0.05), pushBoth([0.5, -0.12, 0.5], [0.26, 0.22, 0.4], [0.06, 0.03, 0.09]),
    bigEyes(EYES, 0.26, 0.52, 1.2, 0.3, [0.02, 0, 0.03]),
  ],
  paint: (p, s) => {
    let c = rosy(rgb('#f4c9b0'), p, '#e2645c', 0.7);
    c = blend(c, rgb('#d8352f'), 0.9 * smoothstep(0.24, 0.08, Math.hypot(p[0], p[1] + 0.06, (p[2] - 0.84) * 0.8)));
    c = blend(c, rgb('#c25450'), smoothstep(0.4, 0.8, s.lips));
    return blend(c, rgb('#f6f8fb'), Math.max(beardAt(p, s.lips), hairline(p)));
  },
  // Grown from the skin of the jaw, so it moves with the jaw and can never lie over the mouth.
  grow: (p, s) => {
    const w = beardAt(p, s.lips) * smoothstep(-0.2, 0.3, p[2]), low = smoothstep(-0.5, -0.92, p[1]);
    return [0.16 * Math.sign(p[0]) * smoothstep(0, 0.4, Math.abs(p[0])) * w, -0.62 * w * low, 0.1 * w * low];
  },
  fur: (p, s) => 0.2 * beardAt(p, s.lips) + 0.06 * hairline(p), rough: 0.6, coat: 0.1,
  eye: { light: '#9cc7e6', dark: '#3a6f9e', slit: false, pupil: 0.42, white: '#fbf9f4', iris: 1.1 },
  lashes: '#6b5648', brows: { colour: '#f4f6f9', thick: 0.06, lift: 0.085 },
  props: [
    { kind: 'dome', at: [0, 1.3, 0], shift: [0, -0.5, -0.24], size: [0.86, 1.0, 1.02], turn: [-0.1, 0, 0], colour: '#a81626', ride: 0 },
    { kind: 'ring', at: [0, 1.3, 0], shift: [0, -0.48, -0.22], size: [0.8, 0.9, 0.97], turn: [-0.1, 0, 0], colour: '#f8fafc', fur: 0.1, ride: 0 },
    { kind: 'ball', at: [0.14, -0.25, 0.76], shift: [0.09, 0.02, 0.05], size: [0.23, 0.075, 0.09], turn: [0, 0.35, -0.3], colour: '#f6f8fb', fur: 0.08, both: true },
  ],
  resting: { eyeWideLeft: 0.25, eyeWideRight: 0.25, browInnerUp: 0.35, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 },
  gain: { cheekSquintLeft: 1.7, cheekSquintRight: 1.7, eyeSquintLeft: 1.6, eyeSquintRight: 1.6, mouthSmileLeft: 1.4, mouthSmileRight: 1.4, noseSneerLeft: 1.6, noseSneerRight: 1.6 },
  past: { noseSneer: 2, cheekSquint: 1.7, browDown: 1.4, browInnerUp: 1.5, browOuterUp: 1.5 }, creases: { depth: 1.6, shade: 1.5 }, frame: { scale: 0.76, y: 0.02 },
};

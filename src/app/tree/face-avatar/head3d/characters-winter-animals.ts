/**
 * @file characters-winter-animals.ts
 * @description The brown bear with a knitted hat and the snow hare with a scarf: our own designs, described like the
 * others in characters.ts.
 */
import { smoothstep } from '../signal';
import { bigEyes, flattenEars, push, pushBoth, squashAbove, squashBelow, widen } from './bends';
import { EYES, blend, coatLength, muzzle, rgb, type Character } from './character-kit';
import { rosy } from './characters-winter';

export const brownBear: Character = {
  head: 'human', label: 'Brown bear', mouth: '#4a161a',
  bends: [
    flattenEars(0.78, 0.1), push([0, -0.04, 0.84], [0.22, 0.24, 0.3], [0, 0, -0.12]), push([0, -0.28, 0.7], [0.42, 0.34, 0.6], [0, 0.03, 0.5]),
    pushBoth([0.6, -0.4, 0.3], [0.4, 0.4, 0.5], [0.26, 0, 0.08]), widen(-0.2, 0.7, 0.16), squashAbove(0.6, 0.74), squashBelow(-0.6, 0.6),
    bigEyes(EYES, 0.26, 0.52, 1.12, 0.35, [0.03, 0.02, 0.05]),
  ],
  paint: (p, s) => {
    let c = blend(rgb('#7a4a2b'), rgb('#5d351d'), smoothstep(0.1, 1.1, p[1]));
    c = blend(c, rgb('#d9b48a'), smoothstep(0.58, 0.4, muzzle(p)));
    return blend(c, rgb('#4a2418'), 0.9 * smoothstep(0.5, 0.9, s.lips));
  },
  fur: coatLength(0.11), rough: 0.95, coat: 0,
  eye: { light: '#c98a35', dark: '#6a3a10', slit: false, pupil: 0.55, white: '#fbf7ef', iris: 1.25 },
  lashes: '#2b160b', brows: { colour: '#2e180c', thick: 0.044, lift: 0.07 },
  props: [
    { kind: 'ball', at: [0.7, 0.85, -0.1], shift: [0.16, 0.1, 0.02], size: [0.22, 0.22, 0.12], colour: '#6a3e22', inner: '#d9b48a', fur: 0.08, both: true, ride: 0.6 },
    { kind: 'ball', at: [0, -0.06, 0.84], shift: [0, 0.02, 0.1], size: [0.16, 0.1, 0.09], colour: '#1d100b', gloss: 1 },
    // A knitted hat with a bobble.
    { kind: 'dome', at: [0, 1.3, 0], shift: [0, -0.16, -0.22], size: [0.64, 0.74, 0.74], turn: [-0.14, 0, 0], colour: '#1f7a56', ride: 0 },
    { kind: 'ring', at: [0, 1.3, 0], shift: [0, -0.14, -0.22], size: [0.62, 0.75, 0.72], turn: [-0.14, 0, 0], colour: '#f3ead6', inner: '#c8372f', ride: 0 },
    { kind: 'ball', at: [0, 1.3, 0], shift: [0, 0.62, -0.24], size: [0.15, 0.15, 0.15], colour: '#f3ead6', fur: 0.09, ride: 0 },
  ],
  resting: { eyeWideLeft: 0.35, eyeWideRight: 0.35, browInnerUp: 0.35, mouthSmileLeft: 0.2, mouthSmileRight: 0.2 }, gain: { eyeSquintLeft: 1.32, eyeSquintRight: 1.32 },
  past: { noseSneer: 3, cheekSquint: 1.7, browDown: 1.5, browInnerUp: 1.5, browOuterUp: 1.5 }, creases: { depth: 3, shade: 2.2 }, frame: { scale: 0.88, y: 0.28 },
};

export const hare: Character = {
  head: 'human', label: 'Snow hare', mouth: '#6b2233',
  bends: [
    flattenEars(0.76, 0.1), push([0, -0.04, 0.84], [0.2, 0.24, 0.3], [0, -0.02, -0.2]), push([0, -0.28, 0.7], [0.34, 0.24, 0.5], [0, 0.05, 0.2]),
    pushBoth([0.55, -0.3, 0.4], [0.36, 0.32, 0.5], [0.24, 0.03, 0.14]), squashAbove(0.55, 0.6), squashBelow(-0.58, 0.45), widen(0.1, 0.7, 0.14),
    bigEyes(EYES, 0.26, 0.7, 1.36, 0.42, [0.07, 0.04, 0.03]),
  ],
  paint: (p, s) => {
    let c = blend(rgb('#f4f6fa'), rgb('#c9d5e4'), smoothstep(0.4, 1.2, p[1]));
    c = rosy(c, p, '#f6b9bd', 0.6);
    return blend(c, rgb('#dc9aa2'), 0.7 * smoothstep(0.5, 0.9, s.lips));
  },
  fur: coatLength(0.085), rough: 0.92, coat: 0,
  eye: { light: '#d99a3c', dark: '#7a4412', slit: false, pupil: 0.56, white: '#fdfcf8', iris: 1.3 },
  lashes: '#6d7686', brows: { colour: '#7d8ba0', thick: 0.032, lift: 0.07 },
  props: [
    { kind: 'ball', at: [0.36, 1.2, -0.05], shift: [0.1, 0.5, -0.1], size: [0.2, 0.74, 0.1], turn: [-0.08, 0, -0.2], colour: '#dfe7f0', inner: '#f3b7bf', tip: '#4d6a94', fur: 0.05, both: true, ride: 0.5 },
    { kind: 'ball', at: [0, -0.08, 0.84], shift: [0, 0.04, 0.02], size: [0.085, 0.06, 0.06], colour: '#d9707f', gloss: 0.8 },
    { kind: 'ball', at: [0.13, -0.24, 0.74], shift: [0.03, 0.02, 0.0], size: [0.17, 0.11, 0.1], colour: '#fbfcfe', fur: 0.05, both: true },
    { kind: 'ball', at: [0.05, -0.36, 0.74], shift: [0.002, -0.05, -0.005], size: [0.054, 0.1, 0.025], colour: '#fffdf6', both: true },
    // A knitted scarf, its end hanging in front.
    { kind: 'ring', at: [0, -0.9, 0], shift: [0, -0.06, -0.05], size: [0.5, 0.75, 0.5], turn: [0.1, 0, 0], colour: '#c8372f', ride: 0 },
    { kind: 'ball', at: [0, -0.9, 0], shift: [0.3, -0.36, 0.46], size: [0.12, 0.32, 0.05], turn: [0, 0, 0.12], colour: '#c8372f', ride: 0 },
  ],
  resting: { eyeWideLeft: 0.3, eyeWideRight: 0.3, browInnerUp: 0.3, mouthSmileLeft: 0.25, mouthSmileRight: 0.25 }, gain: { browDownLeft: 1.12, browDownRight: 1.12, eyeSquintLeft: 1.34, eyeSquintRight: 1.34 },
  past: { noseSneer: 3, cheekSquint: 1.7, browDown: 1.5, browInnerUp: 1.5, browOuterUp: 1.5 }, creases: { depth: 3, shade: 2.2 }, frame: { scale: 0.84, y: 0.45 },
};

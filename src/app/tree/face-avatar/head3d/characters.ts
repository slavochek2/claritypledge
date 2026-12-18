/**
 * @file characters.ts
 * @description The 3D characters as data: how the human head is bent, coloured and dressed. Our own designs. Positions are
 * in the human head's space: eyes near (±0.33, 0.27, 0.23), nose tip (0, -0.05, 0.84), mouth y -0.4, chin -0.9, crown 1.4.
 */
import { smoothstep } from '../signal';
import { bigEyes, bump, flattenEars, push, pushBoth, squashAbove, squashBelow, widen } from './bends';
import { EYES, NO_FUR, blend, coatLength, muzzle, rgb, type Character, type Prop } from './character-kit';
import type { Vec3 } from './sculpt';

/** 1 on the scalp, 0 on the face: the hairline runs over the forehead and down in front of the ears. */
const scalp = (p: Vec3) => {
  const wave = 0.03 * Math.sin(p[0] * 17) + 0.02 * Math.sin(p[0] * 41 + 1);
  const line = p[2] > 0.1 ? 0.92 - 0.55 * Math.max(0, Math.abs(p[0]) - 0.45) : 0.92 - 1.5 * Math.min(0.75, 0.1 - p[2]);
  return smoothstep(line + wave - 0.1, line + wave + 0.12, p[1]);
};
/** The ears stick out of the side of the head and stay bare. */
const ear = (p: Vec3) => smoothstep(0.78, 0.84, Math.abs(p[0])) * smoothstep(0.62, 0.5, p[1]);

const human: Character = {
  head: 'human', label: 'Human', bends: [], picture: true, mouth: '#c0504a',
  paint: (p) => blend(rgb('#f3bd9c'), rgb('#4a2f1d'), smoothstep(0, 0.15, scalp(p) * (1 - ear(p)))),
  fur: (p) => 0.08 * smoothstep(0.45, 1, scalp(p) * (1 - ear(p))), rough: 0.55, coat: 0.12,
  eye: { light: '#7a9a5a', dark: '#33502c', slit: false, pupil: 0.4, white: '#f6f1ea' },
  lashes: '#3a2417', brows: { colour: '#4a2f1d', thick: 0.026, lift: -0.004, drop: 0.075 },
  props: [], resting: {}, gain: {}, frame: { scale: 0.96, y: 0.24 },
};

const raccoon: Character = {
  head: 'raccoon', label: 'Raccoon', bends: [], picture: true, paint: null, mouth: '#ffffff', fur: NO_FUR, rough: 0.7, coat: 0, props: [], resting: {},
  // Measured on the file: these shapes are far smaller than their neighbours.
  gain: {
    browInnerUp: 3, noseSneerLeft: 2.5, noseSneerRight: 2.5, mouthPressLeft: 3, mouthPressRight: 3, mouthRollUpper: 1.8,
    cheekPuff: 1.8, eyeWideLeft: 2, eyeWideRight: 2, jawForward: 2,
  },
  frame: { scale: 2.7, y: 0.08 },
};

const bear: Character = {
  head: 'human', label: 'Bear', mouth: '#5a1c20',
  bends: [
    flattenEars(0.78, 0.1), push([0, -0.04, 0.84], [0.2, 0.24, 0.3], [0, 0.02, -0.16]), push([0, -0.3, 0.7], [0.46, 0.36, 0.6], [0, 0.04, 0.46]),
    pushBoth([0.6, -0.3, 0.3], [0.4, 0.4, 0.5], [0.2, 0.02, 0.08]), push([0, 0.62, 0.5], [0.8, 0.26, 0.5], [0, 0, 0.1]),
    widen(0.2, 0.9, 0.14), squashAbove(0.55, 0.66), squashBelow(-0.6, 0.62), bigEyes(EYES, 0.26, 0.52, 1.2, 0.45, [0.0, 0.0, 0.05]),
  ],
  paint: (p, s) => {
    let c = blend(rgb('#e09a2c'), rgb('#c67c1c'), smoothstep(0.3, 1.2, p[1]));
    c = blend(c, rgb('#f7dda6'), smoothstep(0.56, 0.38, muzzle(p)));
    c = blend(c, rgb('#8a541c'), 0.5 * smoothstep(0.5, 0.9, s.eye));
    return blend(c, rgb('#6b3a24'), 0.9 * smoothstep(0.5, 0.9, s.lips));
  },
  fur: coatLength(0.1), rough: 0.95, coat: 0,
  eye: { light: '#7a4418', dark: '#2a1506', slit: false, pupil: 0.6, white: '#fbf7ef', iris: 1.3 },
  lashes: '#4a260c', brows: { colour: '#7a4714', thick: 0.034, lift: 0.07 },
  props: [
    { kind: 'ball', at: [0.62, 1.05, -0.1], shift: [0.16, 0.1, 0.02], size: [0.27, 0.27, 0.13], colour: '#cf861f', inner: '#f3cf8e', fur: 0.09, both: true, ride: 0.6 },
    { kind: 'ball', at: [0, -0.06, 0.84], shift: [0, 0.0, 0.07], size: [0.15, 0.1, 0.09], colour: '#2b1710', gloss: 1 },
  ],
  resting: { eyeWideLeft: 0.35, eyeWideRight: 0.35, browInnerUp: 0.35 }, gain: {}, frame: { scale: 0.98, y: 0.12 },
};

const cat: Character = {
  head: 'human', label: 'Cat', mouth: '#4d1230',
  bends: [
    flattenEars(0.78, 0.1), push([0, -0.04, 0.84], [0.2, 0.24, 0.3], [0, -0.04, -0.24]), push([0, -0.32, 0.7], [0.36, 0.26, 0.5], [0, 0.05, 0.12]),
    pushBoth([0.6, -0.3, 0.35], [0.4, 0.36, 0.5], [0.28, 0.04, 0.12]), widen(0.1, 0.8, 0.2), squashAbove(0.5, 0.56), squashBelow(-0.58, 0.5),
    // The grin: the mouth is half as wide again and its corners sit higher.
    (q) => { const w = bump(q, [0, -0.42, 0.6], [1.2, 0.26, 0.6]); q[0] *= 1 + 0.5 * w; q[1] += 0.42 * w * Math.max(0, Math.abs(q[0]) - 0.2) ** 1.4; },
    bigEyes(EYES, 0.26, 0.54, 1.36, 0.36, [0.07, 0.03, 0.04]),
  ],
  paint: (p, s) => {
    const stripe = Math.sin(p[1] * 12 + Math.abs(p[0]) * 6 + Math.sin(p[2] * 5) * 1.2);
    let c = blend(rgb('#7b3ea3'), rgb('#e58ac8'), smoothstep(-0.3, 0.3, stripe));
    c = blend(c, rgb('#fbeaf5'), smoothstep(0.52, 0.34, muzzle(p)));
    c = blend(c, rgb('#45205c'), 0.6 * smoothstep(0.5, 0.9, s.eye));
    return blend(c, rgb('#8e3565'), 0.8 * smoothstep(0.45, 0.9, s.lips));
  },
  fur: coatLength(0.085), rough: 0.9, coat: 0,
  eye: { light: '#e3f05a', dark: '#4f9a1e', slit: true, pupil: 0.5, white: '#f4f7d8', iris: 1.2 },
  lashes: '#2c0f40', brows: { colour: '#4a2166', thick: 0.026, lift: 0.07 },
  props: [
    { kind: 'cone', at: [0.55, 1.05, 0.0], shift: [0.16, 0.2, 0], size: [0.27, 0.52, 0.13], turn: [0, 0, -0.42], colour: '#7b3ea3', inner: '#f3a9cf', fur: 0.07, both: true, ride: 0.8 },
    { kind: 'ball', at: [0, -0.08, 0.84], shift: [0, 0.02, 0.05], size: [0.085, 0.06, 0.06], colour: '#e0669c', gloss: 0.8 },
    ...[0.14, 0, -0.14].map((t): Prop => ({ kind: 'cone', at: [0.34, -0.26 + t * 0.35, 0.6], shift: [0.5, t * 0.9, 0.1], size: [0.009, 0.85, 0.009], turn: [0, 0.2, -1.57 + t * 1.6], colour: '#fff7fd', both: true })),
  ],
  teeth: { tall: 1.5, colour: '#fffdf4' },
  resting: { eyeWideLeft: 0.3, eyeWideRight: 0.3, browInnerUp: 0.25 }, gain: {}, frame: { scale: 1, y: 0.14 },
};

const dragon: Character = {
  head: 'human', label: 'Dragon', mouth: '#6b1a20',
  bends: [
    flattenEars(0.76, 0.08), push([0, 0.02, 0.8], [0.2, 0.22, 0.3], [0, -0.06, -0.16]), push([0, -0.28, 0.7], [0.5, 0.36, 0.6], [0, 0.04, 0.72]),
    widen(-0.32, 0.26, 0.14), pushBoth([0.15, -0.1, 1.2], [0.11, 0.12, 0.25], [0.05, 0.1, 0.02]), pushBoth([0.38, 0.52, 0.45], [0.3, 0.13, 0.4], [0.08, 0.08, 0.16]),
    pushBoth([0.6, -0.2, 0.1], [0.3, 0.3, 0.5], [0.18, 0, 0]), squashAbove(0.6, 0.56), squashBelow(-0.6, 0.66),
    bigEyes(EYES, 0.24, 0.5, 1.24, 0.22, [0.07, 0.02, 0.05]),
  ],
  paint: (p, s) => {
    let c = blend(rgb('#2fa36b'), rgb('#0e5f52'), smoothstep(0.1, 1.1, p[1]));
    c = blend(c, rgb('#e6e08c'), smoothstep(-0.5, -0.68, p[1]) * smoothstep(-0.1, 0.4, p[2]));
    c = blend(c, rgb('#0a3b36'), 0.75 * smoothstep(0.5, 0.9, s.eye));
    return blend(c, rgb('#14604f'), 0.6 * smoothstep(0.3, 0.7, s.lips));
  },
  fur: NO_FUR, scales: true, rough: 0.42, coat: 0.35,
  eye: { light: '#ffc21f', dark: '#d6480c', slit: true, pupil: 0.46, white: '#fbe9b0', iris: 1.2 },
  lashes: '#04211d', brows: { colour: '#0c4a40', thick: 0.045, lift: 0.05 },
  props: [
    { kind: 'horn', at: [0.46, 1.05, 0.05], shift: [0.08, 0.3, 0], size: [0.11, 0.8, 0.11], turn: [0.15, 0, -0.3], colour: '#f0e3bd', gloss: 0.5, both: true, ride: 0.3 },
    { kind: 'cone', at: [0.8, 0.2, -0.2], shift: [0.16, 0.06, -0.05], size: [0.2, 0.46, 0.05], turn: [0, -0.5, -1.15], colour: '#1d8a66', inner: '#f08a4b', both: true, ride: 1 },
    { kind: 'ball', at: [0.1, -0.1, 0.78], shift: [0.01, 0.05, -0.02], size: [0.05, 0.034, 0.05], turn: [0, 0, 0.5], colour: '#07302b', both: true },
    { kind: 'cone', at: [0, 1.0, 0.43], shift: [0, 0.03, -0.02], size: [0.08, 0.24, 0.12], turn: [0.1, 0, 0], colour: '#f08a4b', ride: 0.6 },
    { kind: 'cone', at: [0, 1.25, 0.2], shift: [0, 0.06, 0], size: [0.1, 0.32, 0.15], turn: [-0.2, 0, 0], colour: '#f08a4b', ride: 0.3 },
    { kind: 'cone', at: [0, 1.38, -0.2], shift: [0, 0.06, 0], size: [0.11, 0.34, 0.16], turn: [-0.4, 0, 0], colour: '#f08a4b', ride: 0.2 },
  ],
  teeth: { tall: 1.25, colour: '#fff8e0' },
  resting: { eyeWideLeft: 0.35, eyeWideRight: 0.35, browInnerUp: 0.2 }, gain: {}, frame: { scale: 1.02, y: 0.2 },
};

const boy: Character = {
  head: 'human', label: 'Puppet', mouth: '#54181a',
  bends: [
    push([0, -0.04, 0.86], [0.1, 0.12, 0.22], [0, 0.05, 0]), (q) => { const w = bump(q, [0, -0.05, 0.9], [0.085, 0.09, 0.14]); q[2] += 0.95 * w; q[1] += 0.1 * w; },
    pushBoth([0.48, -0.25, 0.5], [0.28, 0.28, 0.4], [0.1, 0.02, 0.07]), squashAbove(0.6, 0.8), squashBelow(-0.6, 0.72),
    bigEyes(EYES, 0.26, 0.52, 1.24, 0.45, [0.02, 0.02, 0.03]),
  ],
  paint: (p, s) => {
    const hair = smoothstep(0.72, 0.78, p[1] + 0.12 * Math.abs(Math.sin(p[0] * 9)) - 0.35 * Math.min(0, p[2]) * smoothstep(0.5, 0.2, p[2]));
    const grain = Math.sin((p[0] * 1.1 + Math.sin(p[1] * 2.2) * 0.14 + p[2] * 0.25) * 44) * 0.5 + 0.5;
    let c = blend(rgb('#e9b271'), rgb('#cf8f4b'), grain * 0.55);
    c = blend(c, rgb('#e0604e'), 0.6 * smoothstep(0.24, 0.05, Math.hypot(Math.abs(p[0]) - 0.5, p[1] + 0.22)));
    c = blend(c, rgb('#b5322a'), smoothstep(0.4, 0.8, s.lips));
    return blend(c, rgb('#3d2413'), hair);
  },
  fur: NO_FUR, rough: 0.4, coat: 0.6,
  eye: { light: '#5fb4ee', dark: '#1c4f8a', slit: false, pupil: 0.46, white: '#fdfaf4', iris: 1.15 },
  lashes: '#3d2413', brows: { colour: '#3d2413', thick: 0.026, lift: 0.05 },
  props: [{ kind: 'hat', at: [0, 1.38, -0.2], shift: [0, 0.14, 0.06], size: [0.66, 0.95, 0.66], turn: [-0.12, 0, 0.1], colour: '#f2ead6', inner: '#c8402f', ride: 0 }],
  resting: { eyeWideLeft: 0.3, eyeWideRight: 0.3, browInnerUp: 0.25 }, gain: {}, frame: { scale: 0.88, y: 0.42 },
};

export const CHARACTERS = { human, raccoon, bear, cat, dragon, boy };
export type CharacterId = keyof typeof CHARACTERS;

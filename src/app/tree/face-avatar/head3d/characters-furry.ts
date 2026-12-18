/**
 * @file characters-furry.ts
 * @description The bear and the cat, described like the others in characters.ts.
 */
import { smoothstep } from '../signal';
import { bigEyes, bump, flattenEars, push, pushBoth, squashAbove, squashBelow, widen } from './bends';
import { EYES, blend, coatLength, muzzle, rgb, type Character, type Prop } from './character-kit';

export const bear: Character = {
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
  lashes: '#4a260c', brows: { colour: '#3e2208', thick: 0.046, lift: 0.07 },
  props: [
    { kind: 'ball', at: [0.62, 1.05, -0.1], shift: [0.16, 0.1, 0.02], size: [0.27, 0.27, 0.13], colour: '#cf861f', inner: '#f3cf8e', fur: 0.09, both: true, ride: 0.6 },
    { kind: 'ball', at: [0, -0.06, 0.84], shift: [0, 0.0, 0.07], size: [0.15, 0.1, 0.09], colour: '#2b1710', gloss: 1 },
  ],
  resting: { eyeWideLeft: 0.35, eyeWideRight: 0.35, browInnerUp: 0.35 }, gain: { eyeSquintLeft: 1.32, eyeSquintRight: 1.32 }, past: { noseSneer: 3, cheekSquint: 1.7, browDown: 1.5, browInnerUp: 1.5, browOuterUp: 1.5 }, creases: { depth: 3, shade: 2.5 }, frame: { scale: 0.98, y: 0.12 },
};

export const cat: Character = {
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
  resting: { eyeWideLeft: 0.3, eyeWideRight: 0.3, browInnerUp: 0.25 }, gain: { browDownLeft: 1.12, browDownRight: 1.12, eyeSquintLeft: 1.34, eyeSquintRight: 1.34 }, past: { noseSneer: 3, cheekSquint: 1.7, browDown: 1.5, browInnerUp: 1.5, browOuterUp: 1.5 }, creases: { depth: 3, shade: 2.5 }, frame: { scale: 1, y: 0.14 },
};

/**
 * @file character-kit.ts
 * @description What a 3D character is made of, and the small helpers its colours and fur are written with.
 */
import type { Blend } from '../movements';
import { smoothstep } from '../signal';
import type { Bend } from './bends';
import type { Vec3 } from './sculpt';
import type { HeadId } from './three-loader';

export type Rgb = Vec3;
/** What one point of the human head is; `lips` and `eye` say how close it is to them, 0..1. */
export interface Spot { part: 'skin' | 'mouth' | 'teeth'; lash: number; lips: number; eye: number }

export interface Prop {
  kind: 'ball' | 'cone' | 'horn' | 'hat' | 'dome' | 'ring' | 'crest' | 'braid';
  /** Where it sits on the resting human head. It rides the skin there, so it moves with the face. */
  at: Vec3;
  /** Placed away from the skin, after the bend. */
  shift: Vec3;
  size: Vec3;
  turn?: Vec3;
  colour: string;
  inner?: string;
  /** Colour of the top end of a ball, such as the tip of an ear. */
  tip?: string;
  fur?: number;
  gloss?: number;
  both?: boolean;
  /** How much of the skin's movement it copies. */
  ride?: number;
}

export interface Character {
  head: HeadId;
  label: string;
  bends: Bend[];
  /** Keeps the skin picture that comes with the head; `paint` then only tints it. */
  picture?: boolean;
  /** Colour of the skin at a resting point. */
  paint: ((p: Vec3, s: Spot) => Rgb) | null;
  fur: (p: Vec3, s: Spot) => number;
  scales?: boolean;
  /** Hair that stands far out, such as a beard: how far each resting point is drawn away from the bent skin. It moves with that skin. */
  grow?: (p: Vec3, s: Spot) => Vec3;
  mouth: string;
  rough: number;
  coat: number;
  eye?: { light: string; dark: string; slit: boolean; pupil: number; white: string; /** Iris size, 1 = human. */ iris?: number };
  /** `drop` lowers them from the high storybook place to a person's. */
  /** `reach`: how far the brows go by themselves, 1 = a cartoon's, less for a realistic head. */
  brows?: { colour: string; thick: number; lift: number; drop?: number; reach?: number };
  /** How many times past the sculpted shape a full movement goes, by movement without its side. Missing: exactly the shape. */
  past?: Record<string, number>;
  /** Colour of the lid edge. */
  lashes?: string;
  props: Prop[];
  teeth?: { tall: number; colour: string };
  /** Softens the human head's stern brow and narrow eyes before anything else is added. Eyes and brows only. */
  resting: Blend;
  /** Shapes this head barely moves are drawn stronger. */
  gain: Blend;
  /** How deep and how dark this character's skin folds are, as multiples of its head's table (default 1 and 1). */
  creases?: { depth: number; shade: number };
  /** Size on screen and height of the middle, so every character fills the picture alike. */
  frame: { scale: number; y: number };
}

export const rgb = (hex: string): Rgb => {
  const part = (i: number) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2;
  return [part(1), part(3), part(5)];
};
export const blend = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const EYES: Vec3[] = [[-0.318, 0.277, 0.233], [0.339, 0.256, 0.228]];
export const NO_FUR = () => 0;
/** Distance from the muzzle's middle, for a light snout. */
export const muzzle = (p: Vec3) => Math.hypot(p[0], (p[1] + 0.36) * 1.15, (p[2] - 0.75) * 0.6);
/** Fur is short around the eyes and lips, so lids and lips stay readable. */
export const coatLength = (long: number) => (p: Vec3, s: Spot) =>
  (long * (1 - smoothstep(0.55, 0.8, s.eye)) * (1 - 0.9 * smoothstep(0.05, 0.5, s.lips)) * (0.35 + 0.65 * smoothstep(0.25, 0.6, muzzle(p))));

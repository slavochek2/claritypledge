/**
 * @file folds.ts
 * @description The skin folds of one character: pressed into the moved face and darkened as the movements that drive
 * them grow. Which folds there are is in creases.ts.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { Blend } from '../movements';
import { strengthen } from './amounts';
import type { Character } from './character-kit';
import { CREASES, applyCreases, buildCreases, creaseAmounts, scaled, type Creases } from './creases';
import { surfaceNormals, type Sculpt } from './sculpt';
import type { Three } from './three-loader';

/** Folds darken red a little less than blue, so they look like shadow in skin. */
const SHADE_TINT = [0.85, 1, 1.1];

export class Folds {
  private readonly creases: Creases;
  /** The movements that drive them. */
  private readonly names: string[];
  /** The shade each point takes now, and the colours to go back to. */
  private readonly shade: Float32Array;
  private readonly base: Float32Array;
  private readonly restNormals: Float32Array;
  private dark = false;

  /** Folds are found once on the resting head; the pressed-in direction is the resting surface direction. */
  constructor(s: Sculpt, private readonly c: Character, private readonly colour: Float32Array, private readonly attr: Three) {
    const kit = c.creases ?? { depth: 1, shade: 1 };
    this.creases = buildCreases(scaled(CREASES[c.head], kit.depth, kit.shade), s.rest);
    this.restNormals = new Float32Array(s.weld.length * 3);
    surfaceNormals(s.index, s.weld, s.rest, this.restNormals);
    this.names = [...new Set(this.creases.defs.flatMap((d) => d.drivers))];
    this.shade = new Float32Array(s.count);
    this.base = Float32Array.from(colour.subarray(0, s.count * 3));
  }

  /** Press the folds in before the bends, and darken them. Nothing at all when no movement drives one. */
  press(amounts: Blend, moved: Float32Array): void {
    const drawn: Blend = {};
    for (const n of this.names) drawn[n] = strengthen(amounts[n] ?? 0, this.c.gain[n] ?? 1);
    const on = applyCreases(this.creases, creaseAmounts(this.creases, drawn), this.restNormals, moved, this.shade);
    if (!on && !this.dark) return;
    for (const i of this.creases.touched) {
      const k = on ? this.shade[i]! : 0;
      // A touch warmer than grey, so a fold reads as shadow in skin rather than as dirt.
      for (let a = 0; a < 3; a++) this.colour[i * 3 + a] = this.base[i * 3 + a]! * (1 - k * SHADE_TINT[a]!);
    }
    this.attr.needsUpdate = true;
    this.dark = on;
  }
}

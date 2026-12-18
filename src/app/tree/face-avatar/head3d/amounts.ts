/**
 * @file amounts.ts
 * @description From the person's movement amounts to the amounts of one head's own shapes.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { Blend } from '../movements';
import { clamp } from '../signal';
import type { Character } from './character-kit';
import type { MirrorMap } from './mirror-map';

/**
 * A head's gain: small amounts are drawn about `gain` times stronger, a full one exactly full, with no flat part where
 * different movements would look the same.
 */
export const strengthen = (amount: number, gain: number): number => 1 - (1 - clamp(amount, 0, 1)) ** gain;

/** Amounts by the person's side in, amounts by the head's own shape names out. Past the sculpted shape only where `past` says so. */
export function shapeAmounts(amounts: Blend, map: MirrorMap, c: Character): Blend {
  const out: Blend = {};
  for (const [name, shape] of Object.entries(map)) {
    let v = strengthen(amounts[name] ?? 0, c.gain[name] ?? 1);
    const still = c.resting[name] ?? 0;
    // `past` belongs to the movement: the resting face stays as it was sculpted.
    v = still * (1 - v) + v * (c.past?.[name.replace(/(Left|Right)$/, '')] ?? 1);
    out[shape] = v;
  }
  for (const side of ['Left', 'Right']) {
    const at = (stem: string) => map[`${stem}${side}`]!;
    // Closing, squinting and looking down all lower the same lid: together they may close it, not push it through.
    const shut = clamp(out[at('eyeBlink')]!, 0, 1);
    out[at('eyeSquint')] = out[at('eyeSquint')]! * (1 - 0.65 * shut);
    out[at('eyeWide')] = out[at('eyeWide')]! * (1 - shut);
    out[at('eyeLookDown')] = out[at('eyeLookDown')]! * (1 - shut);
    out[at('eyeBlink')] = shut;
  }
  return out;
}

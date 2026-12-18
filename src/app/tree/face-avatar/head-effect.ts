/**
 * @file head-effect.ts
 * @description Nodding alone changes the reader's scores: it sees a lowered brow when the head only tips. The setup's nod,
 * done with a still face, shows how much each score changes per degree; that much is taken out again. Pure functions.
 */
import type { Blend } from './movements';
import { anglesOf, inverse, multiply, type Quat } from './pose';
import { smoothstep } from './signal';

/**
 * Only the brows: they are what a nod changes on its own. People often still show the face before it when the nod begins,
 * and an open mouth from there would be learned as an effect of nodding.
 */
const isBrow = (name: string) => name.startsWith('brow');

/** Change per degree for every brow score, one way and the other: tipping down and tipping up have different effects. */
export interface HeadEffect { down: Blend; up: Blend }
export interface NodReading { scores: Blend; turn: Quat }

/** The setup's nod went about this far. Further out the effect is not assumed to grow. */
const MOST_DEG = 25;
/** As if this many square degrees of "no effect" had been seen too: a small nod must not teach a steep effect. */
const HOLD_BACK = 25;

export const pitchFrom = (rest: Quat, now: Quat): number => anglesOf(multiply(inverse(rest), now)).pitch;

export function learnHeadEffect(nod: NodReading[], rest: Blend, restTurn: Quat): HeadEffect {
  const effect: HeadEffect = { down: {}, up: {} };
  const seen = nod.map((n) => ({ scores: n.scores, deg: pitchFrom(restTurn, n.turn) }));
  for (const [side, sign] of [['down', 1], ['up', -1]] as const) {
    const part = seen.filter((s) => s.deg * sign > 0);
    if (!part.length) continue;
    const spread = part.reduce((sum, s) => sum + s.deg ** 2, 0) / part.length + HOLD_BACK;
    for (const name of Object.keys(rest).filter(isBrow)) {
      const along = part.reduce((sum, s) => sum + Math.abs(s.deg) * ((s.scores[name] ?? 0) - (rest[name] ?? 0)), 0) / part.length;
      // Only what a nod adds is taken out. Giving back what it hides would invent movements.
      if (along > 0) effect[side][name] = along / spread;
    }
  }
  return effect;
}

/** Past the first angle the reader's own brow and nose values begin to follow the nod instead of the face; by the second they do. */
const TIPPED_DEG = [5, 12] as const;
/** How far (0..1) the reader is believed about a movement that this person's setup taught. Turning or tilting alone costs nothing. */
export const readerTrust = (restTurn: Quat, turn: Quat | null): number =>
  (turn ? 1 - smoothstep(...TIPPED_DEG, Math.abs(pitchFrom(restTurn, turn))) : 1);

export function withoutHeadEffect(scores: Blend, effect: HeadEffect | null, restTurn: Quat, turn: Quat | null): Blend {
  if (!effect || !turn) return scores;
  const deg = pitchFrom(restTurn, turn);
  const perDegree = deg > 0 ? effect.down : effect.up;
  const far = Math.min(MOST_DEG, Math.abs(deg));
  const out = { ...scores };
  for (const [name, k] of Object.entries(perDegree)) if (out[name] !== undefined) out[name] -= k * far;
  return out;
}

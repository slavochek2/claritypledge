/**
 * @file setup-learn.ts
 * @description What the setup ("Pull faces") teaches: from the readings held during each prompt to the profile, the
 * resting head turn and the personal range. The same steps, skips and order as the replay of a recording
 * (takes/replay.ts learnSetup), so a setup done live and the same setup replayed give the same result. Pure.
 */
import { learnHeadEffect, type HeadEffect } from './head-effect';
import type { Blend } from './movements';
import { learnPersonal, MIN_READINGS, type Personal, type Shown } from './personal';
import { meanQuat, type Quat } from './pose';
import { learnBiggest, measureRest, type Profile } from './signal';
import type { TakePrompt } from './takes/take-plan';

/** One reading held during a prompt. `ms` counts from the start of the hold, `turn` is the head's own turn. */
export interface Held { ms: number; scores: Blend; patches: number[] | null; turn: Quat | null }
/** By prompt id. A prompt that was not reached or not seen is absent. */
export type HeldByPrompt = Record<string, Held[]>;
export interface LearnedSetup { profile: Profile; restTurn: Quat; personal: Personal | null; headEffect: HeadEffect }

// As in takes/replay.ts: the first moments of a movement belong to the reaction time, and the picture must show the
// movement itself, not the way there.
const REST_SKIP_MS = 500;
const BIGGEST_SKIP_MS = 500;
const SHOWN_SKIP_MS = 900;

const after = (list: Held[], ms: number) => list.filter((h) => h.ms >= ms);

/** Null when the resting face was not seen: nothing can be measured from it, so nothing changes. */
export function learnFromPrompts(prompts: TakePrompt[], held: HeldByPrompt): LearnedSetup | null {
  const still = after(held.rest ?? [], REST_SKIP_MS);
  if (still.length < MIN_READINGS) return null;
  let profile: Profile = { ...measureRest(still.map((h) => h.scores)), biggest: {} };
  const restTurn = meanQuat(still.flatMap((h) => (h.turn ? [h.turn] : [])));
  const shown: Shown = {};
  for (const p of prompts) {
    const list = held[p.id];
    if (!list?.length) continue;
    if (p.teaches.length) profile = learnBiggest(profile, after(list, BIGGEST_SKIP_MS).map((h) => h.scores), p.teaches);
    // Heads that move teach the pose, not the movement.
    if (p.kind === 'head' || p.id === 'nod') continue;
    shown[p.id] = after(list, SHOWN_SKIP_MS).flatMap((h) => (h.patches ? [h.patches] : []));
  }
  // What a nod does to the scores of a still face: only readings that have a head turn can show it.
  const nodding = after(held.nod ?? [], BIGGEST_SKIP_MS).flatMap((h) => (h.turn ? [{ scores: h.scores, turn: h.turn }] : []));
  return { profile, restTurn, personal: learnPersonal(shown, restTurn), headEffect: learnHeadEffect(nodding, profile.rest, restTurn) };
}

import { describe, expect, it } from 'vitest';
import { learnHeadEffect } from './head-effect';
import { PATCH_NAMES } from './patches';
import { NO_TURN, type Quat } from './pose';
import { EMPTY_PROFILE, learnBiggest, measureRest } from './signal';
import { newStranger } from './personal';
import { learnFromPrompts, type Held, type HeldByPrompt } from './setup-learn';
import { TAKES } from './takes/take-plan';

const PROMPTS = TAKES.find((t) => t.id === 'pull-faces')?.prompts ?? [];
const at = (name: string) => PATCH_NAMES.indexOf(name);
function face(change: Record<string, number> = {}, n = 0): number[] {
  const out = PATCH_NAMES.map((_, i) => 0.5 + 0.01 * Math.sin(i * 7 + n * 3));
  out[at('size')] = 100;
  for (const [name, v] of Object.entries(change)) out[at(name)] = v;
  return out;
}
const TONGUE = { 'lips.r': 0.7, 'lips.v1': 1.5, 'mouth.h0': 1.4 };
const turn: Quat = [0, 0.1, 0, Math.sqrt(1 - 0.01)];

/** 40 readings, every 50 ms from the start of the hold. */
function readings(score: number, change: Record<string, number> = {}, o: { turn?: Quat | null; patches?: boolean; key?: string } = {}): Held[] {
  return Array.from({ length: 40 }, (_, n) => ({
    ms: n * 50,
    scores: { [o.key ?? 'browDownLeft']: score + 0.002 * Math.sin(n), jawOpen: 0.05 },
    patches: o.patches === false ? null : face(change, n),
    turn: o.turn === undefined ? null : o.turn,
  }));
}
const REST = readings(0.05, {}, { key: 'browDownLeft', turn });

describe('learnFromPrompts', () => {
  it('learns the resting face, the head turn and the biggest movements as the replay does', () => {
    const held: HeldByPrompt = { rest: REST, browsDown: readings(0.6) };
    const got = learnFromPrompts(PROMPTS, held);
    expect(got).not.toBeNull();
    const rest = REST.filter((r) => r.ms >= 500).map((r) => r.scores);
    const base = { ...measureRest(rest), biggest: {} };
    const teaches = PROMPTS.find((p) => p.id === 'browsDown')?.teaches ?? [];
    const expected = learnBiggest(base, readings(0.6).filter((r) => r.ms >= 500).map((r) => r.scores), teaches);
    expect(got?.profile).toEqual(expected);
    expect(got?.profile.biggest.browDownLeft).toBeGreaterThan(0.4);
    expect(got?.restTurn[1]).toBeCloseTo(0.1, 5);
  });

  it('leaves out a prompt that was not reached', () => {
    const got = learnFromPrompts(PROMPTS, { rest: REST, browsDown: readings(0.6) });
    expect(got?.profile.biggest.noseSneerLeft).toBeUndefined();
    expect(got?.profile.biggest.mouthSmileLeft).toBeUndefined();
  });

  it('does not count the first 500 ms of a movement', () => {
    const spiky = readings(0.3).map((r) => (r.ms < 500 ? { ...r, scores: { ...r.scores, browDownLeft: 0.95 } } : r));
    const got = learnFromPrompts(PROMPTS, { rest: REST, browsDown: spiky });
    expect(got?.profile.biggest.browDownLeft).toBeLessThan(0.4);
  });

  it('returns null without a resting face, and with too few readings of it', () => {
    expect(learnFromPrompts(PROMPTS, { browsDown: readings(0.6) })).toBeNull();
    expect(learnFromPrompts(PROMPTS, { rest: REST.slice(0, 12), browsDown: readings(0.6) })).toBeNull();
    expect(learnFromPrompts(PROMPTS, {})).toBeNull();
  });

  it('learns the personal movements from the picture numbers of the prompts it saw', () => {
    const got = learnFromPrompts(PROMPTS, { rest: REST, tongue: readings(0.05, TONGUE) });
    expect(got?.personal?.weights.tongue).toBeTruthy();
    expect(got?.personal?.weights.nose).toBeUndefined();
  });

  it('skips the first 900 ms of a prompt for the picture numbers', () => {
    const late = readings(0.05, TONGUE).map((r, i) => (r.ms < 900 ? { ...r, patches: face({}, i) } : r));
    const shownLate = learnFromPrompts(PROMPTS, { rest: REST, tongue: late });
    const all = learnFromPrompts(PROMPTS, { rest: REST, tongue: readings(0.05, TONGUE) });
    expect(shownLate?.personal?.weights.tongue).toEqual(all?.personal?.weights.tongue);
  });

  it('has no personal range when no picture numbers were read, and keeps the profile', () => {
    const got = learnFromPrompts(PROMPTS, { rest: readings(0.05, {}, { patches: false, turn }), browsDown: readings(0.6, {}, { patches: false }) });
    expect(got?.personal).toBeNull();
    expect(got?.profile.biggest.browDownLeft).toBeGreaterThan(0.4);
  });

  it('the nod teaches the head, not a movement', () => {
    const got = learnFromPrompts(PROMPTS, { rest: REST, nod: readings(0.9, TONGUE) });
    expect(got?.profile.biggest).toEqual({});
    expect(got?.personal?.weights.tongue).toEqual(newStranger().weights.tongue);
  });

  it('learns what a nod does to the brows from the nod, as the replay does', () => {
    const nod = readings(0.05, {}).map((r, n) => {
      const deg = 20 * Math.sin(n / 4);
      const a = (deg * Math.PI) / 360;
      return { ...r, scores: { ...r.scores, browDownLeft: 0.05 + Math.max(0, deg) * 0.01 }, turn: [Math.sin(a), 0, 0, Math.cos(a)] as Quat };
    });
    const got = learnFromPrompts(PROMPTS, { rest: REST, nod });
    const usable = nod.filter((r) => r.ms >= 500).map((r) => ({ scores: r.scores, turn: r.turn as Quat }));
    expect(got?.headEffect).toEqual(learnHeadEffect(usable, got?.profile.rest ?? {}, got?.restTurn ?? NO_TURN));
    expect(Object.keys(got?.headEffect.down ?? {}).length + Object.keys(got?.headEffect.up ?? {}).length).toBeGreaterThan(0);
  });

  it('without a nod the head effect is empty, as in the replay', () => {
    expect(learnFromPrompts(PROMPTS, { rest: REST })?.headEffect).toEqual({ down: {}, up: {} });
  });

  it('a resting face with no head turn read keeps the head at its neutral turn', () => {
    const got = learnFromPrompts(PROMPTS, { rest: readings(0.05) });
    expect(got?.restTurn).toEqual(NO_TURN);
    expect(got?.profile.rest).toBeTruthy();
    expect(EMPTY_PROFILE.rest).toEqual({});
  });
});

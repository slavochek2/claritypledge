import { describe, expect, it } from 'vitest';
import { PATCH_NAMES } from './patches';
import { learnPersonal, newStranger } from './personal';
import { NO_TURN, angleOf, inverse, multiply, type Quat } from './pose';
import { FIRST_READINGS, followProfile, followRanges, followRest, followTurn, isCalm, newQuietRest } from './quiet-rest';
import { EMPTY_PROFILE, toDrawn, type Profile } from './signal';

const face = (v: number) => PATCH_NAMES.map((n) => (n === 'size' ? 100 : v));
const person = () => {
  const p = learnPersonal({ rest: Array.from({ length: 10 }, () => face(0.5)), tongue: Array.from({ length: 10 }, () => face(1.5)) }, NO_TURN);
  if (!p) throw new Error('nothing learned');
  return p;
};
const lum = PATCH_NAMES.indexOf('lips.lum');
const STEP = 33;

describe('quiet resting face', () => {
  it('takes the first calm readings, then barely moves for one odd one', () => {
    const q = newQuietRest();
    let p = person();
    let t = 0;
    for (let i = 0; i < FIRST_READINGS; i++) p = followRest(q, p, face(0.6), {}, NO_TURN, t += STEP);
    expect(p.rest[lum]).toBeCloseTo(0.6, 5);
    const after = followRest(q, p, face(1.6), {}, NO_TURN, t += STEP);
    expect(Math.abs((after.rest[lum] ?? 0) - 0.6)).toBeLessThan(0.05);
  });
  it('a blink among the first readings does not count, and a busy face teaches nothing', () => {
    const q = newQuietRest();
    let p = person();
    for (let i = 0; i < 30; i++) p = followRest(q, p, face(1.4), { jawOpen: 0.5 }, NO_TURN, i * STEP);
    expect(p.rest[lum]).toBeCloseTo(0.5, 5);
    expect(isCalm({ eyeBlinkLeft: 0.9 })).toBe(false);
  });
  it('a movement held for ten seconds does not become the resting face', () => {
    const q = newQuietRest();
    let p = person();
    let t = 0;
    for (let i = 0; i < FIRST_READINGS; i++) p = followRest(q, p, face(0.5), {}, NO_TURN, t += STEP);
    for (let i = 0; i < 300; i++) p = followRest(q, p, face(1.5), {}, NO_TURN, t += STEP);
    expect(p.rest[lum]).toBeLessThan(0.6);
  });
  it('follows a slow change of light within a minute', () => {
    const q = newQuietRest();
    let p = person();
    let t = 0;
    for (let i = 0; i < FIRST_READINGS; i++) p = followRest(q, p, face(0.5), {}, NO_TURN, t += STEP);
    for (let i = 0; i < 1800; i++) p = followRest(q, p, face(0.55), {}, NO_TURN, t += STEP);
    expect(p.rest[lum]).toBeGreaterThan(0.54);
  });
  it('picks up the resting scores without being asked; one odd reading moves them by under 5%, an hour of ordinary ones inflates nothing', () => {
    const q = newQuietRest();
    let p = EMPTY_PROFILE;
    let t = 0;
    for (let i = 0; i < FIRST_READINGS; i++) p = followProfile(q, p, { browDownLeft: 0.3 }, t += STEP);
    expect(p.rest.browDownLeft).toBeCloseTo(0.3, 5);
    const odd = followProfile(q, p, { browDownLeft: 0.9 }, t += STEP);
    expect((odd.rest.browDownLeft ?? 0) - 0.3).toBeLessThan(0.3 * 0.05);
    for (let i = 0; i < 3600 * 10; i++) p = followProfile(q, p, { browDownLeft: 0.3 + 0.02 * Math.sin(i) }, t += 100);
    expect(p.rest.browDownLeft).toBeCloseTo(0.3, 1);
    expect(p.biggest).toEqual({});
    expect(p.noise.browDownLeft).toBeLessThan(0.02);
  });
  it('takes the usual way of holding the head from the first calm readings; a ten second look aside barely moves it', () => {
    const tipped = (deg: number): Quat => [Math.sin((deg * Math.PI) / 360), 0, 0, Math.cos((deg * Math.PI) / 360)];
    const q = newQuietRest();
    let rest: Quat = NO_TURN;
    let t = 0;
    for (let i = 0; i < FIRST_READINGS; i++) rest = followTurn(q, rest, {}, tipped(12), t += STEP);
    expect(angleOf(rest)).toBeCloseTo(12, 1);
    for (let i = 0; i < 300; i++) rest = followTurn(q, rest, {}, tipped(40), t += STEP);
    expect(angleOf(multiply(inverse(tipped(12)), rest))).toBeLessThan(3);
  });
  it('one odd reading widens no range by more than 5%, a movement that is really larger widens it within seconds', () => {
    const p: Profile = { rest: { mouthStretchLeft: 0.05 }, noise: { mouthStretchLeft: 0.01 }, biggest: { mouthStretchLeft: 0.2 } };
    expect(followRanges(p, { mouthStretchLeft: 1 }, 5000).biggest.mouthStretchLeft).toBeLessThanOrEqual(0.2 * 1.05 + 1e-9);
    let held = p;
    for (let i = 0; i < 90; i++) held = followRanges(held, { mouthStretchLeft: 0.65 }, STEP);
    expect(held.biggest.mouthStretchLeft).toBeCloseTo(0.6, 2);
  });
  it('starts no range that the setup did not show clearly, and never widens the points signals', () => {
    const p = { rest: {}, noise: { jawOpen: 0.01 }, biggest: { jawOpen: 0.03, 'pt:noseSneerLeft': 0.5 } };
    expect(followRanges(p, { jawOpen: 0.9, browInnerUp: 0.9, 'pt:noseSneerLeft': 3 }, STEP)).toBe(p);
  });
  it('an hour of ordinary readings does not make a small movement draw as a full one', () => {
    const q = newQuietRest();
    let p = { rest: {}, noise: {}, biggest: { jawOpen: 0.6, mouthSmileLeft: 0.5, mouthSmileRight: 0.5 } } as Profile;
    for (let i = 0; i < 54_000; i++) {
      const talk = 0.1 + 0.1 * Math.max(0, Math.sin(i / 2)), smile = i % 900 < 60 ? 0.5 : 0.05;
      const scores = { jawOpen: talk, mouthSmileLeft: smile, mouthSmileRight: smile };
      p = followRanges(followProfile(q, p, scores, i * STEP), scores, STEP);
    }
    const small = toDrawn({ jawOpen: 0.2, mouthSmileLeft: 0.15, mouthSmileRight: 0.15 }, p, 'off', 1);
    expect(small.jawOpen).toBeLessThan(0.35);
    expect(small.mouthSmileLeft).toBeLessThan(0.35);
  });
  it('learns the resting face and the usual distance of somebody who did no setup', () => {
    const q = newQuietRest();
    let p = newStranger();
    for (let i = 0; i < FIRST_READINGS; i++) p = followRest(q, p, face(0.6), {}, NO_TURN, i * STEP);
    expect(p.restSize).toBe(100);
    expect(p.rest[lum]).toBeCloseTo(0.6, 5);
  });
  it('without a setup the usual distance follows the person; what a setup taught keeps its own', () => {
    const near = (p: ReturnType<typeof newStranger>) => {
      const q = newQuietRest();
      const closer = face(0.5).map((v, i) => (PATCH_NAMES[i] === 'size' ? 160 : v));
      for (let i = 0; i < FIRST_READINGS; i++) p = followRest(q, p, closer, {}, NO_TURN, i * STEP);
      return p.restSize;
    };
    expect(near({ ...newStranger(), rest: person().rest, restSize: 100 })).toBe(160);
    expect(near(person())).toBe(100);
  });
  it('a frown held for half a minute is still a frown', () => {
    const q = newQuietRest();
    let p = EMPTY_PROFILE;
    let t = 0;
    for (let i = 0; i < FIRST_READINGS; i++) p = followProfile(q, p, { browDownLeft: 0.05 }, t += STEP);
    for (let i = 0; i < 900; i++) p = followProfile(q, p, { browDownLeft: 0.6 }, t += STEP);
    expect(0.6 - (p.rest.browDownLeft ?? 0)).toBeGreaterThan(0.4);
  });
  it('trying out a frown right after the setup does not make it the resting brow', () => {
    const q = newQuietRest();
    let p: Profile = { rest: { browDownLeft: 0.05, jawOpen: 0.05 }, noise: {}, biggest: { browDownLeft: 0.5 } };
    for (let i = 0; i < 60; i++) p = followProfile(q, p, { browDownLeft: 0.55, jawOpen: 0.08 }, i * STEP);
    expect(p.rest.browDownLeft).toBeLessThan(0.1);
    expect(p.rest.jawOpen).toBeCloseTo(0.08, 2);
  });
});

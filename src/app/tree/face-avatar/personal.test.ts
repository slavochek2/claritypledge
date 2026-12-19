import { describe, expect, it } from 'vitest';
import { PATCH_NAMES } from './patches';
import { learnPersonal, newStranger, personalAmounts, preparedPatches, type Shown } from './personal';
import { NO_TURN, type Quat } from './pose';

const at = (name: string) => {
  const i = PATCH_NAMES.indexOf(name);
  if (i < 0) throw new Error(`no patch number ${name}`);
  return i;
};
/** A made-up face: every number 0.5, eyes 100 pixels apart, a little wobble, and the named numbers changed. */
function face(change: Record<string, number> = {}, n = 0): number[] {
  const out = PATCH_NAMES.map((_, i) => 0.5 + 0.01 * Math.sin(i * 7 + n * 3));
  out[at('size')] = 100;
  for (const [name, v] of Object.entries(change)) out[at(name)] = v;
  return out;
}
/** The reader's own view of the mouth while a tongue is out: open, not smiling. */
const OPEN = { smile: 0, jaw: 0.6 };
const held = (change: Record<string, number> = {}) => Array.from({ length: 20 }, (_, n) => face(change, n));
const TONGUE = { 'lips.v1': 1.5, 'below.h0': 0.25, 'below.r': 0.47 };
const NOSE = { 'root.h0': 1.5, 'sideL.v0': 1.2, 'sideR.v0': 1.2 };
const LEFT = { 'cheekL.h0': 1.4, 'lidL.h0': 1.5 };
const RIGHT = { 'cheekR.h0': 1.4, 'lidR.h0': 1.5 };
const SETUP: Shown = {
  rest: held(), browsDown: held({ 'glab.v0': 1.6, 'glab.v1': 1.5 }), nose: held(NOSE), squeezeLeft: held(LEFT), squeezeRight: held(RIGHT),
  widestSmile: held({ 'foldL.h0': 1.3, 'foldR.h0': 1.3 }), tongue: held(TONGUE),
};
const learned = () => {
  const p = learnPersonal(SETUP, NO_TURN);
  if (!p) throw new Error('nothing learned');
  return p;
};
const turned = (deg: number): Quat => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];

describe('personal signals', () => {
  it('draws nothing on the resting face', () => {
    const a = personalAmounts(learned(), face({}, 99), NO_TURN, OPEN);
    expect(Math.max(...Object.values(a))).toBeLessThan(0.02);
  });
  it('recognises each movement of the setup, on its own side only', () => {
    const p = learned();
    expect(personalAmounts(p, face(TONGUE, 50), NO_TURN, OPEN).tongueOut).toBeGreaterThan(0.8);
    const nose = personalAmounts(p, face(NOSE, 50), NO_TURN, OPEN);
    expect(Math.min(nose.noseSneerLeft ?? 0, nose.noseSneerRight ?? 0)).toBeGreaterThan(0.8);
    const left = personalAmounts(p, face(LEFT, 50), NO_TURN, OPEN);
    expect(left.cheekSquintLeft).toBeGreaterThan(0.8);
    expect(left.cheekSquintRight).toBeLessThan(0.02);
    const right = personalAmounts(p, face(RIGHT, 50), NO_TURN, OPEN);
    expect(right.cheekSquintRight).toBeGreaterThan(0.8);
    expect(right.cheekSquintLeft).toBeLessThan(0.02);
  });
  it('shows nothing where the setup never was: far turned, far away, or with no head pose', () => {
    const p = learned();
    for (const turn of [turned(40), null]) expect(personalAmounts(p, face(TONGUE), turn, OPEN).tongueOut).toBe(0);
    expect(personalAmounts(p, face({ ...TONGUE, size: 30 }), NO_TURN, OPEN).tongueOut).toBe(0);
  });
  it('leaves out a movement whose prompt was not read', () => {
    const { tongue: _missed, ...rest } = SETUP;
    const p = learnPersonal(rest, NO_TURN);
    expect(p && 'noseSneerLeft' in personalAmounts(p, face(NOSE), NO_TURN, OPEN)).toBe(true);
    const { nose: _nose, ...without } = SETUP;
    const q = learnPersonal(without, NO_TURN);
    expect(q && 'noseSneerLeft' in personalAmounts(q, face(NOSE), NO_TURN, OPEN)).toBe(false);
    // The tongue has one rule for everybody, whether its prompt was read or not.
    for (const x of [p, learned()]) expect(x?.weights.tongue).toEqual(newStranger().weights.tongue);
  });
  it('shows the tongue of somebody who did no setup, once their resting face is known, and nothing else', () => {
    const stranger = newStranger();
    // Upright edges over the lip, the line under it hidden, less red.
    const out = { 'lips.v1': 1.0, 'below.h0': 0.25, 'below.r': 0.47 };
    expect(personalAmounts(stranger, face(out), NO_TURN, OPEN)).toEqual({});
    const known = { ...stranger, rest: preparedPatches(face()), restSize: 100 };
    expect(personalAmounts(known, face(out), NO_TURN, OPEN).tongueOut).toBeGreaterThan(0.8);
    expect(personalAmounts(known, face({}, 99), NO_TURN, OPEN).tongueOut).toBe(0);
    expect(personalAmounts(known, face({ 'lips.v1': 1.0 }), NO_TURN, OPEN).tongueOut).toBeLessThan(0.2);
    expect(personalAmounts(known, face(out), turned(40), OPEN).tongueOut).toBe(0);
    expect(Object.keys(personalAmounts(known, face(out), NO_TURN, OPEN))).toEqual(['tongueOut']);
  });
  it('shows a tongue that is only partly out, but not a wide smile that looks the same', () => {
    const known = { ...newStranger(), rest: preparedPatches(face()), restSize: 100 };
    // Under half of what a tongue fully out gives on the recordings (1.9 and more).
    const partly = { 'lips.v1': 0.65, 'below.h0': 0.4, 'below.r': 0.48 };
    const open = personalAmounts(known, face(partly), NO_TURN, OPEN).tongueOut ?? 0;
    expect(open).toBeGreaterThan(0.2);
    expect(personalAmounts(known, face(partly), NO_TURN, { ...OPEN, smile: 1 }).tongueOut).toBeLessThan(open / 4);
  });
  it('keeps the tongue in a closed mouth, whatever the picture looks like', () => {
    const known = { ...newStranger(), rest: preparedPatches(face()), restSize: 100 };
    const jaw = (v: number) => personalAmounts(known, face(TONGUE), NO_TURN, { smile: 0, jaw: v }).tongueOut;
    expect(jaw(0.05)).toBe(0);
    expect(jaw(0.6)).toBe(1);
  });
  it('learns nothing without a resting face', () => {
    expect(learnPersonal({ ...SETUP, rest: [] }, NO_TURN)).toBeNull();
  });
  it('stays within 0..1 for a movement far bigger than the setup', () => {
    const a = personalAmounts(learned(), face({ 'lips.r': 0.99, 'lips.v1': 9, 'mouth.h0': 9 }), NO_TURN, OPEN);
    for (const v of Object.values(a)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
});

import { describe, expect, it } from 'vitest';
import { MOVEMENTS } from '../movements';
import { shapeAmounts } from './amounts';
import type { Character } from './character-kit';
import { CHARACTERS } from './characters';

const identity = Object.fromEntries(MOVEMENTS.map((n) => [n, n]));
const plain = (c: Partial<Character> = {}): Character => ({ ...CHARACTERS.human, resting: {}, gain: {}, ...c });
const side = (name: string, s: 'Left' | 'Right') => `${name}${s}`;

describe('shapeAmounts blinking', () => {
  const all = (s: 'Left' | 'Right') => ({
    [side('eyeBlink', s)]: 1, [side('eyeSquint', s)]: 1, [side('eyeWide', s)]: 1, [side('eyeLookDown', s)]: 1,
  });

  it('a full blink caps squint and removes wide and look-down on that side only', () => {
    const out = shapeAmounts({ ...all('Left'), ...all('Right'), eyeBlinkRight: 0 }, identity, plain());
    expect(out.eyeBlinkLeft).toBe(1);
    expect(out.eyeSquintLeft).toBeCloseTo(0.35);
    expect(out.eyeWideLeft).toBeCloseTo(0);
    expect(out.eyeLookDownLeft).toBeCloseTo(0);
    expect(out.eyeBlinkRight).toBe(0);
    expect(out.eyeSquintRight).toBe(1);
    expect(out.eyeWideRight).toBe(1);
    expect(out.eyeLookDownRight).toBe(1);
  });

  it('a half blink takes half-way', () => {
    const out = shapeAmounts({ eyeBlinkRight: 0.5, eyeWideRight: 1, eyeSquintRight: 1 }, identity, plain());
    expect(out.eyeWideRight).toBeCloseTo(0.5);
    expect(out.eyeSquintRight).toBeCloseTo(1 - 0.65 * 0.5);
  });

  it('blink alone is never changed', () => {
    expect(shapeAmounts({ eyeBlinkLeft: 0.4 }, identity, plain()).eyeBlinkLeft).toBeCloseTo(0.4);
  });
});

describe('shapeAmounts resting and gain', () => {
  it('resting offsets go from the resting amount at 0 to exactly 1 at 1', () => {
    const c = plain({ resting: { browInnerUp: 0.35 } });
    expect(shapeAmounts({}, identity, c).browInnerUp).toBeCloseTo(0.35);
    expect(shapeAmounts({ browInnerUp: 1 }, identity, c).browInnerUp).toBe(1);
    expect(shapeAmounts({ browInnerUp: 0.5 }, identity, c).browInnerUp).toBeCloseTo(0.675);
  });

  it('resting applies only to the names it lists', () => {
    expect(shapeAmounts({}, identity, plain({ resting: { browInnerUp: 0.35 } })).jawOpen).toBe(0);
  });

  it('gains multiply the amount, and names without a gain keep theirs', () => {
    const c = plain({ gain: { mouthPressLeft: 3 } });
    const out = shapeAmounts({ mouthPressLeft: 0.2, mouthPressRight: 0.2 }, identity, c);
    expect(out.mouthPressLeft).toBeCloseTo(0.6);
    expect(out.mouthPressRight).toBeCloseTo(0.2);
  });

  it('the gain applies before the resting offset', () => {
    const c = plain({ gain: { browInnerUp: 2 }, resting: { browInnerUp: 0.5 } });
    expect(shapeAmounts({ browInnerUp: 0.5 }, identity, c).browInnerUp).toBe(1);
  });

  it('maps each movement to the head\'s own shape name', () => {
    const map = { ...identity, jawOpen: 'mouth_open' };
    const out = shapeAmounts({ jawOpen: 0.7 }, map, plain());
    expect(out.mouth_open).toBeCloseTo(0.7);
    expect(out.jawOpen).toBeUndefined();
  });
});

describe('shapeAmounts sides', () => {
  const lefts = MOVEMENTS.filter((n) => n.endsWith('Left'));
  const rights = MOVEMENTS.filter((n) => n.endsWith('Right'));
  const characters = [plain(), ...Object.values(CHARACTERS).filter((c) => c.label !== 'Human')];

  it.each(characters.map((c) => [c.label, c] as const))('%s: left input never changes a Right output', (_, c) => {
    const base = shapeAmounts({}, identity, c);
    for (const name of lefts) {
      const out = shapeAmounts({ [name]: 0.8 }, identity, c);
      for (const r of rights) expect(out[r], `${name} -> ${r}`).toBe(base[r]);
    }
  });

  it.each(characters.map((c) => [c.label, c] as const))('%s: right input never changes a Left output', (_, c) => {
    const base = shapeAmounts({}, identity, c);
    for (const name of rights) {
      const out = shapeAmounts({ [name]: 0.8 }, identity, c);
      for (const l of lefts) expect(out[l], `${name} -> ${l}`).toBe(base[l]);
    }
  });
});

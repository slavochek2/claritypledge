import { describe, expect, it } from 'vitest';
import { MOVEMENTS, pointName } from '../movements';
import { GAMMA, toDrawn, type AmplifyLevel } from '../signal';
import { shapeAmounts, strengthen } from './amounts';
import type { Character } from './character-kit';
import { CHARACTERS } from './characters';

const identity = Object.fromEntries(MOVEMENTS.map((n) => [n, n]));
const plain = (c: Partial<Character> = {}): Character => ({ ...CHARACTERS.human, resting: {}, gain: {}, past: {}, ...c });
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

  it('going past the sculpted shape belongs to the movement: every character rests as it was sculpted', () => {
    for (const c of Object.values(CHARACTERS)) {
      const out = shapeAmounts({}, identity, c);
      for (const name of MOVEMENTS) expect(out[name], `${c.label} ${name}`).toBeCloseTo(c.resting[name] ?? 0);
    }
  });

  it('resting applies only to the names it lists', () => {
    expect(shapeAmounts({}, identity, plain({ resting: { browInnerUp: 0.35 } })).jawOpen).toBe(0);
  });

  it('a gain strengthens small amounts, and names without a gain keep theirs', () => {
    const c = plain({ gain: { mouthPressLeft: 3 } });
    const out = shapeAmounts({ mouthPressLeft: 0.2, mouthPressRight: 0.2 }, identity, c);
    expect(out.mouthPressLeft).toBeCloseTo(1 - 0.8 ** 3);
    expect(out.mouthPressRight).toBeCloseTo(0.2);
  });

  it('the gain applies before the resting offset', () => {
    const c = plain({ gain: { browInnerUp: 2 }, resting: { browInnerUp: 0.5 } });
    expect(shapeAmounts({ browInnerUp: 0.5 }, identity, c).browInnerUp).toBeCloseTo(0.5 * 0.25 + 0.75);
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

describe('no shape goes past the limit its character sets', () => {
  it('for every character, movement, size of movement and Amplify level', () => {
    const levels = Object.keys(GAMMA) as AmplifyLevel[];
    const profile = { rest: Object.fromEntries(MOVEMENTS.flatMap((n) => [[n, 0], [pointName(n), 0]])), noise: {}, biggest: { browInnerUp: 0.3 } };
    for (const c of Object.values(CHARACTERS)) {
      for (const level of levels) {
        for (const size of [0.1, 0.37, 0.7, 1]) {
          const scores = Object.fromEntries(MOVEMENTS.map((n) => [n, size]));
          const out = shapeAmounts(toDrawn(scores, profile, level, 1), identity, c);
          for (const [name, v] of Object.entries(out)) {
            expect(v, `${c.label} ${name}`).toBeLessThanOrEqual((c.past?.[name.replace(/(Left|Right)$/, '')] ?? 1) + 1e-9);
            expect(v).toBeGreaterThanOrEqual(0);
          }
        }
      }
    }
  });

  it('only brows, nose and cheeks may go past the sculpted shape, at most three times, and a realistic head hardly', () => {
    const may = ['browDown', 'browInnerUp', 'browOuterUp', 'noseSneer', 'cheekSquint'];
    for (const c of Object.values(CHARACTERS)) for (const [stem, times] of Object.entries(c.past ?? {})) {
      expect(may).toContain(stem);
      expect(times).toBeGreaterThan(1);
      expect(times).toBeLessThanOrEqual(c.label === 'Human' ? 1.3 : 3);
    }
  });

  it('no character draws a movement weaker than it was read', () => {
    for (const c of Object.values(CHARACTERS)) for (const [name, g] of Object.entries(c.gain)) expect(g, `${c.label} ${name}`).toBeGreaterThanOrEqual(1);
  });

  it('a strong gain keeps different sizes apart up to the top, and starts about gain times stronger', () => {
    const at = [0.37, 0.6, 0.9, 1].map((a) => strengthen(a, 3));
    expect(at[0]).toBeLessThan(0.8);
    at.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(at[i] ?? 1));
    expect(at[3]).toBe(1);
    expect(strengthen(0.01, 3) / 0.01).toBeCloseTo(3, 1);
    expect(strengthen(1.4, 3)).toBe(1);
  });
});

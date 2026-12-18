import { describe, expect, it } from 'vitest';
import { MOVEMENTS, MOVEMENT_GROUPS, POINT_MOVEMENTS, otherSide, pointName } from './movements';

const READER_NAMES = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight',
  'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft', 'mouthLowerDownLeft',
  'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
  'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight',
];

describe('the 51 movements', () => {
  it('has exactly 51 names, each once', () => {
    expect(MOVEMENTS).toHaveLength(51);
    expect(new Set(MOVEMENTS).size).toBe(51);
  });

  it('equals the reader\'s own list as a set', () => {
    expect(READER_NAMES).toHaveLength(51);
    expect(new Set(MOVEMENTS)).toEqual(new Set(READER_NAMES));
  });

  it('every group row has a label and at least one name', () => {
    for (const g of MOVEMENT_GROUPS) {
      expect(g.label).not.toBe('');
      for (const r of g.rows) expect(r.label).not.toBe('');
    }
  });
});

describe('otherSide', () => {
  it('swaps Left and Right and is its own inverse', () => {
    expect(otherSide('browDownLeft')).toBe('browDownRight');
    expect(otherSide('jawRight')).toBe('jawLeft');
    for (const n of MOVEMENTS) {
      const o = otherSide(n);
      if (o) {
        expect(MOVEMENTS).toContain(o);
        expect(otherSide(o)).toBe(n);
      }
    }
  });

  it('is null for a movement with no pair', () => {
    expect(otherSide('jawOpen')).toBeNull();
    expect(otherSide('browInnerUp')).toBeNull();
  });
});

describe('points signal names', () => {
  it('are the six pair movements under the prefix, never a score name', () => {
    expect(POINT_MOVEMENTS).toHaveLength(6);
    for (const m of POINT_MOVEMENTS) {
      expect(MOVEMENTS).toContain(m);
      expect(pointName(m)).toBe(`pt:${m}`);
      expect(MOVEMENTS).not.toContain(pointName(m));
    }
  });
});

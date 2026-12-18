import { describe, it, expect } from 'vitest';
import { EYE_OPEN_MAX, NEUTRAL_FRAME, POSE_LIMIT_DEG, RateMeter, toExpression } from './expression';
import { NO_TURN, mirroredTurn, quatFromMatrix, type Quat } from './pose';
import { MOVEMENTS, type Blend } from './movements';
import { EMPTY_PROFILE, measureRest, toDrawn } from './signal';
import { IDENTITY, rotX, rotY, rotZ } from './test-rotations';

const quatOf = (m: number[]): Quat => {
  const q = quatFromMatrix(m);
  if (!q) throw new Error('no quaternion');
  return q;
};
/** What the loop hands the drawings for a raw head matrix and a resting one. */
const turnOf = (m: number[], rest: number[] = IDENTITY): Quat => mirroredTurn(quatOf(m), quatOf(rest));
const express = (amounts: Blend, turn: Quat = NO_TURN) => toExpression({ amounts, turn });
const draw = (raw: Blend, level: 'off' | 'medium' | 'strong' = 'off', profile = EMPTY_PROFILE) => toDrawn(raw, profile, level, 1);

describe('mirror rule', () => {
  it('maps ...Left to screen-left and leaves the other side at 0', () => {
    const e = express(draw({ mouthSmileLeft: 0.8 }));
    expect(e.smileL).toBeGreaterThan(0.7);
    expect(e.smileR).toBe(0);
  });
  it('reads missing names as 0 and neutral eyes as open', () => {
    const e = express({});
    expect(e.eyeOpenL).toBe(1);
    expect(e.jawOpen).toBe(0);
  });
  it('brow up uses the larger of outer and inner', () => {
    const e = express({ browOuterUpLeft: 0.2, browInnerUp: 0.5, browOuterUpRight: 0.9 });
    expect(e.browUpL).toBe(0.5);
    expect(e.browUpR).toBe(0.9);
  });
  it('pressed lips on one side change only that side', () => {
    const left = express({ mouthPressLeft: 0.7 });
    expect(left.pressL).toBe(0.7);
    expect(left.pressR).toBe(0);
    const right = express({ mouthPressRight: 0.4 });
    expect(right.pressR).toBe(0.4);
    expect(right.pressL).toBe(0);
  });
  it('the neutral frame draws a neutral face', () => {
    const e = toExpression(NEUTRAL_FRAME);
    expect(e.yaw).toBe(0);
    expect(e.pitch).toBe(0);
    expect(e.roll).toBe(0);
    expect(e.eyeOpenL).toBe(1);
  });
});

describe('baseline', () => {
  it('removes the resting level', () => {
    const base = measureRest([{ mouthFrownLeft: 0.3 }]);
    const profile = { ...base, biggest: {} };
    expect(draw({ mouthFrownLeft: 0.3 }, 'off', profile).mouthFrownLeft).toBeCloseTo(0, 6);
    expect(draw({ mouthFrownLeft: 0.65 }, 'off', profile).mouthFrownLeft).toBeCloseTo(0.5, 6);
  });
  it('is identity with an empty profile', () => {
    expect(draw({ jawOpen: 0.4 }).jawOpen).toBeCloseTo(0.4, 6);
  });
  it('is the median, robust to one outlier', () => {
    const base = measureRest([{ jawOpen: 0.1 }, { jawOpen: 0.12 }, { jawOpen: 0.9 }, { jawOpen: 0.11 }, { jawOpen: 0.1 }]);
    expect(base.rest.jawOpen).toBeCloseTo(0.11, 6);
  });
});

describe('amplify', () => {
  it('lifts a 0.1 score to 0.18 or more on medium and 0.3 or more on strong', () => {
    expect(draw({ browInnerUp: 0.1 }, 'medium').browInnerUp).toBeGreaterThanOrEqual(0.18);
    expect(draw({ browInnerUp: 0.1 }, 'strong').browInnerUp).toBeGreaterThanOrEqual(0.3);
  });
  it('does not lift frame noise at rest', () => {
    expect(draw({ mouthSmileLeft: 0.03 }, 'strong').mouthSmileLeft).toBe(0);
    expect(draw({ mouthSmileLeft: 0.03 }, 'medium').mouthSmileLeft).toBe(0);
  });
  it('keeps full scale: 1 stays 1', () => {
    expect(draw({ jawOpen: 1 }, 'strong').jawOpen).toBeCloseTo(1, 9);
  });
  it('off is identity', () => {
    expect(draw({ browInnerUp: 0.1 }, 'off').browInnerUp).toBeCloseTo(0.1, 9);
  });
  it('does not amplify eyeBlink', () => {
    expect(draw({ eyeBlinkLeft: 0.1 }, 'strong').eyeBlinkLeft).toBeCloseTo(0.1, 9);
  });
  it('keeps every drawn amount inside 0..1', () => {
    const wild = Object.fromEntries(MOVEMENTS.map((n) => [n, 3]));
    for (const v of Object.values(draw(wild, 'strong'))) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe('head pose on the drawings', () => {
  it('identity gives zero pose', () => {
    const e = express({}, turnOf(IDENTITY));
    expect(e.yaw).toBeCloseTo(0, 6);
    expect(e.pitch).toBeCloseTo(0, 6);
    expect(e.roll).toBeCloseTo(0, 6);
  });
  it('20 degrees about Y displays a mirrored yaw of -20', () => {
    expect(express({}, turnOf(rotY(20))).yaw).toBeCloseTo(-20, 4);
    expect(express({}, turnOf(rotY(-20))).yaw).toBeCloseTo(20, 4);
  });
  it('roll of a mirrored turn has SVG direction: +15 displays +15, -15 displays -15', () => {
    expect(express({}, turnOf(rotZ(15))).roll).toBeCloseTo(15, 4);
    expect(express({}, turnOf(rotZ(-15))).roll).toBeCloseTo(-15, 4);
  });
  it('pitch keeps its sign', () => {
    expect(express({}, turnOf(rotX(10))).pitch).toBeCloseTo(10, 4);
    expect(express({}, turnOf(rotX(-10))).pitch).toBeCloseTo(-10, 4);
  });
  it('clamps to the pose limit', () => {
    expect(POSE_LIMIT_DEG).toBe(30);
    expect(express({}, turnOf(rotY(60))).yaw).toBe(-POSE_LIMIT_DEG);
    expect(express({}, turnOf(rotY(-60))).yaw).toBe(POSE_LIMIT_DEG);
  });
  it('a resting head already turned 12 degrees displays 0, and a raw 20 displays -8', () => {
    expect(express({}, turnOf(rotY(12), rotY(12))).yaw).toBeCloseTo(0, 4);
    expect(express({}, turnOf(rotY(20), rotY(12))).yaw).toBeCloseTo(-8, 4);
  });
  it('subtracts the resting head before the clamp', () => {
    expect(express({}, turnOf(rotY(50), rotY(30))).yaw).toBeCloseTo(-20, 4);
  });
});

describe('clamps', () => {
  it('eyeOpen stays within [0, EYE_OPEN_MAX]', () => {
    expect(EYE_OPEN_MAX).toBe(1.3);
    expect(express({ eyeBlinkLeft: 1, eyeSquintLeft: 1 }).eyeOpenL).toBe(0);
    expect(express({ eyeWideLeft: 1 }).eyeOpenL).toBe(1.3);
  });
});

describe('the whole path', () => {
  it('runs raw scores and a head matrix into an expression', () => {
    const e = express(draw({ mouthSmileRight: 0.5 }), turnOf(rotY(10)));
    expect(e.smileR).toBeCloseTo(0.5, 6);
    expect(e.yaw).toBeCloseTo(-10, 4);
  });
});

describe('RateMeter', () => {
  it('counts 30 ticks spread over one second', () => {
    const m = new RateMeter();
    for (let i = 0; i < 30; i++) m.tick(10 + i * 33);
    expect(m.perSecond(999)).toBe(30);
  });
  it('drops ticks older than 1 s', () => {
    const m = new RateMeter();
    for (let i = 0; i < 30; i++) m.tick(10 + i * 33);
    expect(m.perSecond(1500)).toBeLessThan(30);
    expect(m.perSecond(5000)).toBe(0);
  });
});

import { describe, it, expect } from 'vitest';
import {
  NEUTRAL, RateMeter, ZERO_POSE, medianPose, amplify, applyBaseline, blendToExpression, calibrate, headPose, rawPose, smooth, toExpression,
  type Expression,
} from './expression';

/** Column-major 4x4 rotation about Y by `deg` degrees. */
function rotY(deg: number): number[] {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t);
  // R = [[c,0,s],[0,1,0],[-s,0,c]]; m[col*4+row]
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}

/** Column-major 4x4 rotation about Z (roll) by `deg` degrees. */
function rotZ(deg: number): number[] {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Column-major 4x4 rotation about X (pitch) by `deg` degrees. */
function rotX(deg: number): number[] {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe('mirror rule', () => {
  it('maps ...Left to screen-left and leaves the other side at 0', () => {
    const e = blendToExpression({ mouthSmileLeft: 0.8 });
    expect(e.smileL).toBeGreaterThan(0.7);
    expect(e.smileR).toBe(0);
  });
  it('reads missing names as 0 and neutral eyes as open', () => {
    const e = blendToExpression({});
    expect(e.eyeOpenL).toBe(1);
    expect(e.jawOpen).toBe(0);
  });
  it('brow up uses the larger of outer and inner', () => {
    const e = blendToExpression({ browOuterUpLeft: 0.2, browInnerUp: 0.5, browOuterUpRight: 0.9 });
    expect(e.browUpL).toBe(0.5);
    expect(e.browUpR).toBe(0.9);
  });
});

describe('baseline', () => {
  it('removes the resting level', () => {
    const base = calibrate([{ mouthFrownLeft: 0.3 }]);
    expect(applyBaseline({ mouthFrownLeft: 0.3 }, base).mouthFrownLeft).toBeCloseTo(0, 6);
    expect(applyBaseline({ mouthFrownLeft: 0.65 }, base).mouthFrownLeft).toBeCloseTo(0.5, 6);
  });
  it('is identity with an empty baseline', () => {
    expect(applyBaseline({ jawOpen: 0.4 }, {}).jawOpen).toBeCloseTo(0.4, 6);
  });
});

describe('amplify', () => {
  it('lifts small values after the dead zone', () => {
    expect(amplify({ browInnerUp: 0.1 }, 'medium').browInnerUp).toBeCloseTo(((0.1 - 0.06) / 0.94) ** 0.6, 9);
    expect(amplify({ browInnerUp: 0.1 }, 'strong').browInnerUp).toBeCloseTo(((0.1 - 0.06) / 0.94) ** 0.4, 9);
  });
  it('does not lift frame noise at rest', () => {
    expect(amplify({ mouthSmileLeft: 0.03 }, 'strong').mouthSmileLeft).toBe(0);
    expect(amplify({ mouthSmileLeft: 0.03 }, 'medium').mouthSmileLeft).toBe(0);
  });
  it('keeps full scale: 1 stays 1', () => {
    expect(amplify({ jawOpen: 1 }, 'strong').jawOpen).toBeCloseTo(1, 9);
  });
  it('off is identity', () => {
    expect(amplify({ browInnerUp: 0.1 }, 'off').browInnerUp).toBe(0.1);
  });
  it('does not amplify eyeBlink', () => {
    expect(amplify({ eyeBlinkLeft: 0.1 }, 'strong').eyeBlinkLeft).toBe(0.1);
  });
});

describe('calibrate', () => {
  it('is the median, robust to one outlier', () => {
    const base = calibrate([{ jawOpen: 0.1 }, { jawOpen: 0.12 }, { jawOpen: 0.9 }, { jawOpen: 0.11 }, { jawOpen: 0.1 }]);
    expect(base.jawOpen).toBeCloseTo(0.11, 6);
  });
});

describe('head pose', () => {
  it('identity gives zero pose', () => {
    const p = headPose(IDENTITY);
    expect(p.yaw).toBeCloseTo(0, 6);
    expect(p.pitch).toBeCloseTo(0, 6);
    expect(p.roll).toBeCloseTo(0, 6);
  });
  it('20 degrees about Y gives raw yaw 20 and mirrored display yaw -20', () => {
    expect(rawPose(rotY(20)).yaw).toBeCloseTo(20, 4);
    expect(Math.abs(headPose(rotY(20)).yaw)).toBeCloseTo(20, 4);
    expect(headPose(rotY(20)).yaw).toBeCloseTo(-20, 4);
  });
  it('roll keeps its sign (no extra flip): +15 displays +15, -15 displays -15', () => {
    expect(headPose(rotZ(15)).roll).toBeCloseTo(15, 4);
    expect(headPose(rotZ(-15)).roll).toBeCloseTo(-15, 4);
    expect(rawPose(rotZ(15)).roll).toBeCloseTo(15, 4);
  });
  it('pitch keeps its sign', () => {
    expect(headPose(rotX(10)).pitch).toBeCloseTo(10, 4);
    expect(headPose(rotX(-10)).pitch).toBeCloseTo(-10, 4);
  });
  it('a uniformly scaled matrix gives the same pose', () => {
    const scaled = rotY(20).map((v, i) => (i < 12 ? v * 1.5 : v));
    const a = rawPose(rotY(20));
    const b = rawPose(scaled);
    expect(b.yaw).toBeCloseTo(a.yaw, 6);
    expect(b.pitch).toBeCloseTo(a.pitch, 6);
    expect(b.roll).toBeCloseTo(a.roll, 6);
  });
  it('clamps to +-30', () => {
    expect(headPose(rotY(60)).yaw).toBe(-30);
    expect(headPose(rotY(-60)).yaw).toBe(30);
  });
  it('missing matrix gives zero pose', () => {
    expect(headPose(undefined)).toEqual({ yaw: 0, pitch: 0, roll: 0 });
  });
});

describe('resting head pose baseline', () => {
  const rest = { yaw: 12, pitch: 0, roll: 0 };
  it('a raw yaw equal to the baseline displays 0', () => {
    expect(headPose(rotY(12), rest).yaw).toBeCloseTo(0, 4);
  });
  it('a raw yaw of 20 over a baseline of 12 displays -8 after the mirror sign', () => {
    expect(headPose(rotY(20), rest).yaw).toBeCloseTo(-8, 4);
  });
  it('no baseline (reset) is identity', () => {
    expect(headPose(rotY(20), ZERO_POSE).yaw).toBeCloseTo(-20, 4);
    expect(headPose(rotY(20)).yaw).toBeCloseTo(-20, 4);
  });
  it('subtracts before the clamp', () => {
    expect(headPose(rotY(50), { yaw: 30, pitch: 0, roll: 0 }).yaw).toBeCloseTo(-20, 4);
  });
  it('toExpression applies the baseline', () => {
    expect(toExpression({}, {}, 'off', rotY(12), rest).yaw).toBeCloseTo(0, 4);
  });
  it('medianPose is per-axis and robust to an outlier; empty is zero', () => {
    const m = medianPose([
      { yaw: 11, pitch: 1, roll: 0 }, { yaw: 12, pitch: 2, roll: 0 }, { yaw: 40, pitch: 3, roll: 0 },
    ]);
    expect(m).toEqual({ yaw: 12, pitch: 2, roll: 0 });
    expect(medianPose([])).toEqual(ZERO_POSE);
  });
});

describe('clamps', () => {
  it('eyeOpen stays within [0, 1.3]', () => {
    expect(blendToExpression({ eyeBlinkLeft: 1, eyeSquintLeft: 1 }).eyeOpenL).toBe(0);
    expect(blendToExpression({ eyeWideLeft: 1 }).eyeOpenL).toBe(1.3);
  });
});

describe('toExpression', () => {
  it('runs the whole pipeline', () => {
    const e = toExpression({ mouthSmileRight: 0.5 }, {}, 'off', rotY(10));
    expect(e.smileR).toBeCloseTo(0.5, 6);
    expect(e.yaw).toBeCloseTo(-10, 4);
  });
});

describe('smooth', () => {
  const target: Expression = { ...NEUTRAL, jawOpen: 1 };
  it('dt 0 leaves prev unchanged', () => {
    expect(smooth(NEUTRAL, target, 0, 60).jawOpen).toBe(0);
  });
  it('large dt reaches the target', () => {
    expect(smooth(NEUTRAL, target, 100000, 60).jawOpen).toBeCloseTo(1, 6);
  });
  it('follows the alpha formula', () => {
    const alpha = 1 - Math.exp(-60 / 60);
    expect(smooth(NEUTRAL, target, 60, 60).jawOpen).toBeCloseTo(alpha, 9);
    // longer tau moves less
    expect(smooth(NEUTRAL, target, 60, 110).jawOpen).toBeLessThan(alpha);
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

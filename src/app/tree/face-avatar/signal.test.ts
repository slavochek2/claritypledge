import { describe, expect, it } from 'vitest';
import { MOVEMENTS, pointName, type Blend } from './movements';
import {
  EMPTY_PROFILE, MIN_RANGE, fullLift, glide, learnBiggest, liftOf, measureRest, quantile, rangeTrust, steady, toDrawn, type Profile,
} from './signal';

/** A profile whose names all rest at `rest` with `noise`, plus overrides. */
function profile(over: Partial<Profile> = {}, rest = 0, noise = 0.01): Profile {
  const names = [...MOVEMENTS, ...MOVEMENTS.map(pointName)];
  return {
    rest: Object.fromEntries(names.map((n) => [n, rest])),
    noise: Object.fromEntries(names.map((n) => [n, noise])),
    biggest: {},
    ...over,
  };
}

describe('personal range', () => {
  it('a personal maximum of 0.3 over a rest of 0 draws as 1', () => {
    const p = profile({ biggest: { jawOpen: 0.3 } });
    expect(toDrawn({ jawOpen: 0.3 }, p, 'off', 1).jawOpen).toBeCloseTo(1, 9);
  });

  it('half the personal maximum draws as half', () => {
    const p = profile({ biggest: { jawOpen: 0.3 } });
    expect(toDrawn({ jawOpen: 0.15 }, p, 'off', 1).jawOpen).toBeCloseTo(0.5, 9);
  });

  it('maxima of 0.45 left and 0.25 right: both fully squeezed draw 1 and about 0.55', () => {
    const p = profile({ biggest: { eyeSquintLeft: 0.45, eyeSquintRight: 0.25 } });
    const out = toDrawn({ eyeSquintLeft: 0.45, eyeSquintRight: 0.25 }, p, 'off', 1);
    expect(out.eyeSquintLeft).toBeCloseTo(1, 9);
    expect(out.eyeSquintRight).toBeCloseTo(0.25 / 0.45, 6);
    expect(out.eyeSquintRight).toBeGreaterThan(0.54);
    expect(out.eyeSquintRight).toBeLessThan(0.57);
  });

  it('a pair shares the larger side\'s range whichever side was larger', () => {
    const p = profile({ biggest: { eyeSquintLeft: 0.25, eyeSquintRight: 0.45 } });
    expect(fullLift('eyeSquintLeft', p)).toBeCloseTo(0.45, 9);
    expect(fullLift('eyeSquintRight', p)).toBeCloseTo(0.45, 9);
  });

  /** The person makes one movement as big as they can, at this lift, and later makes the same one again. */
  const drawnAtBiggest = (lift: number, noise: number): number => {
    const held = Array.from({ length: 30 }, () => ({ browDownLeft: lift }));
    const learned = learnBiggest(profile({}, 0, noise), held, ['browDownLeft']);
    return toDrawn({ browDownLeft: lift }, learned, 'off', 1).browDownLeft ?? 0;
  };

  it('a small but clear biggest movement draws full: no cliff at 0.08, at any low noise', () => {
    expect(drawnAtBiggest(0.079, 0.005)).toBeCloseTo(1, 6);
    expect(drawnAtBiggest(0.081, 0.005)).toBeCloseTo(1, 6);
  });

  it('the drawn size of a biggest movement grows without a jump from 0.04 to 0.12', () => {
    for (const noise of [0.003, 0.005, 0.01, 0.015, 0.02]) {
      let before = drawnAtBiggest(0.04, noise);
      for (let lift = 0.041; lift <= 0.12; lift += 0.001) {
        const now = drawnAtBiggest(lift, noise);
        expect(now).toBeGreaterThanOrEqual(before - 1e-9);
        expect(now - before).toBeLessThan(0.05);
        before = now;
      }
    }
  });

  it('a biggest movement within the noise is not a range, and still draws nothing', () => {
    const learned = learnBiggest(profile({}, 0, 0.02), Array.from({ length: 30 }, () => ({ browDownLeft: 0.035 })), ['browDownLeft']);
    expect(rangeTrust('browDownLeft', learned)).toBe(0);
    expect(fullLift('browDownLeft', learned)).toBe(1);
    expect(drawnAtBiggest(0.035, 0.02)).toBe(0);
  });

  it('nothing is drawn at more than 25 times its size, however small and clean the biggest movement was', () => {
    expect(MIN_RANGE).toBe(0.04);
    expect(drawnAtBiggest(0.024, 0.003)).toBeCloseTo(0.024 / 0.04, 6);
  });

  it('a pair is trusted by its noisier side, so the quiet side cannot stretch the noisy one', () => {
    const p = profile({ noise: { browDownLeft: 0.005, browDownRight: 0.03 }, biggest: { browDownLeft: 0.1 } });
    expect(rangeTrust('browDownLeft', p)).toBe(0);
    expect(rangeTrust('browDownRight', p)).toBe(0);
  });

  it('one stray frame of 0.9 in a 30-frame hold of 0.3 does not set the maximum', () => {
    const held: Blend[] = Array.from({ length: 30 }, (_, i) => ({ jawOpen: i === 12 ? 0.9 : 0.3 }));
    const learned = learnBiggest(profile(), held, ['jawOpen']);
    expect(learned.biggest.jawOpen).toBeCloseTo(0.3, 6);
  });

  it('a hold keeps the lift above rest, not the raw value', () => {
    const held = Array.from({ length: 30 }, () => ({ jawOpen: 0.5 }));
    expect(learnBiggest(profile({}, 0.2), held, ['jawOpen']).biggest.jawOpen).toBeCloseTo(0.3, 6);
  });

  it('learnBiggest never changes names outside its targets', () => {
    const before = profile({ biggest: { jawOpen: 0.5, browInnerUp: 0.4, 'pt:eyeSquintRight': 0.2, eyeSquintRight: 0.3 } });
    const held = Array.from({ length: 30 }, () => ({ eyeSquintLeft: 0.4, 'pt:eyeSquintLeft': 0.3, jawOpen: 0.01, eyeSquintRight: 0.01 }));
    const after = learnBiggest(before, held, ['eyeSquintLeft']);
    expect(after.biggest.jawOpen).toBe(0.5);
    expect(after.biggest.browInnerUp).toBe(0.4);
    expect(after.biggest.eyeSquintRight).toBe(0.3);
    expect(after.biggest['pt:eyeSquintRight']).toBe(0.2);
    expect(after.biggest.eyeSquintLeft).toBeCloseTo(0.4, 6);
    expect(after.biggest['pt:eyeSquintLeft']).toBeCloseTo(0.3, 6);
    expect(after.rest).toBe(before.rest);
  });

  it('a target that was not moved goes back to the standard range instead of keeping an old maximum', () => {
    const before = profile({ biggest: { jawOpen: 0.5 } });
    const after = learnBiggest(before, [{ jawOpen: 0 }, { jawOpen: 0 }], ['jawOpen']);
    expect(after.biggest.jawOpen).toBe(0);
    expect(fullLift('jawOpen', after)).toBe(1);
  });

  it('keeping the larger one, a smaller or barely made movement leaves the range alone and a larger one raises it', () => {
    const before = profile({ biggest: { browDownLeft: 0.5, browDownRight: 0.5 } });
    const after = learnBiggest(before, [{ browDownLeft: 0.3, browDownRight: 0.05 }], ['browDownLeft', 'browDownRight'], true);
    expect(after.biggest).toEqual({ browDownLeft: 0.5, browDownRight: 0.5 });
    expect(learnBiggest(before, [{ browDownLeft: 0.7 }], ['browDownLeft'], true).biggest.browDownLeft).toBeCloseTo(0.7, 6);
  });

  it('before any range is learned, the same lift draws the same on both sides of an uneven resting face', () => {
    const p = profile({ rest: { eyeSquintLeft: 0.25, eyeSquintRight: 0 } });
    const drawn = toDrawn({ eyeSquintLeft: 0.55, eyeSquintRight: 0.3 }, p, 'off', 0);
    expect(drawn.eyeSquintLeft).toBeCloseTo(0.3, 6);
    expect(drawn.eyeSquintRight).toBeCloseTo(0.3, 6);
  });

  it('a hold with no face in view keeps what was learned before', () => {
    const before = profile({ biggest: { jawOpen: 0.5 } });
    expect(learnBiggest(before, [], ['jawOpen']).biggest.jawOpen).toBe(0.5);
  });

  it('points signals of a pair share the larger side too, even above 1', () => {
    const p = profile({ biggest: { 'pt:eyeSquintLeft': 2, 'pt:eyeSquintRight': 1 } });
    const drawn = toDrawn({ 'pt:eyeSquintLeft': 2, 'pt:eyeSquintRight': 1 }, p, 'off', 1);
    expect(drawn.eyeSquintLeft).toBeCloseTo(1, 6);
    expect(drawn.eyeSquintRight).toBeCloseTo(0.5, 6);
  });

  it('ending a smile that was there while calibrating draws no nose wrinkle and no cheek raise', () => {
    const p = profile({ rest: { mouthSmileLeft: 0.5, 'pt:noseSneerLeft': -4.35, 'pt:cheekSquintLeft': -5.35 } });
    // The smile ends: the whole smile's share is no longer taken out, though the nose and cheek moved down a little.
    const ended = toDrawn({ mouthSmileLeft: 0, 'pt:noseSneerLeft': -4.25, 'pt:cheekSquintLeft': -5.2 }, p, 'off', 1);
    expect([ended.noseSneerLeft, ended.cheekSquintLeft]).toEqual([0, 0]);
    // A real wrinkle with the same smile still shows.
    const wrinkle = toDrawn({ mouthSmileLeft: 0.5, 'pt:noseSneerLeft': -3.75 }, p, 'off', 1);
    expect(wrinkle.noseSneerLeft).toBeCloseTo(0.6, 6);
  });

  it('an unpaired and a paired name do not leak into each other', () => {
    const p = profile({ biggest: { jawOpen: 0.5, mouthSmileLeft: 0.2 } });
    expect(fullLift('jawOpen', p)).toBe(0.5);
    expect(fullLift('mouthSmileLeft', p)).toBe(0.2);
    expect(fullLift('mouthSmileRight', p)).toBe(0.2);
    // Another pair and the other unpaired names keep the default range.
    expect(fullLift('mouthFrownLeft', p)).toBe(1);
    expect(fullLift('jawForward', p)).toBe(1);
    expect(fullLift('mouthLeft', p)).toBe(1);
  });
});

describe('noise floor (Amplify off)', () => {
  it('resting 0.02 with sd 0.01: a 0.06 reading draws at 0.035 or more', () => {
    const p = profile({}, 0.02, 0.01);
    expect(toDrawn({ mouthSmileLeft: 0.06 }, p, 'off', 1).mouthSmileLeft).toBeGreaterThanOrEqual(0.035);
  });

  it('resting 0.05 with sd 0.04: a 0.06 reading draws as 0', () => {
    const p = profile({}, 0.05, 0.04);
    expect(toDrawn({ mouthSmileLeft: 0.06 }, p, 'off', 1).mouthSmileLeft).toBe(0);
  });

  it('a value at or below rest draws as 0', () => {
    expect(liftOf('jawOpen', 0.02, profile({}, 0.1))).toBe(0);
    expect(liftOf('jawOpen', 0.1, profile({}, 0.1))).toBe(0);
  });

  it('a lift of 2 noise widths is cut and 4 noise widths passes whole', () => {
    const p = profile({}, 0, 0.01);
    expect(liftOf('jawOpen', 0.02, p)).toBe(0);
    expect(liftOf('jawOpen', 0.04, p)).toBeCloseTo(0.04, 9);
  });
});

describe('uncalibrated amplify (round 1 rules)', () => {
  it('a 0.1 score draws at 0.18 or more on medium and 0.3 or more on strong', () => {
    expect(toDrawn({ browInnerUp: 0.1 }, EMPTY_PROFILE, 'medium', 1).browInnerUp).toBeGreaterThanOrEqual(0.18);
    expect(toDrawn({ browInnerUp: 0.1 }, EMPTY_PROFILE, 'strong', 1).browInnerUp).toBeGreaterThanOrEqual(0.3);
  });

  it('a 0.03 resting score draws as 0', () => {
    for (const level of ['off', 'medium', 'strong'] as const) {
      expect(toDrawn({ mouthSmileLeft: 0.03 }, EMPTY_PROFILE, level, 1).mouthSmileLeft).toBe(0);
    }
  });

  it('keeps full scale and does not amplify a blink', () => {
    expect(toDrawn({ jawOpen: 1 }, EMPTY_PROFILE, 'strong', 1).jawOpen).toBeCloseTo(1, 9);
    expect(toDrawn({ eyeBlinkLeft: 0.1 }, EMPTY_PROFILE, 'strong', 1).eyeBlinkLeft).toBeCloseTo(0.1, 9);
    expect(toDrawn({ jawOpen: 0.1 }, EMPTY_PROFILE, 'off', 1).jawOpen).toBeCloseTo(0.1, 9);
  });

  it('draws every one of the 51 names and nothing else', () => {
    expect(Object.keys(toDrawn({}, EMPTY_PROFILE, 'off', 1)).sort()).toEqual([...MOVEMENTS].sort());
  });
});

describe('measureRest', () => {
  it('rest is the median, robust to one outlier', () => {
    const { rest } = measureRest([{ jawOpen: 0.1 }, { jawOpen: 0.12 }, { jawOpen: 0.9 }, { jawOpen: 0.11 }, { jawOpen: 0.1 }]);
    expect(rest.jawOpen).toBeCloseTo(0.11, 6);
  });

  it('recovers the standard deviation of gaussian-like samples within 30%', () => {
    let seed = 12345;
    const uniform = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return (seed + 1) / 4294967297; };
    const gaussian = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
    for (const sd of [0.01, 0.02, 0.04]) {
      const samples = Array.from({ length: 200 }, () => ({ jawOpen: 0.1 + sd * gaussian() }));
      const { rest, noise } = measureRest(samples);
      expect(rest.jawOpen).toBeGreaterThan(0.1 - sd);
      expect(rest.jawOpen).toBeLessThan(0.1 + sd);
      expect(Math.abs((noise.jawOpen ?? 0) - sd) / sd).toBeLessThan(0.3);
    }
  });

  it('a score stuck at 0 still has a small noise, never 0', () => {
    const { noise } = measureRest(Array.from({ length: 10 }, () => ({ jawOpen: 0 })));
    expect(noise.jawOpen).toBeGreaterThan(0);
  });

  it('measures every name that appears, including points signals', () => {
    const { rest } = measureRest([{ jawOpen: 0.1, 'pt:eyeSquintLeft': 0.3 }, { jawOpen: 0.1, 'pt:eyeSquintLeft': 0.3 }]);
    expect(rest['pt:eyeSquintLeft']).toBeCloseTo(0.3, 9);
  });
});

describe('points signals', () => {
  const pt = pointName('eyeSquintLeft');
  const calibrated = (biggest: Blend = {}) => profile({ biggest });

  it('are ignored before calibration, whatever their size', () => {
    expect(toDrawn({ [pt]: 5 }, EMPTY_PROFILE, 'off', 1).eyeSquintLeft).toBe(0);
    const noRest = { ...calibrated(), rest: { eyeSquintLeft: 0 } };
    expect(toDrawn({ [pt]: 5 }, noRest, 'off', 1).eyeSquintLeft).toBe(0);
  });

  it('count after calibration and fade to 0 with pointTrust 0', () => {
    const p = calibrated({ [pt]: 1 });
    expect(toDrawn({ [pt]: 0.6 }, p, 'off', 1).eyeSquintLeft).toBeCloseTo(0.6, 9);
    expect(toDrawn({ [pt]: 0.6 }, p, 'off', 0.5).eyeSquintLeft).toBeCloseTo(0.3, 9);
    expect(toDrawn({ [pt]: 0.6 }, p, 'off', 0).eyeSquintLeft).toBe(0);
  });

  it('do not fade the score', () => {
    const p = calibrated({ eyeSquintLeft: 1 });
    expect(toDrawn({ eyeSquintLeft: 0.6 }, p, 'off', 0).eyeSquintLeft).toBeCloseTo(0.6, 9);
  });

  it('the stronger of score and points wins, either way round', () => {
    const p = calibrated({ eyeSquintLeft: 1, [pt]: 1 });
    expect(toDrawn({ eyeSquintLeft: 0.3, [pt]: 0.6 }, p, 'off', 1).eyeSquintLeft).toBeCloseTo(0.6, 9);
    expect(toDrawn({ eyeSquintLeft: 0.7, [pt]: 0.2 }, p, 'off', 1).eyeSquintLeft).toBeCloseTo(0.7, 9);
  });

  it('one side\'s points never draw the other side', () => {
    const p = calibrated({ [pt]: 1 });
    const out = toDrawn({ [pt]: 0.8 }, p, 'off', 1);
    expect(out.eyeSquintLeft).toBeGreaterThan(0.7);
    expect(out.eyeSquintRight).toBe(0);
  });
});

describe('steady (noise-aware smoothing)', () => {
  const p = profile({}, 0, 0.01);
  it('passes the first reading whole', () => {
    expect(steady(null, { jawOpen: 0.4 }, p)).toEqual({ jawOpen: 0.4 });
  });
  it('passes a step far above the noise almost untouched', () => {
    expect(steady({ jawOpen: 0 }, { jawOpen: 0.15 }, p).jawOpen).toBeCloseTo(0.15, 6);
  });
  it('damps a step the size of the noise', () => {
    const out = steady({ jawOpen: 0 }, { jawOpen: 0.01 }, p).jawOpen ?? 0;
    expect(out).toBeLessThan(0.0035);
    expect(out).toBeGreaterThan(0);
  });
});

describe('glide and quantile', () => {
  it('dt 0 leaves the previous value, large dt reaches the target', () => {
    expect(glide({ jawOpen: 0.2 }, { jawOpen: 1 }, 0, 60).jawOpen).toBeCloseTo(0.2, 9);
    expect(glide({ jawOpen: 0.2 }, { jawOpen: 1 }, 100000, 60).jawOpen).toBeCloseTo(1, 6);
  });

  it('follows 1 - exp(-dt / tau), and a longer tau moves less', () => {
    const alpha = 1 - Math.exp(-1);
    expect(glide({}, { jawOpen: 1 }, 60, 60).jawOpen).toBeCloseTo(alpha, 9);
    expect(glide({}, { jawOpen: 1 }, 60, 110).jawOpen).toBeLessThan(alpha);
  });

  it('glides names missing from the target back to 0', () => {
    expect(glide({ jawOpen: 1 }, {}, 100000, 60).jawOpen).toBeCloseTo(0, 6);
  });

  it('quantile interpolates and an empty list is 0', () => {
    expect(quantile([], 0.5)).toBe(0);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([0, 10], 0.9)).toBeCloseTo(9, 9);
  });
});

describe('a points signal with a far-off resting distance', () => {
  it('draws its lift at full size: the resting distance is an offset, not a share of the range', () => {
    const p = profile({ rest: { cheekSquintLeft: 0, 'pt:cheekSquintLeft': -4 }, noise: { 'pt:cheekSquintLeft': 0.01 } });
    expect(toDrawn({ cheekSquintLeft: 0, 'pt:cheekSquintLeft': -3.5 }, p, 'off', 1)['cheekSquintLeft']).toBeCloseTo(0.5, 6);
  });
});

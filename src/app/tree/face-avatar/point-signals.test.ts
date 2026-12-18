import { describe, expect, it } from 'vitest';
import { POINT_MOVEMENTS, pointName, type Blend } from './movements';
import { pointSignals, pointTrust, type FacePoint } from './point-signals';
import { NO_TURN, quatFromMatrix, type Quat } from './pose';
import { rotX, rotY, rotZ } from './test-rotations';

type V3 = [number, number, number];

/**
 * A face in picture-sized units (x right, y up, z toward the viewer), centred on the origin. Only the indices the
 * signals use carry meaning; the rest of the 478 sit at the picture's middle.
 */
const FACE: Record<number, V3> = {
  33: [-60, 0, 0], 133: [-20, 0, 0], 145: [-40, -6, 0], 129: [-25, -50, 0], 50: [-55, -40, 0],
  263: [60, 0, 0], 362: [20, 0, 0], 374: [40, -6, 0], 358: [25, -50, 0], 280: [55, -40, 0],
  10: [0, 100, 0],
};

/** Normalise into the reader's layout: x and y as shares of width and height (y down), z in the scale of x. */
function build(face: Record<number, V3>, width: number, height: number): FacePoint[] {
  const points: FacePoint[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  for (const [i, [x, y, z]] of Object.entries(face)) points[Number(i)] = { x: x / width + 0.5, y: -y / height + 0.5, z: -z / width };
  return points;
}

const moved = (over: Record<number, V3>): Record<number, V3> => ({ ...FACE, ...over });

/** Rotate every point about the origin with a column-major 4x4. */
function rotated(m: number[]): Record<number, V3> {
  const out: Record<number, V3> = {};
  for (const [i, [x, y, z]] of Object.entries(FACE)) {
    out[Number(i)] = [
      (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z,
      (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z,
      (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z,
    ];
  }
  return out;
}

const signals = (face: Record<number, V3>, w = 640, h = 480): Blend => pointSignals(build(face, w, h), w, h);
const resting = signals(FACE);
const get = (b: Blend, name: string) => b[pointName(name)] ?? Number.NaN;

describe('pointSignals shape', () => {
  it('returns exactly the six prefixed names', () => {
    expect(Object.keys(resting).sort()).toEqual(POINT_MOVEMENTS.map(pointName).sort());
    for (const v of Object.values(resting)) expect(Number.isFinite(v)).toBe(true);
  });

  it('fewer points, missing points or a zero size give {}', () => {
    expect(pointSignals(build(FACE, 640, 480).slice(0, 400), 640, 480)).toEqual({});
    expect(pointSignals(undefined, 640, 480)).toEqual({});
    expect(pointSignals([], 640, 480)).toEqual({});
    expect(pointSignals(build(FACE, 640, 480), 0, 480)).toEqual({});
    expect(pointSignals(build(FACE, 640, 480), 640, 0)).toEqual({});
  });

  it('a face with both eye corners on one point gives {}', () => {
    expect(signals(moved({ 263: FACE[33] as V3 }))).toEqual({});
  });
});

describe('one eye squeezed', () => {
  it('raising one lower lid changes only that eye\'s signal, in the positive direction', () => {
    const raised = signals(moved({ 145: [-40, -3, 0] }));
    expect(get(raised, 'eyeSquintRight')).toBeGreaterThan(get(resting, 'eyeSquintRight'));
    for (const n of POINT_MOVEMENTS) {
      if (n !== 'eyeSquintRight') expect(get(raised, n)).toBeCloseTo(get(resting, n), 9);
    }
  });

  it('lowering it gives a lower value', () => {
    const lowered = signals(moved({ 145: [-40, -9, 0] }));
    expect(get(lowered, 'eyeSquintRight')).toBeLessThan(get(resting, 'eyeSquintRight'));
    expect(get(lowered, 'eyeSquintLeft')).toBeCloseTo(get(resting, 'eyeSquintLeft'), 9);
  });

  it('the person\'s left eye is its own signal', () => {
    const raised = signals(moved({ 374: [40, -3, 0] }));
    expect(get(raised, 'eyeSquintLeft')).toBeGreaterThan(get(resting, 'eyeSquintLeft'));
    expect(get(raised, 'eyeSquintRight')).toBeCloseTo(get(resting, 'eyeSquintRight'), 9);
  });
});

describe('each side is measured from its own eye corners', () => {
  it.each([
    ['Left', 'Right', 263, 362],
    ['Right', 'Left', 33, 133],
  ] as const)('moving the inner corner of the %s eye changes that side only', (side, other, outer, inner) => {
    const at = (i: number) => FACE[i] as V3;
    const shifted = signals(moved({ [inner]: [at(inner)[0], at(outer)[1] - 2, 0] }));
    for (const what of ['eyeSquint', 'noseSneer', 'cheekSquint']) {
      expect(get(shifted, `${what}${side}`)).not.toBeCloseTo(get(resting, `${what}${side}`), 3);
      expect(get(shifted, `${what}${other}`)).toBeCloseTo(get(resting, `${what}${other}`), 9);
    }
  });
});

describe('nose and cheek', () => {
  it('pulling one nose wing toward the eye corner raises only that side\'s nose signal', () => {
    const wrinkled = signals(moved({ 129: [-25, -42, 0] }));
    expect(get(wrinkled, 'noseSneerRight')).toBeGreaterThan(get(resting, 'noseSneerRight'));
    expect(get(wrinkled, 'noseSneerLeft')).toBeCloseTo(get(resting, 'noseSneerLeft'), 9);
  });

  it('raising one cheek toward the eye raises only that side\'s cheek signal', () => {
    const raised = signals(moved({ 280: [55, -34, 0] }));
    expect(get(raised, 'cheekSquintLeft')).toBeGreaterThan(get(resting, 'cheekSquintLeft'));
    expect(get(raised, 'cheekSquintRight')).toBeCloseTo(get(resting, 'cheekSquintRight'), 9);
  });
});

describe('a still face turned in the picture', () => {
  it.each([
    ['X', rotX],
    ['Y', rotY],
    ['Z', rotZ],
  ] as const)('rotating the whole face 15 degrees about %s changes no signal by more than 0.001', (_name, make) => {
    for (const deg of [15, -15]) {
      const turned = signals(rotated(make(deg)));
      for (const n of POINT_MOVEMENTS) expect(Math.abs(get(turned, n) - get(resting, n))).toBeLessThanOrEqual(0.001);
    }
  });
});

describe('picture shape', () => {
  it('a 640x480 picture and the same geometry in 480x640 give the same signals', () => {
    const wide = signals(moved({ 145: [-40, -3, 0] }), 640, 480);
    const tall = signals(moved({ 145: [-40, -3, 0] }), 480, 640);
    for (const n of POINT_MOVEMENTS) expect(get(tall, n)).toBeCloseTo(get(wide, n), 6);
  });

  it('the same face drawn twice as large in the picture gives the same signals', () => {
    const big: Record<number, V3> = {};
    for (const [i, [x, y, z]] of Object.entries(FACE)) big[Number(i)] = [x * 1.5, y * 1.5, z * 1.5];
    const a = signals(big, 1280, 960);
    for (const n of POINT_MOVEMENTS) expect(get(a, n)).toBeCloseTo(get(resting, n), 6);
  });
});

describe('the smile share', () => {
  it('takes a one-sided smile out of that side of the nose and cheek only, and leaves the squint alone', () => {
    const face = build(FACE, 640, 480);
    const plain = pointSignals(face, 640, 480);
    const smiling = pointSignals(face, 640, 480, { mouthSmileLeft: 0.5 });
    expect(smiling['pt:noseSneerLeft']! - plain['pt:noseSneerLeft']!).toBeCloseTo(-0.35, 6);
    expect(smiling['pt:cheekSquintLeft']! - plain['pt:cheekSquintLeft']!).toBeCloseTo(-0.35, 6);
    for (const same of ['pt:eyeSquintLeft', 'pt:noseSneerRight', 'pt:cheekSquintRight', 'pt:eyeSquintRight']) {
      expect(smiling[same]).toBe(plain[same]);
    }
  });
});

describe('pointTrust', () => {
  const turn = (deg: number): Quat => {
    const q = quatFromMatrix(rotY(deg));
    if (!q) throw new Error('no quaternion');
    return q;
  };

  it('is full at rest and up to 5 degrees, gone from 15', () => {
    expect(pointTrust(NO_TURN, NO_TURN)).toBe(1);
    expect(pointTrust(turn(5), NO_TURN)).toBeCloseTo(1, 6);
    expect(pointTrust(turn(10), NO_TURN)).toBeGreaterThan(0);
    expect(pointTrust(turn(10), NO_TURN)).toBeLessThan(1);
    expect(pointTrust(turn(15), NO_TURN)).toBeCloseTo(0, 6);
    expect(pointTrust(turn(40), NO_TURN)).toBe(0);
  });

  it('is measured from the resting head, not from straight ahead', () => {
    expect(pointTrust(turn(30), turn(30))).toBe(1);
  });

  it('is 0 without a head pose', () => {
    expect(pointTrust(null, NO_TURN)).toBe(0);
  });
});

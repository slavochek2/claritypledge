import { describe, expect, it } from 'vitest';
import { NO_TURN, anglesOf, angleOf, meanQuat, mirroredTurn, quatFromMatrix, type Quat } from './pose';
import { IDENTITY, mul3, rotX, rotX3, rotY, rotY3, rotZ, rotZ3, toMatrix4 } from './test-rotations';

const quatOf = (m: number[]): Quat => {
  const q = quatFromMatrix(m);
  if (!q) throw new Error('no quaternion');
  return q;
};
const dot = (a: Quat, b: Quat) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

describe('quatFromMatrix', () => {
  it('identity is no turn', () => {
    const q = quatOf(IDENTITY);
    expect(angleOf(q)).toBeLessThan(0.01);
  });

  it('a missing, short or empty matrix gives null', () => {
    expect(quatFromMatrix(undefined)).toBeNull();
    expect(quatFromMatrix([1, 0, 0])).toBeNull();
    expect(quatFromMatrix(new Array(16).fill(0))).toBeNull();
  });

  it('a uniformly scaled matrix gives the same quaternion', () => {
    const plain = quatOf(rotY(20));
    const scaled = quatOf(rotY(20).map((v, i) => (i < 12 ? v * 1.5 : v)));
    expect(Math.abs(dot(plain, scaled))).toBeCloseTo(1, 9);
  });

  const axes: [string, (d: number) => number[], [number, number, number]][] = [
    ['X', rotX, [1, 0, 0]],
    ['Y', rotY, [0, 1, 0]],
    ['Z', rotZ, [0, 0, 1]],
  ];
  it.each(axes)('is right for rotations near 180 degrees about %s', (_name, make, axis) => {
    for (const deg of [20, 120, 170, 179, 180, -179]) {
      const half = (deg * Math.PI) / 360;
      const expected: Quat = [axis[0] * Math.sin(half), axis[1] * Math.sin(half), axis[2] * Math.sin(half), Math.cos(half)];
      const got = quatOf(make(deg));
      // q and -q are the same rotation.
      expect(Math.abs(dot(got, expected))).toBeCloseTo(1, 6);
      expect(Math.hypot(...got)).toBeCloseTo(1, 9);
    }
  });
});

describe('mirroredTurn from a resting head that is already turned and nodded', () => {
  const rest = mul3(rotY3(20), rotX3(15));
  const restQ = quatOf(toMatrix4(rest));
  const turnAfter = (extra: number[][]) => anglesOf(mirroredTurn(quatOf(toMatrix4(mul3(rest, extra))), restQ));

  it('a head still at rest gives no turn', () => {
    expect(angleOf(mirroredTurn(restQ, restQ))).toBeLessThan(0.01);
  });

  it('a further nod of 15 degrees is a nod, unchanged', () => {
    const a = turnAfter(rotX3(15));
    expect(a.pitch).toBeCloseTo(15, 2);
    expect(Math.abs(a.yaw)).toBeLessThan(0.01);
    expect(Math.abs(a.roll)).toBeLessThan(0.01);
  });

  it('a further turn of 15 degrees is a turn, sign flipped', () => {
    const a = turnAfter(rotY3(15));
    expect(a.yaw).toBeCloseTo(-15, 2);
    expect(Math.abs(a.pitch)).toBeLessThan(0.01);
    expect(Math.abs(a.roll)).toBeLessThan(0.01);
  });

  it('a further tilt of 15 degrees is a tilt, sign flipped', () => {
    const a = turnAfter(rotZ3(15));
    expect(a.roll).toBeCloseTo(-15, 2);
    expect(Math.abs(a.pitch)).toBeLessThan(0.01);
    expect(Math.abs(a.yaw)).toBeLessThan(0.01);
  });

  it('the opposite directions come out with the opposite signs', () => {
    expect(turnAfter(rotX3(-15)).pitch).toBeCloseTo(-15, 2);
    expect(turnAfter(rotY3(-15)).yaw).toBeCloseTo(15, 2);
    expect(turnAfter(rotZ3(-15)).roll).toBeCloseTo(15, 2);
  });

  it('a negative-w quaternion for the same rotation gives the same turn', () => {
    const q = quatOf(toMatrix4(mul3(rest, rotY3(15))));
    const flipped: Quat = [-q[0], -q[1], -q[2], -q[3]];
    const a = anglesOf(mirroredTurn(q, restQ));
    const b = anglesOf(mirroredTurn(flipped, restQ));
    expect(b.yaw).toBeCloseTo(a.yaw, 6);
    expect(b.pitch).toBeCloseTo(a.pitch, 6);
    expect(b.roll).toBeCloseTo(a.roll, 6);
  });
});

describe('meanQuat', () => {
  it('an empty list is no turn', () => {
    expect(meanQuat([])).toEqual(NO_TURN);
  });

  it('opposite-sign quaternions of one rotation average to that rotation', () => {
    const q = quatOf(rotY(20));
    const m = meanQuat([q, [-q[0], -q[1], -q[2], -q[3]], q]);
    expect(dot(m, q)).toBeCloseTo(1, 9);
  });

  it('similar rotations with mixed signs average to the middle', () => {
    const a = quatOf(rotY(10));
    const b = quatOf(rotY(14));
    const m = meanQuat([a, [-b[0], -b[1], -b[2], -b[3]]]);
    expect(anglesOf(m).yaw).toBeCloseTo(12, 1);
  });
});

describe('anglesOf', () => {
  it('reads single-axis rotations back', () => {
    expect(anglesOf(quatOf(rotX(10))).pitch).toBeCloseTo(10, 4);
    expect(anglesOf(quatOf(rotY(20))).yaw).toBeCloseTo(20, 4);
    expect(anglesOf(quatOf(rotZ(15))).roll).toBeCloseTo(15, 4);
  });
});

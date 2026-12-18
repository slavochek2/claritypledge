import { describe, expect, it } from 'vitest';
import { num,
  MOVEMENT_ROWS, classifyMovement, formatResults, type MovementRowDef, type Sample,
} from './movement-test';
import { MOVEMENTS, pointName } from './movements';

const row = (id: string): MovementRowDef => {
  const found = MOVEMENT_ROWS.find((r) => r.id === id);
  if (!found) throw new Error(id);
  return found;
};

/** n samples of the given values, each name wobbling by +-jitter so the resting noise is not zero. */
const series = (n: number, values: Record<string, number>, jitter = 0.004): Sample[] =>
  Array.from({ length: n }, (_, i) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v + (i % 2 ? jitter : -jitter)])));

const REST = series(15, { eyeSquintLeft: 0.05, eyeSquintRight: 0.05 });

describe('MOVEMENT_ROWS', () => {
  it('lists the 28 rows in the spec order', () => {
    expect(MOVEMENT_ROWS.map((r) => r.label)).toEqual([
      'Left eye squint', 'Right eye squint', 'Left eye closed', 'Right eye closed', 'Left brow raised', 'Right brow raised',
      'Inner brows up', 'Brows down', 'Nose wrinkle left', 'Nose wrinkle right', 'Left cheek raised', 'Right cheek raised',
      'Cheeks puffed', 'Smile left side', 'Smile right side', 'Lips pressed', 'Lips puckered', 'Lips funnelled',
      'Upper lip up', 'Lower lip down', 'Jaw to the left', 'Jaw to the right', 'Jaw forward', 'Look left', 'Look right',
      'Look up', 'Look down', 'Tongue out',
    ]);
  });

  it('every target is one of the 51 movement names', () => {
    for (const r of MOVEMENT_ROWS) for (const t of r.targets) expect(MOVEMENTS).toContain(t);
  });
});

describe('classifyMovement verdicts', () => {
  it('works: a big lift on one side while the other side stays put', () => {
    const hold = series(20, { eyeSquintLeft: 0.5, eyeSquintRight: 0.07 });
    const r = classifyMovement(row('squintL'), REST, hold);
    expect(r.verdict).toBe('works');
    expect(r.score?.lift).toBeGreaterThan(0.4);
    expect(r.score?.otherLift).toBeLessThan(0.05);
  });

  it('weak: a lift under 0.15 that is still clear of the noise', () => {
    expect(classifyMovement(row('squintL'), REST, series(20, { eyeSquintLeft: 0.12, eyeSquintRight: 0.05 })).verdict).toBe('weak');
  });

  it('weak: the other side rose half as much or more, even with a big lift', () => {
    const r = classifyMovement(row('squintL'), REST, series(20, { eyeSquintLeft: 0.5, eyeSquintRight: 0.3 }));
    expect(r.verdict).toBe('weak');
    expect(r.score?.otherLift).toBeGreaterThan(0.2);
  });

  it('not seen: a lift under 0.03', () => {
    expect(classifyMovement(row('squintL'), REST, series(20, { eyeSquintLeft: 0.07, eyeSquintRight: 0.05 })).verdict).toBe('not seen');
  });

  it('not seen: a lift under 3 times the resting noise', () => {
    // resting noise about 0.03: a lift of 0.075 is clear of 0.03 but under three times the noise
    const wobble = [0.05, 0.01, 0.09, 0.03, 0.07, 0.05, 0.02, 0.08, 0.04, 0.06, 0.05, 0.01, 0.09, 0.03, 0.07];
    const noisy: Sample[] = wobble.map((v) => ({ eyeSquintLeft: v, eyeSquintRight: 0.05 }));
    const r = classifyMovement(row('squintL'), noisy, series(20, { eyeSquintLeft: 0.125, eyeSquintRight: 0.05 }));
    expect(r.score?.lift).toBeGreaterThan(0.03);
    expect(r.verdict).toBe('not seen');
  });

  it('rows with no left/right pair skip the other-side rule', () => {
    const rest = series(15, { jawLeft: 0.02, jawRight: 0.02 });
    const hold = series(20, { jawLeft: 0.4, jawRight: 0.3 });
    const r = classifyMovement(row('jawL'), rest, hold);
    expect(r.verdict).toBe('works');
    expect(r.score?.otherLift).toBeNull();
  });
});

describe('classifyMovement robustness', () => {
  it('one stray frame of 0.9 neither passes a row nor fails one', () => {
    const quiet = series(20, { eyeSquintLeft: 0.05, eyeSquintRight: 0.05 });
    quiet[10] = { eyeSquintLeft: 0.9, eyeSquintRight: 0.05 };
    expect(classifyMovement(row('squintL'), REST, quiet).verdict).toBe('not seen');

    const real = series(20, { eyeSquintLeft: 0.5, eyeSquintRight: 0.05 });
    real[10] = { eyeSquintLeft: 0, eyeSquintRight: 0.05 };
    expect(classifyMovement(row('squintL'), REST, real).verdict).toBe('works');
  });

  it('too few readings give try again, not a verdict', () => {
    const hold = series(20, { eyeSquintLeft: 0.5 });
    expect(classifyMovement(row('squintL'), series(3, { eyeSquintLeft: 0.05 }), hold).verdict).toBe('try again');
    expect(classifyMovement(row('squintL'), REST, series(5, { eyeSquintLeft: 0.5 })).verdict).toBe('try again');
  });

  it('a face missing in more than a third of a window gives try again', () => {
    const hold: Sample[] = [...series(10, { eyeSquintLeft: 0.5 }), ...Array.from({ length: 6 }, () => null)];
    expect(classifyMovement(row('squintL'), REST, hold).verdict).toBe('try again');
    const fine: Sample[] = [...series(12, { eyeSquintLeft: 0.5, eyeSquintRight: 0.05 }), ...Array.from({ length: 4 }, () => null)];
    expect(classifyMovement(row('squintL'), REST, fine).verdict).toBe('works');
  });
});

describe('classifyMovement two-target rows', () => {
  it('is judged on the weaker target', () => {
    const rest = series(15, { browDownLeft: 0.02, browDownRight: 0.02 });
    const both = classifyMovement(row('browsDown'), rest, series(20, { browDownLeft: 0.5, browDownRight: 0.4 }));
    expect(both.verdict).toBe('works');
    const oneSide = classifyMovement(row('browsDown'), rest, series(20, { browDownLeft: 0.5, browDownRight: 0.02 }));
    expect(oneSide.verdict).toBe('not seen');
    expect(oneSide.score?.lift).toBeLessThan(0.03);
  });
});

describe('classifyMovement points signal', () => {
  const restBoth = series(15, { eyeSquintLeft: 0.05, eyeSquintRight: 0.05, [pointName('eyeSquintLeft')]: 0.1, [pointName('eyeSquintRight')]: 0.1 });

  it('the points win where the score is weak, and both numbers are returned', () => {
    const hold = series(20, { eyeSquintLeft: 0.06, eyeSquintRight: 0.05, [pointName('eyeSquintLeft')]: 0.6, [pointName('eyeSquintRight')]: 0.1 });
    const r = classifyMovement(row('squintL'), restBoth, hold);
    expect(r.verdict).toBe('works');
    expect(r.score?.lift).toBeLessThan(0.03);
    expect(r.points?.lift).toBeGreaterThan(0.4);
  });

  it('the score wins when the points are worse', () => {
    const hold = series(20, { eyeSquintLeft: 0.5, eyeSquintRight: 0.05, [pointName('eyeSquintLeft')]: 0.1, [pointName('eyeSquintRight')]: 0.1 });
    expect(classifyMovement(row('squintL'), restBoth, hold).verdict).toBe('works');
  });

  it('rows without a points signal return none', () => {
    expect(classifyMovement(row('pucker'), series(15, { mouthPucker: 0.02 }), series(20, { mouthPucker: 0.5 })).points).toBeNull();
  });

  it('no points in the readings means the score alone decides', () => {
    const r = classifyMovement(row('squintL'), REST, series(20, { eyeSquintLeft: 0.5, eyeSquintRight: 0.05 }));
    expect(r.points).toBeNull();
  });
});

describe('tongue out', () => {
  it('is always not seen and names the mouth or jaw score that rose most', () => {
    const rest = series(15, { jawOpen: 0.02, mouthFunnel: 0.02, browInnerUp: 0.02 });
    const hold = series(20, { jawOpen: 0.3, mouthFunnel: 0.1, browInnerUp: 0.9 });
    const r = classifyMovement(row('tongue'), rest, hold);
    expect(r.verdict).toBe('not seen');
    expect(r.moved?.name).toBe('jawOpen');
    expect(r.moved?.lift).toBeGreaterThan(0.25);
  });
});

describe('formatResults', () => {
  it('writes a phone line, a header and one tab-separated line per row', () => {
    const results = { squintL: classifyMovement(row('squintL'), REST, series(20, { eyeSquintLeft: 0.5, eyeSquintRight: 0.05 })) };
    const lines = formatResults(MOVEMENT_ROWS, results, { userAgent: 'UA-1', readingsPerSecond: 14, light: true }).split('\n');
    expect(lines).toHaveLength(2 + MOVEMENT_ROWS.length);
    expect(lines[0]).toBe('UA-1\t14 readings/s\tlight mode on');
    expect(lines[1]?.split('\t')).toEqual(['Movement', 'Verdict', 'Score lift', 'Other side', 'Points lift']);
    expect(lines[2]?.split('\t')[0]).toBe('Left eye squint');
    expect(lines[2]?.split('\t')[1]).toBe('works');
    expect(lines[3]?.split('\t')[1]).toBe('not run');
  });
});

describe('num', () => {
  it('shows two decimals, a dash for nothing measured, and no negative zero', () => {
    expect([0.146, -0.001, -0.02, null, undefined].map(num)).toEqual(['0.15', '0.00', '-0.02', '-', '-']);
  });
});

import { describe, expect, it } from 'vitest';
import { MOVEMENTS, TONGUE, otherSide } from '../movements';
import { gazeOf, keepSidesApart, mirrorMap } from './mirror-map';
import type { Shape, Sculpt } from './sculpt';

const SIDEWAYS = ['jawLeft', 'jawRight', 'mouthLeft', 'mouthRight'];
type Spelling = 'full' | 'short';

const spell = (name: string, how: Spelling) => (how === 'full' ? name : name.replace(/Left$/, '_L').replace(/Right$/, '_R'));

/** Two points, one at screen-left (x -1) and one at screen-right (x +1). */
const REST = Float32Array.from([-1, 0, 0, 1, 0, 0]);

function shape(entries: [number, [number, number, number]][]): Shape {
  return { at: Uint32Array.from(entries.map(([i]) => i)), by: Float32Array.from(entries.flatMap(([, v]) => v)) };
}

const onLeft = () => shape([[0, [0, 0.5, 0]]]);
const onRight = () => shape([[1, [0, 0.5, 0]]]);
const toLeft = () => shape([[0, [-1, 0, 0]], [1, [-1, 0, 0]]]);
const toRight = () => shape([[0, [1, 0, 0]], [1, [1, 0, 0]]]);

function sculptOf(shapes: Record<string, Shape>, rest = REST): Sculpt {
  return { count: rest.length / 3, rest, shapes, index: new Uint32Array(), weld: Uint32Array.from({ length: rest.length / 3 }, (_, i) => i), uv: null };
}

/**
 * A head with every movement. `swapped` makes the names lie: the shape called Left then acts on the screen-right half
 * (or moves the jaw and mouth to the right).
 */
function headOf(how: Spelling, swapped: boolean): Sculpt {
  const shapes: Record<string, Shape> = {};
  for (const name of MOVEMENTS) {
    if (!otherSide(name)) { shapes[spell(name, how)] = onLeft(); continue; }
    const leftSide = name.endsWith('Left') !== swapped;
    if (SIDEWAYS.includes(name)) shapes[spell(name, how)] = leftSide ? toLeft() : toRight();
    else shapes[spell(name, how)] = leftSide ? onLeft() : onRight();
  }
  return sculptOf(shapes);
}

describe('mirrorMap', () => {
  const cases: [Spelling, boolean][] = [['full', false], ['short', false], ['full', true], ['short', true]];

  it.each(cases)('spelling %s, names swapped %s: the person\'s Left maps to the shape that moves screen-left', (how, swapped) => {
    const map = mirrorMap(headOf(how, swapped));
    expect(Object.keys(map).sort()).toEqual([...MOVEMENTS].sort());
    for (const name of MOVEMENTS) {
      const twin = otherSide(name);
      const expected = !twin ? name : swapped ? twin : name;
      expect(map[name]).toBe(spell(expected, how));
    }
  });

  it('tells jaw and mouth sideways apart by direction, not by the half that moves', () => {
    const map = mirrorMap(headOf('full', true));
    expect(map.jawLeft).toBe('jawRight');
    expect(map.mouthRight).toBe('mouthLeft');
    const honest = mirrorMap(headOf('full', false));
    expect(honest.jawLeft).toBe('jawLeft');
    expect(honest.mouthRight).toBe('mouthRight');
  });

  it('throws when a head cannot tell which way a sideways shape moves', () => {
    const head = headOf('full', false);
    head.shapes.jawLeft = shape([[0, [1, 0, 0]], [1, [-1, 0, 0]]]);
    expect(() => mirrorMap(head)).toThrow(/Cannot tell which way "jawLeft"/);
  });

  it('throws when the two sides of a pair cannot be told apart', () => {
    const head = headOf('full', false);
    head.shapes.browDownLeft = shape([[0, [0, 0.5, 0]], [1, [0, 0.5, 0]]]);
    expect(() => mirrorMap(head)).toThrow(/Cannot tell which side "browDownLeft"/);
  });

  it('throws when both shapes of a pair move the same side', () => {
    const head = headOf('full', false);
    head.shapes.eyeBlinkRight = onLeft();
    expect(() => mirrorMap(head)).toThrow(/move the same side/);
  });

  it('throws when a shape is missing, naming it', () => {
    const noLeft = headOf('short', false);
    delete noLeft.shapes.noseSneer_L;
    expect(() => mirrorMap(noLeft)).toThrow(/no shape for "noseSneerLeft"/);
    const noTwin = headOf('full', false);
    delete noTwin.shapes.noseSneerRight;
    expect(() => mirrorMap(noTwin)).toThrow(/no shape for "noseSneerRight"/);
    const noSingle = headOf('full', false);
    delete noSingle.shapes.jawOpen;
    expect(() => mirrorMap(noSingle)).toThrow(/no shape for "jawOpen"/);
  });
});

describe('keepSidesApart', () => {
  const sizeOn = (s: Sculpt, name: string, side: 'left' | 'right') => {
    const { at, by } = s.shapes[name]!;
    let total = 0;
    at.forEach((p, j) => { if ((s.rest[p * 3]! < 0) === (side === 'left')) total += Math.hypot(by[j * 3]!, by[j * 3 + 1]!, by[j * 3 + 2]!); });
    return total;
  };

  it('makes a two-sided pair shape at least 3x one-sided, so mirrorMap can read it', () => {
    const head = headOf('full', false);
    head.shapes.eyeSquintLeft = shape([[0, [0, 1, 0]], [1, [0, 0.8, 0]]]);
    expect(() => mirrorMap(head)).toThrow(/Cannot tell which side/);
    keepSidesApart(head);
    expect(sizeOn(head, 'eyeSquintLeft', 'left')).toBeGreaterThanOrEqual(3 * sizeOn(head, 'eyeSquintLeft', 'right'));
    expect(mirrorMap(head).eyeSquintLeft).toBe('eyeSquintLeft');
  });

  it('keeps the strong side as sculpted and fades the weak side, whichever side is strong', () => {
    const head = headOf('full', false);
    head.shapes.cheekSquintRight = shape([[0, [0, 0.6, 0]], [1, [0, 1, 0]]]);
    keepSidesApart(head);
    expect(sizeOn(head, 'cheekSquintRight', 'right')).toBeCloseTo(1);
    expect(sizeOn(head, 'cheekSquintRight', 'left')).toBeCloseTo(0);
  });

  it('fades points on the middle line by half', () => {
    const rest = Float32Array.from([-1, 0, 0, 1, 0, 0, 0, 0, 0]);
    const head = sculptOf({}, rest);
    for (const name of MOVEMENTS) head.shapes[name] = shape([[0, [0, 0.5, 0]]]);
    head.shapes.eyeSquintLeft = shape([[0, [0, 3, 0]], [1, [0, 0.5, 0]], [2, [0, 1, 0]]]);
    keepSidesApart(head);
    expect(head.shapes.eyeSquintLeft!.by[7]).toBeCloseTo(0.5);
    expect(head.shapes.eyeSquintLeft!.by[1]).toBeCloseTo(3);
  });

  it('leaves an already one-sided shape byte-identical, and every sideways and single shape too', () => {
    for (const how of ['full', 'short'] as Spelling[]) {
      const head = headOf(how, false);
      const before = Object.fromEntries(Object.entries(head.shapes).map(([k, v]) => [k, Array.from(new Uint8Array(v.by.buffer.slice(0)))]));
      keepSidesApart(head);
      for (const [name, bytes] of Object.entries(before)) expect(Array.from(new Uint8Array(head.shapes[name]!.by.buffer))).toEqual(bytes);
    }
  });

  it('leaves a shape that is four times stronger on one side untouched', () => {
    const head = headOf('full', false);
    head.shapes.mouthPressLeft = shape([[0, [0, 1, 0]], [1, [0, 0.2, 0]]]);
    keepSidesApart(head);
    expect(sizeOn(head, 'mouthPressLeft', 'right')).toBeCloseTo(0.2);
  });
});

describe('gazeOf', () => {
  const left = { eyeLookOutLeft: 0.6, eyeLookInRight: 0.6 };
  const right = { eyeLookOutRight: 0.6, eyeLookInLeft: 0.6 };

  it('looking at the screen-left turns both eyes negative', () => {
    expect(gazeOf(left, 'left').turn).toBeCloseTo(-0.6);
    expect(gazeOf(left, 'right').turn).toBeCloseTo(-0.6);
  });

  it('the mirror pair turns both eyes positive', () => {
    expect(gazeOf(right, 'left').turn).toBeCloseTo(0.6);
    expect(gazeOf(right, 'right').turn).toBeCloseTo(0.6);
  });

  it('up is a negative nod and down a positive one, on both sides', () => {
    for (const side of ['left', 'right'] as const) {
      const name = side === 'left' ? 'Left' : 'Right';
      expect(gazeOf({ [`eyeLookUp${name}`]: 0.5 }, side).nod).toBeCloseTo(-0.5);
      expect(gazeOf({ [`eyeLookDown${name}`]: 0.5 }, side).nod).toBeCloseTo(0.5);
    }
  });

  it('with nothing looked at the eyes are straight', () => {
    expect(gazeOf({}, 'left').turn).toBeCloseTo(0);
    expect(gazeOf({}, 'right').nod).toBeCloseTo(0);
  });
});

describe('mirrorMap tongue', () => {
  it('maps the tongue when the head has a tongue shape that moves points', () => {
    const head = headOf('full', false);
    head.shapes[TONGUE] = shape([[0, [0, 0, 0.1]]]);
    expect(mirrorMap(head)[TONGUE]).toBe(TONGUE);
  });
  it('leaves it out when the shape exists but moves nothing, or is missing', () => {
    const empty = headOf('full', false);
    empty.shapes[TONGUE] = { at: new Uint32Array(), by: new Float32Array() };
    expect(mirrorMap(empty)[TONGUE]).toBeUndefined();
    expect(mirrorMap(headOf('full', false))[TONGUE]).toBeUndefined();
  });
});

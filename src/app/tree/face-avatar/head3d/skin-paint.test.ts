import { describe, expect, it } from 'vitest';
import type { Character } from './character-kit';
import { CHARACTERS } from './characters';
import type { Head } from './read-head';
import { paintSkin } from './skin-paint';

/** One triangle of skin on the chin. */
const head = {
  sculpt: { count: 3, rest: Float32Array.from([0, -0.9, 0.6, 0.1, -0.9, 0.6, 0, -0.8, 0.6]), shapes: {}, index: Uint32Array.from([0, 1, 2]), weld: Uint32Array.from([0, 1, 2]), uv: null },
  material: null, eyes: [], teeth: null, extras: [],
} as Head;
const map = { eyeBlinkLeft: 'l', eyeBlinkRight: 'r' };

describe('grown hair', () => {
  it('is set on every skin point, with or without colours of its own', () => {
    for (const paint of [CHARACTERS.dedMoroz.paint, null]) {
      const c: Character = { ...CHARACTERS.dedMoroz, paint };
      const { grown } = paintSkin(head, map, c);
      for (const i of [0, 1, 2]) expect(grown![i * 3 + 1]!).toBeLessThan(-0.2);
    }
  });

  it('a head that keeps its own picture stays white under a beard', () => {
    const { colour } = paintSkin(head, map, { ...CHARACTERS.dedMoroz, paint: null });
    expect(Array.from(colour)).toEqual(new Array(9).fill(1));
  });

  it('is absent on a character without any', () => expect(paintSkin(head, map, CHARACTERS.bear).grown).toBeNull());
});

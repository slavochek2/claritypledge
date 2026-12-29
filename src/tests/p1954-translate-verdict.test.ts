/** P1954: which answers of the comparing model let a translation pass (scripts/i18n/translate-lib.mjs). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain script without types
import { differsIn } from '../../scripts/i18n/translate-lib.mjs';

describe('the verdict on a text read back', () => {
  it('passes only a clear "same"; an odd or missing verdict is looked at', () => {
    expect(['same', 'Same.', ' same '].map(differsIn)).toEqual(['', '', '']);
    expect(['DIFFERS: another number', 'Differs: another number', 'another number'].map(differsIn)).toEqual(Array(3).fill('another number'));
    expect(differsIn('same words, but negated')).toBe('same words, but negated');
    expect([undefined, '', 'DIFFERS:', { a: 1 }].map(differsIn)).toEqual(Array(4).fill('no verdict'));
  });
});

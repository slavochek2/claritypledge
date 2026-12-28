import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { addOldBrowserMethods } from './old-browser-methods';

const arrayAt = Object.getOwnPropertyDescriptor(Array.prototype, 'at') as PropertyDescriptor;
const stringAt = Object.getOwnPropertyDescriptor(String.prototype, 'at') as PropertyDescriptor;
const hasOwn = Object.getOwnPropertyDescriptor(Object, 'hasOwn') as PropertyDescriptor;

/** What web view 90 looks like. */
function removeMethods() {
  delete (Array.prototype as { at?: unknown }).at;
  delete (String.prototype as { at?: unknown }).at;
  delete (Object as { hasOwn?: unknown }).hasOwn;
}

afterEach(() => {
  Object.defineProperty(Array.prototype, 'at', arrayAt);
  Object.defineProperty(String.prototype, 'at', stringAt);
  Object.defineProperty(Object, 'hasOwn', hasOwn);
});

describe('old browser methods', () => {
  it('fails without them, in the way Sentry reported', () => {
    removeMethods();
    expect(() => [1].at(-1)).toThrow(/at is not a function/);
    expect(() => Object.hasOwn({}, 'a')).toThrow(/hasOwn is not a function/);
  });

  it('answers like the built-in ones', () => {
    const list = ['a', 'b', 'c'];
    const cases = [0, 2, -1, -3, 3, -4, 1.7, -1.2, Number.NaN];
    const wanted = cases.map((i) => [list.at(i), 'abc'.at(i)]);
    const own = Object.create({ inherited: 1 }, { mine: { value: 1 } }) as object;
    removeMethods();
    addOldBrowserMethods();
    expect(cases.map((i) => [list.at(i), 'abc'.at(i)])).toEqual(wanted);
    expect(Object.hasOwn(own, 'mine')).toBe(true);
    expect(Object.hasOwn(own, 'inherited')).toBe(false);
    const seen: string[] = [];
    for (const k in list) seen.push(k);
    expect(seen).toEqual(['0', '1', '2']);
  });

  it('leaves a browser that has them alone', () => {
    addOldBrowserMethods();
    expect(Object.getOwnPropertyDescriptor(Array.prototype, 'at')?.value).toBe(arrayAt.value);
    expect(Object.getOwnPropertyDescriptor(Object, 'hasOwn')?.value).toBe(hasOwn.value);
  });

  it('is the first import of the app', () => {
    const first = readFileSync('src/main.tsx', 'utf8').split('\n').find((l) => /^\s*(import|export)\b/.test(l));
    expect(first).toContain('@/lib/old-browser-methods');
  });
});

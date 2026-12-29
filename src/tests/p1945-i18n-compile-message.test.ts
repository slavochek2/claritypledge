/** P1945: the app's small message reader says the same as the library's compiler, over every message of the app. */
import { compileMessageOrThrow } from '@lingui/message-utils/compileMessage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileMessage } from '@/i18n/compile-message';
import { LANGUAGES } from '@/i18n/languages';
import { compilePseudo } from '@/i18n/pseudo';
import { collectMessages, readTranslations } from '../../scripts/i18n/catalogs.ts';

const plain = (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown; // the library writes `offset: undefined`
afterEach(() => vi.restoreAllMocks());

describe('P1945 reading a message', () => {
  it('every message in the code, and every translation', async () => {
    const messages = [
      ...Object.values(await collectMessages()).map((m) => m.message),
      ...LANGUAGES.flatMap(({ tag }) => Object.values(readTranslations(tag))),
    ];
    expect(messages.length).toBeGreaterThan(5000);
    expect(messages.filter((m) => m.includes(', plural,')).length).toBeGreaterThan(50);
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(messages.filter((m) => JSON.stringify(plain(compileMessage(m))) !== JSON.stringify(plain(compileMessageOrThrow(m))))).toEqual([]);
    expect(failed).not.toHaveBeenCalled();
    // A quote in the wrong place prints a value's name instead of the value: "No stories match {query}".
    const braces = (x: unknown): boolean => (typeof x === 'string' ? /[{}]/.test(x) : !!x && typeof x === 'object' && Object.values(x).some(braces));
    expect(messages.filter((m) => braces(compileMessage(m)))).toEqual([]);
    expect(compileMessage("No stories match ''{q}''")).toEqual(["No stories match '", ['q'], "'"]);
    expect(braces(compileMessage("No stories match '{q}'"))).toBe(true);
  }, 60_000);

  it.each([
    '', 'a', "it's", "it''s", "'{'a'}'", "'{a''b}' c", "'#' and #", "an ' apostrophe {name}", '# alone', 'Hi {name}, {0} and { spaced }',
    '{n, plural, =0 {none} one {<0>#</0> day} other {# days for {name}}}', "{n, plural, one {it''s '#' #} other {'{'#'}'}}",
    '{n, plural, offset:1 =1 {you} other {you and # more}}', '{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}',
    '{g, select, a {A #} other {B {n, plural, one {#} other {# {h, select, x {#} other {y}}}}}}', '{n,plural,one{x}other{y}}', 'line\nbreak {a}\n{b}', 'žluťoučký {jméno} 😀',
  ])('as the library does: %s', (message) => {
    expect(plain(compileMessage(message))).toEqual(plain(compileMessageOrThrow(message)));
  });

  it.each(['{n, plural, one {x} other {y}', '{a b}', "'{never closed"])('shows what it cannot read as written, and says so: %s', (message) => {
    expect(() => compileMessageOrThrow(message)).toThrow();
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(compileMessage(message)).toEqual([message]);
    expect(failed).toHaveBeenCalledOnce();
  });

  // The library lets these through; here they are said, and shown the same way.
  it.each(['{', '}', '{}', 'a } b'])('a brace that means nothing: %s', (message) => {
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(compileMessage(message)).toEqual(compileMessageOrThrow(message));
    expect(failed).toHaveBeenCalledOnce();
  });

  it('a count without its "other" form', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(compileMessage('{n, plural, one {x}}')).toEqual(['{n, plural, one {x}}']);
  });

  it('the pseudo-language keeps tags, names and counts', () => {
    expect(compilePseudo('Start <0>now</0>, {name}')).toEqual(['[', 'Šťářť~~ <0>ñów~</0>, ', ['name'], ']']);
    expect(compilePseudo('{n, plural, one {# day} other {# days}}')).toEqual(['[', ['n', 'plural', { one: ['#', ' dáý~'], other: ['#', ' dáýš~'] }], ']']);
  });

  it('a date or a number format in a message is refused: format it in the code (uiLocale)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(compileMessage('{d, date}')).toEqual(['{d, date}']);
  });
});

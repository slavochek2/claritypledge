/** P1945 A9: letters of other scripts come from our own files, on use only, and never with the installed app's first download. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isLanguageFont } from '@/pwa/workbox-config';

const css = readFileSync('src/fonts-languages.css', 'utf8');
const faces = [...css.matchAll(/@font-face \{([^}]+)\}/g)].map((m) => m[1] ?? '');
const field = (face: string, name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(face)?.[1] ?? '';
const files = [...new Set(faces.map((f) => /url\('\/(fonts\/[^']+)'\)/.exec(f)?.[1] ?? ''))];

/** Does a face offer this letter? */
const covers = (face: string, letter: string) => field(face, 'unicode-range').split(',').some((r) => {
  const [from = '', to = from] = r.trim().replace('U+', '').split('-');
  const at = letter.codePointAt(0) ?? 0;
  return at >= parseInt(from, 16) && at <= parseInt(to, 16);
});

describe('fonts for other languages', () => {
  it('every file named exists, and every one of them is left out of the first download', () => {
    expect(files.length).toBe(4);
    for (const f of files) {
      expect(existsSync(`public/${f}`), f).toBe(true);
      expect(isLanguageFont(f), f).toBe(true);
    }
  });

  it('the files every page uses stay in the first download', () => {
    const index = readFileSync('src/index.css', 'utf8');
    const latin = [...index.matchAll(/url\('\/(fonts\/[^']+)'\)/g)].map((m) => m[1] ?? '');
    expect(latin.length).toBe(4);
    for (const f of latin) expect(isLanguageFont(f), f).toBe(false);
    // Nothing lies in the folder that no style sheet asks for.
    const kept = readdirSync('public/fonts').filter((f) => f.endsWith('.woff2')).map((f) => `fonts/${f}`).sort();
    expect(kept).toEqual([...files, ...latin].sort());
  });

  it('is not in the style sheet every page loads: only a page that offers the languages asks for it', () => {
    expect(readFileSync('src/index.css', 'utf8')).not.toContain('fonts-languages');
    expect(readFileSync('src/i18n/language-store.ts', 'utf8')).toContain("if (languagesAvailable()) void import('@/fonts-languages.css')");
  });

  it.each([['ก', 'Thai'], ['က', 'Burmese'], ['ក', 'Khmer'], ['क', 'Hindi']])(
    '%s (%s) is in Inter and in Playfair Display', (letter) => {
      for (const family of ['Inter', 'Playfair Display']) {
        expect(faces.some((f) => field(f, 'font-family') === `'${family}'` && covers(f, letter)), family).toBe(true);
      }
    });

  it('no face takes plain English letters, or characters English pages use: the emoji joiner and the rupee sign stay out of the script files', () => {
    for (const f of faces) for (const c of ['A', 'z', '0', '.', '\u2019']) expect(covers(f, c), field(f, 'src')).toBe(false);
    for (const f of faces.filter((x) => x.includes('noto-'))) for (const c of ['\u200D', '\u20B9', '\u25CC']) expect(covers(f, c), field(f, 'src')).toBe(false);
  });
});

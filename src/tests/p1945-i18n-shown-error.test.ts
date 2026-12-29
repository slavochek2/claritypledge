/** P1945 A4: an error's own English is shown in English only; another language gets a translation or the caller's fallback. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@/i18n/i18n';
import { SENTENCES, shownError } from '@/i18n/shown-error';

const root = process.cwd();
const HERE = path.join(root, 'src/i18n/shown-error.ts');

/** Every source text that can throw or send a sentence, as one string. */
function sources(): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'tests' && e.name !== 'locales') walk(at); }
      else if (/\.(tsx?|sql)$/.test(e.name) && !/\.test\./.test(e.name) && at !== HERE) out.push(readFileSync(at, 'utf8'));
    }
  };
  ['src/app', 'src/lib', 'src/auth', 'src/hooks', 'supabase/functions', 'supabase/migrations'].forEach((d) => walk(path.join(root, d)));
  return out.join('\n').replaceAll("\\'", "'");
}

afterEach(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));

describe('shownError', () => {
  it('English shows the error as it always did, also an unknown one', () => {
    expect(shownError(new Error('permission denied for table x'), 'Could not save')).toBe('permission denied for table x');
    expect(shownError(new Error('  '), 'Could not save')).toBe('Could not save');
    expect(shownError(null, 'Could not save')).toBe('Could not save');
    expect(shownError({ message: 'this room is full' }, 'x')).toBe('this room is full');
  });

  it('another language shows a known sentence translated and never an unknown English one', () => {
    const known = SENTENCES.find((s) => s.message === 'this room is full');
    i18n.loadAndActivate({ locale: 'de', messages: { [known?.id ?? '']: 'Dieser Raum ist voll' } });
    expect(shownError(new Error('this room is full'), 'Fehler')).toBe('Dieser Raum ist voll');
    expect(shownError('permission denied for table x', 'Fehler')).toBe('Fehler');
  });

  it('every sentence is still thrown or sent by something', () => {
    const all = sources();
    const gone = SENTENCES.map((s) => s.message ?? '').filter((m) => !m || !all.includes(m));
    expect(gone).toEqual([]);
    expect(all.includes('This sentence is thrown by nothing')).toBe(false); // the search can miss
  });
});

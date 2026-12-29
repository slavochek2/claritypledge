/** P1945 A5: a push waits until every language says everything the app says. Run on a small repository of its own. */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LANGUAGES } from '@/i18n/languages';
// @ts-expect-error plain .mjs without types
import { gaps } from '../../scripts/i18n/push-gate.mjs';

describe('P1945 the push gate', () => {
  let repo = '';
  const at = (file: string) => path.join(repo, file);
  const run = (cmd: string, args: string[], env: Record<string, string> = {}) =>
    spawnSync(cmd, args, { cwd: repo, encoding: 'utf8', env: { ...process.env, I18N_CHECK_SMALL: '1', I18N_ENGLISH_ONLY: '', ...env } });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });
  const edit = (file: string, change: (s: string) => string) => {
    const before = readFileSync(at(file), 'utf8');
    const after = change(before);
    expect(after, file).not.toBe(before);
    writeFileSync(at(file), after);
  };
  /** Commits the changed files and asks the gate about that commit. */
  const push = (env?: Record<string, string>) => {
    git('commit', '-qam', 'x', '--allow-empty');
    const r = run('node', ['scripts/i18n/push-gate.mjs', git('rev-parse', 'HEAD').trim()], env);
    return { code: r.status, out: r.stdout + r.stderr };
  };

  beforeAll(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'p1945-push-gate-'));
    for (const p of ['scripts/i18n', 'src/i18n', 'supabase/functions/_shared/push-words.ts', 'supabase/functions/_shared/push-words.generated.ts',
      'supabase/functions/_shared/support-store-app.ts', 'supabase/functions/_shared/store-app-plan-line.ts', 'supabase/functions/_shared/support-names.generated.ts', 'docs/support-guide.md', 'android/app/android/app/src/main/res/values', 'package.json', 'tsconfig.json', 'tsconfig.app.json']) {
      mkdirSync(path.dirname(at(p)), { recursive: true });
      cpSync(p, at(p), { recursive: true });
    }
    symlinkSync(path.resolve('node_modules'), at('node_modules'));
    edit('src/i18n/language-store.ts', (s) => s.replace('LANGUAGES_LIVE = false', 'LANGUAGES_LIVE = true'));
    writeFileSync(at('src/page.ts'), "import { t } from '@lingui/core/macro';\nexport const words = () => [t`Good morning`, t`Start recording`];\n");
    // Every language says the English here: what counts is that each has all of it.
    expect(run('node', ['-e', `import('./scripts/i18n/catalogs.ts').then(async (c) => {
      const all = Object.fromEntries(Object.entries(await c.collectMessages()).map(([id, m]) => [id, m.message]));
      for (const tag of ${JSON.stringify(LANGUAGES.map((l) => l.tag).filter((tag) => tag !== 'en'))}) c.writeTranslations(tag, all);
    })`])).toMatchObject({ status: 0, stderr: '' });
    expect(run('node', ['scripts/i18n/push-words.mjs'])).toMatchObject({ status: 0 });
    expect(run('node', ['scripts/i18n/support-names.mjs'])).toMatchObject({ status: 0 });
    expect(run('node', ['scripts/i18n/android-strings.mjs']).status).toBe(0);
    expect(readdirSync(at('android/app/android/app/src/main/res'))).toContain('values-in');
    git('init', '-q');
    git('add', 'src', 'scripts', 'supabase', 'docs', 'android', 'package.json', 'tsconfig.json', 'tsconfig.app.json');
  }, 120_000);
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it('lets a complete commit through', () => {
    expect(push()).toEqual({ code: 0, out: 'Translations: complete\n' });
  }, 60_000);

  it('refuses a new message, unless an urgent fix goes first with a reason', () => {
    edit('src/page.ts', (s) => s.replace('Good morning', 'Good evening'));
    const { code, out } = push();
    expect(code).toBe(1);
    expect(out).toContain('ru: 1 not translated, 1 no longer used\n      "Good evening"');
    expect(push({ I18N_ENGLISH_ONLY: 'the sign-in is broken' })).toMatchObject({ code: 0, out: expect.stringContaining('go out in English (the sign-in is broken)') });
    expect(push({ I18N_ENGLISH_ONLY: '  ' }).code).toBe(1);
    // What is not committed does not count.
    const committed = readFileSync(at('src/page.ts'), 'utf8');
    edit('src/page.ts', (s) => s.replace('Good evening', 'Good morning'));
    expect(run('node', ['scripts/i18n/push-gate.mjs', 'HEAD']).status).toBe(1);
    writeFileSync(at('src/page.ts'), committed.replace('Good evening', 'Good morning'));
    expect(push().code).toBe(0);
  }, 90_000);

  it("refuses when support's button names are not those of the catalogs", () => {
    edit('supabase/functions/_shared/support-names.generated.ts', (s) => s.replace('{}', '{ de: {} }'));
    expect(push()).toMatchObject({ code: 1, out: expect.stringContaining('The button names of the support agent are not those of the catalogs') });
    edit('supabase/functions/_shared/support-names.generated.ts', (s) => s.replace('{ de: {} }', '{}'));
    expect(push().code).toBe(0);
  }, 90_000);

  it("refuses when the Android app's words are not those of the catalogs", () => {
    edit('android/app/android/app/src/main/res/values-ru/strings.xml', (s) => s.replace('Accept', 'Yes'));
    expect(push()).toMatchObject({ code: 1, out: expect.stringContaining('npm run i18n:android') });
    edit('android/app/android/app/src/main/res/values-ru/strings.xml', (s) => s.replace('Yes', 'Accept'));
  }, 60_000);

  it('refuses a translation that is blank, lost its name or has a form without it', () => {
    const file = 'src/locales/ru.json';
    const before = readFileSync(at(file), 'utf8');
    const catalog = JSON.parse(before) as Record<string, string>;
    const id = Object.keys(catalog).find((k) => catalog[k] === 'Missed call from {name}') ?? '';
    for (const [said, why] of [['Пропущенный звонок', 'placeholders must be name'], ['  ', 'empty'], ['{name', 'does not parse']]) {
      writeFileSync(at(file), JSON.stringify({ ...catalog, [id]: said }));
      expect(push()).toMatchObject({ code: 1, out: expect.stringMatching(new RegExp(`ru: 0 not translated, 1 wrong, 0 no longer used[\\s\\S]*${why}`)) });
    }
    writeFileSync(at(file), before);
    expect(push().code).toBe(0);
  }, 120_000);

  it('checks nothing while the languages are hidden, and never passes when it cannot run', () => {
    edit('src/i18n/language-store.ts', (s) => s.replace('LANGUAGES_LIVE = true', 'LANGUAGES_LIVE = false'));
    edit('src/page.ts', (s) => s.replace('Good morning', 'Good night'));
    expect(push()).toEqual({ code: 0, out: 'Translations: the languages are still hidden, not checked\n' });
    edit('src/i18n/language-store.ts', (s) => s.replace('LANGUAGES_LIVE = false', 'LANGUAGES_LIVE = !!1'));
    expect(push().code).toBe(2);
    expect(run('node', ['scripts/i18n/push-gate.mjs', 'nowhere']).status).toBe(2);
    expect(run('node', ['scripts/i18n/android-strings.mjs']).status).not.toBe(0);
  }, 60_000);

  it('gives the Android app no other language while they are hidden: it would follow the phone, not our switch', () => {
    const folders = () => readdirSync(at('android/app/android/app/src/main/res'));
    const android = (...args: string[]) => run('node', ['scripts/i18n/android-strings.mjs', ...args]).status;
    edit('src/i18n/language-store.ts', (s) => s.replace(/LANGUAGES_LIVE = [^;]+;/, 'LANGUAGES_LIVE = false;'));
    expect(folders()).toContain('values-ru');
    expect(android('--check')).toBe(1);
    expect(android()).toBe(0);
    expect(folders()).toEqual(['values']);
    expect(android('--check')).toBe(0);
    edit('src/i18n/language-store.ts', (s) => s.replace('LANGUAGES_LIVE = false', 'LANGUAGES_LIVE = true'));
    expect(android('--check')).toBe(1);
    expect(android()).toBe(0);
    expect(folders()).toContain('values-ru');
  }, 60_000);

  it('lets a commit through that takes the whole feature back, not one that lost a part of it, hidden or not', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'p1945-gate-')); // as the hook runs it: the copy of origin/main
    writeFileSync(path.join(dir, 'push-gate.mjs'), readFileSync(at('scripts/i18n/push-gate.mjs'), 'utf8'));
    edit('src/i18n/language-store.ts', (s) => s.replace(/LANGUAGES_LIVE = [^;]+;/, 'LANGUAGES_LIVE = false;'));
    git('add', 'src/i18n/language-store.ts');
    git('commit', '-qm', 'hidden', '--allow-empty');
    const start = git('rev-parse', 'HEAD').trim();
    const without = (...parts: string[]) => {
      git('rm', '-qr', ...parts);
      git('commit', '-qm', 'less');
      const { status, stdout, stderr } = run('node', [path.join(dir, 'push-gate.mjs'), git('rev-parse', 'HEAD').trim()], { I18N_ENGLISH_ONLY: 'urgent' });
      git('reset', '-q', '--hard', start);
      return { status, out: stdout + stderr };
    };
    const parts = ['src/i18n', 'src/locales', 'scripts/i18n'];
    for (const part of parts) expect(without(part), part).toMatchObject({ status: 2, out: expect.stringContaining(`${part} missing from the commit`) });
    expect(without(...parts)).toEqual({ status: 0, out: 'Translations: this commit has no languages, not checked\n' });
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it('a source in which almost no message was found is an error, not a complete app', () => {
    expect(() => gaps({ a: { message: 'A' } }, { ru: { a: 'А' } }, () => [])).toThrow('only 1 messages');
  });
});

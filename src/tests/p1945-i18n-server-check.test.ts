/** P1945 A5: the check that refuses a new sentence of the server which the app cannot say in the reader's language. */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without types
import { isSentence, knownSentences, serverFindings } from '../../scripts/i18n/server-check.mjs';

const known = knownSentences(readFileSync('src/i18n/shown-error.ts', 'utf8'));
const inFunction = (code: string) => serverFindings('supabase/functions/x/index.ts', code, known).map((f: { text: string }) => f.text);
const inMigration = (sql: string) => serverFindings('supabase/migrations/1_x.sql', sql, known).map((f: { text: string }) => f.text);

describe('P1945 a sentence of the server', () => {
  it('codes and notes for developers are not sentences', () => {
    for (const s of ['NO_EMAIL', 'calls: not open', 'not authenticated', 'P1945: the column is missing', 'Unauthorized']) expect(isSentence(s), s).toBe(false);
    for (const s of ['This letter is closed.', 'Too many tries. Try again later.', 'try again later.', 'Letter not found here']) expect(isSentence(s), s).toBe(true);
  });

  it('is found in every form a function answers with, and passes when the app knows it', () => {
    expect(inFunction("json({ error: 'This letter is closed.' })")).toEqual(['This letter is closed.']);
    expect(inFunction('json({ message: full ? `Only ${n} people fit here.` : "Something went wrong. Please try again." })')).toEqual(['Only … people fit here.']);
    expect(inFunction("json({ error: e.message ?? 'This letter is closed.' })")).toEqual(['This letter is closed.']);
    expect(inFunction("console.error('x', { message: 'This letter is closed.' })")).toEqual([]);
    expect(inFunction("// i18n-ignore: read by our own job only\njson({ error: 'This letter is closed.' })")).toEqual([]);
  });

  it('is found in an exception of a migration, not in a comment', () => {
    expect(inMigration("IF x THEN\n  RAISE EXCEPTION 'You can''t join this group.' USING ERRCODE = '42501';\nEND IF;")).toEqual(["You can't join this group."]);
    expect(inMigration("-- RAISE EXCEPTION 'You can''t join this group.'\nRAISE EXCEPTION 'chat: not authenticated';")).toEqual([]);
  });
});

describe('P1945 the command, on a repository of its own', () => {
  let repo = '';
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8' });
  const write = (file: string, text: string) => { mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); writeFileSync(path.join(repo, file), text); };
  const check = () => { const r = spawnSync('node', ['scripts/i18n/server-check.mjs'], { cwd: repo, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };

  beforeAll(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'p1945-server-check-'));
    mkdirSync(path.join(repo, 'scripts/i18n'), { recursive: true });
    cpSync('scripts/i18n/server-check.mjs', path.join(repo, 'scripts/i18n/server-check.mjs'));
    symlinkSync(path.resolve('node_modules'), path.join(repo, 'node_modules'));
    write('src/i18n/shown-error.ts', readFileSync('src/i18n/shown-error.ts', 'utf8'));
    write('supabase/migrations/1_a.sql', "RAISE EXCEPTION 'Only the sender can do this.';\n");
    write('supabase/functions/x/index.ts', "json({ error: 'Letter not found here' });\n");
    git('init', '-q');
    git('add', 'src/i18n/shown-error.ts', 'supabase/migrations/1_a.sql', 'supabase/functions/x/index.ts', 'scripts/i18n/server-check.mjs');
    git('commit', '-qm', 'base', '--no-gpg-sign');
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it('passes when nothing of the server is staged, and when an old function is written again', () => {
    expect(check().code).toBe(0);
    write('supabase/migrations/2_b.sql', "CREATE OR REPLACE FUNCTION a();\nRAISE EXCEPTION 'Only the sender can do this.';\nRAISE EXCEPTION 'calls: busy';\n");
    write('supabase/functions/x/index.ts', "const added = 1;\njson({ error: 'Letter not found here' });\n");
    git('add', 'supabase/migrations/2_b.sql', 'supabase/functions/x/index.ts');
    expect(check()).toMatchObject({ code: 0, out: expect.stringContaining('2 files, 0 findings') });
  });

  it('refuses a new sentence, reading what is staged and not the folder', () => {
    write('supabase/functions/x/index.ts', "json({ error: 'This letter is closed.' });\n");
    expect(check().code).toBe(0); // not staged
    git('add', 'supabase/functions/x/index.ts');
    expect(check()).toMatchObject({ code: 1, out: expect.stringContaining('supabase/functions/x/index.ts:1  This letter is closed.') });
  });

  it('says so, and does not pass, when it cannot run', () => {
    git('rm', '-q', '--cached', 'src/i18n/shown-error.ts');
    expect(check().code).toBe(2);
  });
});

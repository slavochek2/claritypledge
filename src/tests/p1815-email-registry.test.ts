/**
 * P1815 — every email our code sends goes through the shared sender with a registered kind.
 *
 * Scope is DERIVED (every non-test .ts under supabase/functions), never a file list (epistemic gate 7e):
 *   (a) the only file that posts to the provider's /messages endpoint is _shared/email-helpers.ts;
 *   (b) every call of the shared `sendEmail(` names `kind: '<x>'`, x a key of EMAIL_KINDS (keys are parsed
 *       from the registry's source, so a key added there is picked up without editing this test);
 *   (c) known members per derivation path: at least one call in send-event-emails and in send-letter-emails,
 *       and the registry file itself yields keys, so a finder that returns nothing cannot pass green.
 * `analyze` is pure, so the controls below feed it a source that SHOULD fail and watch it fail.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';

const REPO = resolve(__dirname, '../..');
const FUNCTIONS = join(REPO, 'supabase/functions');
const HELPERS = 'supabase/functions/_shared/email-helpers.ts';
const REGISTRY = 'supabase/functions/_shared/email-kinds.ts';
const SKIP_DIRS = new Set(['node_modules', '.git', 'archive']);

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listTs(p));
    else if (name.endsWith('.ts') && !/\.test(-util)?\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** Blank out comments (keeping offsets and line breaks); string contents are kept. */
function stripComments(src: string): string {
  const out = src.split('');
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') out[i++] = ' '; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      while (i < stop) { if (src[i] !== '\n') out[i] = ' '; i++; }
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    i++;
  }
  return out.join('');
}

/** The text between the parentheses of the call whose "(" is at `open`; strings are skipped, parens balanced. */
function argumentOf(code: string, open: number): string {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "'" || c === '"' || c === '`') {
      i++;
      while (i < code.length && code[i] !== c) i += code[i] === '\\' ? 2 : 1;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}

function registryKeys(registrySource: string): string[] {
  const body = registrySource.slice(registrySource.indexOf('export const EMAIL_KINDS'), registrySource.indexOf('} as const satisfies'));
  return [...stripComments(body).matchAll(/^ {2}([a-z][a-z0-9_]*): \{/gm)].map((m) => m[1]);
}

interface Analysis { violations: string[]; callsByFile: Record<string, number>; posters: string[] }

export function analyze(files: Record<string, string>, keys: string[]): Analysis {
  const violations: string[] = [];
  const callsByFile: Record<string, number> = {};
  const posters: string[] = [];
  for (const [file, source] of Object.entries(files)) {
    const code = stripComments(source);
    if (/mailgun/i.test(code) && /\/messages['"`]/.test(code)) posters.push(file);
    for (const m of code.matchAll(/(?<![\w.])sendEmail\s*\(/g)) {
      const before = code.slice(Math.max(0, m.index - 20), m.index);
      if (/function\s*$/.test(before) || /\bfunction\s+$/.test(before)) continue; // a declaration, not a call
      if (file === HELPERS) continue; // the sender's own overload signatures
      callsByFile[file] = (callsByFile[file] ?? 0) + 1;
      const arg = argumentOf(code, m.index + m[0].length - 1);
      const kind = /\bkind\s*:\s*'([a-z0-9_]+)'/.exec(arg)?.[1];
      if (!kind) violations.push(`${file}: sendEmail(...) call without a literal kind: '<registered kind>'`);
      else if (!keys.includes(kind)) violations.push(`${file}: sendEmail(...) names unregistered kind '${kind}'`);
    }
  }
  if (posters.some((f) => f !== HELPERS)) {
    violations.push(...posters.filter((f) => f !== HELPERS).map((f) => `${f}: posts to the provider's /messages endpoint; only ${HELPERS} may`));
  }
  return { violations, callsByFile, posters };
}

function loadReal(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const p of listTs(FUNCTIONS)) files[relative(REPO, p)] = readFileSync(p, 'utf8');
  return files;
}

describe('P1815 email registry', () => {
  const real = loadReal();
  const keys = registryKeys(real[REGISTRY]);

  it('derives the registry keys and the send sites (known members per derivation path)', () => {
    expect(keys).toEqual(expect.arrayContaining(['event_confirmation', 'event_reminder', 'letter_invitation', 'message_alert', 'sign_in_link', 'newsletter']));
    const { callsByFile, posters } = analyze(real, keys);
    expect(callsByFile['supabase/functions/send-event-emails/index.ts']).toBeGreaterThanOrEqual(1);
    expect(callsByFile['supabase/functions/send-letter-emails/index.ts']).toBeGreaterThanOrEqual(1);
    expect(posters).toContain(HELPERS);
  });

  it('every sendEmail call names a registered kind, and only the shared sender posts to the provider', () => {
    expect(analyze(real, keys).violations).toEqual([]);
  });

  describe('controls: the test fires', () => {
    it('an unregistered kind fails', () => {
      const r = analyze({ ...real, 'supabase/functions/scratch/index.ts': "await sendEmail({ to: 'a', kind: 'not_registered' });" }, keys);
      expect(r.violations.join('\n')).toContain("unregistered kind 'not_registered'");
    });
    it('a call without a kind fails', () => {
      const r = analyze({ ...real, 'supabase/functions/scratch/index.ts': "await sendEmail({ to: 'a', subject: 's' });" }, keys);
      expect(r.violations.join('\n')).toContain('without a literal kind');
    });
    it('a second poster to the provider fails', () => {
      const r = analyze({ ...real, 'supabase/functions/scratch/index.ts': "const MAILGUN_DOMAIN = ''; fetch(`${B}/${MAILGUN_DOMAIN}/messages`, { method: 'POST' });" }, keys);
      expect(r.violations.join('\n')).toContain("posts to the provider's /messages endpoint");
    });
    it('a commented-out call does not count, a registered kind passes', () => {
      const r = analyze({ ...real, 'supabase/functions/scratch/index.ts': "// sendEmail({ kind: 'nope' })\nawait sendEmail({ to: 'a', kind: 'demo_login' });" }, keys);
      expect(r.violations).toEqual([]);
    });
  });
});

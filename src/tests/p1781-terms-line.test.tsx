/** P1781: every screen that renders a Google button renders the terms line above it. */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = (readdirSync('src/app', { recursive: true }) as string[])
  .filter((f) => f.endsWith('.tsx')).map((f) => join('src/app', f))
  .filter((f) => /<GoogleAuthButton\b/.test(readFileSync(f, 'utf8')));

describe('P1781: the terms line', () => {
  it('finds the known screens', () => {
    for (const known of ['signup-page', 'login-form', 'connect-page', 'guest-or-account-join']) {
      expect(files.some((f) => f.includes(known)), known).toBe(true);
    }
  });
  it.each(files)('%s shows it before each Google button', (file) => {
    const s = readFileSync(file, 'utf8');
    for (const part of s.split(/<GoogleAuthButton\b/).slice(0, -1)) expect(part).toMatch(/<SignupTermsLine\b[^>]*\/>/);
  });
});

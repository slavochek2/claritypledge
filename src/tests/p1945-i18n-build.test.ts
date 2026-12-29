import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * English has no catalog: it lives in the code, and it is what a reader sees when a translation is missing. The build
 * tool drops it from a production build unless told not to, and then the app shows message codes. Dev and unit runs
 * never show that, so this builds two sentences as production does.
 */
let out: string;
beforeAll(() => {
  out = mkdtempSync(path.join(tmpdir(), 'p1945-build-'));
});
afterAll(() => rmSync(out, { recursive: true, force: true }));

function productionBuild(name: string, env: Record<string, string> = {}): string {
  const dir = path.join(out, name);
  const vite = path.resolve('node_modules/vite/bin/vite.js');
  const r = spawnSync(process.execPath, [vite, 'build', '--config', path.resolve('src/tests/fixtures/p1945-build/vite.config.ts'), '--outDir', dir], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', NODE_ENV: 'production', ...env },
  });
  expect(r.status, r.stdout + r.stderr).toBe(0);
  return readFileSync(path.join(dir, 'out.js'), 'utf8');
}

describe('P1945 a production build', () => {
  it('keeps the English of every message', () => {
    const code = productionBuild('app');
    expect(code).toContain('left the call');
    expect(code).toContain('Start <0>now</0>');
  });

  it('would lose it with the tool’s own default (the control)', () => {
    expect(productionBuild('default', { P1945_TOOL_DEFAULT: '1' })).not.toContain('left the call');
  });
});

/** P1765 harness: one fresh production build into a temp dir, then the server serves it. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FILLED_DIST, FILLED_ROOT, REPO_ROOT } from './paths';

export default async function globalSetup() {
  fs.mkdirSync(FILLED_ROOT, { recursive: true });
  const reuse = process.env.FILLED_REUSE_BUILD === '1' && fs.existsSync(path.join(FILLED_DIST, 'filled/manifesto.html'));
  if (!reuse) {
    execFileSync('npx', ['vite', 'build', '--outDir', FILLED_DIST, '--emptyOutDir'], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'ignore', 'inherit'],
      // No Sentry upload from a harness build; not a production deploy, so /cm uses the sample calendar.
      env: { ...process.env, SENTRY_AUTH_TOKEN: '', VERCEL_ENV: '' },
    });
  }
  for (const f of ['index.html', 'sw.js', 'filled/manifesto.html', 'filled/cm.html']) {
    if (!fs.existsSync(path.join(FILLED_DIST, f))) throw new Error(`filled harness: build produced no ${f}`);
  }
  fs.rmSync(path.join(FILLED_ROOT, 'down'), { force: true });
}

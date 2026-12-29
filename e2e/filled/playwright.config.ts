/**
 * P1765: filled public pages, checked on a production build served like Vercel (rewrites and
 * headers from vercel.json). Needs no Vercel and no deployment:
 *
 *   npx playwright test --config e2e/filled/playwright.config.ts
 *
 * FILLED_REUSE_BUILD=1 skips the rebuild when nothing changed.
 */
import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { isLocalSupabaseUrl } from '../helpers/e2e-namespace';
import { isTestProjectUrl } from '../../scripts/sweep-e2e-test-users';
import { BASE_URL, FILLED_DIST, FILLED_PORT, FILLED_ROOT, REPO_ROOT } from './paths';
import { refuseKeychainLaunch } from '../../scripts/check-browser-keychain.mjs';

dotenv.config({ path: path.resolve(REPO_ROOT, '.env.test.local') });

// dotenv keeps values already in the shell, and this suite creates a test account: never anywhere but TEST.
if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL) && !isLocalSupabaseUrl(process.env.VITE_SUPABASE_URL)) {
  throw new Error('filled harness: VITE_SUPABASE_URL is not the test project or a local one');
}

// A browser started by hand without --use-mock-keychain opens a macOS password dialog.
refuseKeychainLaunch();

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  globalSetup: path.resolve(REPO_ROOT, 'e2e/filled/global-setup.ts'),
  use: { locale: 'en-US', baseURL: BASE_URL, serviceWorkers: 'block', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/filled/serve.mjs',
    cwd: REPO_ROOT,
    url: `${BASE_URL}/__bench/health`,
    reuseExistingServer: false,
    env: {
      FILLED_PORT: String(FILLED_PORT),
      FILLED_ROOT,
      FILLED_DIST,
      FILLED_BACKEND_ORIGIN: process.env.VITE_SUPABASE_URL ? new URL(process.env.VITE_SUPABASE_URL).origin : '',
    },
    timeout: 30_000,
  },
  outputDir: path.resolve(REPO_ROOT, 'test-results/filled'),
});

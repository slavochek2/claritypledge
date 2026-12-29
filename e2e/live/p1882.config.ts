import '../../scripts/lib/test-lane-apply.mjs';
import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { buildE2EStorageState } from '../helpers/storage-state';
import { RUN_ID_ENV } from '../helpers/run-ledger';
import { worktreePort } from '../../scripts/lib/worktree-port.mjs';
import { guardTestDbRun } from '../../scripts/lib/e2e-test-db-lock.mjs';
import { isTestProjectUrl } from '../../scripts/sweep-e2e-test-users';
import { testTargetConfigError } from '../../scripts/lib/test-target.mjs';
import { p1882Refusal } from '../../scripts/lib/p1882-engine.mjs';
import { refuseKeychainLaunch } from '../../scripts/check-browser-keychain.mjs';

/**
 * P1882: the call-engine trial's OWN Playwright config: two real browsers and the seven room calls against one LiveKit
 * server, named on the command. The default config ignores e2e/live/, so a full suite can never reach it.
 *
 *   npm run test:e2e:engine          our own server on the TEST machine (after an update of it, for example)
 *   npm run test:e2e:engine-cloud    LiveKit Cloud's TEST project: required before a change to calls is released.
 *                                    It spends about 6 participant-minutes of the allowance real users share.
 *
 * Retries 0 and one worker: a retry would spend again. Refusals are in scripts/lib/p1882-engine.mjs.
 */
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '../..');
dotenv.config({ path: path.resolve(ROOT, '.env.test.local') });
process.env[RUN_ID_ENV] ??= randomUUID();

const refusal = p1882Refusal({ url: process.env.VITE_SUPABASE_URL });
if (refusal) throw new Error(`[P1882] REFUSED: ${refusal}`);

const targetConfigError = testTargetConfigError(process.env);
if (targetConfigError) throw new Error(`[P1557] ${targetConfigError}`);

const PORT = worktreePort(ROOT);
const lockGuard = guardTestDbRun({
  repoDir: ROOT,
  port: PORT,
  isTestDb: isTestProjectUrl(process.env.VITE_SUPABASE_URL),
  url: process.env.VITE_SUPABASE_URL ?? '',
  anonKey: process.env.VITE_SUPABASE_ANON_KEY ?? '',
});
void lockGuard;

const storageState = buildE2EStorageState(
  PORT,
  path.resolve(ROOT, '.private', 'test-auth', 'local.json'),
  path.resolve(ROOT, '.private', 'test-auth'),
);

// A browser started by hand without --use-mock-keychain opens a macOS password dialog.
refuseKeychainLaunch();

export default defineConfig({
  testDir: path.join(ROOT, 'e2e/live'),
  testMatch: '**/p1882-*.spec.ts',
  globalSetup: path.join(ROOT, 'e2e/global-setup.ts'),
  globalTeardown: path.join(ROOT, 'e2e/global-teardown.ts'),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 4 * 60_000,
  expect: { timeout: 15_000 },
  outputDir: path.join(ROOT, 'test-results/p1882'),
  reporter: [['list']],
  use: {
    locale: 'en-US', // P1945: the app follows the browser's language; tests read it in English on any machine
    baseURL: `http://localhost:${PORT}`,
    storageState,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'p1882', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run dev -- --port ${PORT}`,
    cwd: ROOT,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL || '',
      VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY || '',
      VITE_USE_REAL_API: 'true',
      VITE_USE_REAL_EVENTS_API: 'true',
      // P1705: the dev-server functions check is for people; this run is not one.
      P1705_SKIP_FUNCTIONS_CHECK: '1',
    },
  },
});

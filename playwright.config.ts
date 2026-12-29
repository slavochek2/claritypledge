// P1672: first import, so this worktree's TEST lane (if it holds one) is in process.env before dotenv or any
// other module reads it. A refused claim throws here: Playwright does not start.
import './scripts/lib/test-lane-apply.mjs';
import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { buildE2EStorageState } from './e2e/helpers/storage-state';
import { RUN_ID_ENV } from './e2e/helpers/run-ledger';
import { worktreePort } from './scripts/lib/worktree-port.mjs';
import { guardTestDbRun } from './scripts/lib/e2e-test-db-lock.mjs';
import { workersFor } from './scripts/lib/e2e-slot-lock.mjs';
import { planServerWide, fileSetPattern } from './scripts/lib/e2e-serverwide-plan.mjs';
import { loadTestIndex, loadTestRefusal, loadTestPort } from './scripts/lib/e2e-loadtest.mjs';
import { isTestProjectUrl } from './scripts/sweep-e2e-test-users';
import { testTargetConfigError } from './scripts/lib/test-target.mjs';
import { refuseHostedTestRun } from './scripts/lib/hosted-test-guard.mjs';
import { refuseKeychainLaunch } from './scripts/check-browser-keychain.mjs';

// Load test environment variables from .env.test.local
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '.env.test.local') });

// P1532: one id per run. Workers load this file too but inherit the main process's environment,
// so `??=` keeps the main process's value. The e2e helpers record every user they create under it
// (e2e/helpers/run-ledger.ts) and global teardown deletes what is still alive.
process.env[RUN_ID_ENV] ??= randomUUID();

/**
 * Determine the port based on the worktree.
 * P1480: the scheme lives in scripts/lib/worktree-port.mjs, shared with vite.config.ts,
 * e2e/save-auth.ts and scripts/check-worktree-env.sh, so the four cannot disagree.
 *
 * Port scheme:
 *   Main repo (claritypledge): 5001 (5000 blocked by macOS AirPlay)
 *   Worktrees wN (.claude/worktrees/wN), N 1..49: one port per slot in hundreds (w1 5100, w49 9900),
 *     except a port Chromium refuses (w10, ERR_UNSAFE_PORT) or macOS reserves (w20, AirPlay),
 *     which shifts by 50 (w10 6050, w20 7050). Rule: scripts/lib/worktree-port.mjs
 *   Legacy worktrees (claritypledge-N): same as wN
 *   Named worktrees (.../worktrees/name): 5811-5889 (hashed)
 *
 * This file's own directory is the checkout, so it is passed explicitly.
 */
function getWorktreePort(): number {
  return worktreePort(__dirname);
}

// P1607: the load driver's switch (scripts/lib/e2e-loadtest.mjs). Off unless E2E_LOADTEST is set; refuses any
// database but the self-hosted TEST server; skips the lock and never touches a lock directory.
const LOAD_TEST = loadTestIndex(process.env);
if (LOAD_TEST) {
  // The main runner checks its own command line; a worker's argv is Playwright's, so only the parent chain is checked there.
  const isWorker = process.env.TEST_WORKER_INDEX !== undefined || process.env.TEST_PARALLEL_INDEX !== undefined;
  const refusal = loadTestRefusal({ url: process.env.VITE_SUPABASE_URL, argv: isWorker ? null : process.argv.slice(2) });
  if (refusal) throw new Error(`[P1607] ${refusal}`);
}
const PORT = LOAD_TEST ? loadTestPort(getWorktreePort(), LOAD_TEST) : getWorktreePort();

// A test that starts Chromium by hand without --use-mock-keychain opens a macOS password dialog. Refuse before any browser starts.
refuseKeychainLaunch();

// P1541: TEST is the smallest Supabase size and every session on this machine shares it. Hosted TEST: one run at
// a time across this repository's worktrees: a second run waits (bounded, exit 75 when the wait runs out) and says who holds the lock.
// P1607: the self-hosted server admits SELFHOSTED_SLOT_LIMIT runs at once (scripts/lib/e2e-slot-lock.mjs, the one
// setting); a run that covers a spec changing server-wide state takes the whole server and runs alone.
// Taken here, in the main runner, because the config loads before the dev server starts; workers,
// --list, --ui and CI skip it (a --ui run can therefore overlap a locked run). Released when this
// process exits, after teardown. A TEST that refuses the request (bad key or URL) exits 1, not 75.
// P1557: a malformed SELFHOSTED_TEST_ORIGIN would make a real TEST server read as "not TEST", which
// silently switches this lock and the teardown sweep off. Fail loudly instead.
const targetConfigError = testTargetConfigError(process.env);
if (targetConfigError) throw new Error(`[P1557] ${targetConfigError}`);

// P1606: hosted TEST is switched off by default; say so before anything waits on it.
refuseHostedTestRun({ url: process.env.VITE_SUPABASE_URL, surface: 'playwright' });

const lockGuard = LOAD_TEST ? { skipped: 'load test run (E2E_LOADTEST)' } : guardTestDbRun({
  repoDir: __dirname,
  port: PORT,
  isTestDb: isTestProjectUrl(process.env.VITE_SUPABASE_URL),
  url: process.env.VITE_SUPABASE_URL ?? '',
  anonKey: process.env.VITE_SUPABASE_ANON_KEY ?? '',
});

// P1607 decision 2: specs that change server-wide state never race each other inside a run. When the command
// names no project they move to their own one-worker project (every other spec keeps the global workers);
// otherwise the whole run uses one worker. Decided once in the main runner and handed to the workers by env.
const serverWidePlan = planServerWide({ argv: process.argv, guard: lockGuard });
if (serverWidePlan.error) throw new Error(`[P1607] ${serverWidePlan.error}`);
// e2e/offline has its own config, so a server-wide spec there stays out of this one.
const serverWideFiles = serverWidePlan.files.filter((f: string) => !f.includes('/e2e/offline/'));
const serverWidePattern = serverWidePlan.split && serverWideFiles.length ? fileSetPattern(serverWideFiles) : null;
const chromiumUse = {
  ...devices['Desktop Chrome'],
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream'],
  },
};

/**
 * Load saved auth storageState for authenticated-page testing.
 *
 * The file is produced by `npm run test:save-auth` and lives in
 * .private/test-auth/local.json (gitignored, never committed).
 * When present, all test contexts start with the saved cookies +
 * localStorage so authenticated pages render actual content instead
 * of login screens.
 *
 * Fallback behaviour:
 * - File missing → skip silently (unauthenticated baseline tests still run)
 * - File present but expired → Playwright will replay the stored tokens;
 *   if Supabase rejects them the test will fail with a clear auth error
 *   rather than silently showing the wrong state.  Re-run test:save-auth.
 */
function loadStorageState(): string | undefined {
  const authFile = path.resolve(__dirname, '.private', 'test-auth', 'local.json');
  if (fs.existsSync(authFile)) {
    return authFile;
  }
  // Warn only when a developer is running tests locally (not in CI)
  if (!process.env.CI) {
    console.warn(
      '[playwright.config] No saved auth state found at .private/test-auth/local.json\n' +
        '  Run `npm run test:save-auth` to enable authenticated-page tests.\n' +
        '  Unauthenticated tests will still run normally.',
    );
  }
  return undefined;
}

/**
 * P1231: every context starts as a RETURNING user, not a first-run one.
 *
 * The saved auth state (when present) is merged with the first-run tutorial gate, so the
 * hard-mandatory IntensityTutorialModal does not open on top of the letter flow in tests.
 * See e2e/helpers/storage-state.ts for why, and for how a test opts back in.
 *
 * Always defined now — previously this was `undefined` when no auth file existed, which is
 * behaviourally identical to a storageState carrying no cookies and one localStorage key.
 */
const storageState = buildE2EStorageState(
  PORT,
  loadStorageState() ?? path.resolve(__dirname, '.private', 'test-auth', 'local.json'),
  path.resolve(__dirname, '.private', 'test-auth'),
);

/**
 * Playwright E2E Test Configuration
 *
 * - Parallel test execution with 2 workers (P1541: what the TEST project sustains)
 * - Screenshots on failure for debugging
 * - Automatic dev server startup
 * - Dynamic port based on worktree (5001 for main, 5N00 for worktree-N; see scripts/lib/worktree-port.mjs)
 * - Override worker count: PLAYWRIGHT_WORKERS=N npm run test:e2e
 */

export default defineConfig({
  // Test directory
  testDir: './e2e',

  // P1557: refuses a reused dev server booted against another database.
  globalSetup: './e2e/global-setup.ts',
  // P1522: sweep e2e users that outlived their test (test project only, bounded batch).
  globalTeardown: './e2e/global-teardown.ts',

  // Run tests in parallel; serial describe blocks (e.g. pledgers-page) are exempt
  fullyParallel: true,
  // P1541: 2 locally, measured on the TEST project 2026-10-22 (worst DB response 1.8s at 2 vs 13.5s
  // at 3; 3 also tripped the auth rate limit in the P1538 parity run).
  // P1607: inside an exclusive run, two or more server-wide specs must not race each other: one worker.
  workers: serverWidePlan.split
    ? workersFor({ requested: process.env.PLAYWRIGHT_WORKERS, serverWideCount: 0, fallback: 2 })
    : workersFor({
      requested: process.env.PLAYWRIGHT_WORKERS,
      serverWideCount: serverWideFiles.length,
      unknown: serverWidePlan.unknown,
      fallback: 2,
    }),

  // P1607: a load-test run keeps its output apart; Playwright clears outputDir at the start of a run.
  ...(LOAD_TEST ? { outputDir: `test-results-loadtest-${LOAD_TEST}` } : {}),

  // Timeouts
  timeout: 30000, // 30s per test
  expect: {
    timeout: 5000, // 5s for assertions
  },

  // Retry failed tests once
  retries: process.env.CI ? 2 : 1,

  // Reporter configuration
  reporter: [
    ['html', { outputFolder: 'playwright-report' }],
    ['list'],
    // P1234 — separates "the dev server vanished" failures from real application
    // failures in the run output. Without it a cascade is indistinguishable from N
    // product bugs, and the failure count supports any hypothesis you bring to it.
    ['./e2e/reporters/infra-cascade.ts'],
  ],

  // Shared settings for all tests
  use: {
    locale: 'en-US', // P1945: the app follows the browser's language; tests read it in English on any machine
    // Base URL - dynamic based on worktree
    baseURL: `http://localhost:${PORT}`,

    // Collect trace on first retry
    trace: 'on-first-retry',

    // Screenshots on failure
    screenshot: 'only-on-failure',

    // Video on retry
    video: 'retain-on-failure',

    // Saved auth state when available (produced by `npm run test:save-auth`), always
    // carrying the P1231 first-run tutorial seed. Contexts built by hand with
    // `browser.newContext()` inherit this too — measured, see e2e/helpers/storage-state.ts.
    storageState,
  },

  // Test projects (browsers to test)
  projects: [
    {
      name: 'chromium',
      // P1765: e2e/filled/ likewise needs its own production build and config.
      // P1369: e2e/offline/ needs a production build (service worker) and has its own config.
      // P1608: e2e/live/ holds paid, explicit-command-only tests with their own config (playwright.p1608.config.ts).
      testIgnore: ['**/integration/**', '**/offline/**', '**/filled/**', '**/e2e/live/**', ...(serverWidePattern ? [serverWidePattern] : [])],
      use: chromiumUse,
    },
    {
      // DB/migration tests — no browser needed, run with: npx playwright test --project=integration
      name: 'integration',
      testMatch: '**/integration/**/*.spec.ts',
      ...(serverWidePattern ? { testIgnore: serverWidePattern } : {}),
    },
    // P1607: only present in a run that covers server-wide specs and names no project.
    ...(serverWidePattern ? [{
      name: 'serverwide',
      testMatch: serverWidePattern,
      testIgnore: ['**/offline/**', '**/filled/**'],
      fullyParallel: false,
      workers: 1,
      use: chromiumUse,
    }] : []),
  ],

  // Web server configuration.
  // Skipped when targeting a deployed URL (the prod CSP smoke via CSP_SMOKE_URL,
  // or the prod-health smoke via PROD_SMOKE_URL) — booting a local dev server is
  // irrelevant there and only adds startup time + a CI failure point.
  webServer: process.env.CSP_SMOKE_URL || process.env.PROD_SMOKE_URL || process.env.P1648_SMOKE_URL ? undefined : {
    command: `npm run dev -- --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    // P1234 — KNOWN, UNFIXED: this is Root Cause path 2. Run B adopts run A's server
    // rather than starting its own; when A finishes, Playwright kills the server *it*
    // started and B loses it mid-flight. Playwright exposes no hook to decline that
    // kill, so this config cannot fix it.
    //
    // Mitigation (named, not automatic): run concurrent E2E batches from separate
    // worktrees — each maps to its own port, so no two runs share a server. The
    // infra-cascade reporter above makes it legible when this does happen.
    //
    // Rejected: a per-run ephemeral port. It would fix path 2, but the port mapping is
    // already recomputed independently in vite.config.ts, this file and
    // check-worktree-env.sh, and concurrent Vite servers in one worktree share the
    // single `.vite-<slot>` dep cache that check-worktree-env.sh's validate_vite_cache
    // exists to repair. Also note reuse silently voids the `env` block below
    // (decisions.md 2026-09-01) — a reused server keeps the env it was booted with.
    reuseExistingServer: !process.env.CI,
    timeout: 120000, // 2 minutes to start
    env: {
      // Load test environment variables.
      //
      // P1043: the service-role key is deliberately NOT passed through here. The dev
      // server never read it — `grep -rn` for that name across src/ returns 0 matches,
      // and the e2e helpers take it from process.env via this file's dotenv call, not
      // from the server's environment. Its only observable effect was that the JSON
      // reporter serializes `config.webServer.env` verbatim, writing a full-privilege
      // credential into every report artifact. Do not add it back.
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL || '',
      VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY || '',
      // Always use real API in E2E tests — mock services don't have test user data
      VITE_USE_REAL_API: 'true',
      VITE_USE_REAL_EVENTS_API: 'true',
      // P1705: global setup already runs the functions check; the dev server must not run it again.
      P1705_SKIP_FUNCTIONS_CHECK: '1',
    },
  },
});

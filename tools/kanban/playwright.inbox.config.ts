// P1880: browser tests for the Inbox page, on an invented view only.
//
//   npx playwright test --config=playwright.inbox.config.ts
//
// Starts its own board (default 9080 web, 9081 API; INBOX_E2E_PORT moves both), with the private replies
// command replaced by e2e-inbox/fake-inbox-cmd.mjs. It never reads .private/kanban.env.

import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'os'
import { join } from 'path'
import { fileURLToPath } from 'url'

const WEB = Number(process.env.INBOX_E2E_PORT ?? 9080)
const API = WEB + 1
export const INBOX_E2E_DIR = process.env.INBOX_E2E_DIR ?? join(tmpdir(), `kanban-inbox-e2e-${WEB}`)

const env: Record<string, string> = {
  ...(process.env as Record<string, string>),
  KANBAN_PORT_API: String(API),
  KANBAN_PORT_FRONTEND: String(WEB),
  KANBAN_DISABLE_WORKTREES: 'true',
  KANBAN_DAY_LAUNCH: 'off',
  KANBAN_CAMPAIGNS_CMD: fileURLToPath(new URL('./e2e-inbox/fake-inbox-cmd.mjs', import.meta.url)),
  FAKE_INBOX_DIR: INBOX_E2E_DIR,
}
delete env.KANBAN_DAY_DIR

export default defineConfig({
  testDir: './e2e-inbox',
  fullyParallel: false,
  workers: 1,
  timeout: 20_000,
  retries: 0,
  reporter: [['list']],
  use: { locale: 'en-US', baseURL: `http://localhost:${WEB}`, screenshot: 'only-on-failure', permissions: ['clipboard-read', 'clipboard-write'] },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    { command: 'npx tsx server/api.ts', url: `http://127.0.0.1:${API}/api/config`, env, reuseExistingServer: false, timeout: 30_000 },
    { command: `npx vite --port ${WEB} --strictPort`, url: `http://localhost:${WEB}`, env, reuseExistingServer: false, timeout: 30_000 },
  ],
})

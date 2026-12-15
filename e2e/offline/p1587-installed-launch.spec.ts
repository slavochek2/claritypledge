/**
 * P1587 — the app's opening, against a production build served like Vercel (build A, then a renamed build B):
 *
 *   npx playwright test --config e2e/offline/playwright.config.ts e2e/offline/p1587-installed-launch.spec.ts
 *
 * 1. The installed app's launch (`/?pwa=1`, the manifest start_url) opens the version it has at once after a
 *    deploy, offers the new one with the existing prompt, and is on the new one at the next launch: never stuck.
 * 2. A link or browser tab after the same deploy still gets the new build (P838 for links).
 * 3. A main-file download that stalls shows the page loader's "taking longer" notice with Reload, never "offline".
 */
import { test, expect, type Route } from '@playwright/test';
import { deploy, newAppContext, runningBuild, setServerDown, settleServiceWorker, warmServiceWorker, CHUNK_ERROR } from './harness';

const UPDATE_PROMPT = 'New version available, tap to refresh.';

test.beforeEach(() => {
  deploy('a');
  setServerDown(false);
});

test('installed launch after a deploy: the installed version at once, the prompt, then the new version', async ({ browser }) => {
  const context = await newAppContext(browser);
  const page = await context.newPage();
  await warmServiceWorker(page);
  expect(await runningBuild(page)).toBe('a');

  deploy('b');
  const res = await page.goto('/?pwa=1');
  expect(res?.fromServiceWorker(), 'the launch is answered by the installed worker, not the network').toBe(true);
  expect(await runningBuild(page), 'the installed version opens at once').toBe('a');
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect.poll(() => page.evaluate(() => location.search), { message: 'the launch parameter leaves the address' }).toBe('');
  await expect(page.getByText(CHUNK_ERROR).first(), 'the installed version works, no chunk error').toBeHidden();

  // The new worker installs in the background and takes over; the P1416 check then offers the new version.
  await expect(page.getByText(UPDATE_PROMPT), 'the existing "New version available" prompt').toBeVisible({ timeout: 45_000 });

  // Never stuck on old code: the next launch opens the new version.
  await settleServiceWorker(page);
  await page.goto('/?pwa=1');
  expect(await runningBuild(page), 'the next launch is on the new version').toBe('b');
  await context.close();
});

test('the prompt refreshes into the new version', async ({ browser }) => {
  const context = await newAppContext(browser);
  const page = await context.newPage();
  await warmServiceWorker(page);
  deploy('b');
  await page.goto('/?pwa=1');
  expect(await runningBuild(page)).toBe('a');
  const prompt = page.getByText(UPDATE_PROMPT);
  await expect(prompt).toBeVisible({ timeout: 45_000 });
  await prompt.click();
  await expect.poll(() => runningBuild(page), { timeout: 20_000 }).toBe('b');
  await context.close();
});

test('a link or tab after the same deploy still gets the new build (P838 for links)', async ({ browser }) => {
  const context = await newAppContext(browser);
  const page = await context.newPage();
  await warmServiceWorker(page);
  deploy('b');
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(await runningBuild(page), 'a plain navigation is answered from the network').toBe('b');
  await context.close();
});

test('a stalled main-file download: "taking longer" and Reload after 15 s, never "offline"', async ({ browser }) => {
  const context = await newAppContext(browser);
  const page = await context.newPage();
  // A fresh visitor (no worker yet), so the page's own request for the entry is the one held.
  const held: Route[] = [];
  await page.route(/\/assets\/index-[^/]+\.js$/, (route) => { held.push(route); /* never answered */ });
  await page.goto('/', { waitUntil: 'commit' });
  const notice = page.getByText('This is taking longer than usual.');
  await expect(notice).toBeHidden();
  await page.waitForTimeout(10_000);
  await expect(notice, 'not before the 15 s deadline').toBeHidden();
  await expect(notice).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(page.getByText(/offline/i)).toHaveCount(0);

  // Reload with the file answering: the app opens and the notice goes with the loader.
  await page.unroute(/\/assets\/index-[^/]+\.js$/);
  // A request held open forever would keep the old page from unloading; a real stall ends when the page is replaced.
  for (const route of held) await route.abort().catch(() => {});
  // Dispatched, not clicked: the reload replaces the page under the click, and Playwright's click then waits on a page
  // that no longer exists.
  await page.getByRole('button', { name: 'Reload' }).dispatchEvent('click');
  await page.waitForLoadState('load');
  await expect(page.locator('#root')).not.toBeEmpty({ timeout: 20_000 });
  await expect(notice).toBeHidden();
  await context.close();
});

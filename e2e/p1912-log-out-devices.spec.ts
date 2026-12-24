/**
 * P1912: two browsers signed in to the same account. "Log out" in one leaves the other signed in; "Log out everywhere"
 * ends the other at its next token refresh. Each browser has its own session: setTestSession shares one per email.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createTestUser, deleteTestUser, TEST_PASSWORD, type TestUser } from './helpers/test-user';

const url = process.env.VITE_SUPABASE_URL!;
const key = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
let person: TestUser;

test.beforeAll(async () => { person = await createTestUser({ name: 'P1912 Two Devices' }); });
test.afterAll(async () => { if (person) await deleteTestUser(person.user.id); });

const contexts: BrowserContext[] = [];
test.afterEach(async () => { await Promise.all(contexts.splice(0).map((c) => c.close())); });

async function device(browser: Browser): Promise<Page> {
  const client = createClient(url, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email: person.email, password: TEST_PASSWORD });
  if (error) throw error;
  const context = await browser.newContext();
  contexts.push(context);
  const page = await context.newPage();
  await page.goto('/about');
  await page.evaluate(([k, s]) => localStorage.setItem(k, s), [key, JSON.stringify(data.session)]);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({ timeout: 30_000 });
  return page;
}

/** Reopens the page an hour later as far as the app can tell: the access token has expired, so it must refresh. */
async function reopenAfterTokenExpiry(page: Page): Promise<number> {
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)!);
    localStorage.setItem(k, JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) - 10 }));
  }, key);
  const refresh = page.waitForResponse((r) => r.url().includes('grant_type=refresh_token'));
  await page.goto('/settings');
  return (await refresh).status();
}

test('Log out leaves the other device signed in', async ({ browser }) => {
  const laptop = await device(browser);
  const phone = await device(browser);
  await laptop.goto('/about');
  await laptop.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect.poll(() => laptop.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
  expect(await reopenAfterTokenExpiry(phone)).toBe(200);
  await expect(phone.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});

test('Log out everywhere ends the other device at its next refresh', async ({ browser }) => {
  const laptop = await device(browser);
  const phone = await device(browser);
  await laptop.getByRole('button', { name: 'Log out everywhere' }).click();
  await expect.poll(() => laptop.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
  expect(await reopenAfterTokenExpiry(phone)).toBe(400);
  await expect(phone.getByRole('heading', { name: 'Settings', exact: true })).toBeHidden();
});

test('unconfirmed: this device stays signed in and says so', async ({ browser }) => {
  const laptop = await device(browser);
  await laptop.route('**/auth/v1/logout**', (r) => r.abort());
  await laptop.getByRole('button', { name: 'Log out everywhere' }).click();
  await expect(laptop.getByText(/still logged in here/i)).toBeVisible();
  await expect(laptop.getByRole('button', { name: 'Log out everywhere' })).toBeEnabled();
});

test('a server that goes silent: this browser is logged out anyway, in its other tab too', async ({ browser }) => {
  const tab = await device(browser);
  const other = await tab.context().newPage();
  await other.goto('/settings');
  await expect(other.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({ timeout: 30_000 });
  await tab.goto('/about');
  const logOut = tab.getByRole('button', { name: 'Log out', exact: true });
  await expect(logOut).toBeEnabled();
  // auth-js refreshes a login this close to expiry before it removes it, and the refresh never gets an answer.
  await tab.context().route('**/auth/v1/**', () => {});
  await tab.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)!);
    localStorage.setItem(k, JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) + 30 }));
  }, key);
  await logOut.click();
  await expect.poll(() => tab.evaluate((k) => localStorage.getItem(k), key), { timeout: 15_000 }).toBeNull();
  await expect(other.getByRole('heading', { name: 'Settings', exact: true })).toBeHidden();
  await tab.context().unroute('**/auth/v1/**');
  await tab.goto('/settings');
  await expect(tab.getByRole('button', { name: 'Log out everywhere' })).toBeHidden();
  expect(await tab.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
});

test('the server had already ended this session: the person is told the other devices may still be in', async ({ browser }) => {
  const laptop = await device(browser);
  await laptop.route('**/auth/v1/token?grant_type=refresh_token*', (r) => r.fulfill({
    status: 400, contentType: 'application/json',
    body: JSON.stringify({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }),
  }));
  await laptop.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)!);
    localStorage.setItem(k, JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) - 10 }));
  }, key);
  await laptop.getByRole('button', { name: 'Log out everywhere' }).click();
  await expect(laptop.getByText(/logged out here/i)).toBeVisible();
  await expect(laptop.getByRole('button', { name: 'Log out everywhere' })).toBeHidden();
  await laptop.screenshot({ path: test.info().outputPath('ended-here.png') });
});

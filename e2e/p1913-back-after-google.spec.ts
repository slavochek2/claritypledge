/**
 * P1913: after a Google sign-in, Back never shows a Google page. Google cannot be driven from a test, so its two pages
 * are stand-ins on another origin (accounts.google.com, answered here); the account, the session and /auth/callback are real.
 */
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { passwordAsGoogle } from './helpers/google-session';
import { createTestEvent, deleteTestEvent } from './helpers/test-event';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from './helpers/test-user';

const GOOGLE = 'https://accounts.google.com';
let user: TestUser;
let host: TestUser;

test.use({ storageState: { cookies: [], origins: [] }, video: 'off' });
test.beforeAll(async () => { user = await createTestUser(); host = await createTestUser(); });
test.afterAll(async () => { expect(await deleteTestUsers([user, host].filter(Boolean).map((u) => u.user.id))).toMatchObject({ failed: 0 }); });

/** Google's chooser, then a second Google page, then our callback. Counts how often the one-time code is used. */
async function fakeGoogle(page: Page, answer = 'code=one-time') {
  const asGoogle = await passwordAsGoogle(page);
  const seen = { exchanges: 0, returnTo: '', sent: {} as { auth_code?: string; code_verifier?: string } };
  await page.route('**/auth/v1/authorize?**', (route) => {
    seen.returnTo = new URL(route.request().url()).searchParams.get('redirect_to')!;
    // In-page, not a 302: Playwright does not intercept where a redirect leads. `replace` adds no history entry, as a 302.
    return route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${GOOGLE}/chooser')</script>` });
  });
  // same-origin opener policy: the strictest separation a sign-in page can ask the browser for.
  const html = (body: string) => ({ contentType: 'text/html', headers: { 'cross-origin-opener-policy': 'same-origin' }, body });
  await page.route(`${GOOGLE}/chooser`, (route) => route.fulfill(html(`<a href="${GOOGLE}/confirm">Account</a>`)));
  await page.route(`${GOOGLE}/confirm`, (route) => {
    const back = new URL(seen.returnTo);
    return route.fulfill(html(`<a href="${back.href}${back.search ? '&' : '?'}${answer}">Continue</a>`));
  });
  await page.route('**/auth/v1/token?grant_type=pkce', async (route) => {
    seen.exchanges += 1;
    seen.sent = route.request().postDataJSON();
    const url = route.request().url().replace('grant_type=pkce', 'grant_type=password');
    const { apikey } = route.request().headers();
    const res = await fetch(url, {
      method: 'POST',
      headers: { apikey: apikey!, 'content-type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: TEST_PASSWORD }),
    });
    return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(asGoogle(await res.json())) });
  });
  return seen;
}

async function toChooser(page: Page, login = '/login?redirect=%2Fsettings') {
  await page.goto('/about');
  await page.goto(login);
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.waitForURL(`${GOOGLE}/chooser`);
}

async function throughGoogle(page: Page) {
  await page.getByText('Account').click();
  await page.waitForURL(`${GOOGLE}/confirm`);
  await page.getByText('Continue').click();
}

test('Back after a finished sign-in goes to the page before it, never to Google', async ({ page }) => {
  const seen = await fakeGoogle(page);
  await toChooser(page);
  await throughGoogle(page);
  await page.waitForURL((u) => u.pathname === '/settings', { timeout: 30_000 });
  expect(seen.exchanges).toBe(1);
  // The stand-in cannot redeem the code, so check that what the app sends is Google's code and a verifier it kept.
  expect(seen.sent.auth_code).toBe('one-time');
  expect(seen.sent.code_verifier?.length ?? 0).toBeGreaterThan(40);
  expect(await page.evaluate(() => Object.keys(localStorage).some((k) => k.includes('auth-token')))).toBe(true);
  await page.goBack();
  await expect(page).toHaveURL(/\/about$/);
});

test('an RSVP started before the Google sign-in is completed after it', async ({ page }) => {
  const event = await createTestEvent(host.user.id, new Date(Date.now() + 86_400_000));
  try {
    await fakeGoogle(page);
    await toChooser(page, `/login?action=rsvp&redirect=${encodeURIComponent(`/events/${event.slug}`)}`);
    await throughGoogle(page);
    await page.waitForURL((u) => u.pathname.startsWith(`/events/${event.slug}`), { timeout: 30_000 });
    await expect.poll(async () => {
      const { data, error } = await supabaseAdmin.from('event_rsvps').select('profile_id').eq('event_id', event.id).eq('profile_id', user.user.id);
      expect(error).toBeNull();
      return data?.length ?? 0;
    }).toBe(1);
  } finally {
    await deleteTestEvent(event.id);
  }
});

test('control: without the departure note, Back does show Google', async ({ page }) => {
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) { if (key !== 'cp_google_departure') set.call(this, key, value); };
  });
  await fakeGoogle(page);
  await toChooser(page);
  await throughGoogle(page);
  await page.waitForURL((u) => u.pathname === '/settings', { timeout: 30_000 });
  await page.goBack();
  expect(page.url()).toContain(GOOGLE);
});

test('someone who backs out of Google is on the login page, and one more Back leaves it', async ({ page }) => {
  await fakeGoogle(page);
  await toChooser(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/login\?redirect/);
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => (history.state as { cpGooglePad?: boolean } | null)?.cpGooglePad ?? false)).toBe(false);
  await page.goBack();
  await expect(page).toHaveURL(/\/about$/);
});

test('a sign-in refused at Google still reaches the callback with its error', async ({ page }) => {
  const seen = await fakeGoogle(page, 'error=access_denied&error_description=Refused');
  await toChooser(page);
  await page.getByText('Account').click();
  await page.waitForURL(`${GOOGLE}/confirm`);
  await page.getByText('Continue').click();
  await page.waitForURL((u) => u.origin !== GOOGLE);
  await expect(page).toHaveURL(/\/auth\/callback\?.*error=access_denied/);
  await expect(page.getByRole('heading', { name: "Sign-in didn't finish" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', /redirect=%2Fsettings/);
  expect(seen.exchanges).toBe(0);
  await page.goBack();
  expect(page.url()).not.toContain(GOOGLE);
});

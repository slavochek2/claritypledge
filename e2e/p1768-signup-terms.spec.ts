/**
 * P1768: in a real browser against TEST, a new account is asked for the terms once, and the version
 * and its record are saved only then. Google itself cannot be driven from a test, so the Google
 * account is one whose metadata looks like Google's, signing in through the same callback page.
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { deleteTestUsers, generateTestEmail } from './helpers/test-user';
import { CURRENT_TERMS_VERSION } from '../src/lib/constants';

test.use({ video: 'off', storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'default' });

const SHOTS = process.env.P1768_SHOTS || 'test-results/p1768';
const made: string[] = [];

async function newAccount(meta: Record<string, unknown>) {
  const email = generateTestEmail();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, email_confirm: false, user_metadata: { name: 'Terms Tester', ...meta } });
  expect(error).toBeNull();
  made.push(data.user!.id);
  return { id: data.user!.id, email };
}

async function signIn(page: Page, baseURL: string, email: string, params: Record<string, string>) {
  const cb = `${baseURL}/auth/callback?${new URLSearchParams(params)}`;
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: cb } });
  expect(error).toBeNull();
  await page.goto(`/auth/verify?token_hash=${data!.properties!.hashed_token}&type=magiclink&redirect_to=${encodeURIComponent(cb)}`);
  await page.waitForURL((u) => !u.pathname.startsWith('/auth/'), { timeout: 30_000 });
}

async function saved(id: string) {
  const { data: p, error } = await supabaseAdmin.from('profiles').select('accepted_terms_version, has_pledged').eq('id', id).single();
  expect(error).toBeNull();
  const { data: rows } = await supabaseAdmin.from('terms_acceptances').select('terms_version, acceptance_mode').eq('user_id', id);
  return { version: p!.accepted_terms_version, pledged: p!.has_pledged, rows };
}

const popup = (page: Page) => page.getByRole('button', { name: 'Agree and continue' });
// The button reads 'Saving...' while it saves, so wait for the whole popup to close.
const dialog = (page: Page) => page.getByRole('dialog').filter({ hasText: 'To continue, you need to agree to them' });
const oneRecord = [{ terms_version: CURRENT_TERMS_VERSION, acceptance_mode: 'explicit' }];

const oneNotice = [{ terms_version: CURRENT_TERMS_VERSION, acceptance_mode: 'notice' }];

test.afterAll(async () => {
  if (made.length === 0) return;
  await supabaseAdmin.from('terms_acceptances').delete().in('user_id', made);
  expect(await deleteTestUsers(made)).toMatchObject({ failed: 0 });
});

const google = { full_name: 'Terms Tester', picture: 'https://example.com/p.png', iss: 'https://accounts.google.com' };

for (const [name, params] of [
  ['signup', { source: 'signup' }],
  ['login', { source: 'login' }],
  ['live', { source: 'login', redirect: '/live' }],
] as Array<[string, Record<string, string>]>) {
  test(`Google-like account from ${name}: asked once, then saved once`, async ({ page, baseURL }) => {
    const u = await newAccount(google);
    await signIn(page, baseURL!, u.email, params);
    await expect(popup(page)).toBeVisible({ timeout: 20_000 });
    expect(await saved(u.id)).toMatchObject({ version: null, rows: [] });
    if (name === 'signup') {
      fs.mkdirSync(SHOTS, { recursive: true });
      for (const [w, h] of [[1280, 900], [375, 812], [320, 700]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(400);
        expect(await page.evaluate(() => window.innerWidth)).toBe(w);
        await page.screenshot({ path: path.join(SHOTS, `popup-${w}.png`) });
      }
    }
    await popup(page).click();
    await expect(dialog(page)).toBeHidden({ timeout: 20_000 });
    expect(await saved(u.id)).toMatchObject({ version: CURRENT_TERMS_VERSION, rows: oneRecord });
    await page.reload();
    await page.waitForTimeout(3000);
    await expect(dialog(page)).toBeHidden({ timeout: 20_000 });
  });
}

test('declining saves nothing and signs out', async ({ page, baseURL }) => {
  const u = await newAccount(google);
  await signIn(page, baseURL!, u.email, { source: 'signup' });
  await page.getByRole('button', { name: 'Decline and log out' }).click({ timeout: 20_000 });
  await expect(dialog(page)).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => /auth-token$/.test(k)).length)).toBe(0); // signed out
  expect(await saved(u.id)).toMatchObject({ version: null, rows: [] });
});

/** The real form. The email request is stopped, so no mail is sent; the link is made below instead. */
async function tickAndSubmit(page: Page, email: string) {
  let sent: { data?: Record<string, unknown> } | null = null;
  await page.route('**/auth/v1/otp**', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/signup');
  await page.locator('#signup-name').fill('Terms Tester');
  await page.locator('#signup-email').fill(email);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByTestId('signup-terms-line')).toHaveText('By creating an account, you agree to our Terms. Read our Privacy Policy.');
  await page.locator('button[type=submit]').click();
  await expect(page.getByText('Check Your Email')).toBeVisible();
  expect(sent).not.toBeNull();
  expect(JSON.stringify(sent)).not.toContain(CURRENT_TERMS_VERSION);
}

test('email sign-up, same browser: the tick is saved once, no popup', async ({ page, baseURL }) => {
  const u = await newAccount({});
  await tickAndSubmit(page, u.email);
  await signIn(page, baseURL!, u.email, { source: 'signup' });
  await expect.poll(() => saved(u.id), { timeout: 20_000 }).toMatchObject({ version: CURRENT_TERMS_VERSION, rows: oneNotice });
  await page.reload();
  await page.waitForTimeout(4000);
  await expect(dialog(page)).toBeHidden();
  expect((await saved(u.id)).rows).toEqual(oneNotice);
});

test('email sign-up, opened in another browser: the popup asks', async ({ page, baseURL, browser }) => {
  const u = await newAccount({ signup_terms_version: CURRENT_TERMS_VERSION }); // metadata is not an answer
  await tickAndSubmit(page, u.email);
  const other = await (await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })).newPage();
  await signIn(other, baseURL!, u.email, { source: 'signup' });
  await expect(popup(other)).toBeVisible({ timeout: 20_000 });
  expect(await saved(u.id)).toMatchObject({ version: null, rows: [] });
  await other.context().close();
});

test("another person's tick in the same browser does not count", async ({ page, baseURL }) => {
  const u = await newAccount({});
  await tickAndSubmit(page, generateTestEmail());
  await signIn(page, baseURL!, u.email, { source: 'signup' });
  await expect(popup(page)).toBeVisible({ timeout: 20_000 });
  expect(await saved(u.id)).toMatchObject({ version: null, rows: [] });
});

test('the pledge is taken as before, and the popup asks for the terms', async ({ page, baseURL }) => {
  const u = await newAccount({});
  await signIn(page, baseURL!, u.email, { source: 'pledge' });
  await expect(popup(page)).toBeVisible({ timeout: 20_000 });
  expect(await saved(u.id)).toMatchObject({ version: null, pledged: true, rows: [] });
});

test('a returning person keeps the version they accepted', async ({ page, baseURL }) => {
  const u = await newAccount({});
  await signIn(page, baseURL!, u.email, { source: 'signup' });
  await supabaseAdmin.from('profiles').update({ accepted_terms_version: 'v1.6' }).eq('id', u.id);
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await signIn(page, baseURL!, u.email, { source: 'login' });
  expect((await saved(u.id)).version).toBe('v1.6');
});

test('a tick on a shared computer does not count for a person who did not come through an email', async ({ page }) => {
  const u = await newAccount({});
  await tickAndSubmit(page, u.email);
  const password = `pw-${Math.random().toString(36).slice(2)}A1!`;
  expect((await supabaseAdmin.auth.admin.updateUserById(u.id, { password, email_confirm: true })).error).toBeNull();
  const { error: pErr } = await supabaseAdmin.from('profiles').insert({ id: u.id, email: u.email, name: 'Terms Tester', slug: `p1768-${Date.now()}`, avatar_color: '#0044CC', is_verified: true, has_pledged: false, accepted_terms_version: null, pledge_version: 2 });
  expect(pErr).toBeNull();
  // Not an emailed link: the token says "password", as it says "oauth" for Google.
  const res = await page.request.post(`${process.env.VITE_SUPABASE_URL}/auth/v1/token?grant_type=password`, { headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY! }, data: { email: u.email, password } });
  expect(res.ok()).toBe(true);
  const key = `sb-${new URL(process.env.VITE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(await res.json())] as const);
  await page.goto('/events');
  await expect(popup(page)).toBeVisible({ timeout: 20_000 });
  expect(await saved(u.id)).toMatchObject({ version: null, rows: [] });
});

/** Google cannot be driven: the press is real, the redirect is stopped, and the account signs in as "oauth". */
test('P1781: the Google button pressed, new account: one notice record, no popup', async ({ page }) => {
  await page.route('**/auth/v1/authorize**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'Google' }));
  await page.goto('/signup');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.waitForURL('**/auth/v1/authorize**');
  await page.goto('/privacy-policy');
  expect(await page.evaluate(() => localStorage.getItem('cp-signup-terms-tick'))).not.toBeNull();
  const u = await newAccount(google);
  const password = `pw-${Math.random().toString(36).slice(2)}A1!`;
  expect((await supabaseAdmin.auth.admin.updateUserById(u.id, { password, email_confirm: true })).error).toBeNull();
  const { error: pErr } = await supabaseAdmin.from('profiles').insert({ id: u.id, email: u.email, name: 'Terms Tester', slug: `p1781-${Date.now()}`, avatar_color: '#0044CC', is_verified: true, has_pledged: false, accepted_terms_version: null, pledge_version: 2 });
  expect(pErr).toBeNull();
  const res = await page.request.post(`${process.env.VITE_SUPABASE_URL}/auth/v1/token?grant_type=password`, { headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY! }, data: { email: u.email, password } });
  const key = `sb-${new URL(process.env.VITE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
  // The app decodes `amr` from the stored token; the server only accepts the signed one. So the signed
  // token is kept for requests and only the app's decoding sees "oauth".
  await page.addInitScript(() => {
    const real = window.atob.bind(window);
    window.atob = (v: string) => real(v).replace('"method":"password"', '"method":"oauth"');
  });
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(await res.json())] as const);
  await page.goto('/events');
  await expect.poll(() => saved(u.id), { timeout: 20_000 }).toMatchObject({ version: CURRENT_TERMS_VERSION, pledged: false, rows: oneNotice });
  await page.reload();
  await page.waitForTimeout(4000);
  await expect(dialog(page)).toBeHidden();
});

test('P1781: the line stands on every screen with a Google button', async ({ page }) => {
  test.setTimeout(120_000);
  fs.mkdirSync(SHOTS, { recursive: true });
  // The owner of a contact code is made up here; the screen is the real one.
  await page.route('**/rpc/lookup_contact_code', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ name: 'Test Owner', avatar_url: null, avatar_color: '#0044CC' }]) }));
  for (const [name, route] of [['signup', '/signup'], ['login', '/login'], ['live', '/live/ABC234'], ['connect', `/connect/${'a'.repeat(32)}`]]) {
    for (const w of [1280, 375, 320]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(route);
      const button = page.getByRole('button', { name: 'Continue with Google' });
      await expect(button).toBeVisible({ timeout: 15_000 });
      const line = page.getByTestId('signup-terms-line');
      await expect(line).toBeVisible();
      expect((await line.boundingBox())!.y, `${name} ${w}`).toBeLessThan((await button.boundingBox())!.y);
      expect(await page.evaluate(() => window.innerWidth)).toBe(w);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: path.join(SHOTS, `line-${name}-${w}.png`) });
    }
  }
});

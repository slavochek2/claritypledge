/**
 * @file email-link.ts
 * @description P1086: sign-in by email link, the way a person does it.
 *
 * The app's email templates link to `/auth/verify?token_hash=…&type=email&redirect_to=…` (P1325).
 * The `action_link` that `admin.generateLink` returns is NOT that link: it answers with
 * `#access_token=…`, which this app's PKCE client refuses, so a test that opens it waits forever.
 */
import { expect, type Browser, type Page } from '@playwright/test';
import { supabaseAdmin } from './supabase-admin';

/** The address the email templates produce for this token and callback. */
export function appEmailLink(tokenHash: string, callbackUrl: string): string {
  return `${new URL(callbackUrl).origin}/auth/verify?token_hash=${tokenHash}&type=email&redirect_to=${encodeURIComponent(callbackUrl)}`;
}

/** Mint a link for an existing auth user. It replaces any link already mailed to them. */
export async function generateMagicLinkUrl(email: string, callbackUrl: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({
    type: 'magiclink',
    email,
    options: { redirectTo: callbackUrl },
  });
  if (error) throw error;
  if (!data.properties?.hashed_token) throw new Error('[TEST HELPER] No hashed_token in generateLink response');
  return appEmailLink(data.properties.hashed_token, callbackUrl);
}

/**
 * Run `submit` (the click that sends the email) and return the callback URL the app asked the auth
 * server to put in that email. The request is real and must be accepted.
 */
export async function submitAndReadCallback(page: Page, submit: () => Promise<void>): Promise<string> {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/auth/v1/otp'), { timeout: 20_000 }),
    submit(),
  ]);
  expect(response.status(), 'the auth server accepted the email request').toBe(200);
  const callback = new URL(response.url()).searchParams.get('redirect_to');
  expect(callback, 'the app named a callback').toBeTruthy();
  return callback!;
}

/** Fill the real sign-up form and send the email. */
export async function requestSignupEmail(page: Page, name: string, email: string): Promise<string> {
  await page.goto('/signup');
  await page.locator('input#signup-name').fill(name);
  await page.locator('input#signup-email').fill(email);
  const callback = await submitAndReadCallback(page, () => page.getByRole('button', { name: 'Create Account', exact: true }).click());
  await expect(page.getByRole('heading', { name: /check your email/i })).toBeVisible();
  return callback;
}

/** Fill the real pledge form and send the email. */
export async function requestPledgeEmail(page: Page, name: string, email: string): Promise<string> {
  await page.goto('/sign-pledge');
  await page.locator('input#name').fill(name);
  await page.locator('input#email').fill(email);
  await page.locator('textarea#reason').fill('Testing sign-in by email link');
  return submitAndReadCallback(page, () => page.getByRole('button', { name: /sign the pledge/i }).click());
}

/** Fill the real log-in form and send the email. */
export async function requestLoginEmail(page: Page, email: string): Promise<string> {
  await page.goto('/login');
  await page.getByRole('textbox', { name: /email/i }).fill(email);
  const callback = await submitAndReadCallback(page, () => page.getByRole('button', { name: /magic link/i }).click());
  await expect(page.getByRole('heading', { name: /check your email/i })).toBeVisible();
  return callback;
}

/** A browser that has never seen this person: a link is often opened on another device (P1325). */
export async function inFreshBrowser(browser: Browser, baseURL: string, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

/** The id of the person this browser is signed in as, or null. Read from the client's stored session. */
export function signedInUserId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
    return key ? (JSON.parse(localStorage.getItem(key)!)?.user?.id ?? null) : null;
  });
}

/** Open an email link and wait until the app has taken the person out of the sign-in pages. */
export async function openEmailLink(page: Page, link: string): Promise<void> {
  await page.goto(link);
  await page.waitForURL((u) => !/^\/(auth|login|signup)(\/|$)/.test(u.pathname), { timeout: 30_000 });
}

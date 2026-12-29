/**
 * @file p1955-meeting-link-registers.spec.ts
 * @description P1955 on TEST: the first screen of a meeting link asks people to register first (Google, then email, then guest),
 * and both a new and an existing email address come back to the same meeting, where they still have to ask the host. The steps are one
 * screen: the title and the tile stay, the email is asked on the page, and the way back from a sign-in is dark.
 * No call is started, so it spends no call-engine minutes.
 */
import { mkdirSync } from 'node:fs';
import { fakeGoogle, GOOGLE, throughGoogle } from './helpers/google-session';
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, generateTestEmail, type TestUser } from './helpers/test-user';
import { appEmailLink, inFreshBrowser, openEmailLink, signedInUserId, submitAndReadCallback } from './helpers/email-link';
import { recordCreatedUser } from './helpers/run-ledger';
import { ok, signIn, purgeChatFor } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

let host: TestUser;
let member: TestUser;
let conv = '';
let code = '';
const CHOICES = ['Continue with Google', 'Continue with email', 'Join as guest'];

test.beforeAll(async () => {
  host = await createTestUser({ name: 'Hana Host' });
  member = await createTestUser({ name: 'Mia Member' });
  const { client } = await signIn(host);
  const r = await ok<{ conversation_id: string; code: string }>(client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
});

test.afterAll(async () => {
  const ids = [host?.user.id, member?.user.id].filter(Boolean);
  await purgeChatFor(ids, conv ? [conv] : []);
  await deleteTestUsers(ids);
});

/** Right after a step changed a press does nothing: it is the second half of a double click or tap. */
const settle = (page: Page) => page.waitForTimeout(500);

async function openDoor(page: Page): Promise<void> {
  await page.goto(`/m/${code}`);
  await expect(page.getByRole('heading', { name: 'Hana Host invited you to a meeting' })).toBeVisible({ timeout: 30_000 });
}

/** Presses "Continue with email", sends the form, and returns the emailed link's callback. */
async function askForEmail(page: Page, name: string, email: string): Promise<string> {
  await openDoor(page);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByLabel('Enter your name').fill(name);
  await page.getByLabel('Enter your email').fill(email);
  const callback = await submitAndReadCallback(page, () => page.getByRole('button', { name: 'Email me a link' }).click());
  await expect(page.getByTestId('door-email-sent')).toContainText(email);
  expect(new URL(page.url()).pathname, 'the email is asked on the meeting\'s own page').toBe(`/m/${code}`);
  return callback;
}

/** Signed in and on this meeting's page: they ask as anyone does, wait for the host, and hold no seat. */
async function asksAndWaits(page: Page, userId: string, name: string): Promise<void> {
  expect(new URL(page.url()).pathname).toBe(`/m/${code}`);
  // P1857 D84: a browser that was never asked for the microphone gets that question in the place of "Ask to join".
  const without = page.getByRole('button', { name: 'Continue without' });
  await expect(without).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Join as guest' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('joining-as')).toHaveText(`Joining as ${name}`);
  expect(await signedInUserId(page)).toBe(userId);
  const asking = await measure(page, 'asking', 'Continue without');
  await without.click(); // the one press after signing in: the answer asks to join
  await expect(page.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('joining-as')).toHaveText(`Joining as ${name}`);
  expect(await measure(page, 'waiting', 'Cancel'), 'waiting stands where asking did').toEqual(asking);
  const { data, error } = await supabaseAdmin.from('chat_circle_members').select('profile_id').eq('conversation_id', conv).eq('profile_id', userId);
  expect(error).toBeNull();
  expect(data, 'signing in seats nobody').toEqual([]);
}

/** The title's and the tile's boxes: they stand still on every step. */
const place = async (page: Page) => JSON.stringify([await page.getByRole('heading').first().boundingBox(), await page.getByTestId('guest-tile').boundingBox()]);

/** Measures one step at a desktop and three phones: `last` is on the first screen with nothing scrolled. Returns where the title and tile stand. */
async function measure(page: Page, step: string, last: string): Promise<string[]> {
  const places: string[] = [];
  for (const [width, height] of [[1280, 800], [360, 643], [375, 553], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
    expect(await page.evaluate(() => window.scrollY), `${step} at ${width}: not scrolled`).toBe(0);
    const box = await page.getByRole('button', { name: last }).boundingBox();
    expect(box!.y + box!.height, `${step} at ${width}x${height}: "${last}" on the first screen`).toBeLessThanOrEqual(height);
    places.push(await place(page));
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  return places;
}

/** Reports every frame on the way that is light: at both sides, and in the middle unless `middle` is false. A page that has stopped with
 *  nothing on it counts as light when it has no ground of its own. Install before the first page of the way. */
async function watchForLight(page: Page, middle = true): Promise<string[]> {
  const light: string[] = [];
  await page.exposeFunction('reportLight', (what: string) => { light.push(what); });
  await page.addInitScript((points: number[]) => {
    if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return; // Google's own pages are not ours
    const report = (what: string) => (window as unknown as { reportLight: (s: string) => void }).reportLight(`${location.pathname} ${what}`);
    const look = () => {
      for (const part of points) {
        let el: Element | null = document.elementFromPoint(window.innerWidth * part, window.innerHeight / 2) ?? document.documentElement;
        while (el && getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)') el = el.parentElement;
        const [r = 0, g = 0, b = 0] = el ? (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) ?? []).map(Number) : [];
        if (el && r + g + b > 300) report(getComputedStyle(el).backgroundColor);
        if (!el && document.readyState !== 'loading') report('no ground');
      }
      if (!document.querySelector('[data-testid="joining-as"]')) requestAnimationFrame(look);
    };
    look(); // at once too: a page that steps back in history may never draw a second frame
    requestAnimationFrame(look);
  }, middle ? [0.03, 0.5, 0.97] : [0.03, 0.97]);
  return light;
}

test('smoke: Google, email, guest in that order, fitting every width, and guest leads to the name and back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openDoor(page);
  await expect(page.getByRole('button', { name: /^(Continue|Join as) / })).toHaveText(CHOICES);
  await expect(page.getByTestId('signup-terms-line')).toHaveText('By continuing, you agree to our Terms. Read our Privacy Policy.');
  const dir = process.env.P1955_SHOTS_DIR ?? test.info().outputPath('shots');
  mkdirSync(dir, { recursive: true });
  for (const [width, height] of [[1280, 800], [768, 1024], [375, 643], [360, 643], [375, 553], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `fits at ${width}`).toBe(true);
    const terms = await page.getByTestId('signup-terms-line').boundingBox();
    const google = await page.getByRole('button', { name: 'Continue with Google' }).boundingBox();
    expect(terms!.y, `terms above Google at ${width}`).toBeLessThan(google!.y);
    for (const name of CHOICES) {
      const box = await page.getByRole('button', { name }).boundingBox();
      expect(box!.height, `${name} at ${width}: touch height`).toBeGreaterThanOrEqual(44);
      expect(box!.y + box!.height, `${name} at ${width}x${height}: on the first screen`).toBeLessThanOrEqual(height);
    }
    expect(await page.evaluate(() => window.scrollY), `nothing scrolled at ${width}`).toBe(0);
    const lines = await page.getByRole('heading').evaluate((h) => Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight)));
    expect(lines, `title lines at ${width}`).toBe(width < 640 ? 2 : 1);
    await page.screenshot({ path: `${dir}/door-${width}x${height}.png` });
  }
  // One screen that stays put: the title and the tile are where they were, and everything still fits.
  const steps = [['Join as guest', 'guest', 'Other ways to join'], ['Continue with email', 'email', 'Other ways to join']] as const;
  for (const [width, height] of [[1280, 800], [360, 643], [375, 553], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
    const before = await place(page);
    for (const [choice, name, last] of steps) {
      await page.getByRole('button', { name: choice }).click();
      await expect(page.getByLabel('Enter your name')).toBeVisible();
      expect(await place(page), `${name} at ${width}: nothing above the step moved`).toBe(before);
      const box = await page.getByRole('button', { name: last }).boundingBox();
      expect(box!.y + box!.height, `${name} at ${width}x${height}: "${last}" on the first screen`).toBeLessThanOrEqual(height);
      await page.screenshot({ path: `${dir}/${name}-${width}x${height}.png` });
      await settle(page);
      if (name === 'guest') await page.getByRole('button', { name: last }).click();
      else await page.goBack(); // the browser's own Back is the same step
      await expect(page.getByRole('button', { name: /^(Continue|Join as) / })).toHaveText(CHOICES);
      expect(new URL(page.url()).pathname).toBe(`/m/${code}`);
      await settle(page);
    }
  }
  // "Other ways to join" stands where "Join as guest" was: a double click must not come straight back.
  const guest = await page.getByRole('button', { name: 'Join as guest' }).boundingBox();
  await page.mouse.dblclick(guest!.x + guest!.width / 2, guest!.y + guest!.height / 2, { delay: 40 });
  await expect(page.getByLabel('Enter your name')).toBeVisible();
  await settle(page);
  await expect(page.getByLabel('Enter your name')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a double tap on a phone goes one step, not there and back', async ({ browser, baseURL }) => {
  const phone = await browser.newContext({ baseURL: baseURL!, storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 643 }, hasTouch: true, isMobile: true });
  try {
    const page = await phone.newPage();
    await openDoor(page);
    const box = (await page.getByRole('button', { name: 'Join as guest' }).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.touchscreen.tap(x, y);
    await expect(page.getByLabel('Enter your name')).toBeVisible();
    await page.touchscreen.tap(x, y);
    await settle(page);
    await expect(page.getByLabel('Enter your name')).toBeVisible();
    // A phone keeps the hover on the spot last tapped, where "Other ways to join" now stands: it must not light up as a white button.
    const other = page.getByRole('button', { name: 'Other ways to join' });
    expect(await other.evaluate((b) => b.matches(':hover')), 'the finger\'s hover is on it, or this proves nothing').toBe(true);
    await expect(other).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  } finally {
    await phone.close();
  }
});

test('back from Google: dark all the way, no pages of Google behind it, one press asks', async ({ page }) => {
  const light = await watchForLight(page);
  await fakeGoogle(page, member.email); // two stand-in pages; the account, the session and /auth/callback are real
  await openDoor(page);
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.waitForURL(`${GOOGLE}/chooser`);
  light.length = 0;
  await throughGoogle(page);
  await expect(page.getByRole('button', { name: 'Continue without' })).toBeVisible({ timeout: 30_000 });
  expect(light, 'no light screen between Google and the meeting').toEqual([]);
  await expect(page.getByTestId('joining-as')).toHaveText('Joining as Mia Member');
  await page.getByRole('button', { name: 'Continue without' }).click();
  await expect(page.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Cancel' }).click(); // leaves nobody waiting for the next test
  await expect(page.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 15_000 });
});

test('cancelling at Google leads back to this meeting in one press', async ({ page }) => {
  // Google's own page is not ours to press: this is the address it sends a person who cancels to.
  await page.goto(`/auth/callback?source=signup&redirect=${encodeURIComponent(`/m/${code}`)}&error=access_denied&error_description=cancelled`);
  await page.getByRole('link', { name: 'Sign in again' }).click({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /^(Continue|Join as) / })).toHaveText(CHOICES, { timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe(`/m/${code}`);
});

test('a late email opened while waiting as a guest asks first, and the guest keeps waiting', async ({ page, context }) => {
  const email = generateTestEmail();
  let userId: string | undefined;
  let guestId: string | null = null;
  try {
    const callback = await askForEmail(page, 'Lena Late', email);
    const { data: link, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: callback } });
    expect(error).toBeNull();
    userId = link.user!.id;
    recordCreatedUser(userId);
    await page.reload(); // as a phone does after a visit to the mail app
    await expect(page.getByTestId('door-email-sent')).toContainText(email, { timeout: 30_000 });
    await settle(page);
    await page.getByRole('button', { name: 'Other ways to join' }).click(); // the email has not come: they join as a guest instead
    await settle(page);
    await page.getByRole('button', { name: 'Join as guest' }).click();
    await expect(page.getByTestId('door-name-input')).toHaveValue('Lena Late'); // typed once
    await page.getByTestId('door-ask').click();
    await page.getByRole('button', { name: 'Continue without' }).click(); // P1857 D84: the press asks about the microphone first
    const waiting = page.getByText('Please wait until a meeting host brings you into the call');
    await expect(waiting).toBeVisible({ timeout: 20_000 });
    guestId = await signedInUserId(page);
    expect(guestId).toBeTruthy();
    const mail = await context.newPage(); // the same browser: every tab shares the login
    await mail.goto(appEmailLink(link.properties!.hashed_token, callback));
    await expect(mail.getByText("You're in a meeting as a guest")).toBeVisible({ timeout: 30_000 });
    await mail.waitForTimeout(1500); // the first-load logo fades out over the page
    await mail.setViewportSize({ width: 375, height: 643 });
    await mail.screenshot({ path: `${process.env.P1955_SHOTS_DIR ?? test.info().outputPath('.')}/late-email-375.png` });
    expect(await signedInUserId(mail)).toBe(guestId);
    await mail.close();
    await expect(waiting).toBeVisible();
    await expect(page.getByTestId('joining-as')).toHaveText('Joining as Lena Late (guest)');
    expect(await signedInUserId(page)).toBe(guestId);
    const url = process.env.VITE_SUPABASE_URL!;
    const spent = await fetch(`${url}/auth/v1/verify`, { method: 'POST', headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY!, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'email', token_hash: link.properties!.hashed_token }) });
    expect(spent.status, 'the asking did not spend the link: it still signs in').toBe(200);
  } finally {
    if (guestId) await supabaseAdmin.auth.admin.deleteUser(guestId); // a guest has no address, so the test-user purge refuses it (as in p1809)
    if (userId) await deleteTestUsers([userId]);
  }
});

test('Continue with Google starts the sign-in with this meeting as the way back', async ({ page }) => {
  await page.route('**/auth/v1/authorize**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'Google' }));
  await openDoor(page);
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.waitForURL('**/auth/v1/authorize**');
  const asked = new URL(page.url()).searchParams;
  expect(asked.get('provider')).toBe('google');
  expect(new URL(asked.get('redirect_to')!).searchParams.get('redirect')).toBe(`/m/${code}`);
});

for (const { where, elsewhere } of [{ where: 'the same browser', elsewhere: false }, { where: 'another browser', elsewhere: true }]) {
  test(`a new address, the email opened in ${where}: an account, and back at the same meeting`, async ({ page, browser, baseURL }) => {
    const email = generateTestEmail();
    let userId: string | undefined;
    try {
      const callback = await askForEmail(page, 'Nina Newcomer', email);
      const { data: link, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: callback } });
      expect(error).toBeNull();
      userId = link.user!.id;
      recordCreatedUser(userId);
      const sent = await measure(page, 'Check your email', 'Other ways to join');
      const arrive = async (p: Page) => {
        // Elsewhere the site's own terms prompt, a light card, stands in the middle once (P1768); the ground around it is dark.
        const light = await watchForLight(p, !elsewhere);
        await openEmailLink(p, appEmailLink(link.properties!.hashed_token, callback));
        // P1768: the press under the terms line is remembered by the browser it was made in, so elsewhere the site asks once.
        if (elsewhere) await p.getByRole('button', { name: 'Agree and continue' }).click({ timeout: 30_000 });
        await asksAndWaits(p, userId!, 'Nina Newcomer');
        expect(light, 'no light screen between the email and the meeting').toEqual([]);
        expect(await measure(p, 'waiting', 'Cancel'), 'the title and the tile stand where they did').toEqual(sent);
      };
      if (elsewhere) await inFreshBrowser(browser, baseURL!, arrive);
      else await arrive(page);
      const { data } = await supabaseAdmin.from('profiles').select('name').eq('id', userId);
      expect(data).toEqual([{ name: 'Nina Newcomer' }]);
    } finally {
      if (userId) await deleteTestUsers([userId]);
    }
  });
}

test('an address that has an account signs that account in, keeps its name, and is back at the same meeting', async ({ page, browser, baseURL }) => {
  const callback = await askForEmail(page, 'Another Name', member.email);
  const { data: link, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email: member.email, options: { redirectTo: callback } });
  expect(error).toBeNull();
  await inFreshBrowser(browser, baseURL!, async (other) => {
    await openEmailLink(other, appEmailLink(link.properties!.hashed_token, callback));
    await asksAndWaits(other, member.user.id, 'Mia Member');
  });
  const { data } = await supabaseAdmin.from('profiles').select('name').eq('id', member.user.id);
  expect(data).toEqual([{ name: 'Mia Member' }]);
});

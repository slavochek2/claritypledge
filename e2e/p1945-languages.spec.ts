/**
 * @file p1945-languages.spec.ts
 * @description P1945 on TEST with the real translations: a meeting link opens in the browser's language on the first frame, a guest changes
 * it at the top, a member's choice follows them to another device, Russian is drawn with Inter, and in a call one person's language changes
 * without a new connection. Languages are switched on for these browsers only (preview).
 *
 * The call is opt-in (a few call-engine participant-minutes): P1945_CALL=1 npx playwright test --project=chromium e2e/p1945-languages.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, generateTestEmail, setTestSession, type TestUser } from './helpers/test-user';
import { appEmailLink, openEmailLink, submitAndReadCallback } from './helpers/email-link';
import { recordCreatedUser } from './helpers/run-ledger';
import { CURRENT_PLEDGE_VERSION } from '../src/app/content/pledge-version';
import { CURRENT_TERMS_VERSION } from '../src/lib/constants';
import { ok, purgeChatFor, signIn } from './helpers/test-chat';
import { words } from './helpers/catalog-words';

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });
test.describe.configure({ mode: 'serial', timeout: 120_000 });

let host: TestUser;
let member: TestUser;
let conv = '';
let code = '';
test.beforeAll(async () => {
  host = await createTestUser({ name: 'Hana Host' });
  member = await createTestUser({ name: 'Mia Member' });
  const made = await ok<{ conversation_id: string; code: string }>((await signIn(host)).client.rpc('circle_create', {}), 'circle_create');
  conv = made.conversation_id;
  code = made.code;
});
test.afterAll(async () => {
  const ids = [host, member].filter(Boolean).map((u) => u.user.id);
  await admin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
  await admin.from('chat_calls').delete().eq('conversation_id', conv);
  await admin.from('chat_call_allow').delete().in('user_id', ids);
  await purgeChatFor(ids, conv ? [conv] : []);
  await deleteTestUsers(ids);
});

async function device(browser: Browser, locale: string, size = { width: 375, height: 700 }): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ locale, viewport: size });
  await context.addInitScript(() => localStorage.setItem('cp_languages_preview', '1'));
  return { context, page: await context.newPage() };
}
const language = (page: Page) => page.locator('html').getAttribute('lang');

test('a meeting link opens in Russian on the first frame, drawn with Inter; a guest changes it at the top', async ({ browser }) => {
  const { context, page } = await device(browser, 'ru-RU');
  await page.addInitScript(() => {
    const seen: string[] = []; (window as unknown as { seen: string[] }).seen = seen;
    const look = () => { const loader = document.getElementById('app-shell-loader'); const now = [document.getElementById('root')?.innerText, loader?.getAttribute('aria-label'), loader?.innerText].filter(Boolean).join(' ').trim(); if (now && seen.at(-1) !== now) seen.push(now); requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  await page.goto(`/m/${code}`);
  const guest = page.getByRole('button', { name: words('ru', 'Join as guest') });
  await expect(guest).toBeVisible({ timeout: 30_000 });
  expect(await language(page)).toBe('ru');
  const frames = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(frames.length, 'the frames were recorded').toBeGreaterThan(1);
  const english = ['Join as guest', 'Continue with Google', 'Continue with email', 'invited you', 'Loading', 'taking longer'].filter((w) => frames.some((f) => f.includes(w)));
  expect(english, `English was never on the screen: ${JSON.stringify(frames.map((f) => f.slice(0, 80)))}`).toEqual([]);

  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  // Again when the heading was drawn anew between the questions: its old node is gone then.
  await expect(async () => {
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'h1' });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    expect(fonts.map((f) => [f.familyName.replace(/ .*/, ''), f.isCustomFont])).toEqual([['Inter', true]]);
  }).toPass({ timeout: 10_000 });

  let reloads = 0;
  page.on('framenavigated', () => { reloads += 1; });
  await page.getByTestId('language-select').selectOption('de');
  await expect(page.getByRole('button', { name: words('de', 'Join as guest') })).toBeVisible();
  await expect(guest).toHaveCount(0);
  expect([await language(page), reloads]).toEqual(['de', 0]);
  await context.close();
});

test('the footer and Settings change the language, and a member has it on another device', async ({ browser }) => {
  const first = await device(browser, 'en-US', { width: 1280, height: 800 });
  await first.page.goto('/about');
  await first.page.getByTestId('language-select').first().selectOption('fr');
  await expect.poll(() => language(first.page)).toBe('fr');

  await setTestSession(first.page, member.email);
  await first.page.goto('/settings');
  await first.page.getByTestId('language-row').getByTestId('language-select').selectOption('ru');
  await expect(first.page.getByRole('heading', { name: words('ru', 'Settings') }).first()).toBeVisible();
  const saved = async () => (await admin.from('profiles').select('preferred_language').eq('id', member.user.id).single()).data?.preferred_language as string;
  await expect.poll(saved, { timeout: 15_000 }).toBe('ru');
  await first.context.close();

  const second = await device(browser, 'en-US', { width: 1280, height: 800 });
  await setTestSession(second.page, member.email);
  await second.page.goto('/settings');
  await expect(second.page.getByRole('heading', { name: words('ru', 'Settings') }).first()).toBeVisible({ timeout: 20_000 });
  expect(await saved(), 'the English browser did not overwrite the choice').toBe('ru');
  await second.context.close();
});

test('in a call, More changes one person\'s language and the call does not reconnect', async ({ browser }) => {
  test.skip(process.env.P1945_CALL !== '1', 'opt-in: spends call-engine minutes (P1945_CALL=1)');
  await ok(admin.from('chat_call_allow').upsert([{ user_id: host.user.id }, { user_id: member.user.id }]), 'allow');
  await ok(admin.from('chat_circle_members').upsert({ conversation_id: conv, profile_id: member.user.id, way: 'host' }), 'member');
  const people = [];
  for (const who of [host, member]) {
    const one = await device(browser, 'en-US');
    await one.context.addInitScript(() => localStorage.setItem('cp_language', JSON.stringify({ tag: 'en', chosen: true })));
    await setTestSession(one.page, who.email);
    people.push(one);
  }
  await admin.from('profiles').update({ preferred_language: 'en' }).in('id', [host.user.id, member.user.id]);
  const sockets: string[] = [];
  people[0].page.on('websocket', (s) => { if (/rtc/.test(s.url())) sockets.push(new URL(s.url()).pathname); });
  for (const p of people) {
    await p.page.goto(`/chats/c/${conv}`);
    await p.page.getByTestId('chat-call-control').click({ timeout: 45_000 });
    await expect(p.page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  }
  const before = sockets.length;
  expect(before, 'the call has a connection that is counted').toBeGreaterThan(0);
  await people[0].page.getByTestId('call-more').click();
  await people[0].page.getByTestId('language-row').getByTestId('language-select').selectOption('ru');
  await expect.poll(() => language(people[0].page)).toBe('ru');
  await people[0].page.waitForTimeout(4000); // long enough for a reconnect to show
  expect(sockets.length, 'no new connection').toBe(before);
  await expect(people[0].page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group');
  expect(await language(people[1].page), 'the other person keeps English').toBe('en');
  for (const p of people) await p.context.close();
});

test('the pledge sentence is one translated sentence, and the name in it can be typed without losing the field', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'de-DE' });
  await context.addInitScript(() => localStorage.setItem('cp_languages_preview', '1'));
  const page = await context.newPage();
  await page.goto('/sign-pledge');
  const field = page.locator('#name');
  await expect(field).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(field.locator('xpath=..')).toContainText(/^Ich, .*allen/);
  await field.pressSequentially('Ada Lovelace');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Ada Lovelace');
  await context.close();
});

/** Sends the form, opens the emailed link in the same browser, agrees to the terms, and gives the new person's id. */
async function signedBy(page: Page, email: string, agree: string, send: () => Promise<void>): Promise<string> {
  const callback = await submitAndReadCallback(page, send);
  const { data: link, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: callback } });
  expect(error).toBeNull();
  recordCreatedUser(link.user!.id);
  await openEmailLink(page, appEmailLink(link.properties!.hashed_token, callback));
  // The pledge form does not store the terms answer: the app asks once, after the first sign-in.
  await page.goto('/settings');
  await page.getByRole('dialog').getByRole('button', { name: agree }).click({ timeout: 30_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return link.user!.id;
}

test('signing in German records what an English signer gets, says it is a translation, and a change of language asks for no consent', async ({ browser }) => {
  const { context, page } = await device(browser, 'de-DE', { width: 1280, height: 900 });
  const email = generateTestEmail();
  const note = page.getByTestId('translated-note');
  const english = await device(browser, 'en-US', { width: 1280, height: 900 });
  let [id, control] = ['', ''];
  try {
    for (const path of ['/about', '/feed']) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 30_000 });
      expect(await language(page), path).toBe('de');
      await expect(note, `${path} is not signed`).toHaveCount(0);
    }
    await page.goto('/sign-pledge');
    const sign = page.getByRole('button', { name: words('de', 'Sign the Pledge') });
    await expect(sign).toBeVisible({ timeout: 30_000 });
    await expect(note).toHaveCount(1);
    await expect(note).toBeVisible();
    const [button, line] = [(await sign.boundingBox())!, (await note.boundingBox())!];
    expect(line.y - (button.y + button.height), 'just below the button').toBeLessThan(40);
    expect(line.y).toBeGreaterThanOrEqual(button.y + button.height);
    await page.locator('input#name').fill('Dora Deutsch');
    await page.locator('input#email').fill(email);
    await page.locator('textarea#reason').fill('Weil Zuhören Arbeit ist');
    await note.getByRole('button').click();
    await expect(page.getByRole('button', { name: 'Sign the Pledge' })).toBeVisible(); // the English text, nothing typed is lost
    await expect(page.locator('input#name')).toHaveValue('Dora Deutsch');
    await note.getByRole('button').click();
    await expect(sign).toBeVisible();

    id = await signedBy(page, email, words('de', 'Agree and continue'), () => sign.click());
    const other = generateTestEmail();
    await english.page.goto('/sign-pledge');
    await english.page.locator('input#name').fill('Erin English');
    await english.page.locator('input#email').fill(other);
    await english.page.locator('textarea#reason').fill('Because listening is work');
    control = await signedBy(english.page, other, 'Agree and continue', () => english.page.getByRole('button', { name: 'Sign the Pledge' }).click());
    const record = async (who: string) => (await admin.from('profiles').select('has_pledged, pledge_version, accepted_terms_version').eq('id', who).maybeSingle()).data;
    await expect.poll(() => record(control), { timeout: 30_000 }).toEqual({ has_pledged: true, pledge_version: CURRENT_PLEDGE_VERSION, accepted_terms_version: CURRENT_TERMS_VERSION });
    await expect.poll(() => record(id), { timeout: 30_000 }).toEqual(await record(control));
    expect((await admin.from('profiles').select('preferred_language').eq('id', id).single()).data?.preferred_language).toBe('de');
    const before = await record(id);
    await page.goto('/settings');
    for (const tag of ['fr', 'th', 'en']) {
      await page.getByTestId('language-row').getByTestId('language-select').selectOption(tag);
      await expect.poll(() => language(page)).toBe(tag);
      await expect.poll(async () => (await admin.from('profiles').select('preferred_language').eq('id', id).single()).data?.preferred_language, { timeout: 15_000 }).toBe(tag);
      const looked = page.waitForResponse((r) => /\/profiles\?.*accepted_terms_version/.test(r.url()), { timeout: 30_000 });
      await page.reload();
      await looked; // the prompt is decided on this answer
      await expect(page.getByTestId('language-row')).toBeVisible({ timeout: 30_000 });
      expect(await language(page), 'still there after a reload').toBe(tag);
      await page.waitForTimeout(2000); // and drawn a moment later
      await expect(page.getByRole('dialog'), `no consent prompt in ${tag}`).toHaveCount(0);
    }
    expect(await record(id)).toEqual(before);
  } finally {
    await Promise.all([context.close(), english.context.close()]);
    await deleteTestUsers([id, control].filter(Boolean));
  }
});

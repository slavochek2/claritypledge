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
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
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

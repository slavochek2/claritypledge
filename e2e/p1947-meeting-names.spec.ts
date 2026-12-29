/**
 * @file p1947-meeting-names.spec.ts
 * @description P1947 in a real browser: the optional Name in New meeting (never focused on opening, used by the choices),
 * the default name in the Chats list, header and leave dialog for host and member without a reload, clearing a typed name,
 * and a long name cut off with "…" at every width. Screenshots for visual QA go to test-results/p1947/.
 * The naming rules themselves are proved on the database in e2e/integration/p1947-meeting-names.spec.ts.
 *
 * The call screen needs a real call (a few call-engine participant-minutes), so that test is opt-in:
 *   P1947_LIVE=1 npx playwright test --project=chromium e2e/p1947-meeting-names.spec.ts
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { supabaseAdmin } from './helpers/supabase-admin';
import { ok, purgeChatFor, signIn, type SignedIn } from './helpers/test-chat';

test.use({
  trace: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

const WIDTHS = [[320, 640], [375, 740], [768, 1024], [1280, 800]] as const;
const LONG = 'Quarterly planning with everybody from the product team 2027'; // 60 characters: the most the field takes
let slava: TestUser;
let anna: TestUser;
let ben: TestUser;
let host: SignedIn;
let guest: SignedIn;
let browserRef: Browser;
const contexts: BrowserContext[] = [];

const list = (p: Page) => p.getByTestId('chat-list');
const row = (p: Page, id: string) => list(p).locator(`li[data-chat="${id}"]`);
const heading = (p: Page) => p.getByTestId('group-title').locator('span.truncate').first(); // the name; the member count (P1952) is the line below it
const dialog = (p: Page) => p.getByTestId('new-meeting-choice');
const nameField = (p: Page) => dialog(p).getByRole('textbox', { name: 'Meeting name (optional)' });

async function open(as: TestUser, path = '/chats'): Promise<Page> {
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, as.email);
  await page.goto(path);
  return page;
}

/** One picture per width, and nothing on the page is wider than the screen. */
async function shots(p: Page, name: string): Promise<void> {
  for (const [width, height] of WIDTHS) {
    await p.setViewportSize({ width, height });
    await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(width);
    await p.waitForTimeout(400); // the dialog's open animation
    await p.screenshot({ path: `test-results/p1947/${name}-${width}.png` });
    expect(await p.evaluate(() => document.documentElement.scrollWidth), `${name} fits at ${width}`).toBeLessThanOrEqual(width);
  }
  await p.setViewportSize({ width: 1280, height: 800 });
}

const circles = async () => {
  const { data, error } = await supabaseAdmin.from('chat_conversations').select('id, title').eq('kind', 'circle').in('created_by', [slava.user.id, anna.user.id]);
  if (error) throw new Error(error.message);
  return data as Array<{ id: string; title: string | null }>;
};

const create = (title: string | null = null) =>
  ok<{ conversation_id: string; code: string }>(host.client.rpc('circle_create', { p_title: title }), 'circle_create');

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  browserRef = browser;
  [slava, anna, ben] = await Promise.all(['Slava', 'Anna', 'Ben'].map((n) => createTestUser({ name: `${n} Tester` })));
  [host, guest] = await Promise.all([signIn(slava), signIn(anna)]);
});

test.afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [slava, anna, ben].filter(Boolean).map((u) => u.user.id);
  if (ids.length === 3) await purgeChatFor(ids, (await circles()).map((c) => c.id));
  await deleteTestUsers(ids);
});

test('smoke: New meeting opens with an empty, unfocused name and no console errors', async () => {
  const page = await open(slava);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await list(page).getByRole('button', { name: 'New meeting', exact: true }).click({ timeout: 45_000 });
  await expect(nameField(page)).toHaveValue('');
  await expect(dialog(page).getByRole('button', { name: 'Create a meeting for later' })).toBeFocused();
  await expect(nameField(page)).not.toBeFocused();
  await shots(page, 'new-meeting');
  await nameField(page).fill(LONG + ' and more');
  expect((await nameField(page).inputValue()).length).toBe(60);
  await shots(page, 'new-meeting-long');
  await page.keyboard.press('Escape');
  expect(await circles(), 'opening and typing creates nothing').toEqual([]);
  expect(errors).toEqual([]);
});

test('a typed name is used by "for later" and by the calendars', async () => {
  const page = await open(slava);
  for (const choice of ['Create a meeting for later', 'Schedule in calendar']) {
    await list(page).getByRole('button', { name: 'Meeting', exact: true }).click({ timeout: 45_000 });
    await expect(nameField(page), 'the last name is forgotten').toHaveValue('');
    await nameField(page).fill('  Product demo ');
    await page.keyboard.press('Enter'); // picks nothing
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: choice }).click();
    const info = page.getByTestId('meeting-joining-info');
    await expect(info).toBeVisible({ timeout: 30_000 });
    if (choice === 'Schedule in calendar') {
      for (const name of ['Google Calendar', 'Outlook.com', 'Microsoft 365']) {
        const p = new URL((await info.getByRole('link', { name }).getAttribute('href'))!).searchParams;
        expect(p.get('text') ?? p.get('subject')).toBe('Product demo');
      }
    }
    await page.keyboard.press('Escape');
    await expect(info).toHaveCount(0);
  }
  const made = await circles();
  expect(made.map((m) => m.title)).toEqual(['Product demo', 'Product demo']);
  for (const m of made) await expect(row(page, m.id)).toContainText('Product demo');
});

test('host alone, then Anna let in: list, header and leave dialog say the same to both, without a reload', async () => {
  const m = await create();
  const page = await open(slava, `/chats/c/${m.conversation_id}`);
  await expect(heading(page)).toHaveText("Slava's meeting", { timeout: 45_000 });
  await expect(row(page, m.conversation_id)).toContainText("Slava's meeting");
  await shots(page, 'host-alone');

  await ok(guest.client.rpc('circle_ask', { p_code: m.code }), 'ask');
  const bar = page.getByTestId('meeting-waiting-bar');
  await bar.getByRole('button', { name: /waiting/ }).click({ timeout: 60_000 });
  await bar.getByRole('button', { name: 'Let in', exact: true }).click();
  await expect(heading(page)).toHaveText('Anna & Slava', { timeout: 20_000 });
  await expect(row(page, m.conversation_id)).toContainText('Anna & Slava');

  const hers = await open(anna, `/chats/c/${m.conversation_id}`);
  await expect(heading(hers)).toHaveText('Anna & Slava', { timeout: 45_000 });
  await expect(row(hers, m.conversation_id)).toContainText('Anna & Slava');
  await shots(hers, 'two-people');
  await hers.getByRole('button', { name: 'More', exact: true }).click();
  await hers.getByRole('menuitem', { name: /leave/i }).click();
  await expect(hers.getByRole('dialog').or(hers.getByRole('alertdialog'))).toContainText('Anna & Slava');
  await shots(hers, 'leave-dialog');
  await hers.getByRole('dialog').or(hers.getByRole('alertdialog')).getByRole('button', { name: /leave/i }).click();
  await expect(heading(page), 'her name goes when she does').toHaveText("Slava's meeting", { timeout: 30_000 });
});

test('a long name is cut off with "…" and widens nothing; clearing it brings the default back', async () => {
  const m = await create(LONG);
  const page = await open(slava, `/chats/c/${m.conversation_id}`);
  await expect(heading(page)).toHaveText(LONG, { timeout: 45_000 });
  await shots(page, 'long-header');
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await heading(page).evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow)).toBe('ellipsis');
  await page.goto('/chats');
  await expect(row(page, m.conversation_id)).toBeVisible({ timeout: 45_000 });
  await shots(page, 'long-list');
  await page.setViewportSize({ width: 320, height: 640 });
  const title = row(page, m.conversation_id).getByText(LONG, { exact: true });
  expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow)).toBe('ellipsis');
  const box = (await row(page, m.conversation_id).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(320);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/chats/c/${m.conversation_id}`);
  await page.getByRole('button', { name: 'More', exact: true }).click({ timeout: 45_000 });
  await page.getByRole('menuitem', { name: /rename|name/i }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('');
  await page.getByRole('dialog').getByRole('button', { name: /save|rename/i }).click();
  await expect(heading(page)).toHaveText("Slava's meeting", { timeout: 20_000 });
});

test('in a call: started without typing, the call screen carries the default, then both names', async () => {
  test.skip(process.env.P1947_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1947_LIVE=1)');
  const before = new Set((await circles()).map((c) => c.id));
  const page = await open(slava);
  await list(page).getByRole('button', { name: 'Meeting', exact: true }).click({ timeout: 45_000 });
  await dialog(page).getByRole('button', { name: 'Start an instant meeting' }).click();
  const screen = page.getByTestId('call-screen');
  await expect(screen).toHaveAttribute('aria-label', "Slava's meeting", { timeout: 45_000 });
  await shots(page, 'call-alone');
  const id = (await circles()).find((c) => !before.has(c.id))!.id;
  const { data, error } = await supabaseAdmin.from('chat_circle_links').select('code').eq('conversation_id', id).single();
  if (error) throw new Error(error.message);
  const join = async (who: TestUser): Promise<Page> => {
    const p = await open(who, `/m/${data.code}`);
    await p.getByRole('button', { name: 'Ask to join' }).click({ timeout: 45_000 });
    const waiting = page.getByTestId('call-waiting-row');
    const view = page.getByTestId('meeting-waiting-popup').getByRole('button', { name: 'View' });
    await expect(waiting.or(view).first()).toBeVisible({ timeout: 60_000 });
    if ((await waiting.count()) === 0) await view.click();
    await waiting.getByRole('button', { name: 'Admit', exact: true }).click();
    return p;
  };
  const hers = await join(anna);
  // Both are in the call, and both screens say the same.
  await expect(page.getByTestId('call-people-row')).toHaveCount(2, { timeout: 45_000 });
  for (const p of [page, hers]) await expect(p.getByTestId('call-screen')).toHaveAttribute('aria-label', 'Anna & Slava', { timeout: 45_000 });
  await page.getByTestId('call-people-close').click();
  await shots(page, 'call-two');
  await hers.getByTestId('call-minimise').click(); // the minimised call carries the name too
  await expect(hers.getByTestId('call-bar-return')).toContainText('Anna & Slava', { timeout: 20_000 });
  await shots(hers, 'call-minimised');
  // Ben joins: Anna, who presses nothing, reads the new name too, well before any timed re-read (60 s).
  const his = await join(ben);
  await expect(his.getByTestId('call-screen')).toHaveAttribute('aria-label', 'Anna, Ben & Slava', { timeout: 45_000 });
  await expect(hers.getByTestId('call-bar-return')).toContainText('Anna, Ben & Slava', { timeout: 10_000 });
});

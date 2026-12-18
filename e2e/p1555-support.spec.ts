/**
 * @file p1555-support.spec.ts
 *
 * P1555 ClarityPledge Support in the real app, for a real signed-in member. The switch is one row for the whole
 * server, so this spec never turns it on: who can see Support, the saved messages and the function's answers are
 * stubbed in the browser. The database's own rules are checked by SQL, the function by its Deno tests.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

const OPENING = "I'm ClarityPledge's AI support. Ask me anything about how to use ClarityPledge or where to start. The ClarityPledge team can read this chat, so we can help and improve.";
const ANSWER = 'Go through Prepare yourself first. It takes a few minutes and shows what it means to understand someone. Then have one conversation together about a decision you both care about.';
const SIZES = [{ width: 320, height: 640 }, { width: 375, height: 700 }, { width: 1280, height: 800 }];
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

let member: TestUser;
let event: TestEvent | undefined;
test.beforeAll(async () => {
  member = await createTestUser({ name: 'Support Tester' });
  event = await createTestEvent(member.user.id);
});
test.afterAll(async () => {
  if (event) await deleteTestEvent(event.id);
  await deleteTestUser(member.user.id);
});

/** Help's row: in the phone's "You" sheet, or in the menu behind the sidebar's avatar (founder 2026-12-18). */
const helpRow = (page: Page) => page.getByRole('link', { name: 'Help', exact: true }).or(page.getByRole('menuitem', { name: 'Help', exact: true }));
const sheetButton = (page: Page) => page.getByRole('button', { name: 'You', exact: true });
const avatarButton = (page: Page) => page.locator('[data-nav="sidebar"]').getByRole('button', { name: /^Menu/ });
/** Opens whichever menu this width has; on the screens that hide every menu there is nothing to open. */
async function openMenu(page: Page): Promise<boolean> {
  const button = page.viewportSize()!.width < 1024 ? sheetButton(page) : avatarButton(page);
  if (!(await button.isVisible())) return false;
  await button.click();
  return true;
}

interface Stub { visible?: boolean; ai?: boolean; sendStatus?: number }
async function stub(page: Page, { visible = true, ai = true, sendStatus = 200 }: Stub = {}) {
  const rows: Record<string, unknown>[] = [];
  const calls: Array<{ ask?: { client_id: string; text: string }; send?: { client_id: string; text: string } }> = [];
  const add = (r: Record<string, unknown>) => rows.push({ id: crypto.randomUUID(), body: '', links: [], offer_team: false, client_id: null, state: null, started_at: null, created_at: new Date(Date.now() + rows.length).toISOString(), ...r });
  await page.route('**/rest/v1/rpc/support_my_access*', (r) => r.fulfill({ headers: cors, json: visible ? { visible: true, ai_enabled: ai } : { visible: false, ai_enabled: false } }));
  await page.route('**/rest/v1/support_messages*', (r) => r.fulfill({ headers: cors, json: [...rows].reverse() }));
  await page.route('**/functions/v1/support-agent', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ headers: cors, status: 204 });
    const body = r.request().postDataJSON();
    calls.push(body);
    if (body.ask) {
      add({ role: 'member', body: body.ask.text, client_id: body.ask.client_id, state: 'done' });
      add({ role: 'agent', body: ANSWER, links: ['prepare', 'live'], offer_team: true });
      return r.fulfill({ headers: cors, json: { state: 'done' } });
    }
    if (sendStatus !== 200) return r.fulfill({ headers: cors, status: sendStatus, json: { state: sendStatus === 429 ? 'capped' : 'failed' } });
    add({ role: 'sent', client_id: body.send.client_id });
    return r.fulfill({ headers: cors, json: { state: 'sent' } });
  });
  return calls;
}

// Screenshots for the visual check only, after open and close animations have finished.
async function shot(page: Page, name: string) {
  if (!process.env.P1555_SHOTS) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.P1555_SHOTS}/${name}-${page.viewportSize()!.width}.png` });
}

test('smoke: the page loads with the opening line, the AGENT label and no page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await stub(page);
  await setTestSession(page, member.email);
  await page.goto('/support');
  await expect(page.getByText(OPENING)).toBeVisible();
  await expect(page.getByTestId('support-opening').getByTestId('machine-chip')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const size of SIZES) {
  test(`at ${size.width}px: Help opens the chat, an answer links onward, the team can be asked`, async ({ page }) => {
    const calls = await stub(page);
    await page.setViewportSize(size);
    await setTestSession(page, member.email);
    await page.goto('/chats');
    await expect(size.width < 1024 ? sheetButton(page) : avatarButton(page)).toBeVisible();
    expect(await openMenu(page)).toBe(true);
    const help = helpRow(page);
    await expect(help).toBeVisible();
    await shot(page, '1-menu');
    await help.click();
    await expect(page).toHaveURL(/\/support$/);
    await expect(page.getByText(OPENING)).toBeVisible();
    expect(calls).toHaveLength(0); // Support never writes first

    const box = page.getByLabel('Ask ClarityPledge Support');
    await expect(box).toBeInViewport({ ratio: 1 });
    if (size.width < 1024) await expect(page.getByRole('button', { name: 'You', exact: true })).toHaveCount(0);
    await shot(page, '2-empty');
    await box.fill('where do I start with my co-founder?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText(ANSWER)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start with Prepare' })).toBeVisible();
    await shot(page, '3-answer');
    const heights = await page.locator('[data-testid="support-page"] a, [data-testid="support-page"] button').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent).map((e) => [e.textContent?.trim(), Math.round(e.getBoundingClientRect().height)] as const));
    for (const [label, h] of heights) expect(h, `${label} is ${h}px`).toBeGreaterThanOrEqual(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: 'Ask the team' }).first().click();
    const text = page.getByLabel('Your message to the team');
    await expect(text).toHaveValue('where do I start with my co-founder?');
    await text.fill('Please help me with my co-founder.');
    await shot(page, '4-team');
    await page.getByRole('dialog').getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByTestId('support-sent')).toContainText(member.email);
    await shot(page, '5-sent');
    expect(calls.filter((c) => c.send)).toHaveLength(1);
    expect(calls.at(-1)!.send!.text).toBe('Please help me with my co-founder.');

    await page.getByRole('link', { name: 'Start with Prepare' }).click();
    await expect(page).toHaveURL(/\/prepare/);
  });

  test(`at ${size.width}px: with the AI off and sending over its limit, the text stays and the address shows`, async ({ page }) => {
    await stub(page, { ai: false, sendStatus: 429 });
    await page.setViewportSize(size);
    await setTestSession(page, member.email);
    await page.goto('/support');
    await expect(page.getByText(/The AI can't answer right now/)).toBeVisible();
    await shot(page, '6-ai-off');
    await page.getByRole('button', { name: 'Ask the team' }).last().click();
    const text = page.getByLabel('Your message to the team');
    await text.fill('Nothing works.');
    await page.getByRole('dialog').getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('link', { name: /^support@claritypledge\.com$/ })).toBeVisible();
    await expect(text).toHaveValue('Nothing works.');
    await shot(page, '7-limit');
  });

  test(`at ${size.width}px: someone who cannot see Support has no Help and no page`, async ({ page }) => {
    await stub(page, { visible: false });
    await page.setViewportSize(size);
    await setTestSession(page, member.email);
    await page.goto('/chats');
    await expect(size.width < 1024 ? sheetButton(page) : avatarButton(page)).toBeVisible();
    expect(await openMenu(page)).toBe(true);
    await expect(page.getByRole('link', { name: /Settings/ }).or(page.getByRole('menuitem', { name: /Settings/ })).first()).toBeVisible();
    await expect(helpRow(page)).toHaveCount(0);
    await page.goto('/support');
    await expect(page.getByTestId('support-page')).toHaveCount(0);
    await expect(page.getByText(/not found/i).first()).toBeVisible();
  });

  test(`at ${size.width}px: no Help in a letter, a live session or the event room`, async ({ page }) => {
    await stub(page);
    await page.setViewportSize(size);
    await setTestSession(page, member.email);
    const id = crypto.randomUUID();
    const room = `/events/${event!.slug}`;
    const phone = size.width < 1024;
    // Which of these pages draw a menu at this width. On the others there is nowhere for Help to be; that the rule itself
    // hides it on every one of them is src/tests/p1555-help-visible.test.tsx.
    const pages: Array<[path: string, menu: boolean]> = [
      [`/letter/${id}`, false], [`/letters/drafts/${id}`, !phone], ['/live/ZZ99', phone],
      [`${room}/ready`, !phone], [`${room}/meet`, !phone], [`${room}/host`, false], [`${room}/close`, false],
    ];
    for (const [path, menu] of pages) {
      const access = menu ? page.waitForResponse('**/rest/v1/rpc/support_my_access*') : null;
      await page.goto(path);
      const button = phone ? sheetButton(page) : avatarButton(page);
      if (menu) {
        await access; // without the answer Help would be missing for the wrong reason
        await expect(button, path).toBeVisible();
        await button.click();
        await expect(page.getByRole('link', { name: /Settings/ }).or(page.getByRole('menuitem', { name: /Settings/ })).first()).toBeVisible();
      } else {
        await page.waitForLoadState('networkidle');
        await expect(button, path).toBeHidden();
      }
      await expect(helpRow(page), path).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe(path);
    }
    // control: the same member, the same menu, one page further
    await page.goto('/chats');
    await expect(size.width < 1024 ? sheetButton(page) : avatarButton(page)).toBeVisible();
    await openMenu(page);
    await expect(helpRow(page)).toBeVisible();
  });

  test(`at ${size.width}px: a signed-out visitor gets no support chat and no Help`, async ({ page }) => {
    await stub(page);
    await page.setViewportSize(size);
    await page.goto('/support');
    await expect(page.getByText(/not found/i).first()).toBeVisible();
    await expect(page.getByTestId('support-page')).toHaveCount(0);
    for (const path of ['/', '/about', '/pricing', '/events/list', '/login']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const menu = page.locator('[data-nav="main"]').getByRole('button', { name: /menu/i }).filter({ visible: true }).first();
      if (await menu.isVisible()) await menu.click();
      await expect(helpRow(page), path).toHaveCount(0);
    }
  });
}

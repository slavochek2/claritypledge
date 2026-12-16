/**
 * @file p1556-find-connect.spec.ts
 * @description P1556 in a real browser: the code sheet from all three places, the handle on a profile, exact-handle
 * search, the signed-out connect page, and opening a code signed in landing in the chat. Screenshots go to
 * test-results/p1556/ for visual QA. Server rules: e2e/integration/p1556-contact-code.spec.ts.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const SHOTS = 'test-results/p1556';
const P1751_SHOTS = 'test-results/p1751';
let A: TestUser;
let B: TestUser;
let C: TestUser;
let D: TestUser;
let token = '';

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const shotP1751 = (page: Page, name: string) => page.screenshot({ path: `${P1751_SHOTS}/${name}.png`, fullPage: true });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  [A, B, C, D] = await Promise.all([
    createTestUser({ name: `Codeowner P1556` }),
    createTestUser({ name: `Codescanner P1556` }),
    createTestUser({ name: `Zeta Unrelated` }),
    createTestUser({ name: `Omega Stranger` }),
  ]);
});

test.afterAll(async () => {
  const ids = [A.user.id, B.user.id, C.user.id, D.user.id];
  await supabaseAdmin.from('contact_code_redemptions').delete().in('owner_id', ids);
  await purgeChatFor(ids);
  for (const u of [A, B, C, D]) await deleteTestUser(u.user.id);
});

// P1852 D1: My code left the header; it is two taps away, under New message.
test('smoke: the chat list loads, My code is under New message, and the sheet shows the code', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setTestSession(page, A.email);
  await page.goto('/chats');
  await expect(page.getByRole('button', { name: 'New message' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'My code' })).toHaveCount(0);
  await page.getByRole('button', { name: 'New message' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'My code' }).click();
  const sheet = page.getByTestId('contact-code-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('contact-code-qr').locator('svg')).toBeVisible();
  await expect(sheet.getByRole('button', { name: /Copy link/ })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Reset code' })).toBeVisible();
  await shot(page, '1-code-sheet-from-chat-list');
  const { data } = await supabaseAdmin.from('contact_codes').select('token').eq('profile_id', A.user.id).single();
  token = data?.token as string;
  expect(token).toMatch(/^[0-9a-f]{32}$/);
  expect(errors).toEqual([]);
});

test('profile: the handle shows and copies, and My code opens the same sheet', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await setTestSession(page, A.email);
  await page.goto(`/p/${A.slug}`);
  await expect(page.getByTestId('profile-handle')).toHaveText(new RegExp(`@${A.slug}`));
  await page.getByTestId('profile-handle').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`@${A.slug}`);
  await page.getByRole('button', { name: 'My code' }).first().click();
  await expect(page.getByTestId('contact-code-qr').locator('svg')).toBeVisible();
  await page.waitForTimeout(400); // let the dialog's open animation finish before the screenshot
  await shot(page, '2-code-sheet-from-profile');
});

test('New message: My code first, the partner invite beneath it, and exact-handle search finds a stranger', async ({ page }) => {
  await setTestSession(page, A.email);
  await page.goto('/chats');
  await page.getByRole('button', { name: 'New message' }).click();
  const dialog = page.getByRole('dialog');
  const myCodeRow = dialog.getByRole('button', { name: 'My code' });
  const invite = dialog.getByRole('link', { name: 'Invite a Clarity Partner' });
  await expect(myCodeRow).toBeVisible();
  await expect(invite).toBeVisible();
  // Order in the document, not on-screen position: the dialog animates open, so a box read mid-animation is unreliable.
  const myCodeFirst = await myCodeRow.evaluate(
    (code, inv) => !!(code.compareDocumentPosition(inv as Node) & Node.DOCUMENT_POSITION_FOLLOWING),
    await invite.elementHandle(),
  );
  expect(myCodeFirst).toBe(true);
  await dialog.getByRole('searchbox').fill(`@${B.slug.toUpperCase()}`);
  const hit = dialog.getByTestId('new-message-handle-result');
  await expect(hit).toContainText('Codescanner P1556');
  await expect(hit).toContainText(`@${B.slug}`); // P1751: exact handle is directly messageable
  await expect(hit).not.toContainText('Ask them for their code');
  await expect(dialog.getByTestId('new-message-empty')).toHaveCount(0); // never "No one matches" beside a match
  await shot(page, '3-new-message-exact-handle');
  await myCodeRow.click();
  await expect(page.getByTestId('contact-code-sheet')).toBeVisible();
});

test('signed out, a code shows who it belongs to and offers sign-in that returns to the code', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/connect/${token}`);
  await expect(page.getByRole('heading', { name: 'Codeowner P1556' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Use email' })).toHaveAttribute('href', `/signup?redirect=%2Fconnect%2F${token}`);
  await shot(page, '4-connect-signed-out');
  await page.goto(`/connect/${'0'.repeat(32)}`);
  await expect(page.getByTestId('connect-refused')).toBeVisible();
  await shot(page, '5-connect-code-not-working');
  await ctx.close();
});

test('signed in, opening the code creates a new 1:1 (isolated pair); the owner sees it', async ({ browser }) => {
  // Control: confirm A and B have no DM before B redeems A's code.
  const [lo, hi] = [A.user.id, B.user.id].sort();
  const { count: beforeCount } = await supabaseAdmin
    .from('chat_conversations')
    .select('id', { count: 'exact', head: true })
    .eq('kind', 'dm')
    .eq('dm_user_a', lo)
    .eq('dm_user_b', hi);
  expect(beforeCount).toBe(0);

  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await setTestSession(pageB, B.email);
  await pageB.goto(`/connect/${token}`);
  await expect(pageB).toHaveURL(/\/chats\/c\/[0-9a-f-]+/, { timeout: 20_000 });
  await expect(pageB.getByRole('textbox').first()).toBeVisible({ timeout: 20_000 });
  await pageB.waitForLoadState('networkidle');
  await shot(pageB, '6-landed-in-chat');
  await pageB.goto(`/p/${A.slug}`);
  await expect(pageB.getByTestId('profile-message')).toBeVisible();
  await shot(pageB, '7-message-on-profile');
  await ctxB.close();

  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  await setTestSession(pageA, A.email);
  await pageA.goto('/chats');
  await expect(pageA.getByText('Codescanner P1556').first()).toBeVisible({ timeout: 20_000 });
  await ctxA.close();
});

test('P1751: main chat Search finds stranger by exact @handle (not partial), starts 1:1, clears search and focuses composer; + and profile also work', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setTestSession(page, A.email);

  // 1. Desktop 1280px — main chat Search: partial handle finds nothing, exact @handle finds C and starts 1:1.
  await page.goto('/chats');
  const searchBox = page.getByLabel('Search chats and people');
  await expect(searchBox).toHaveAttribute('placeholder', 'Search, @handle');
  await shotP1751(page, 'desktop-1280-idle');

  // Real prefix of C's handle (hyphenated slug does not match display name) returns no stranger.
  const partial = C.slug.slice(0, -3);
  await searchBox.fill(`@${partial}`);
  await expect(page.getByTestId('search-empty')).toBeVisible({ timeout: 10_000 });

  // Exact @handle finds C under Exact handle.
  await searchBox.fill(`@${C.slug.toUpperCase()}`);
  const hit = page.getByTestId('chat-search-handle-result');
  await expect(hit).toContainText('Zeta Unrelated', { timeout: 10_000 });
  await expect(hit).toContainText(`@${C.slug}`);
  await expect(page.getByTestId('search-empty')).toHaveCount(0);
  await shotP1751(page, 'desktop-1280-handle-hit');

  // Clicking Message starts the 1:1, clears search, and lands on the chat with composer focused.
  await hit.getByRole('button', { name: 'Message Zeta Unrelated' }).click();
  await expect(page).toHaveURL(/\/chats\/c\/[0-9a-f-]+/, { timeout: 20_000 });
  const composer = page.getByRole('textbox').first();
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await expect(composer).toBeFocused({ timeout: 10_000 });
  await expect(searchBox).toHaveValue('');

  // 2. Mobile 375px and 320px screenshots of idle search placeholder + handle hit + New message dialog.
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto('/chats');
    await expect(page.getByLabel('Search chats and people')).toBeVisible();
    await shotP1751(page, `mobile-${width}-idle`);
    await page.getByLabel('Search chats and people').fill(`@${D.slug}`);
    await expect(page.getByTestId('chat-search-handle-result')).toContainText('Omega Stranger', { timeout: 10_000 });
    await shotP1751(page, `mobile-${width}-handle-hit`);
    await page.getByLabel('Clear search').click();
  }

  // 3. + New message dialog starts 1:1 with stranger D by exact @handle.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'New message' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('searchbox').fill(`@${D.slug}`);
  const dialogHit = dialog.getByTestId('new-message-handle-result');
  await expect(dialogHit).toContainText('Omega Stranger', { timeout: 10_000 });
  await expect(dialogHit).toContainText(`@${D.slug}`);
  await shotP1751(page, 'desktop-1280-new-message-hit');
  await dialogHit.click();
  await expect(page).toHaveURL(/\/chats\/c\/[0-9a-f-]+/, { timeout: 20_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 4. Stranger profile page shows Message button and opens/starts 1:1 (C visits D's profile with no prior DM).
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageC = await ctxC.newPage();
  await setTestSession(pageC, C.email);
  const check = pageC.waitForResponse((r) => r.url().includes('/rpc/can_message_by_handle'));
  await pageC.goto(`/p/${D.slug}`);
  expect(await (await check).json()).toBe(true);
  const msgBtn = pageC.getByTestId('profile-message');
  await expect(msgBtn).toBeVisible();
  await msgBtn.click();
  await expect(pageC).toHaveURL(/\/chats\/c\/[0-9a-f-]+/, { timeout: 20_000 });
  await ctxC.close();

  expect(errors).toEqual([]);
  await ctx.close();
});

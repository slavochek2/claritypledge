/**
 * @file p1946-request-a-call.spec.ts
 * @description P1946: two people in real Chromium against TEST. A asks B for a call from the chat's menu; B sees the card
 * live and its button rings A; editing keeps the button, deleting takes it away, blocking takes it away; a chat link opened
 * logged out comes back after the email login, also in another browser. The server's rules are in
 * scripts/test-p1946-request-a-call.sql; the missed-call email is not sent here.
 * Nobody accepts a ring, so no engine minutes are spent. Screenshots go to test-results/p1946-shots (git-ignored).
 *
 * Run: npx playwright test --project=chromium e2e/p1946-request-a-call.spec.ts
 */
// e2e-exclusive: the call allow list and call rows are read by every run's call checks.
import fs from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { generateMagicLinkUrl, inFreshBrowser, signedInUserId, submitAndReadCallback } from './helpers/email-link';
import { purgeChatFor, signIn, RUN } from './helpers/test-chat';

const SHOTS = 'test-results/p1946-shots';
const LINE = `about the listening exercise ${RUN}`;

test.use({
  trace: 'off',
  video: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 120_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
let browserRef: Browser;
let pageA: Page;
let pageB: Page;
const contexts: BrowserContext[] = [];
const pageErrors: string[] = [];

async function openAs(user: TestUser, path: string): Promise<Page> {
  const context = await browserRef.newContext();
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

const card = (p: Page) => p.getByTestId('call-request');
const ownCard = (p: Page) => p.getByTestId('call-request-own');
const callButton = (p: Page) => p.getByTestId('call-request-call');
const item = (p: Page) => p.getByTestId('request-call-item');
const openMenu = (p: Page) => p.getByRole('button', { name: 'More', exact: true }).first().click();

/** Right-click opens the message's full menu. */
async function menuOnOwn(p: Page, name: string) {
  await ownCard(p).getByText('You asked Robin Vale to call you back').click({ button: 'right' });
  await p.getByRole('menuitem', { name, exact: true }).click();
}

async function noSidewaysScroll(p: Page) {
  expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

/** The element sits inside the window, and is at least `min` px high. Polled: a dialog takes 200 ms to follow a resize. */
async function fits(p: Page, el: ReturnType<Page['getByTestId']>, min = 0) {
  await expect.poll(async () => {
    const box = await el.boundingBox();
    const width = await p.evaluate(() => window.innerWidth);
    if (!box) return 'not there';
    return box.x >= 0 && box.x + box.width <= width && box.height >= min ? 'fits' : JSON.stringify({ box, width });
  }, { timeout: 5_000 }).toBe('fits');
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('p1946: not the TEST server; refusing to run');
  browserRef = browser;
  A = await createTestUser({ name: 'Bartholomew-Maximilian Featherstonehaugh' }); // a long name, for the button
  B = await createTestUser({ name: 'Robin Vale' });
  org = await createTestOrganization({ name: `P1946 org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  const sa = await signIn(A);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const r = data as string | { id?: string; conversation_id?: string };
  conv = (typeof r === 'string' ? r : r.id ?? r.conversation_id) as string;
  const on = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (on.error) throw new Error(`switch on: ${on.error.message}`);
  const allow = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (allow.error) throw new Error(`allow: ${allow.error.message}`);
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  }
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  await purgeChatFor(ids, conv ? [conv] : []);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const id of ids) await deleteTestUser(id);
});

test('A asks from the menu; B sees the card live with one Call button; A sees that they asked', async () => {
  pageA = await openAs(A, `/chats/c/${conv}`);
  pageB = await openAs(B, `/chats/c/${conv}`);
  await expect(pageB.getByTestId('chat-call-control')).toBeVisible({ timeout: 45_000 });
  await expect(pageA.getByTestId('composer')).toBeVisible({ timeout: 45_000 });

  await openMenu(pageA);
  await expect(item(pageA)).toHaveText('Request a call back');
  await item(pageA).click();
  const box = pageA.getByTestId('request-call-dialog');
  await expect(box.getByRole('heading', { name: 'Ask Robin to call you back' })).toBeVisible();
  await expect(box.getByTestId('request-call-devices')).toContainText('keep ClarityPledge open in your browser.');
  await expect(item(pageA)).toHaveCount(0); // the menu has closed behind it
  for (const [width, height] of [[1280, 800], [375, 700], [320, 700]] as const) {
    await pageA.setViewportSize({ width, height });
    await fits(pageA, box);
    await box.evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished))); // a settled picture
    await pageA.screenshot({ path: `${SHOTS}/box-${width}.png` });
  }
  await pageA.setViewportSize({ width: 1280, height: 800 });
  await box.getByRole('textbox').fill(LINE);
  await box.getByRole('button', { name: 'Send' }).click();
  await expect(box).toHaveCount(0);

  await expect(ownCard(pageA)).toContainText('You asked Robin Vale to call you back');
  await expect(ownCard(pageA)).toContainText(LINE);
  await expect(callButton(pageA)).toHaveCount(0);

  await expect(card(pageB)).toContainText(`Suggested topic: ${LINE}`, { timeout: 30_000 }); // no reload
  await expect(card(pageB)).toContainText('Bartholomew-Maximilian Featherstonehaugh invites you to call them back');
  await expect(callButton(pageB)).toHaveText('Call Bartholomew-Maximilian');
});

test('both cards fit at 1280, 375 and 320', async () => {
  for (const [width, height] of [[1280, 800], [375, 700], [320, 700]] as const) {
    for (const [name, p, el] of [['asked', pageB, card(pageB)], ['own', pageA, ownCard(pageA)]] as const) {
      await p.setViewportSize({ width, height });
      await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(width);
      await el.scrollIntoViewIfNeeded();
      await fits(p, el);
      await noSidewaysScroll(p);
      await p.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
    }
    await fits(pageB, callButton(pageB), 44);
  }
  for (const p of [pageA, pageB]) await p.setViewportSize({ width: 1280, height: 800 });
});

/** One database call of the alert job, as the job makes it. */
async function job(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as unknown;
}

test('B has not seen it: one email is made, and A reads that it was sent', async () => {
  const shots = async (name: string) => {
    for (const [width, height] of [[1280, 800], [375, 700], [320, 700]] as const) {
      await pageA.setViewportSize({ width, height });
      await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(width);
      await ownCard(pageA).scrollIntoViewIfNeeded();
      await fits(pageA, ownCard(pageA));
      await noSidewaysScroll(pageA);
      await pageA.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
    }
    await pageA.setViewportSize({ width: 1280, height: 800 });
  };
  await expect(pageA.getByTestId('call-request-emailed')).toHaveCount(0);
  await pageB.goto('/feed'); // away from the chat, so nothing there marks it read
  const unread = await supabaseAdmin.from('chat_member_state').update({ last_read_at: null }).eq('conversation_id', conv).eq('profile_id', B.user.id);
  expect(unread.error).toBeNull();
  // The job's own steps with its clock 6 minutes ahead, for B only. Nothing is mailed: the provider step is left out.
  const was = await supabaseAdmin.from('message_alert_settings').select('missed_call_enabled, missed_call_since').single();
  expect(was.error).toBeNull();
  const later = new Date(Date.now() + 6 * 60_000).toISOString();
  const claim = { p_now: later, p_only_emails: [B.email] };
  try {
    const on = await supabaseAdmin.from('message_alert_settings')
      .update({ missed_call_enabled: true, missed_call_since: new Date(Date.now() - 3_600_000).toISOString() }).eq('id', true);
    expect(on.error).toBeNull();
    const mails = await job('message_alert_claim_requests', claim) as Array<{ email_id: string }>;
    expect(mails).toHaveLength(1);
    expect(await job('message_alert_claim_requests', claim)).toHaveLength(0);
    const id = { p_email: mails[0]!.email_id };
    expect(await job('message_alert_begin_send', { ...id, p_now: later })).toBe(true);
    expect(await job('message_alert_email_envelope', id)).toMatchObject([{ to_email: B.email, cadence: 'call_request' }]);
    const [live] = await job('message_alert_request_live', id) as Array<{ message_id: string }>;
    expect(await job('message_alert_email_items_live', id)).toMatchObject([{ message_id: live!.message_id, body: `Can you call me? Suggested topic: ${LINE}` }]);
    expect(await job('message_alert_finish', { ...id, p_outcome: 'sent', p_provider_id: 'none' })).toBe('sent');
  } finally {
    const back = await supabaseAdmin.from('message_alert_settings').update(was.data!).eq('id', true);
    expect(back.error).toBeNull();
  }
  await pageA.reload();
  await expect(pageA.getByTestId('call-request-emailed')).toHaveText('We emailed Robin an invitation to call you back', { timeout: 45_000 });
  await shots('own-emailed');
  await pageB.goto(`/chats/c/${conv}`);
  await expect(callButton(pageB)).toBeVisible({ timeout: 45_000 });
});

test('B presses the button: A is rung; A declines and the button is still there', async () => {
  await callButton(pageB).click();
  await expect(pageB.getByTestId('call-screen')).toBeVisible({ timeout: 30_000 });
  const incoming = pageA.getByTestId('incoming-call');
  await expect(incoming).toBeVisible({ timeout: 45_000 });
  await expect(incoming).toContainText(B.name);
  await pageA.getByTestId('incoming-decline').click();
  await expect(incoming).toHaveCount(0, { timeout: 30_000 });
  // A declined one-to-one call closes the caller's screen by itself after 3 seconds (P1711).
  await expect(pageB.getByTestId('call-screen')).toHaveCount(0, { timeout: 30_000 });
  await expect(pageB.getByText('Call declined').last()).toBeVisible({ timeout: 30_000 });
  await expect(callButton(pageB)).toHaveText('Call Bartholomew-Maximilian');
});

test('the menu says when A may ask again and goes to the request; B may still ask', async () => {
  await openMenu(pageA);
  await expect(item(pageA)).toContainText('You can ask again on');
  await item(pageA).click();
  await expect(pageA.getByTestId('request-call-dialog')).toHaveCount(0);
  await expect(ownCard(pageA)).toBeInViewport();
  await openMenu(pageB);
  await expect(item(pageB)).toHaveText('Request a call back');
  await pageB.keyboard.press('Escape');
});

test('editing offers only the line and keeps the fixed words and the button', async () => {
  await menuOnOwn(pageA, 'Edit');
  const edit = pageA.getByLabel('Edit message');
  await expect(edit).toHaveValue(LINE);
  await edit.fill('x'.repeat(201));
  await pageA.getByRole('button', { name: 'Save' }).click();
  await expect(pageA.getByTestId('edit-message').getByRole('alert')).toContainText('200 characters');
  await edit.fill(`tomorrow ${RUN}`);
  await pageA.getByRole('button', { name: 'Save' }).click();
  await expect(ownCard(pageA)).toContainText(`tomorrow ${RUN}`);
  await expect(card(pageB)).toContainText(`Suggested topic: tomorrow ${RUN}`, { timeout: 30_000 });
  await expect(callButton(pageB)).toBeVisible();
});

test('logged out: the chat link asks to log in and the email link comes back to the chat, in another browser too', async ({ browser, baseURL }) => {
  await inFreshBrowser(browser, baseURL!, async (page) => {
    await page.goto(`/chats/c/${conv}`);
    await expect(page).toHaveURL(new RegExp(`/login\\?redirect=${encodeURIComponent(`/chats/c/${conv}`)}`), { timeout: 30_000 });
    await page.getByRole('textbox', { name: /email/i }).fill(B.email);
    const callback = await submitAndReadCallback(page, () => page.getByRole('button', { name: /magic link/i }).click());
    const link = await generateMagicLinkUrl(B.email, callback);
    await inFreshBrowser(browser, baseURL!, async (other) => {
      await other.goto(link);
      await expect(other).toHaveURL(new RegExp(`/chats/c/${conv}$`), { timeout: 45_000 });
      expect(await signedInUserId(other)).toBe(B.user.id);
      await expect(callButton(other)).toBeVisible({ timeout: 45_000 });
    });
  });
});

test('the email opens a page with one Call button; opening it rings nobody, pressing it rings A over the chat', async ({ browser, baseURL }) => {
  const rings = async () => {
    const { count, error } = await supabaseAdmin.from('chat_calls').select('id', { count: 'exact', head: true }).eq('conversation_id', conv);
    if (error) throw new Error(`chat_calls: ${error.message}`);
    return count ?? 0;
  };
  await inFreshBrowser(browser, baseURL!, async (page) => {
    await page.goto(`/chats/c/${conv}/call`);
    await expect(page).toHaveURL(new RegExp(`/login\\?redirect=${encodeURIComponent(`/chats/c/${conv}/call`)}`), { timeout: 30_000 });
  });
  await inFreshBrowser(browser, baseURL!, async (page) => {
    await setTestSession(page, B.email);
    const before = await rings();
    await page.goto(`/chats/c/${conv}/call`);
    const now = page.getByTestId('call-back-now');
    await expect(now).toHaveText('Call now', { timeout: 45_000 });
    await expect(page.getByRole('heading')).toHaveText('Bartholomew-Maximilian Featherstonehaugh invites you to call them back');
    await expect(page.getByTestId('call-back-topic')).toContainText('Suggested topic: ');
    for (const [width, height] of [[1280, 800], [375, 640], [320, 568]] as const) {
      await page.setViewportSize({ width, height });
      await fits(page, now, 44);
      await noSidewaysScroll(page);
      await expect(page.getByTestId('call-back-chat')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: `${SHOTS}/call-page-${width}.png` });
    }
    expect(await rings(), 'opening the page rang somebody').toBe(before);
    await now.click();
    await expect(page).toHaveURL(new RegExp(`/chats/c/${conv}$`));
    await expect(page.getByTestId('call-screen')).toBeVisible({ timeout: 30_000 });
    await expect.poll(rings, { timeout: 30_000 }).toBe(before + 1);
    const incoming = pageA.getByTestId('incoming-call');
    await expect(incoming).toBeVisible({ timeout: 45_000 });
    await pageA.getByTestId('incoming-decline').click();
    await expect(page.getByTestId('call-screen')).toHaveCount(0, { timeout: 30_000 }); // and B is in the chat, with the same button
    await expect(callButton(page)).toBeVisible();
  });
});

test('logged out: Google gets the same way back to the chat', async ({ browser, baseURL }) => {
  await inFreshBrowser(browser, baseURL!, async (page) => {
    let asked = '';
    await page.route('**/auth/v1/authorize**', async (route) => { asked = route.request().url(); await route.abort(); }); // never reaches Google
    await page.goto(`/chats/c/${conv}`);
    await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 30_000 });
    await page.getByRole('button', { name: /google/i }).click();
    await expect.poll(() => asked, { timeout: 15_000 }).not.toBe('');
    const back = new URL(new URL(asked).searchParams.get('redirect_to')!);
    expect(back.origin).toBe(new URL(baseURL!).origin);
    expect(back.pathname).toBe('/auth/callback'); // the page the email link also comes back through
    expect(back.searchParams.get('redirect')).toBe(`/chats/c/${conv}`);
  });
});

test('logging out inside the chat goes to the feed, not to the login page', async ({ browser, baseURL }) => {
  await inFreshBrowser(browser, baseURL!, async (page) => {
    await setTestSession(page, B.email);
    await page.goto(`/chats/c/${conv}`);
    await expect(page.getByTestId('composer')).toBeVisible({ timeout: 45_000 });
    // The app's own client, as a sign-out in another tab reaches this one. `local`: B's other test sessions go on.
    await page.evaluate(async () => {
      const mod = await import('/src/lib/supabase.ts');
      await mod.supabase.auth.signOut({ scope: 'local' });
    });
    await expect(page).toHaveURL(/\/feed$/, { timeout: 30_000 });
  });
});

test('a block takes the button and the menu item away; the message stays', async () => {
  const sa = await signIn(A);
  const { error } = await sa.client.rpc('block_user', { p_other: B.user.id });
  expect(error).toBeNull();
  await pageB.reload();
  await expect(pageB.getByText(`tomorrow ${RUN}`).last()).toBeVisible({ timeout: 45_000 });
  await expect(callButton(pageB)).toHaveCount(0);
  await openMenu(pageB);
  await expect(pageB.getByRole('menuitem').first()).toBeVisible();
  await expect(item(pageB)).toHaveCount(0);
  await pageB.keyboard.press('Escape');
  const undo = await sa.client.rpc('unblock_user', { p_other: B.user.id });
  expect(undo.error).toBeNull();
  await pageB.reload();
  await expect(callButton(pageB)).toBeVisible({ timeout: 45_000 });
});

test('a group chat offers no request', async () => {
  const { data } = await supabaseAdmin.from('chat_conversations').select('id').eq('org_id', org!.id).eq('kind', 'group').limit(1).maybeSingle();
  expect(data?.id, 'the organisation has a group chat').toBeTruthy();
  await pageA.goto(`/chats/c/${data!.id}`);
  await expect(pageA.getByTestId('composer')).toBeVisible({ timeout: 45_000 });
  await openMenu(pageA);
  await expect(pageA.getByRole('menuitem').first()).toBeVisible();
  await expect(item(pageA)).toHaveCount(0);
  await pageA.keyboard.press('Escape');
  await pageA.goto(`/chats/c/${conv}`);
});

test('deleting the request takes the button away for B, and A still has to wait', async () => {
  await expect(ownCard(pageA)).toBeVisible({ timeout: 45_000 });
  await menuOnOwn(pageA, 'Delete');
  await pageA.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(ownCard(pageA)).toHaveCount(0);
  await expect(callButton(pageB)).toHaveCount(0, { timeout: 30_000 });
  await openMenu(pageA);
  await expect(item(pageA)).toContainText('You can ask again on');
  await expect(item(pageA)).toHaveAttribute('aria-disabled', 'true');
  expect(pageErrors).toEqual([]);
});

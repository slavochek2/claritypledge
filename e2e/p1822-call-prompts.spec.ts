/**
 * @file p1822-call-prompts.spec.ts
 * @description P1822 item 6, browser half, in real Chromium against TEST: a Free host (no plan row, not exempt, enforce on) is in
 * a circle call with person A; person B joins as the third person and is admitted (not refused). B sees their own grace line
 * counting down; the host sees B listed as graced with an Upgrade link to /pricing?period=yearly (P1894); A sees no grace line. Optionally the host's
 * 45-minute notice appears once the call's ends_at is within 10 minutes. P1892: everyone else reads the end 5 minutes before it, a
 * Premium host included, and the third person is told why they were taken out (their start is moved back, so nobody waits
 * 5 minutes; the rule itself is proven by scripts/test-p1822-grace.sh). Screenshots: test-results/p1822-call-shots (git-ignored).
 *
 * Run: npx playwright test e2e/p1822-call-prompts.spec.ts --project=chromium --retries=0
 */
// e2e-exclusive: the call allow list and call rows are read by every run's call checks (as e2e/p1711-chat-calls.spec.ts).
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1822-call-shots';
const WIDTHS = [[1280, 800], [375, 700], [320, 700]] as const;

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let H: TestUser;
let A: TestUser;
let B: TestUser;
let conv = '';
let pageH: Page;
let pageA: Page;
let pageB: Page;
const contexts: Array<{ close: () => Promise<void> }> = [];

async function open(browser: import('@playwright/test').Browser, user: TestUser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(`/chats/c/${conv}`);
  return page;
}

/** Parses the first m:ss in a text into seconds. */
function secs(text: string | null, re: RegExp): number {
  const m = re.exec(text ?? '');
  if (!m) throw new Error(`no m:ss in: ${text}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

async function shoot(page: Page, who: string) {
  for (const [w, h] of WIDTHS) {
    await page.setViewportSize({ width: w, height: h });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${who}-${w}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1822-call-prompts: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  const { data: ps, error: pe } = await supabaseAdmin.from('plan_settings').select('enforce').limit(1).single();
  if (pe) throw new Error(`plan_settings: ${pe.message}`);
  if (!ps?.enforce) throw new Error('p1822-call-prompts: plan_settings.enforce is false on TEST; this test needs it on and never changes it');
  H = await createTestUser({ name: `Hostly ${RUN}` });
  A = await createTestUser({ name: `Annie ${RUN}` });
  B = await createTestUser({ name: `Bobby ${RUN}` });
  const sh = await signIn(H);
  const r = await ok<{ conversation_id: string }>(sh.client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  const { error: em } = await supabaseAdmin.from('chat_circle_members').insert(
    [A, B].map((u) => ({ conversation_id: conv, profile_id: u.user.id, way: 'host' })),
  );
  if (em) throw new Error(`members: ${em.message}`);
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([H, A, B].map((u) => ({ user_id: u.user.id })));
  if (e3) throw new Error(`allow: ${e3.message}`);
  // The host is Free: no plan row, not exempt.
  const { data: pl, error: ple } = await supabaseAdmin.from('user_plans').select('user_id').eq('user_id', H.user.id);
  if (ple) throw new Error(`user_plans: ${ple.message}`);
  const { data: ex, error: exe } = await supabaseAdmin.from('plan_exempt').select('user_id').eq('user_id', H.user.id);
  if (exe) throw new Error(`plan_exempt: ${exe.message}`);
  expect((pl ?? []).length + (ex ?? []).length, 'host is Free').toBe(0);
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  const failures: string[] = [];
  const step = async (label: string, run: () => PromiseLike<{ error: { message: string } | null }>) => {
    try {
      const { error } = await run();
      if (error) failures.push(`${label}: ${error.message}`);
    } catch (e) {
      failures.push(`${label}: ${(e as Error).message}`);
    }
  };
  for (const c of contexts) await c.close().catch(() => undefined);
  const users = [H, A, B].filter(Boolean);
  const ids = users.map((u) => u.user.id);
  if (conv) {
    await step('end calls', () => supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null));
    await step('delete calls', () => supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
    await step('purge conv', async () => { await purgeChatFor([], [conv]); return { error: null }; });
  }
  if (ids.length) {
    await step('allow', () => supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
    await step('circles', () => supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids));
    await step('purge users', async () => { await purgeChatFor(ids); return { error: null }; });
    await step('delete users', async () => { await deleteTestUsers(ids); return { error: null }; });
  }
  if (failures.length) throw new Error(`p1822-call-prompts cleanup failed: ${failures.join('; ')}`);
});

test('host and A are in the call; B joins as the third person and is admitted with a grace line', async ({ browser }) => {
  pageH = await open(browser, H);
  await expect(pageH.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageH.getByTestId('chat-call-control').click();
  await expect(pageH.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });

  pageA = await open(browser, A);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageA.getByTestId('chat-call-control').click();
  await expect(pageA.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  // H and A are really connected (in the call), not just showing a screen.
  await expect(pageH.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  await expect(pageA.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });

  pageB = await open(browser, B);
  await expect(pageB.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageB.getByTestId('chat-call-control').click();
  // Admitted, not refused.
  await expect(pageB.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(pageB.getByTestId('call-screen')).not.toHaveAttribute('data-mode', 'refused');
  await expect(pageB.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
});

test('B sees their own grace line counting down, with no Upgrade link', async () => {
  const line = pageB.getByTestId(`call-plan-grace-${B.user.id}`);
  await expect(line).toBeVisible({ timeout: 45_000 });
  await expect(line).toContainText(/^Your time in this call ends in [0-5]:\d{2}\. The host's free plan allows one-on-one calls\.$/);
  await expect(line.getByRole('link')).toHaveCount(0);
  const re = /ends in (\d):(\d{2})\./;
  await expect(pageB.getByTestId('call-plan-upgrade')).toHaveCount(0);
  await expect(pageB.getByTestId('call-screen').getByRole('link', { name: /upgrade/i })).toHaveCount(0);
  await expect(pageB.getByRole('link', { name: /upgrade/i })).toHaveCount(0);
  await expect(pageB.getByRole('button', { name: /upgrade/i })).toHaveCount(0);
  const before = secs(await line.textContent(), re);
  await expect.poll(async () => secs(await line.textContent(), re), { timeout: 15_000 }).toBeLessThan(before);
  await expect(line).toContainText(/^Your time in this call ends in [0-5]:\d{2}\. The host's free plan allows one-on-one calls\.$/);
  await shoot(pageB, 'person-b');
});

test('the host sees B listed as graced, with Upgrade to Premium linking to /pricing?period=yearly (P1894)', async () => {
  const line = pageH.getByTestId(`call-plan-grace-${B.user.id}`);
  await expect(line).toBeVisible({ timeout: 45_000 });
  await expect(line).toContainText(/^The call will end for Bobby .+ in [0-5]:\d{2}\. To keep them in group calls, upgrade to Premium\./);
  const hre = /in (\d):(\d{2})\. To keep/;
  const hBefore = secs(await line.textContent(), hre);
  await expect.poll(async () => secs(await line.textContent(), hre), { timeout: 15_000 }).toBeLessThan(hBefore);
  await expect(line).toContainText(/^The call will end for Bobby .+ in [0-5]:\d{2}\. To keep them in group calls, upgrade to Premium\./);
  const link = pageH.getByTestId('call-plan-upgrade');
  await expect(link).toBeVisible();
  await expect(link).toHaveText('Upgrade to Premium');
  await expect(link).toHaveAttribute('href', '/pricing?period=yearly');
  // Only B is marked: the host sees no grace line for A or for themself.
  await expect(pageH.getByTestId(`call-plan-grace-${A.user.id}`)).toHaveCount(0);
  await expect(pageH.getByTestId(`call-plan-grace-${H.user.id}`)).toHaveCount(0);
  await shoot(pageH, 'host');
});

test('P1845, P1892: a card about the plan shows over the call screen and can be dismissed there', async () => {
  // P1892 took the transcription allowance away; the Mirror's early warning uses the same card.
  await pageH.route('**/rest/v1/rpc/my_plan', (route) => route.request().method() === 'OPTIONS' ? route.fallback() : route.fulfill({
    status: 200,
    json: {
      plan: 'free', enforced: true, mirror_used: 45, mirror_limit: 50, mirror_unlimited: false, meeting_minutes_used: 300, meeting_minutes_limit: 300,
      meeting_unlimited: false, renews_at: null, call_minutes_limit: 45, people_per_call_limit: 2,
    },
  }));
  // The call the app makes after an answer from the Mirror; nothing is sent here.
  await pageH.evaluate(async (userId) => {
    const path = '/src/app/components/plans/plan-usage-warning.ts';
    const mod = await import(/* @vite-ignore */ path) as { checkPlanUsage: (userId: string) => Promise<void> };
    await mod.checkPlanUsage(userId);
  }, H.user.id);
  const warning = pageH.getByTestId('plan-usage-warning');
  await expect(warning).toContainText("You've used most of this month's Mirror messages.");
  await shoot(pageH, 'host-warning');
  // By keyboard alone: the call screen keeps Tab inside itself, so the card has to be in it.
  const notNow = warning.getByRole('button', { name: 'Not now' });
  for (let i = 0; i < 40 && !(await notNow.evaluate((el) => el === document.activeElement)); i++) await pageH.keyboard.press('Tab');
  await expect(notNow).toBeFocused();
  await pageH.keyboard.press('Enter');
  await expect(warning).toHaveCount(0);
  await expect(pageH.getByTestId('call-screen')).toBeVisible();
  // P1892: a transcription refused for the month's hours, on top of the call (a real click needs it to be the topmost element).
  await pageH.evaluate(async (userId) => {
    const path = '/src/app/components/plans/hours-refused.ts';
    (await import(/* @vite-ignore */ path) as { setHoursRefused: (r: { who: 'own' | 'host'; userId: string }) => void }).setHoursRefused({ who: 'own', userId });
  }, H.user.id);
  const refused = pageH.getByTestId('hours-refused-notice');
  await expect(refused).toContainText("You've used this month's 5 hours of meetings.");
  await expect(refused.getByTestId('meeting-hours-upgrade')).toHaveAttribute('href', '/pricing?period=yearly');
  await shoot(pageH, 'host-hours-refused');
  const [card, banner] = [await refused.boundingBox(), await pageH.getByTestId('call-plan-banner').boundingBox()];
  expect((card?.y ?? 0) + (card?.height ?? 0), "clear of the call's own plan notice and buttons").toBeLessThanOrEqual(banner?.y ?? 0);
  await refused.getByRole('button', { name: 'OK' }).click();
  await expect(refused).toHaveCount(0);
  await pageH.unroute('**/rest/v1/rpc/my_plan');
});

test('A sees no grace line', async () => {
  await expect(pageA.getByTestId('call-screen')).toBeVisible();
  // Wait until A has really fetched its plan state after B was graced (host already shows B's grace line in the previous test),
  // so "nothing shown" is not just "nothing fetched yet". A polls every 15 s; allow one full period plus margin.
  await expect(pageH.getByTestId(`call-plan-grace-${B.user.id}`)).toBeVisible();
  // The host's media room holds all three (the people button counts the room's participants).
  await expect(pageH.getByTestId('call-people')).toHaveText(/^\D*3\D*$/, { timeout: 60_000 });
  const resp = await pageA.waitForResponse(
    (r) => r.url().includes('chat_call_plan_state') && r.status() === 200,
    { timeout: 25_000 },
  );
  expect(resp.ok()).toBe(true);
  await expect(pageA.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group');
  await expect(pageA.getByTestId(`call-plan-grace-${B.user.id}`)).toHaveCount(0);
  await expect(pageA.getByTestId(`call-plan-grace-${A.user.id}`)).toHaveCount(0);
  // No plan prompt of any kind is visible to A.
  const visiblePrompts = await pageA.locator('[data-testid^="call-plan-"]').evaluateAll(
    (els) => els.filter((e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed').map((e) => e.getAttribute('data-testid')),
  );
  expect(visiblePrompts, 'A sees no call-plan element').toEqual([]);
  // A late render must not bring one in either: still none 3 s later.
  await pageA.waitForTimeout(3_000);
  await expect(pageA.locator('[data-testid^="call-plan-"]:visible')).toHaveCount(0);
});

test('the host sees the 45-minute notice once the call ends within 10 minutes', async () => {
  const notice = pageH.getByTestId('call-plan-call-end');
  await expect(notice, 'no 45-minute notice before the deadline is near').not.toBeVisible();
  // The server's sweep can rewrite ends_at, so seed again on every pass until the banner's own poll shows the notice.
  await expect.poll(async () => {
    const soon = new Date(Date.now() + 9 * 60_000).toISOString();
    const { data, error } = await supabaseAdmin.from('chat_calls').update({ ends_at: soon })
      .eq('conversation_id', conv).is('ended_at', null).select('id');
    expect(error).toBeNull();
    expect(data ?? []).toHaveLength(1);
    return notice.isVisible();
  }, { timeout: 60_000, intervals: [2_000, 5_000] }).toBe(true);
  const text = (await notice.textContent()) ?? '';
  expect(text).toMatch(/^This call ends in \d+:\d{2}\. Free calls end after 45\sminutes\./);
  expect(secs(text, /ends in (\d+):(\d{2})\./), 'within 10 minutes').toBeLessThanOrEqual(10 * 60);
  const up = pageH.getByTestId('call-plan-upgrade');
  await expect(up).toBeVisible();
  await expect(up).toHaveText(/Upgrade/);
  // P1845, found on a real Galaxy phone (360x643 visible): with the "Your meeting's ready" card open and both notice lines up,
  // the call buttons were pushed off the bottom. The card gives way; the notice, Upgrade and every call button stay whole.
  await expect(pageH.getByTestId(`call-plan-grace-${B.user.id}`)).toBeVisible();
  const ready = pageH.getByTestId('meeting-ready-card');
  if (!(await ready.isVisible())) await pageH.getByTestId('meeting-details-button').click();
  for (const [w, h] of [[360, 643], [375, 553]] as const) {
    await pageH.setViewportSize({ width: w, height: h });
    await expect.poll(() => pageH.evaluate(() => window.innerWidth)).toBe(w);
    await expect(ready).toBeVisible();
    await pageH.screenshot({ path: `${SHOTS}/host-card-and-two-lines-${w}x${h}.png` });
    for (const id of ['chat-call-leave', 'call-plan-upgrade']) await expect(pageH.getByTestId(id), `${id} at ${w}x${h}`).toBeInViewport({ ratio: 1 });
    // The card's own last line is still reachable, by scrolling the card.
    const last = ready.getByText(/^Joined as/);
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(pageH.getByTestId('chat-call-leave')).toBeInViewport({ ratio: 1 });
  }
  await pageH.setViewportSize({ width: 1280, height: 800 });
  // At 9 minutes the notice is the Free host's, who can still do something about it: neither guest sees it.
  // Each guest polls every 15 s: wait one full period after the deadline moved, so their fetch has happened.
  await pageA.waitForTimeout(20_000);
  await expect(pageA.getByTestId('call-plan-call-end')).toHaveCount(0);
  await expect(pageB.getByTestId('call-plan-call-end')).toHaveCount(0);
  await expect(up).toHaveAttribute('href', '/pricing?period=yearly');
});

/** Moves the running call's end; the sweep may move it back, so again on every pass until `seen`. */
async function endsIn(minutes: number, seen: () => Promise<boolean>) {
  await expect.poll(async () => {
    const { data, error } = await supabaseAdmin.from('chat_calls').update({ ends_at: new Date(Date.now() + minutes * 60_000).toISOString() })
      .eq('conversation_id', conv).is('ended_at', null).select('id');
    expect(error).toBeNull();
    expect(data ?? []).toHaveLength(1);
    return seen();
  }, { timeout: 60_000, intervals: [2_000, 5_000] }).toBe(true);
}

test('P1892: 5 minutes before the end the guests read it too, with no plan and no Upgrade', async () => {
  const [a, b] = [pageA, pageB].map((p) => p.getByTestId('call-plan-call-end'));
  await endsIn(4, async () => (await a.isVisible()) && (await b.isVisible()));
  await expect(a).toHaveText(/^\s*This call ends in [0-4]:\d{2}\.\s*$/);
  await expect(pageA.getByTestId('call-plan-upgrade')).toHaveCount(0);
  await expect(pageB.getByTestId('call-plan-upgrade')).toHaveCount(0);
  for (const [w, h] of WIDTHS) {
    await pageA.setViewportSize({ width: w, height: h });
    await expect(pageA.getByTestId('chat-call-leave'), `Leave at ${w}x${h}`).toBeInViewport({ ratio: 1 });
  }
  await shoot(pageA, 'guest-call-ends');
});

test('P1892: the third person whose 5 minutes are over reads why, and the others stay', async () => {
  // The call itself does not end meanwhile: the notice above it goes.
  await endsIn(40, async () => !(await pageB.getByTestId('call-plan-call-end').isVisible()));
  // Out and in again with 75 of their 300 seconds left, so the join is told the real end of their time.
  await pageB.getByTestId('chat-call-leave').click();
  const rejoin = pageB.getByRole('button', { name: 'Rejoin' });
  await expect(rejoin).toBeVisible();
  const { data, error } = await supabaseAdmin.from('plan_call_grace').update({ started_at: new Date(Date.now() - 225_000).toISOString() })
    .eq('user_id', B.user.id).select('user_id');
  expect(error).toBeNull();
  expect(data ?? []).toHaveLength(1);
  await rejoin.click();
  await expect(pageB.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  await expect(pageB.getByTestId(`call-plan-grace-${B.user.id}`)).toHaveText(/^Your time in this call ends in [01]:\d{2}\./, { timeout: 45_000 });
  const why = pageB.getByTestId('call-screen-message');
  await expect(why).toHaveText("Your time in this call ended. The host's free plan allows one-on-one calls.", { timeout: 200_000 });
  await shoot(pageB, 'person-b-time-over');
  // Theirs alone: the same call goes on for the others.
  await pageA.waitForTimeout(5_000);
  const { data: open } = await supabaseAdmin.from('chat_calls').select('id').eq('conversation_id', conv).is('ended_at', null);
  expect(open ?? []).toHaveLength(1);
  await expect(pageH.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group');
  await expect(pageA.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group');
});

test('P1892: a host without the Free limits reads the end too, 5 minutes before it, with no Upgrade', async () => {
  const { error } = await supabaseAdmin.from('plan_exempt').insert({ user_id: H.user.id }); // counts as Premium; goes with the user
  expect(error).toBeNull();
  const h = pageH.getByTestId('call-plan-call-end');
  // At 8 minutes a Free host reads a notice, this one does not: checked on an answer the page itself got with that end.
  await endsIn(8, async () => {
    const answer = await pageH.waitForResponse((r) => r.url().includes('chat_call_plan_state'), { timeout: 20_000 }).catch(() => null);
    if (!answer) return false;
    const { ends_at, host_limited } = await answer.json() as { ends_at: string; host_limited: boolean };
    const left = Date.parse(ends_at) - Date.now();
    await pageH.waitForTimeout(1_500); // drawn
    return host_limited === false && left > 7 * 60_000 && left <= 8 * 60_000 && !(await h.isVisible());
  });
  await endsIn(4, async () => (await h.isVisible()) && (await pageA.getByTestId('call-plan-call-end').isVisible()));
  await expect(h).toHaveText(/^\s*This call ends in [0-4]:\d{2}\.\s*$/);
  await expect(pageH.getByTestId('call-plan-upgrade')).toHaveCount(0);
  await shoot(pageH, 'premium-host-call-ends');
});

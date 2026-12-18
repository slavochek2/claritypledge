/**
 * @file p1776-listening-chat-calls.spec.ts
 * @description P1776: the Listening Game in one-on-one and group calls.
 *  1. Layout on the gate fixture (`kind=dm`) at 375x667, 320x640, 768x1024 and 1280x800: before a yes, request, live round, 10/10
 *     and the principle page. A one-on-one call is the meeting room stage (D4): its tiles and principle button sit where the
 *     two-person event fixture puts them. No horizontal overflow; everything fully inside the window.
 *  2. A real dm round against TEST with two browsers on the round's thread page, up to 10/10 and End round; the result line
 *     is in that dm.
 *  3. The same in a group chat with a third member's browser watching the thread.
 * The call itself is a `chat_calls` row plus passes (as P1725's test does); the thread page is outside a call, so
 * accept goes through the RPC. Refuses to run unless VITE_SUPABASE_URL is the TEST server.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';
import { purgeChatFor } from './helpers/test-chat';

const SHOTS = 'test-results/p1776-shots';
const WIDTHS = [[375, 667], [320, 640], [768, 1024], [1280, 800]] as const;

// ---------------------------------------------------------------------------------------------------------------------
// 1. Layout on the gate fixture
// ---------------------------------------------------------------------------------------------------------------------

const FAKE_MEMBERS = [
  { user_id: 'user-id-1', opted_in: false, name: 'Test Speaker', slug: 'test-speaker', avatar_url: null, avatar_color: null, has_pledged: true, ears_count: 0 },
  { user_id: 'user-id-2', opted_in: true, name: 'Test Listener With A Rather Long Display Name To Check Wrapping', slug: 'test-listener', avatar_url: null, avatar_color: null, has_pledged: true, ears_count: 0 },
  { user_id: 'user-id-3', opted_in: null, name: 'Test Member', slug: 'test-member', avatar_url: null, avatar_color: null, has_pledged: false, ears_count: 0 },
];

/** The fixture has no session: the principle page's member list is answered by a stand-in for the rpc. */
async function stubMemberList(page: Page) {
  await page.route('**/rpc/lg_get_chat_optins*', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(FAKE_MEMBERS) });
  });
}

const open = async (page: Page, w: number, h: number, query: string, kind: 'dm' | 'event' = 'dm') => {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`/tree/_gate/listening-game?${kind === 'dm' ? 'kind=dm' : 'tiles=2'}&${query}`);
  await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
  expect(await page.evaluate(() => window.innerWidth)).toBe(w);
};

/** Waits until two reads 300ms apart agree (the stage sizes itself after the first paint). */
const settled = async <T>(page: Page, read: () => Promise<T>): Promise<T> => {
  let last = await read();
  for (let i = 0; i < 20; i += 1) {
    await page.waitForTimeout(300);
    const now = await read();
    if (JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  throw new Error('layout never settled');
};

const noHorizontalOverflow = (page: Page) =>
  page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));

type Box = { x: number; y: number; width: number; height: number };
const insideViewport = (b: Box | null, w: number, h: number) =>
  b !== null && b.x >= -0.5 && b.y >= -0.5 && b.x + b.width <= w + 0.5 && b.y + b.height <= h + 0.5 && b.width > 0 && b.height > 0;

async function expectFullyInside(page: Page, testId: string, w: number, h: number) {
  const el = page.getByTestId(testId).first();
  await expect(el).toBeVisible();
  const box = await settled(page, () => el.boundingBox());
  expect(insideViewport(box, w, h), `${testId} ${JSON.stringify(box)} inside ${w}x${h}`).toBe(true);
}

async function expectTilesInside(page: Page, w: number, h: number) {
  const tiles = page.getByTestId('call-tile');
  await expect(tiles).toHaveCount(2);
  for (let i = 0; i < 2; i += 1) {
    const box = await settled(page, () => tiles.nth(i).boundingBox());
    expect(insideViewport(box, w, h), `tile ${i} ${JSON.stringify(box)} inside ${w}x${h}`).toBe(true);
  }
}

async function expectNoOverflow(page: Page, w: number) {
  const m = await settled(page, () => noHorizontalOverflow(page));
  expect(m.scrollWidth, `scrollWidth ${m.scrollWidth} vs ${m.innerWidth}`).toBeLessThanOrEqual(m.innerWidth);
  expect(m.innerWidth).toBe(w);
}

test.describe('P1776 one-on-one call layout on the gate fixture', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  test('smoke: the one-on-one fixture loads without console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, 1280, 800, 'phase=before-yes');
    await expect(page.getByTestId('tile-review-principle')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('existing fixture urls still render the group stage (no kind param)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tree/_gate/listening-game?phase=cards-down&tiles=3');
    await expect(page.getByTestId('call-stage-viewport')).toBeVisible();
    await expect(page.locator('[data-testid="call-tile"]')).toHaveCount(3);
  });

  for (const [w, h] of WIDTHS) {
    for (const phase of ['before-yes', 'before-yes&video=1', 'incoming-request', 'active-round', 'verified-10']) {
      test(`${w}x${h} ${phase}: the one-on-one call is the meeting room stage, laid out as the event fixture`, async ({ page }) => {
        const layout = async (kind: 'dm' | 'event') => {
          await open(page, w, h, `phase=${phase}`, kind);
          await expectNoOverflow(page, w);
          await expect(page.getByTestId('call-stage-viewport')).toBeVisible();
          await expect(page.getByTestId('call-remote')).toHaveCount(0);
          // With no round running, and while a request waits for an answer (P1857, D47), the other person is large and you
          // are small, on a phone (D2) and on a desktop (D35); the event room does the same.
          const noRound = phase.startsWith('before-yes') || phase === 'incoming-request';
          await expect(page.getByTestId('call-self-view')).toHaveCount(noRound ? 1 : 0);
          await expectTilesInside(page, w, h);
          // The incoming request covers your tile in the event meeting too; whatever the event shows, the dm shows.
          const hasPrinciple = phase !== 'incoming-request';
          if (phase.includes('video=1')) await expect(page.getByTestId('call-video')).toHaveCount(2);
          if (hasPrinciple) await expectFullyInside(page, 'tile-review-principle', w, h);
          await page.screenshot({ path: `${SHOTS}/${w}x${h}-${kind}-${phase.replace('&video=1', '-video')}.png` });
          const tiles = page.getByTestId('call-tile');
          // Whole pixels: two page loads may differ in sub-pixel rounding only.
          const px = (b: Box | null) => b && { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
          return settled(page, async () => ({
            tiles: [px(await tiles.nth(0).boundingBox()), px(await tiles.nth(1).boundingBox())],
            principle: (await page.getByTestId('tile-review-principle').count()) ? px(await page.getByTestId('tile-review-principle').boundingBox()) : null,
          }));
        };
        const dm = await layout('dm');
        const event = await layout('event');
        expect(dm, 'one-on-one tiles and principle button where the event meeting has them').toEqual(event);
      });
    }

    test(`${w}x${h} audio only: the same two tiles with photos and the principle button`, async ({ page }) => {
      await open(page, w, h, 'phase=before-yes&video=0');
      await expectNoOverflow(page, w);
      await expectTilesInside(page, w, h);
      await expectFullyInside(page, 'tile-review-principle', w, h);
      await expect(page.getByTestId('call-video')).toHaveCount(0);
    });

    test(`${w}x${h} principle page opened from before-yes: members listed, choices inside the window`, async ({ page }) => {
      await stubMemberList(page);
      await open(page, w, h, 'phase=before-yes');
      await page.getByTestId('tile-review-principle').click();
      await expect(page.getByTestId('in-call-principle-overlay')).toBeVisible();
      await expect(page.getByTestId('principle-roster-in')).toBeVisible();
      await expect(page.getByTestId('principle-roster-out')).toBeVisible();
      await expect(page.getByTestId('principle-roster-undecided')).toBeVisible();
      await expectNoOverflow(page, w);
      await expectFullyInside(page, 'principle-opt-in-yes', w, h);
      await expectFullyInside(page, 'principle-opt-in-no', w, h);
      await page.screenshot({ path: `${SHOTS}/${w}x${h}-principle-overlay.png` });
      // The way back is the call strip, and the call underneath is still the meeting room stage.
      await page.getByTestId('principle-back-to-call').click();
      await expect(page.getByTestId('in-call-principle-overlay')).toHaveCount(0);
      await expect(page.getByTestId('tile-review-principle')).toBeVisible();
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 2 and 3. Real rounds against TEST
// ---------------------------------------------------------------------------------------------------------------------

const URL = () => process.env.VITE_SUPABASE_URL!;
const ANON = () => process.env.VITE_SUPABASE_ANON_KEY!;

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL(), ANON(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

interface Fixture {
  conversationId: string;
  callId: string;
  rootId: string;
  roundId: string;
  speakerClient: SupabaseClient;
  listenerClient: SupabaseClient;
}

/** Both players say yes, a running call holds them, the speaker starts a round with a sealed 8. */
async function seedRound(conversationId: string, speaker: TestUser, listener: TestUser, calls: string[]): Promise<Fixture> {
  const [speakerClient, listenerClient] = await Promise.all([signedIn(speaker), signedIn(listener)]);
  for (const c of [speakerClient, listenerClient]) {
    const { error } = await c.rpc('lg_set_chat_optin', { p_conversation_id: conversationId, p_opted_in: true });
    if (error) throw error;
  }
  const { data: call, error: callErr } = await supabaseAdmin
    .from('chat_calls')
    .insert({ conversation_id: conversationId, started_by: speaker.user.id, ends_at: new Date(Date.now() + 90 * 60 * 1000).toISOString() })
    .select('id')
    .single();
  if (callErr || !call) throw callErr ?? new Error('call insert failed');
  calls.push(call.id);
  const { error: passErr } = await supabaseAdmin.from('chat_call_passes').insert([
    { call_id: call.id, user_id: speaker.user.id },
    { call_id: call.id, user_id: listener.user.id },
  ]);
  if (passErr) throw passErr;
  const { data: started, error: startErr } = await speakerClient.rpc('lg_start_round', {
    p_conversation_id: conversationId,
    p_partner_id: listener.user.id,
    p_speaker_rating: 8,
  });
  if (startErr || !started) throw startErr ?? new Error('lg_start_round failed');
  const round = (started as { round: { id: string; thread_root_id: string } }).round;
  return { conversationId, callId: call.id, rootId: round.thread_root_id, roundId: round.id, speakerClient, listenerClient };
}

/** The round from request to End round, in real browsers on the thread page. `watcher` sees the journey only. */
async function playRound(browser: Browser, conversationId: string, calls: string[], people: { speaker: TestUser; listener: TestUser; watcher?: TestUser }) {
  const contexts: BrowserContext[] = [];
  try {
    const newPage = async (user: TestUser) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      contexts.push(ctx);
      const page = await ctx.newPage();
      await setTestSession(page, user.email);
      return page;
    };
    const pageA = await newPage(people.speaker);
    const pageB = await newPage(people.listener);
    const pageC = people.watcher ? await newPage(people.watcher) : null;
    const pages = [pageA, pageB, ...(pageC ? [pageC] : [])];
    // Warm the chat page first (the dev server's cold compile, the session): the call here is a row with nobody in the
    // engine, and the server ends such a call, and its round, within about a minute. So the round starts only afterwards.
    await Promise.all(pages.map((p) => p.goto(`/chats/c/${conversationId}`)));
    for (const p of pages) await expect(p.getByRole('button', { name: 'Call', exact: true })).toBeVisible({ timeout: 90_000 });
    // Leave the app while the call row is created, so no open page of the app reacts to a call nobody is in.
    await Promise.all(pages.map((p) => p.goto('about:blank')));
    const fx = await seedRound(conversationId, people.speaker, people.listener, calls);
    const threadUrl = `/chats/c/${fx.conversationId}/t/${fx.rootId}`;
    await Promise.all(pages.map((p) => p.goto(threadUrl)));

    await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: 20_000 });
    await expect(pageA.getByTestId('listening-waiting-cancel')).toBeVisible();
    await expect(pageB.getByTestId('listening-not-now')).toBeVisible({ timeout: 20_000 });
    await expect(pageB.getByTestId('listening-round-thread').getByRole('textbox')).toHaveCount(0);

    // This thread page is outside a call, so accept through the RPC.
    const { error: accErr } = await fx.listenerClient.rpc('lg_accept_round', { p_round_id: fx.roundId });
    if (accErr) throw accErr;

    await expect(pageB.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: 20_000 });
    // From the yes on, both can end it (P1857, D8).
    await expect(pageB.getByTestId('listening-end-round-button')).toBeVisible();
    await expect(pageA.getByTestId('listening-answered-hidden')).toBeVisible({ timeout: 20_000 });

    // The listener rates through the UI: the slider starts in the middle, one step left is 4.
    await pageB.getByTestId('listening-listener-rating-card').getByRole('slider').focus();
    await pageB.keyboard.press('ArrowLeft');
    await pageB.getByRole('button', { name: 'Submit' }).click();
    for (const p of [pageA, pageB, ...(pageC ? [pageC] : [])]) {
      await expect(p.getByTestId('listening-journey-section')).toBeVisible({ timeout: 20_000 });
    }
    await expect(pageA.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 20_000 });
    await expect(pageB.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 20_000 });
    if (pageC) {
      // A third member sees the journey and has no slider of their own.
      await expect(pageC.getByRole('slider')).toHaveCount(0);
      await expect(pageC.getByTestId('listening-end-round-button')).toHaveCount(0);
    }

    // Both sliders to 10: the speaker through the RPC, the listener by dragging their own.
    const { error: s1 } = await fx.speakerClient.rpc('lg_update_slider', { p_round_id: fx.roundId, p_value: 10 });
    if (s1) throw s1;
    await expect(pageB.getByTestId('journey-row').first()).toBeVisible({ timeout: 20_000 });
    const box = (await pageB.getByRole('slider').boundingBox())!;
    await pageB.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
    await pageB.mouse.down();
    for (let i = 1; i <= 12; i += 1) await pageB.mouse.move(box.x + box.width * (0.5 + i * 0.05), box.y + box.height / 2);
    await pageB.mouse.up();
    await expect(pageB.getByTestId('listening-verified-10')).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => {
      const { data } = await supabaseAdmin.from('call_listening_rounds').select('listener_slider').eq('id', fx.roundId).single();
      return (data as { listener_slider: number | null } | null)?.listener_slider;
    }, { timeout: 20_000 }).toBe(10);
    await expect(pageA.getByTestId('listening-verified-10'), 'speaker sees the 10/10 view').toBeVisible({ timeout: 20_000 });
    if (pageC) {
      // The 10/10 view with End round belongs to the two players; a third member keeps the journey, with no button or slider.
      await expect(pageC.getByTestId('listening-journey-section')).toBeVisible();
      await expect(pageC.getByTestId('listening-verified-10')).toHaveCount(0);
      await expect(pageC.getByRole('slider')).toHaveCount(0);
      await expect(pageC.getByTestId('listening-end-round-main')).toHaveCount(0);
    }

    await pageB.getByTestId('listening-end-round-main').click();
    for (const p of [pageA, pageB, ...(pageC ? [pageC] : [])]) await expect(p.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 20_000 });

    // The server's own record: the round is ended with a verified 10, and its result line is in this chat.
    await expect.poll(async () => {
      const { data } = await supabaseAdmin.from('call_listening_rounds').select('status, verified_10_at').eq('id', fx.roundId).single();
      const r = data as { status: string; verified_10_at: string | null } | null;
      return r ? `${r.status}:${r.verified_10_at ? 'verified' : 'unverified'}` : null;
    }, { timeout: 20_000 }).toBe('ended:verified');
    await expect.poll(async () => {
      const { data } = await supabaseAdmin
        .from('chat_messages')
        .select('id')
        .eq('conversation_id', fx.conversationId)
        .eq('system_kind', 'listening_round');
      return (data ?? []).length;
    }, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
}

test.describe('P1776 real rounds in one-on-one and group chats against TEST Supabase', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 });

  const users: TestUser[] = [];
  const convIds: string[] = [];
  const callIds: string[] = [];
  let org: TestOrganization | null = null;
  let A: TestUser, B: TestUser, C: TestUser;

  test.beforeAll(async () => {
    if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL)) {
      throw new Error('p1776-listening-chat-calls: VITE_SUPABASE_URL is not the TEST server; refusing to run');
    }
    const tag = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    A = await createTestUser({ name: `P1776 Speaker ${tag}` });
    users.push(A);
    B = await createTestUser({ name: `P1776 Listener ${tag}` });
    users.push(B);
    C = await createTestUser({ name: `P1776 Watcher ${tag}` });
    users.push(C);
  });

  test.afterAll(async () => {
    const ids = users.map((u) => u.user.id);
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    if (ids.length) await purgeChatFor(ids, convIds).catch(() => {});
    if (org?.id) await deleteTestOrganization(org.id).catch(() => {});
    for (const id of ids) await deleteTestUser(id).catch(() => {});
  });

  test('one-on-one chat: both say yes, the round runs to 10/10 and ends, and the result is in the dm', async ({ browser }) => {
    // start_dm refuses strangers, so the dm row is seeded directly, as the integration test does.
    const [lo, hi] = [A.user.id, B.user.id].sort();
    const { data: dm, error } = await supabaseAdmin
      .from('chat_conversations')
      .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: A.user.id, last_message_at: new Date().toISOString() })
      .select('id')
      .single();
    if (error || !dm) throw error ?? new Error('dm insert failed');
    convIds.push(dm.id);
    await playRound(browser, dm.id, callIds, { speaker: A, listener: B });
  });

  test('group chat: two members play while a third watches the thread', async ({ browser }) => {
    org = await createTestOrganization({ name: `P1776 e2e org ${Date.now()}`, visibility: 'public' });
    for (const u of [A, B, C]) await createTestMembership(org.id, u.user.id);
    // The group chat is ensured when a member asks for their chats.
    const cA = await signedIn(A);
    await cA.rpc('get_my_chats');
    const { data: group } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org.id).single();
    if (!group) throw new Error('group conversation not created');
    convIds.push(group.id);
    await playRound(browser, group.id, callIds, { speaker: A, listener: B, watcher: C });
  });
});

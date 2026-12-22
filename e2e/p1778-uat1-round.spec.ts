/**
 * @file p1778-uat1-round.spec.ts
 * @description P1778 UAT 1 in real browsers against TEST, two parties, at 375x667, 320x640 and 1280x800.
 * A round on a story topic (a badge giver speaks, the Listener holds "unsure" on the understanding point):
 *  1. waiting to accept: the story card (one line that opens on a tap on a phone or a short window);
 *  2. during the round: the card for both, the points' position buttons, no other stories under them;
 *  3. at 10/10: both see why there is no badge; only the Listener has the agree control;
 *  4. the Listener agrees on the spot: both screens show "Badge point earned!" without leaving 10/10; one badge row;
 *  5. the earned link opens the badge page and Back returns to the round.
 * This thread page is not a real call (no media engine), so "the call keeps running" is not shown here.
 * Refuses to run unless VITE_SUPABASE_URL is the TEST server.
 */
import { test, expect, type BrowserContext, type Page, type Browser } from '@playwright/test';
import fs from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { purgeChatFor } from './helpers/test-chat';

const SHOTS = 'test-results/p1778-uat1-shots';
const VIEWPORTS = [[375, 667], [320, 640], [1280, 800]] as const;

const URL = () => process.env.VITE_SUPABASE_URL!;
const ANON = () => process.env.VITE_SUPABASE_ANON_KEY!;

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL(), ANON(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------
// Layout assertions
// ---------------------------------------------------------------------------------------------------------------------

/** Waits until two reads 300ms apart agree (the panel sizes itself after the first paint). */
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

async function expectNoOverflow(page: Page, w: number, what: string) {
  const m = await settled(page, () => page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })));
  expect(m.scrollWidth, `${what}: scrollWidth ${m.scrollWidth} vs innerWidth ${m.innerWidth}`).toBeLessThanOrEqual(m.innerWidth);
  expect(m.innerWidth, `${what}: viewport width`).toBe(w);
}

/** The element's box sits inside the window's width (its height may scroll). */
async function expectInsideWidth(page: Page, testId: string, w: number, what: string) {
  const el = page.getByTestId(testId).first();
  await expect(el, `${what}: ${testId} visible`).toBeVisible();
  const box = await settled(page, () => el.boundingBox());
  const ok = box !== null && box.x >= -0.5 && box.x + box.width <= w + 0.5 && box.width > 0;
  expect(ok, `${what}: ${testId} ${JSON.stringify(box)} inside width ${w}`).toBe(true);
}

async function shot(page: Page, w: number, h: number, step: string, who: 'A' | 'B') {
  await page.screenshot({ path: `${SHOTS}/${w}x${h}-${step}-${who}.png` });
}

/** Every checkpoint: no horizontal overflow and the key element inside the width. */
async function checkpoint(page: Page, w: number, h: number, step: string, who: 'A' | 'B', keyTestId: string) {
  const what = `${w}x${h} ${step} ${who}`;
  await expectNoOverflow(page, w, what);
  await expectInsideWidth(page, keyTestId, w, what);
  await shot(page, w, h, step, who);
}

/** P1857 round 11, D123: at every size a story is the one line "See the story", which opens its card. */
async function showTopicCard(page: Page) {
  const line = page.getByTestId('listening-topic-line');
  await expect(line).toBeVisible();
  if ((await line.getAttribute('aria-expanded')) !== 'true') {
    await expect(line).toHaveText('See the story');
    await line.click();
  }
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  await expect(line).toHaveText('Show less');
  await expect(page.getByTestId('listening-round-story-card')).toBeVisible({ timeout: 20_000 });
}

async function hideTopicCard(page: Page) {
  const line = page.getByTestId('listening-topic-line');
  if ((await line.isVisible()) && (await line.getAttribute('aria-expanded')) === 'true') await line.click();
}

// ---------------------------------------------------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------------------------------------------------

test.describe('P1778 UAT 1: a story round, the reason at 10/10, agree on the spot, the badge page', () => {
  test.describe.configure({ mode: 'serial', timeout: 240_000 });

  const users: TestUser[] = [];
  const convIds: string[] = [];
  const callIds: string[] = [];
  const storyIds: string[] = [];
  const pointIds: string[] = [];
  let A: TestUser;
  /** A second author: a point can be linked to only one story per author (story_points_author_point_unique). */
  let A2: TestUser;

  test.beforeAll(async () => {
    if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL)) {
      throw new Error('p1778-uat1-round: VITE_SUPABASE_URL is not the TEST server; refusing to run');
    }
    fs.mkdirSync(SHOTS, { recursive: true });
    const tag = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    A = await createTestUser({ name: `Sam P1778 Speaker ${tag}` });
    users.push(A);
    A2 = await createTestUser({ name: `Max P1778 Author ${tag}` });
    users.push(A2);
    const { error } = await supabaseAdmin.from('profiles').update({ is_certifier: true }).eq('id', A.user.id);
    if (error) throw error;
  });

  test.afterAll(async () => {
    const ids = users.map((u) => u.user.id);
    if (ids.length) await supabaseAdmin.from('badge_points').delete().in('user_id', ids).then(() => {}, () => {});
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    if (ids.length) await purgeChatFor(ids, convIds).catch(() => {});
    if (storyIds.length) await supabaseAdmin.from('stories').delete().in('id', storyIds);
    if (pointIds.length) await supabaseAdmin.from('points').delete().in('id', pointIds);
    for (const id of ids) await deleteTestUser(id).catch(() => {});
  });

  async function mkPoint(systemTags: string[], statement: string): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('points')
      .insert({ statement, first_validator_id: A.user.id, visibility: 'public', system_tags: systemTags })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('point insert failed');
    pointIds.push(data.id);
    return data.id;
  }

  async function mkStory(author: TestUser, content: string, points: string[]): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('stories')
      .insert({ author_id: author.user.id, content, visibility: 'public' })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('story insert failed');
    storyIds.push(data.id);
    for (const p of points) {
      const { error: spErr } = await supabaseAdmin.from('story_points').insert({ story_id: data.id, point_id: p, author_id: author.user.id });
      if (spErr) throw spErr;
    }
    return data.id;
  }

  interface Round {
    B: TestUser;
    listenerFirst: string;
    conversationId: string;
    pointP: string;
    storyS2Text: string;
    roundId: string;
    rootId: string;
    clientA: SupabaseClient;
    clientB: SupabaseClient;
  }

  /** The dm, the points and stories, B's "unsure", both pages warmed, then the call row and a round started with the story topic. */
  async function seed(browser: Browser, contexts: BrowserContext[], w: number, h: number): Promise<Round & { pageA: Page; pageB: Page }> {
    const tag = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const B = await createTestUser({ name: `Lena P1778 Listener ${tag}` });
    users.push(B);

    const [lo, hi] = [A.user.id, B.user.id].sort();
    const { data: dm, error: dmErr } = await supabaseAdmin
      .from('chat_conversations')
      .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: A.user.id, last_message_at: new Date().toISOString() })
      .select('id')
      .single();
    if (dmErr || !dm) throw dmErr ?? new Error('dm insert failed');
    convIds.push(dm.id);

    // P is the understanding point (tag + version); Q is a second public point without the tag.
    const pointP = await mkPoint(['understanding', 'v1'], `P1778 UAT1 understanding point ${tag}`);
    const pointQ = await mkPoint(['v2'], `P1778 UAT1 second point ${tag}`);
    const storyS = await mkStory(A, `P1778 UAT1 round story ${tag}`, [pointP, pointQ]);
    const storyS2Text = `P1778 UAT1 other story ${tag}`;
    await mkStory(A2, storyS2Text, [pointP]);
    await supabaseAdmin.from('point_positions').delete().eq('point_id', pointP).eq('user_id', B.user.id);
    const { error: posErr } = await supabaseAdmin.from('point_positions').insert({ point_id: pointP, user_id: B.user.id, position: 'unsure' });
    if (posErr) throw posErr;

    const newPage = async (user: TestUser) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      contexts.push(ctx);
      const page = await ctx.newPage();
      await setTestSession(page, user.email);
      return page;
    };
    const pageA = await newPage(A);
    const pageB = await newPage(B);
    const pages = [pageA, pageB];

    // Warm the chat page first (cold compile, the session); the call here is a row with nobody in the engine, which the
    // server ends within about a minute, so the round starts only afterwards. Leave the app while the row is created.
    await Promise.all(pages.map((p) => p.goto(`/chats/c/${dm.id}`)));
    for (const p of pages) await expect(p.getByRole('button', { name: 'Call', exact: true })).toBeVisible({ timeout: 90_000 });
    await Promise.all(pages.map((p) => p.goto('about:blank')));

    const [clientA, clientB] = await Promise.all([signedIn(A), signedIn(B)]);
    for (const c of [clientA, clientB]) {
      const { error } = await c.rpc('lg_set_chat_optin', { p_conversation_id: dm.id, p_opted_in: true });
      if (error) throw error;
    }
    const { data: call, error: callErr } = await supabaseAdmin
      .from('chat_calls')
      // Answered, so the ring timeout (a minute) does not end the call, and with it the round, while the steps run.
      .insert({ conversation_id: dm.id, started_by: A.user.id, answered_at: new Date().toISOString(), ends_at: new Date(Date.now() + 90 * 60 * 1000).toISOString() })
      .select('id')
      .single();
    if (callErr || !call) throw callErr ?? new Error('call insert failed');
    callIds.push(call.id);
    const { error: passErr } = await supabaseAdmin.from('chat_call_passes').insert([
      { call_id: call.id, user_id: A.user.id },
      { call_id: call.id, user_id: B.user.id },
    ]);
    if (passErr) throw passErr;
    const { data: started, error: startErr } = await clientA.rpc('lg_start_round', {
      p_conversation_id: dm.id,
      p_partner_id: B.user.id,
      p_speaker_rating: 8,
      p_point_id: null,
      p_story_id: storyS,
    });
    if (startErr || !started) throw startErr ?? new Error('lg_start_round failed');
    const round = (started as { round: { id: string; thread_root_id: string } }).round;

    await Promise.all(pages.map((p) => p.goto(`/chats/c/${dm.id}/t/${round.thread_root_id}`)));
    return { B, listenerFirst: 'Lena', conversationId: dm.id, pointP, storyS2Text, roundId: round.id, rootId: round.thread_root_id, clientA, clientB, pageA, pageB };
  }

  for (const [w, h] of VIEWPORTS) {
    test(`${w}x${h}: story card in every step, the reason at 10/10, agree on the spot, the badge page and back`, async ({ browser }) => {
      const contexts: BrowserContext[] = [];
      try {
        const fx = await seed(browser, contexts, w, h);
        const { pageA, pageB } = fx;

        // The windows are the size asked for.
        for (const p of [pageA, pageB]) expect(await p.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight })), 'window size').toEqual({ w, h });

        // ---- 1. Waiting to accept --------------------------------------------------------------------------------------
        await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: 30_000 });
        await expect(pageB.getByTestId('listening-not-now')).toBeVisible({ timeout: 30_000 });
        await expect(pageA.getByTestId('listening-round-topic')).toBeVisible({ timeout: 20_000 });
        await expect(pageB.getByTestId('listening-round-topic')).toBeVisible({ timeout: 20_000 });
        for (const [p, who] of [[pageA, 'A'], [pageB, 'B']] as const) {
          await expect(p.getByTestId('listening-round-topic'), `${who}: nothing of the story before it is opened`).toHaveText('See the story');
          await expect(p.getByTestId('listening-round-story-card'), `${who}: the card is closed behind the line`).toBeHidden();
          await checkpoint(p, w, h, 'waiting-line', who, 'listening-topic-line');
        }
        for (const [p, who] of [[pageA, 'A'], [pageB, 'B']] as const) {
          await showTopicCard(p);
          await checkpoint(p, w, h, 'waiting-card', who, 'listening-round-story-card');
        }
        // The card scrolls inside its own area: with it open, Cancel and Not now stay on screen (spec, P1767's rule).
        await expect(pageA.getByTestId('listening-waiting-cancel'), 'A: Cancel stays on screen with the card open').toBeInViewport({ ratio: 1 });
        await expect(pageB.getByTestId('listening-not-now'), 'B: Not now stays on screen with the card open').toBeInViewport({ ratio: 1 });

        // ---- accept (the strap pull is the call tile's gesture; this page is outside a call) and the Listener rates in the UI ----
        const { error: accErr } = await fx.clientB.rpc('lg_accept_round', { p_round_id: fx.roundId });
        if (accErr) throw accErr;
        await expect(pageB.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: 30_000 });
        await expect(pageA.getByTestId('listening-answered-hidden')).toBeVisible({ timeout: 30_000 });
        await showTopicCard(pageB);
        await expect(pageB.getByRole('button', { name: 'Submit' }), 'B: Submit stays on screen with the card open').toBeInViewport({ ratio: 1 });
        await pageB.getByTestId('listening-listener-rating-card').getByRole('slider').focus();
        await pageB.keyboard.press('ArrowLeft');
        await pageB.getByRole('button', { name: 'Submit' }).click();
        for (const p of [pageA, pageB]) await expect(p.getByTestId('listening-journey-section')).toBeVisible({ timeout: 30_000 });
        await expect(pageA.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 30_000 });
        await expect(pageB.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 30_000 });

        // ---- 2. During the round, before 10/10 ---------------------------------------------------------------------------
        for (const [p, who] of [[pageA, 'A'], [pageB, 'B']] as const) {
          await showTopicCard(p);
          const card = p.getByTestId('listening-round-story-card');
          // The linked points start collapsed (founder UAT 2026-12-08); opened, each carries the position buttons (P and Q).
          await expect(card.getByTestId('agree-group'), `${who}: points collapsed by default`).toHaveCount(0);
          const expander = card.getByTestId('feed-story-point-expander');
          if ((await expander.getAttribute('aria-expanded')) !== 'true') await expander.click();
          await expect(card.getByTestId('agree-group'), `${who}: position buttons on the linked points`).toHaveCount(2, { timeout: 20_000 });
          // No other stories under the points (founder UAT 2026-12-08), though P has one.
          await expect(card.getByRole('button', { name: /^\d+ stor(y|ies)$/ }), `${who}: no stories toggle`).toHaveCount(0);
          await expect(card.getByText(fx.storyS2Text)).toHaveCount(0);
          await checkpoint(p, w, h, 'round-card', who, 'listening-round-story-card');
          await hideTopicCard(p);
        }

        // ---- 10/10: the Speaker through the RPC, the Listener by dragging their own slider ----
        const { error: s1 } = await fx.clientA.rpc('lg_update_slider', { p_round_id: fx.roundId, p_value: 10 });
        if (s1) throw s1;
        await expect(pageB.getByTestId('journey-row').first()).toBeVisible({ timeout: 30_000 });
        const slider = pageB.getByRole('slider');
        await slider.scrollIntoViewIfNeeded();
        const box = (await slider.boundingBox())!;
        await pageB.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
        await pageB.mouse.down();
        for (let i = 1; i <= 12; i += 1) await pageB.mouse.move(box.x + box.width * Math.min(0.5 + i * 0.05, 1), box.y + box.height / 2);
        await pageB.mouse.up();
        await expect(pageB.getByTestId('listening-verified-10')).toBeVisible({ timeout: 30_000 });
        await expect(pageA.getByTestId('listening-verified-10'), 'speaker sees the 10/10 view').toBeVisible({ timeout: 30_000 });

        // P1857 round 11, D124: at 10/10 what the round was about goes; the badge's point stays while the Listener can agree.
        for (const p of [pageA, pageB]) await expect(p.getByTestId('listening-round-topic')).toHaveCount(0);

        // ---- 3. 10/10 with B "unsure": both see the reason; only B has the agree control ----
        const reasonA = pageA.getByTestId('listening-badge-reason');
        const reasonB = pageB.getByTestId('listening-badge-reason');
        await expect(reasonA).toHaveText(`No badge point: ${fx.listenerFirst} hasn't agreed with this point yet`, { timeout: 30_000 });
        await expect(reasonB).toHaveText("No badge point: you haven't agreed with this point yet", { timeout: 30_000 });
        await expect(pageB.getByTestId('listening-badge-agree-open')).toBeVisible({ timeout: 20_000 });
        await expect(pageA.getByTestId('listening-badge-agree-open'), 'the Speaker has no agree control').toHaveCount(0);
        await expect(pageA.getByTestId('listening-badge-agree')).toHaveCount(0);
        await checkpoint(pageA, w, h, 'ten-reason', 'A', 'listening-badge-reason');
        await checkpoint(pageB, w, h, 'ten-reason', 'B', 'listening-badge-agree-open');

        // ---- 4. B opens the point and agrees on the spot ----
        await pageB.getByTestId('listening-badge-agree-open').click();
        const agreeBox = pageB.getByTestId('listening-badge-agree');
        await expect(agreeBox.getByTestId('agree-group')).toBeVisible({ timeout: 20_000 });
        await agreeBox.getByTestId('agree-group').scrollIntoViewIfNeeded();
        await checkpoint(pageB, w, h, 'agree-open', 'B', 'listening-badge-agree');
        await agreeBox.getByRole('button', { name: /^agree\b/i }).click();

        const earned = 'Badge point earned! 1/9 clarity points verified';
        await expect(pageB.getByText(earned), 'B sees the badge earned at 10/10').toBeVisible({ timeout: 25_000 });
        await expect(pageA.getByText(earned), "A's page learns through realtime, still at 10/10").toBeVisible({ timeout: 25_000 });
        for (const p of [pageA, pageB]) {
          await expect(p.getByTestId('listening-verified-10'), 'still at 10/10').toBeVisible();
          await expect(p.getByTestId('listening-badge-reason'), 'the reason line is gone').toHaveCount(0);
        }
        const { data: badges, error: badgeErr } = await supabaseAdmin
          .from('badge_points')
          .select('id, round_id, user_id, verified_by, session_id')
          .eq('user_id', fx.B.user.id)
          .eq('point_id', fx.pointP);
        expect(badgeErr).toBeNull();
        expect(badges, 'exactly one badge row for B on P, from this round').toHaveLength(1);
        expect(badges![0]).toMatchObject({ round_id: fx.roundId, verified_by: A.user.id, session_id: null });
        for (const [p, who] of [[pageA, 'A'], [pageB, 'B']] as const) {
          await p.getByText(earned).scrollIntoViewIfNeeded();
          await checkpoint(p, w, h, 'earned', who, 'listening-verified-10');
        }

        // ---- 5. The earned link opens the badge page; Back returns to the round ----
        const threadPath = `/chats/c/${fx.conversationId}/t/${fx.rootId}`;
        const link = pageB.getByTestId('badge-earned-link');
        await link.scrollIntoViewIfNeeded();
        await expectInsideWidth(pageB, 'badge-earned-link', w, `${w}x${h} earned link B`);
        const linkBox = (await link.boundingBox())!;
        expect(linkBox.height, 'earned link touch target >= 40px').toBeGreaterThanOrEqual(39.5);
        await link.click();
        await expect(pageB).toHaveURL(/\/badge$/, { timeout: 20_000 });
        expect(new globalThis.URL(pageB.url()).pathname.endsWith('/badge')).toBe(true);
        await expect(pageB.getByText('Your Badge', { exact: true }), 'the badge page renders for its owner').toBeVisible({ timeout: 30_000 });
        await expectNoOverflow(pageB, w, `${w}x${h} badge page B`);
        await shot(pageB, w, h, 'badge-page', 'B');

        await pageB.goBack();
        await expect(pageB).toHaveURL(new RegExp(`${threadPath}$`), { timeout: 20_000 });
        await expect(pageB.getByTestId('listening-verified-10'), 'the round at 10/10 is shown again').toBeVisible({ timeout: 30_000 });
        await expect(pageB.getByText(earned)).toBeVisible({ timeout: 20_000 });
        await expectNoOverflow(pageB, w, `${w}x${h} back on the round B`);
        await shot(pageB, w, h, 'back-on-round', 'B');

        // ---- 6. End round so the next viewport starts clean ----
        const endMain = pageB.getByTestId('listening-end-round-main');
        if (await endMain.count()) await endMain.click();
        else await pageB.getByTestId('listening-end-round-button').click();
        for (const p of [pageA, pageB]) await expect(p.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 30_000 });
        await expect.poll(async () => {
          const { data } = await supabaseAdmin.from('call_listening_rounds').select('status').eq('id', fx.roundId).single();
          return (data as { status: string } | null)?.status;
        }, { timeout: 20_000 }).toBe('ended');
      } finally {
        await Promise.all(contexts.map((c) => c.close()));
      }
    });
  }
});

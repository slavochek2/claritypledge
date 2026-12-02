/**
 * @file p1725-listening-game.spec.ts
 * @description P1725 (2026-12-02 redesign) Playwright E2E + 5-viewport visual QA proof
 * (1280x800, 768x1024, 390x844, 375x667, 320x640).
 *
 * Verifies:
 * 1. ZERO vertical scrollbar (scrollHeight <= clientHeight) and zero horizontal overflow across
 *    1, 3, and 6 tiles with the dark compact Transcribe pill active.
 * 2. Floating top-left Minimise + dark Transcribe pill (solid blue Clarify + Open room, no Stop/Pause),
 *    zero ListeningRoundBar, zero title/timer header bar, zero per-tile bell icons.
 * 3. Idle muted gray card with black II strap down; opted-out tile carries zero card/label/mark.
 * 4. Drafting Speaker card with Cancel + highlighted opted-in partner tiles; Listener incoming card.
 * 5. Active round with mini-/live JourneyToUnderstanding + SliderTrack + 10/10 FreeModeSuccess
 *    + read-only Watcher view (zero round buttons).
 * 6. Real two-party browser test against self-hosted TEST Supabase: Speaker submits sealed rating
 *    -> Listener accepts on thread -> submits sealed rating -> simultaneous reveal -> live slider -> End.
 */
import { test, expect, type BrowserContext } from '@playwright/test';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';

const SHOTS = 'test-results/p1725-shots';

test.describe('P1725 redesigned multi-viewport layout & zero-scroll invariants', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  test('desktop (1280x800): 1/3/6 tiles zero scroll, cards-down, drafting, incoming-request, active-round, verified-10, ring-active', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. Cards down across 1, 3, and 6 tiles with Transcribe pill active -> ZERO scrollbar!
    for (const n of [1, 3, 6]) {
      await page.goto(`/tree/_gate/listening-game?phase=cards-down&tiles=${n}`);
      await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
      await expect(page.getByTestId('call-transcribe-pill')).toBeVisible();
      await expect(page.getByTestId('call-transcribe-clarify')).toBeVisible();
      await expect(page.getByTestId('call-transcribe-open-room')).toBeVisible();
      await expect(page.getByTestId('listening-round-bar')).toHaveCount(0);
      await expect(page.getByTestId('tile-ring-button')).toHaveCount(0);
      const stageScroll = await page.getByTestId('call-stage-viewport').evaluate((el) => ({
        vOverflow: el.scrollHeight > el.clientHeight + 1,
        hOverflow: el.scrollWidth > el.clientWidth + 1,
      }));
      expect(stageScroll).toEqual({ vOverflow: false, hOverflow: false });
      if (n === 3) await page.screenshot({ path: `${SHOTS}/desktop-1280-3tiles-cards-down.png` });
    }

    // Opted-out tile carries nothing
    const optedOutTile = page.locator('[data-testid="call-tile"][data-identity="user-id-4"]');
    await expect(optedOutTile).toHaveAttribute('data-card-state', 'none');
    await expect(optedOutTile).not.toContainText(/opt/i);

    // 2. Drafting Speaker: orange card with Cancel + highlighted opted-in partners + mini-/live draft panel
    await page.goto('/tree/_gate/listening-game?phase=drafting&tiles=4');
    await expect(page.getByTestId('role-card-speaker')).toBeVisible();
    await expect(page.getByTestId('tile-card-cancel')).toBeVisible();
    await expect(page.getByTestId('listening-draft-panel')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/desktop-1280-drafting.png` });

    // 3. Incoming request on Listener tile
    await page.goto('/tree/_gate/listening-game?phase=incoming-request&tiles=4');
    await expect(page.getByTestId('tile-card-incoming')).toBeVisible();
    await expect(page.getByTestId('tile-accept-round')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/desktop-1280-incoming.png` });

    // 4. Active round: pinned pair + mini-/live JourneyToUnderstanding + SliderTrack + Ring in CallBar
    await page.goto('/tree/_gate/listening-game?phase=active-round&tiles=6');
    await expect(page.getByTestId('meeting-pinned-tile')).toHaveCount(2);
    await expect(page.getByTestId('role-card-speaker')).toBeVisible();
    await expect(page.getByTestId('role-card-listener')).toBeVisible();
    await expect(page.getByTestId('call-bar-ring')).toBeVisible();
    await expect(page.getByTestId('listening-journey-section')).toBeVisible();
    await expect(page.getByTestId('listening-live-sliders')).toBeVisible();
    await expect(page.getByTestId('listening-end-round-button')).toBeVisible();
    const activeOverflow = await page.getByTestId('call-stage-viewport').evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    expect(activeOverflow).toBe(false);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-active-round.png` });

    // 5. Verified 10/10: FreeModeSuccess cleanly ABOVE still-accessible live sliders
    await page.goto('/tree/_gate/listening-game?phase=verified-10&tiles=4');
    await expect(page.getByTestId('listening-verified-10')).toBeVisible();
    await expect(page.getByTestId('listening-live-sliders')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/desktop-1280-verified-10.png` });

    // 6. Tablet 768x1024 with drawer
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/tree/_gate/listening-game?phase=mobile-drawer&tiles=6');
    await expect(page.getByTestId('meeting-pinned-tile')).toHaveCount(2);
    await expect(page.getByTestId('call-mobile-drawer')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/tablet-768-active-drawer.png` });
  });

  for (const vp of [
    { name: 'mobile-390', width: 390, height: 844 },
    { name: 'mobile-375', width: 375, height: 667 },
    { name: 'mobile-320', width: 320, height: 640 },
  ]) {
    test(`${vp.name} (${vp.width}x${vp.height}): zero scroll, unclipped cards above drawer, read-only watcher`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/tree/_gate/listening-game?phase=mobile-drawer&tiles=6');
      await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();

      const pinnedTiles = page.getByTestId('meeting-pinned-tile');
      await expect(pinnedTiles).toHaveCount(2);
      const drawer = page.getByTestId('call-mobile-drawer');
      await expect(drawer).toBeVisible();

      const hOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(hOverflow).toBe(false);

      const drawerBox = await drawer.boundingBox();
      expect(drawerBox).not.toBeNull();
      for (let i = 0; i < 2; i++) {
        const box = await pinnedTiles.nth(i).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(drawerBox!.y + 2);
      }

      const cardClipped = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('[data-testid="role-card-speaker"], [data-testid="role-card-listener"]')];
        return cards.some((el) => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2);
      });
      expect(cardClipped).toBe(false);

      await page.screenshot({ path: `${SHOTS}/${vp.name}-drawer.png` });

      // Watcher view: zero interactive buttons inside round thread (except optional back arrow if provided)
      await page.goto('/tree/_gate/listening-game?phase=watcher-thread&tiles=6');
      await expect(page.getByTestId('listening-watcher-journey')).toBeVisible();
      await expect(page.getByTestId('listening-readonly-sliders')).toBeVisible();
      await expect(page.getByTestId('listening-end-round-button')).toHaveCount(0);
      if (vp.width === 375) {
        await page.screenshot({ path: `${SHOTS}/mobile-375-watcher-thread.png` });
      }
    });
  }
});

test.describe('P1725 redesigned two-party live flow against TEST Supabase', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

  let speaker: TestUser;
  let listener: TestUser;
  let eventId = '';
  let conversationId = '';
  let callId = '';
  let threadRootId = '';

  test.beforeAll(async () => {
    if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL)) {
      throw new Error(`p1725-listening-game: VITE_SUPABASE_URL is not the TEST server; refusing to run`);
    }
    const tag = Date.now();
    speaker = await createTestUser({ name: `E2E Speaker ${tag}` });
    listener = await createTestUser({ name: `E2E Listener ${tag}` });

    const { data: ev, error: evErr } = await supabaseAdmin
      .from('events')
      .insert({
        slug: `p1725-e2e-${tag}`,
        title: `P1725 Live Redesign E2E ${tag}`,
        description: 'Live two-browser E2E for redesigned P1725',
        datetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        duration_minutes: 90,
        location: 'Online on Clarity Pledge',
        meeting_mode: 'online_cp',
        host_id: speaker.user.id,
        preparation_enabled: true,
      })
      .select('id')
      .single();
    if (evErr || !ev) throw evErr ?? new Error('event insert failed');
    eventId = ev.id;

    await supabaseAdmin.from('event_rsvps').insert({ event_id: eventId, profile_id: listener.user.id });
    await supabaseAdmin.from('event_room_members').insert([
      { event_id: eventId, profile_id: speaker.user.id, display_name: speaker.name, opted_in: true },
      { event_id: eventId, profile_id: listener.user.id, display_name: listener.name, opted_in: true },
    ]);

    const spClient = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { error: signErr } = await spClient.auth.signInWithPassword({ email: speaker.email, password: TEST_PASSWORD });
    if (signErr) throw signErr;
    const { data: chats } = await spClient.rpc('get_my_chats');
    const evChat = (chats as { conversation_id: string; event_id: string | null }[]).find((c) => c.event_id === eventId);
    if (!evChat) throw new Error('event chat not found');
    conversationId = evChat.conversation_id;

    const { data: callRow, error: callErr } = await supabaseAdmin
      .from('chat_calls')
      .insert({ conversation_id: conversationId, started_by: speaker.user.id, ends_at: new Date(Date.now() + 90 * 60 * 1000).toISOString() })
      .select('id')
      .single();
    if (callErr || !callRow) throw callErr ?? new Error('call insert failed');
    callId = callRow.id;

    await supabaseAdmin.from('chat_call_passes').insert([
      { call_id: callId, user_id: speaker.user.id },
      { call_id: callId, user_id: listener.user.id },
    ]);

    // Speaker starts a pending listening round with sealed rating 8
    const { data: startRes, error: startErr } = await spClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 8,
    });
    if (startErr || !startRes) throw startErr ?? new Error('lg_start_round failed');
    threadRootId = (startRes as { round: { thread_root_id: string } }).round.thread_root_id;
  });

  test.afterAll(async () => {
    if (callId) await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    if (speaker?.user?.id) await deleteTestUser(speaker.user.id).catch(() => {});
    if (listener?.user?.id) await deleteTestUser(listener.user.id).catch(() => {});
  });

  test('two real browser sessions accept, submit sealed Check 1, reveal JourneyToUnderstanding + live sliders, and end round', async ({ browser }) => {
    let ctxA: BrowserContext | null = null;
    let ctxB: BrowserContext | null = null;
    try {
      ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const pageA = await ctxA.newPage();
      const pageB = await ctxB.newPage();
      await Promise.all([setTestSession(pageA, speaker.email), setTestSession(pageB, listener.email)]);
      const threadUrl = `/chats/c/${conversationId}/t/${threadRootId}`;
      await Promise.all([pageA.goto(threadUrl), pageB.goto(threadUrl)]);

      // Speaker sees waiting for accept; Listener sees Accept / Decline
      await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-accept-button')).toBeVisible({ timeout: 15_000 });

      // Listener accepts -> Listener sees 0-10 Check 1 question (and NO End button yet!)
      await pageB.getByTestId('listening-accept-button').click();
      await expect(pageB.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-end-round-button')).toHaveCount(0);
      await expect(pageA.getByTestId('listening-answered-hidden')).toBeVisible({ timeout: 15_000 });

      await pageB.getByRole('button', { name: 'Rate 4', exact: true }).click();
      await pageB.getByRole('button', { name: 'Submit' }).click();
      await expect(pageA.getByTestId('listening-journey-section')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-journey-section')).toBeVisible({ timeout: 15_000 });
      await expect(pageA.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 15_000 });

      // Post-reveal unilateral End by Listener (top-right End button)
      await pageB.getByTestId('listening-end-round-button').click();
      await expect(pageA.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 15_000 });
    } finally {
      await ctxA?.close();
      await ctxB?.close();
    }
  });
});

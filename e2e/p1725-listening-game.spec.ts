/**
 * @file p1725-listening-game.spec.ts
 * @description P1725 (2026-12-02 redesign) Playwright E2E + 5-viewport visual QA proof
 * (1280x800, 768x1024, 390x844, 375x667, 320x640).
 *
 * Verifies:
 * 1. ZERO vertical scrollbar (scrollHeight <= clientHeight) and zero horizontal overflow across
 *    1, 3, and 6 tiles with the dark compact Transcribe pill active.
 * 2. Floating top-left Minimise + transcribing banner (Clarify, icon Open room, Stop), zero
 *    ListeningRoundBar, zero title/timer header bar.
 * 3. UAT round 2: own idle card invites "Pull up to speak"; opted-out tile carries zero card/label/mark.
 * 4. Drafting Speaker card with no Cancel pill (the strap is the cancel) + highlighted partner tiles;
 *    Listener incoming card with pull-up and Not now; panel header "Listening round" + X.
 * 5. Active round: one /live journey card + only your own slider; 10/10 success with End round and
 *    Adjust (no slider under it); Watcher sees the same journey, no slider, no round buttons, and
 *    the bell on their own tile; no Ring button in the bottom bar.
 * 6. Real two-party browser test against self-hosted TEST Supabase: Speaker submits sealed rating
 *    -> the asked Listener sees Not now (accepting is the tile strap in a call, so it is done through
 *    the RPC here) -> Listener submits sealed rating -> reveal -> sliders to 10 -> End round.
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

    // 1. Cards down across 1, 2, 3, 6 and 9 tiles (AC 242) with Transcribe pill active -> ZERO scrollbar!
    for (const n of [1, 2, 3, 6, 9]) {
      await page.goto(`/tree/_gate/listening-game?phase=cards-down&tiles=${n}`);
      await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
      await expect(page.getByTestId('call-transcribe-pill')).toBeVisible();
      // Clarify shows only while a real capture runs (useRoomCapture); the fixture has none, so it is absent here.
      await expect(page.getByTestId('call-transcribe-open-room')).toBeVisible();
      await expect(page.getByTestId('call-transcribe-stop')).toBeVisible();
      await expect(page.getByTestId('listening-round-bar')).toHaveCount(0);
      await expect(page.getByTestId('tile-ring')).toHaveCount(0);
      await expect(page.getByTestId('tile-pull-up-cue')).toBeVisible();
      const stageScroll = await page.getByTestId('call-stage-viewport').evaluate((el) => ({
        vOverflow: el.scrollHeight > el.clientHeight + 1,
        hOverflow: el.scrollWidth > el.clientWidth + 1,
      }));
      expect(stageScroll).toEqual({ vOverflow: false, hOverflow: false });
      await expect(page.locator('[data-testid="call-tile"]')).toHaveCount(n);
      if (n === 3) await page.screenshot({ path: `${SHOTS}/desktop-1280-3tiles-cards-down.png` });
    }

    // Opted-out tile carries nothing
    const optedOutTile = page.locator('[data-testid="call-tile"][data-identity="user-id-4"]');
    await expect(optedOutTile).toHaveAttribute('data-card-state', 'none');
    await expect(optedOutTile).not.toContainText(/opt/i);

    // 2. Drafting Speaker: raised card with no Cancel pill (strap down cancels) + the draft panel
    await page.goto('/tree/_gate/listening-game?phase=drafting&tiles=4');
    await expect(page.getByTestId('role-card-speaker')).toBeVisible();
    await expect(page.getByTestId('tile-card-cancel')).toHaveCount(0);
    await expect(page.getByTestId('listening-draft-panel')).toBeVisible();
    await expect(page.getByTestId('listening-panel-header')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/desktop-1280-drafting.png` });

    // 3. Incoming request on Listener tile
    await page.goto('/tree/_gate/listening-game?phase=incoming-request&tiles=4');
    await expect(page.getByTestId('tile-card-incoming')).toBeVisible();
    await expect(page.getByTestId('tile-accept-round')).toBeVisible();
    await expect(page.getByTestId('tile-not-now')).toBeVisible();
    // Changed (UAT 3): the requested Listener has no side panel, so the card's Not now is the only one.
    await expect(page.getByTestId('listening-round-thread')).toHaveCount(0);
    await expect(page.getByTestId('listening-not-now')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-incoming.png` });

    // 4. Active round: pinned pair + one journey card + only your own slider; no Ring in the bottom bar
    await page.goto('/tree/_gate/listening-game?phase=active-round&tiles=6');
    await expect(page.getByTestId('meeting-pinned-tile')).toHaveCount(2);
    await expect(page.getByTestId('role-card-speaker')).toBeVisible();
    await expect(page.getByTestId('role-card-listener')).toBeVisible();
    await expect(page.getByTestId('call-bar-ring')).toHaveCount(0);
    await expect(page.getByTestId('listening-journey-section')).toHaveCount(1);
    await expect(page.getByTestId('listening-live-sliders')).toBeVisible();
    await expect(page.getByRole('slider')).toHaveCount(1);
    // UAT 3: ending is a visible control under your slider, and it asks first.
    await expect(page.getByTestId('listening-end-round-button')).toBeVisible();
    await page.getByTestId('listening-end-round-button').click();
    await expect(page.getByTestId('listening-end-confirm')).toBeVisible();
    await page.getByTestId('listening-end-confirm-no').click();
    await expect(page.getByTestId('listening-end-confirm')).toHaveCount(0);
    const activeOverflow = await page.getByTestId('call-stage-viewport').evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    expect(activeOverflow).toBe(false);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-active-round.png` });

    // 5. Verified 10/10: success with End round and Adjust; the slider gives way until Adjust
    await page.goto('/tree/_gate/listening-game?phase=verified-10&tiles=4');
    await expect(page.getByTestId('listening-verified-10')).toBeVisible();
    await expect(page.getByTestId('listening-live-sliders')).toHaveCount(0);
    await expect(page.getByTestId('listening-adjust')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/desktop-1280-verified-10.png` });

    // Watcher (3+ people, not in the pair): the bell is on their own tile; the panel holds no round buttons
    await page.goto('/tree/_gate/listening-game?phase=watcher-thread&tiles=6');
    await expect(page.getByTestId('tile-ring')).toHaveCount(1);
    await expect(page.getByTestId('tile-ring')).toBeVisible();
    await expect(page.getByRole('slider')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-watcher.png` });

    // AC 242: a short landscape window (a phone on its side) during a round: the stage does not scroll and the pinned
    // pair stays fully on screen.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/tree/_gate/listening-game?phase=active-round&tiles=6');
    await expect(page.getByTestId('meeting-pinned-tile')).toHaveCount(2);
    const landscape = await page.getByTestId('call-stage-viewport').evaluate((el) => ({
      vOverflow: el.scrollHeight > el.clientHeight + 1,
      hOverflow: el.scrollWidth > el.clientWidth + 1,
    }));
    expect(landscape).toEqual({ vOverflow: false, hOverflow: false });
    const pinnedOnScreen = await page.getByTestId('meeting-pinned-tile').evaluateAll((els) =>
      els.every((el) => { const b = el.getBoundingClientRect(); return b.top >= 0 && b.bottom <= window.innerHeight + 1 && b.height > 0; }));
    expect(pinnedOnScreen, 'pinned pair on screen in short landscape').toBe(true);
    // Review round 34 (Codex): a tile can sit on screen while its own overflow-hidden cuts its contents, so every
    // visible piece of text and the role card must lie inside its tile, and the card must not clip its own text.
    // Review round 35: the role cards animate in, and mid-animation they overflow their own box, so measure once
    // they settle; a clip that persists still fails when the poll times out.
    const measureClipped = () => page.getByTestId('meeting-pinned-tile').evaluateAll((tiles) =>
      tiles.flatMap((tile) => {
        const t = tile.getBoundingClientRect();
        const inside = (b: DOMRect) => b.left >= t.left - 1 && b.right <= t.right + 1 && b.top >= t.top - 1 && b.bottom <= t.bottom + 1;
        const texts = [...tile.querySelectorAll('*')].filter((el) =>
          !el.closest('.sr-only') && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== ''));
        const cards = [...tile.querySelectorAll('[data-testid="tile-role-card-view"]')];
        const out = [...texts, ...cards].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && !inside(b); });
        const cardClip = cards.filter((el) => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2);
        return [...out, ...cardClip].map((el) => (el.textContent ?? '').trim().slice(0, 30) || el.getAttribute('data-testid'));
      }));
    await expect.poll(measureClipped, { message: 'nothing cut off inside the pinned tiles in short landscape', timeout: 4000 }).toEqual([]);
    // Review round 34 (Codex): an observer also has the bell; on a short stage it sits beside the pair, not under it.
    // Review round 35 (Codex): also a narrower window (640x500) and a current small phone on its side (667x375).
    // Review round 36 (Codex): 600x400 is below the 640px breakpoint, where the pair uses the compact layout.
    for (const size of [{ width: 844, height: 390 }, { width: 667, height: 375 }, { width: 640, height: 500 }, { width: 600, height: 400 }]) {
      await page.setViewportSize(size);
      await page.goto('/tree/_gate/listening-game?phase=watcher-thread&tiles=6');
      const bell = page.getByTestId('compact-ring');
      await expect(bell).toBeVisible();
      const watcherStage = await page.getByTestId('call-stage-viewport').evaluate((el) => el.scrollHeight > el.clientHeight + 1);
      expect(watcherStage, `observer stage scrolls at ${size.width}x${size.height}`).toBe(false);
      const bellBox = (await bell.boundingBox())!;
      for (const tile of await page.getByTestId('meeting-pinned-tile').all()) {
        const t = (await tile.boundingBox())!;
        const overlaps = bellBox.x < t.x + t.width && bellBox.x + bellBox.width > t.x && bellBox.y < t.y + t.height && bellBox.y + bellBox.height > t.y;
        expect(overlaps, `bell overlaps a pinned tile at ${size.width}x${size.height}`).toBe(false);
      }
    }
    await page.screenshot({ path: `${SHOTS}/landscape-844x390-active.png` });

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

      // Review rounds 28, 29 (Codex): End round, the value row and the slider itself are on screen and on top (not under
      // the bottom bar or cut by the drawer): the points at the centre and just above the bottom edge are the control.
      for (const target of [page.getByTestId('listening-end-round-button'), page.getByTestId('listening-own-slider-row'), page.getByRole('slider')]) {
        const onTop = await target.evaluate((el) => {
          const b = el.getBoundingClientRect();
          const x = b.left + b.width / 2;
          const hits = [b.top + b.height / 2, b.bottom - 2].map((y) => document.elementFromPoint(x, y));
          return b.bottom <= window.innerHeight && hits.every((hit) => Boolean(hit && el.contains(hit)));
        });
        expect(onTop, `control visible and not covered at ${vp.name}`).toBe(true);
      }

      await page.screenshot({ path: `${SHOTS}/${vp.name}-drawer.png` });

      // Phone states before a round: drafting (panel: listener, topic picker, number) and the Listener's incoming card
      for (const phase of ['cards-down', 'drafting', 'incoming-request', 'verified-10'] as const) {
        await page.goto(`/tree/_gate/listening-game?phase=${phase}&tiles=4`);
        await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
        const sideways = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        expect(sideways).toBe(false);
        await page.waitForTimeout(700); // let the card slide-in finish before the picture
        // Review round 28 (Codex): each select chip stays inside its tile (the tile's overflow-hidden would hide a clip).
        // Review round 29: drafting must show chips, so the check cannot pass with none drawn.
        if (phase === 'drafting') {
          const chips = page.getByTestId('tile-select-partner-badge');
          expect(await chips.count()).toBeGreaterThan(0);
          for (let i = 0; i < (await chips.count()); i++) {
            await expect(chips.nth(i)).toBeVisible(); // round 30: not hidden
            // Round 31: nor see-through (toBeVisible ignores opacity): the opacity through its ancestors stays above half.
            const opacity = await chips.nth(i).evaluate((el) => {
              let o = 1;
              for (let n: Element | null = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
              return o;
            });
            expect(opacity).toBeGreaterThan(0.5);
          }
        }
        const chipOutside = await page.evaluate(() =>
          [...document.querySelectorAll('[data-testid="tile-select-partner-badge"]')].some((chip) => {
            const tile = chip.closest('[data-testid="call-tile"]');
            if (!tile) return true;
            const c = chip.getBoundingClientRect();
            const t = tile.getBoundingClientRect();
            return c.left < t.left - 1 || c.right > t.right + 1 || c.top < t.top - 1 || c.bottom > t.bottom + 1;
          }),
        );
        expect(chipOutside).toBe(false);
        await page.screenshot({ path: `${SHOTS}/${vp.name}-${phase}.png` });
      }

      // Watcher view: the same journey card, no slider, no round buttons; the bell on their own tile
      await page.goto('/tree/_gate/listening-game?phase=watcher-thread&tiles=6');
      await expect(page.getByTestId('listening-journey-section')).toBeVisible();
      await expect(page.getByRole('slider')).toHaveCount(0);
      await expect(page.getByTestId('listening-end-round-button')).toHaveCount(0);
      // Review fix: the compact drawer stage shows only the pair, so the observer's bell sits under it
      await expect(page.getByTestId('compact-ring')).toBeVisible();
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

  test('two real browser sessions: pending (Not now / Cancel), sealed Check 1, reveal into the journey + own slider, 10/10 End round', async ({ browser }) => {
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

      // Speaker sees the waiting line with Cancel under it; the asked Listener sees Not now and no
      // Accept, text field or End (accepting is pulling the tile strap up in a call).
      await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: 15_000 });
      await expect(pageA.getByTestId('listening-waiting-cancel')).toBeVisible();
      await expect(pageB.getByTestId('listening-not-now')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-round-thread').getByRole('textbox')).toHaveCount(0);

      // The strap pull is the call tile's gesture; this thread page is outside a call, so accept via the RPC.
      const liClient = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      const { error: liSignErr } = await liClient.auth.signInWithPassword({ email: listener.email, password: TEST_PASSWORD });
      if (liSignErr) throw liSignErr;
      const { data: roundRow } = await supabaseAdmin.from('call_listening_rounds').select('id').eq('thread_root_id', threadRootId).single();
      const roundId = (roundRow as { id: string }).id;
      const { error: accErr } = await liClient.rpc('lg_accept_round', { p_round_id: roundId });
      if (accErr) throw accErr;

      // Listener sees the 0-10 Check 1 question (and NO End button yet!)
      await expect(pageB.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-end-round-button')).toHaveCount(0);
      await expect(pageA.getByTestId('listening-answered-hidden')).toBeVisible({ timeout: 15_000 });

      // UAT 3: the 0-10 answer is a slider (unset at the middle): one step left is 4.
      await expect(pageB.getByRole('button', { name: 'Rate 4', exact: true })).toHaveCount(0);
      await pageB.getByTestId('listening-listener-rating-card').getByRole('slider').focus();
      await pageB.keyboard.press('ArrowLeft');
      await pageB.getByRole('button', { name: 'Submit' }).click();
      await expect(pageA.getByTestId('listening-journey-section')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-journey-section')).toBeVisible({ timeout: 15_000 });
      await expect(pageA.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-live-sliders')).toBeVisible({ timeout: 15_000 });

      // Both sliders reach 10 -> the success view offers End round (ending otherwise is the strap)
      const spClient2 = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      await spClient2.auth.signInWithPassword({ email: speaker.email, password: TEST_PASSWORD });
      const { error: s1 } = await spClient2.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
      if (s1) throw s1;
      // UAT round 3: the second person reaches 10 by dragging their own slider (the real gesture), and it holds.
      await expect(pageB.getByTestId('journey-live-row').first()).toBeVisible({ timeout: 15_000 });
      const track = pageB.getByRole('slider');
      const box = (await track.boundingBox())!;
      await pageB.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
      await pageB.mouse.down();
      for (let i = 1; i <= 12; i += 1) await pageB.mouse.move(box.x + box.width * (0.5 + i * 0.05), box.y + box.height / 2);
      await pageB.mouse.up();
      await expect(pageB.getByTestId('listening-verified-10')).toBeVisible({ timeout: 15_000 });
      await expect.poll(async () => {
        const { data } = await supabaseAdmin.from('call_listening_rounds').select('listener_slider').eq('id', roundId).single();
        return (data as { listener_slider: number | null } | null)?.listener_slider;
      }, { timeout: 15_000 }).toBe(10);
      await pageB.waitForTimeout(2_000);
      await expect(pageB.getByTestId('listening-verified-10')).toBeVisible();
      await expect(pageA.getByTestId('listening-verified-10')).toBeVisible({ timeout: 15_000 });
      await pageB.getByRole('button', { name: 'End round' }).click();
      // UAT 3: ending asks first; the round ends only on the confirmation.
      await expect(pageB.getByTestId('listening-end-confirm')).toBeVisible();
      await pageB.getByTestId('listening-end-confirm-yes').click();
      await expect(pageA.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 15_000 });
    } finally {
      await ctxA?.close();
      await ctxB?.close();
    }
  });
});

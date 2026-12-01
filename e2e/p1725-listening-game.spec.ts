/**
 * @file p1725-listening-game.spec.ts
 * @description P1725 Playwright E2E + multi-viewport visual proof (1280px, 768px, 390px, 375px, 320px).
 * Verifies:
 *   1. Deterministic /tree/_gate/listening-game fixture across all states and viewports (zero overflow,
 *      both pair tiles visible without scrolling above the mobile bottom drawer at 375px & 320px,
 *      unclipped RoleCard text, watcher thread has 0 buttons, ring highlight on opted-out tile with no opted-out mark).
 *   2. Real two-party browser test against TEST Supabase: two signed-in users open the event chat
 *      and listening round thread simultaneously, verifying live Realtime reveal, Ask again, and End round.
 *
 * Screenshots saved to test-results/p1725-shots/ for independent visual QA review.
 * Run: npx playwright test --project=chromium e2e/p1725-listening-game.spec.ts
 */
import { test, expect, type BrowserContext } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';

const SHOTS = 'test-results/p1725-shots';

test.describe('P1725 multi-viewport layout & visual invariants', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  test('desktop (1280px) and tablet (768px): cards-down, active-round, paused-round, ring-active', async ({ page }) => {
    // 1. Desktop 1280x800: 4 people (3 opted in with cards down, 1 opted out with nothing)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tree/_gate/listening-game?phase=cards-down');
    await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
    await expect(page.getByTestId('tile-card-down')).toHaveCount(3);
    await expect(page.getByTestId('tile-ring-button')).toHaveCount(0);
    const optedOutTile = page.locator('[data-testid="call-tile"][data-participant-id="user-id-4"]');
    await expect(optedOutTile).toHaveAttribute('data-card-state', 'none');
    await expect(optedOutTile).not.toContainText(/opt/i);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-cards-down.png` });

    // 2. Desktop 1280x800: active round with 6 people + pinned pair + ring buttons on all 6 tiles
    await page.goto('/tree/_gate/listening-game?phase=active-round');
    await expect(page.getByTestId('meeting-pinned-tile')).toHaveCount(2);
    await expect(page.getByTestId('role-card-speaker')).toBeVisible();
    await expect(page.getByTestId('role-card-listener')).toBeVisible();
    await expect(page.getByTestId('tile-ring-button')).toHaveCount(6);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-active-round.png` });

    // 3. Desktop 1280x800: paused round (pause band covers job text on both pair cards)
    await page.goto('/tree/_gate/listening-game?phase=paused-round');
    await expect(page.getByTestId('role-card-pause-band')).toHaveCount(2);
    await expect(page.getByTestId('listening-pause-toggle')).toContainText('Resume game');
    await page.screenshot({ path: `${SHOTS}/desktop-1280-paused-round.png` });

    // 4. Desktop 1280x800: ring active on opted-out tile
    await page.goto('/tree/_gate/listening-game?phase=ring-active');
    const ringingTile = page.locator('[data-testid="call-tile"][data-participant-id="user-id-4"]');
    await expect(ringingTile).toHaveAttribute('data-ringing', 'true');
    await expect(ringingTile).not.toContainText(/opt/i);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-ring-active.png` });

    // 5. Tablet 768x1024: active round with drawer open
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/tree/_gate/listening-game?phase=mobile-drawer');
    await expect(page.getByTestId('meeting-pinned-tile')).toHaveCount(2);
    await expect(page.getByTestId('call-mobile-drawer')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/tablet-768-active-drawer.png` });
  });

  for (const vp of [
    { name: 'mobile-390', width: 390, height: 844 },
    { name: 'mobile-375', width: 375, height: 667 },
    { name: 'mobile-320', width: 320, height: 640 },
  ]) {
    test(`${vp.name} (${vp.width}x${vp.height}): 6 people, both pair tiles visible without scrolling above drawer, unclipped RoleCard text`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/tree/_gate/listening-game?phase=mobile-drawer');
      await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();

      const pinnedTiles = page.getByTestId('meeting-pinned-tile');
      await expect(pinnedTiles).toHaveCount(2);
      const drawer = page.getByTestId('call-mobile-drawer');
      await expect(drawer).toBeVisible();

      // Zero horizontal page overflow
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);

      // Both pair tiles are completely visible in the viewport AND sit above the drawer (no overlap)
      const drawerBox = await drawer.boundingBox();
      expect(drawerBox).not.toBeNull();
      for (let i = 0; i < 2; i++) {
        const box = await pinnedTiles.nth(i).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(drawerBox!.y + 2);
      }

      // RoleCard text inside both pair tiles is unclipped (scrollHeight <= clientHeight + 1)
      const cardClipped = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('[data-testid="role-card-speaker"], [data-testid="role-card-listener"]')];
        return cards.some((el) => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2);
      });
      expect(cardClipped).toBe(false);

      await page.screenshot({ path: `${SHOTS}/${vp.name}-drawer.png` });

      // Watcher thread view: 0 buttons inside listening-round-thread
      await page.goto('/tree/_gate/listening-game?phase=watcher-thread');
      const thread = page.getByTestId('listening-round-thread');
      await expect(thread).toBeVisible();
      await expect(thread.locator('button')).toHaveCount(0);
      await expect(thread).toContainText('Answered · hidden');
      await expect(thread).toContainText('Verified shared understanding 3 · 5 points gap · the lower of 8 and 3');
      if (vp.width === 375) {
        await page.screenshot({ path: `${SHOTS}/mobile-375-watcher-thread.png` });
      }
    });
  }
});

test.describe('P1725 two-party live thread flow against TEST Supabase', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

  let speaker: TestUser;
  let listener: TestUser;
  let eventId = '';
  let conversationId = '';
  let callId = '';
  let roundRootId = '';
  const contexts: BrowserContext[] = [];

  test.beforeAll(async () => {
    const supabaseUrl = process.env.VITE_SUPABASE_URL ?? '';
    if (!isTestProjectUrl(supabaseUrl)) {
      throw new Error('p1725 e2e: refusing to run against non-TEST Supabase');
    }
    const tag = Date.now();
    speaker = await createTestUser({ name: `P1725 E2E Speaker ${tag}` });
    listener = await createTestUser({ name: `P1725 E2E Listener ${tag}` });

    const { data: ev, error: evErr } = await supabaseAdmin
      .from('events')
      .insert({
        slug: `p1725-e2e-${tag}`,
        title: `P1725 E2E Event ${tag}`,
        description: 'P1725 two-party browser test',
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

    const { data: conv, error: convErr } = await supabaseAdmin
      .from('chat_conversations')
      .insert({ kind: 'event', event_id: eventId })
      .select('id')
      .single();
    if (convErr || !conv) throw convErr ?? new Error('conversation insert failed');
    conversationId = conv.id;

    const { data: callRow, error: callErr } = await supabaseAdmin
      .from('chat_calls')
      .insert({
        conversation_id: conversationId,
        started_by: speaker.user.id,
        ends_at: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
      })
      .select('id')
      .single();
    if (callErr || !callRow) throw callErr ?? new Error('call insert failed');
    callId = callRow.id;

    await supabaseAdmin.from('chat_call_passes').insert([
      { call_id: callId, user_id: speaker.user.id },
      { call_id: callId, user_id: listener.user.id },
    ]);

    // Seed pending listening round via admin (same shape lg_start_round writes)
    const { data: rootMsg, error: rootErr } = await supabaseAdmin
      .from('chat_messages')
      .insert({
        conversation_id: conversationId,
        author_id: speaker.user.id,
        body: JSON.stringify({
          round_id: '00000000-0000-0000-0000-000000000000',
          starter_id: speaker.user.id,
          partner_id: listener.user.id,
          speaker_id: speaker.user.id,
          listener_id: listener.user.id,
          point_id: null,
        }),
        kind: 'message',
        system_kind: 'listening_round',
      })
      .select('id')
      .single();
    if (rootErr || !rootMsg) throw rootErr ?? new Error('root message insert failed');
    roundRootId = rootMsg.id;

    const { data: roundRow, error: rErr } = await supabaseAdmin
      .from('call_listening_rounds')
      .insert({
        call_id: callId,
        conversation_id: conversationId,
        event_id: eventId,
        thread_root_id: roundRootId,
        starter_id: speaker.user.id,
        partner_id: listener.user.id,
        speaker_id: speaker.user.id,
        listener_id: listener.user.id,
        status: 'pending',
      })
      .select('id')
      .single();
    if (rErr || !roundRow) throw rErr ?? new Error('round insert failed');

    await supabaseAdmin
      .from('chat_messages')
      .update({
        body: JSON.stringify({
          round_id: roundRow.id,
          starter_id: speaker.user.id,
          partner_id: listener.user.id,
          speaker_id: speaker.user.id,
          listener_id: listener.user.id,
          point_id: null,
        }),
      })
      .eq('id', roundRootId);
  });

  test.afterAll(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    if (callId) await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    if (speaker) await deleteTestUser(speaker.user.id).catch(() => {});
    if (listener) await deleteTestUser(listener.user.id).catch(() => {});
  });

  test('two real browser sessions accept, submit sealed 0-10 ratings, reveal simultaneously, ask again, and end round', async ({ browser }) => {
    const ctxSpeaker = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxListener = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    contexts.push(ctxSpeaker, ctxListener);

    const pageSpeaker = await ctxSpeaker.newPage();
    const pageListener = await ctxListener.newPage();

    await setTestSession(pageSpeaker, speaker.email);
    await setTestSession(pageListener, listener.email);

    const threadUrl = `/chats/c/${conversationId}/t/${roundRootId}`;
    await Promise.all([pageSpeaker.goto(threadUrl), pageListener.goto(threadUrl)]);

    await expect(pageSpeaker.getByTestId('listening-round-thread')).toBeVisible({ timeout: 20_000 });
    await expect(pageListener.getByTestId('listening-accept-button')).toBeVisible({ timeout: 20_000 });

    // Listener accepts
    await pageListener.getByTestId('listening-accept-button').click();

    // Both see their own rating prompt
    await expect(pageListener.getByText(new RegExp(`How well do you think you understand`))).toBeVisible({ timeout: 10_000 });
    await expect(pageSpeaker.getByText(new RegExp(`How well do you think .* understands you\\?`))).toBeVisible({ timeout: 10_000 });

    // Speaker submits 8 -> sees "Answered · hidden"
    await pageSpeaker.getByRole('button', { name: 'Rate 8', exact: true }).click();
    await pageSpeaker.getByRole('button', { name: 'Submit' }).click();
    await expect(pageSpeaker.getByTestId('listening-answered-hidden')).toContainText('Answered · hidden');

    // Listener submits 3 -> BOTH see revealed result simultaneously
    await pageListener.getByRole('button', { name: 'Rate 3', exact: true }).click();
    await pageListener.getByRole('button', { name: 'Submit' }).click();

    const expectedResult = 'Verified shared understanding 3 · 5 points gap · the lower of 8 and 3';
    await expect(pageListener.getByTestId('listening-verified-line')).toContainText(expectedResult, { timeout: 10_000 });
    await expect(pageSpeaker.getByTestId('listening-verified-line')).toContainText(expectedResult, { timeout: 10_000 });

    // Speaker presses Ask again -> check #2 opens for both
    await pageSpeaker.getByTestId('listening-ask-again-button').click();
    await expect(pageSpeaker.getByTestId('listening-check-pending-2')).toBeVisible({ timeout: 10_000 });
    await expect(pageListener.getByTestId('listening-check-pending-2')).toBeVisible({ timeout: 10_000 });

    // Listener presses End round with no confirmation -> both see ended notice, history stays
    await pageListener.getByTestId('listening-end-round-button').click();
    await expect(pageListener.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 10_000 });
    await expect(pageSpeaker.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 10_000 });
    await expect(pageSpeaker.getByTestId('listening-verified-line')).toContainText(expectedResult);
  });
});

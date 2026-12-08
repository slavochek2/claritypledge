/**
 * @file p1798-calibration-visual.spec.ts
 * @description P1798: real-browser smoke and screenshots for listening calibration counting rounds.
 * Owner O is the Listener in 3 /live records (8,9) (6,8) (7,7) and 2 counted rounds (5,9) (9,9), one about a
 * public point with a ~200 character statement. Expected: 5 sessions, partner 7.0, self 8.4.
 * Screenshots go to test-results/p1798/.
 */
import { test, expect, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, setTestSession, deleteTestUsers, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { purgeChatFor } from './helpers/test-chat';

const SHOTS = 'test-results/p1798';
const WIDTHS: [number, number][] = [[1280, 900], [375, 800], [320, 700]];
const rand = () => Math.random().toString(36).slice(2, 8);

test.describe.configure({ mode: 'serial' });

test.describe('P1798 calibration visual', () => {
  let O: TestUser, P: TestUser;
  let cO: SupabaseClient, cP: SupabaseClient;
  let conv = '';
  const callIds: string[] = [];
  const storyIds: string[] = [];
  const pointIds: string[] = [];
  const longStatement = `${'A'.repeat(100)} ${'B'.repeat(99)}`;

  async function signedIn(u: TestUser): Promise<SupabaseClient> {
    const c = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await c.auth.signInWithPassword({ email: u.email, password: TEST_PASSWORD });
    if (error) throw error;
    return c;
  }

  async function live(sp: number, li: number, storyId: string | null = null) {
    const { error } = await supabaseAdmin.from('story_verifications')
      .insert({ speaker_id: P.user.id, listener_id: O.user.id, story_id: storyId, speaker_rating: sp, listener_rating: li, source: 'live', verified: true });
    if (error) throw error;
  }

  async function round(hidden: number, finalSlide: number, li: number, pointId: string | null) {
    const s = await cP.rpc('lg_start_round', { p_conversation_id: conv, p_partner_id: O.user.id, p_speaker_rating: hidden, p_point_id: pointId, p_story_id: null });
    if (s.error) throw s.error;
    const id = (s.data as { round: { id: string } }).round.id;
    for (const [c, fn, args] of [
      [cO, 'lg_accept_round', { p_round_id: id }],
      [cO, 'lg_submit_rating', { p_round_id: id, p_check_index: 1, p_rating: li }],
      [cP, 'lg_update_slider', { p_round_id: id, p_value: finalSlide }],
      [cP, 'lg_end_round', { p_round_id: id, p_reason: 'ended' }],
    ] as [SupabaseClient, string, object][]) {
      const r = await c.rpc(fn, args);
      if (r.error) throw r.error;
    }
  }

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    const tag = rand();
    O = await createTestUser({ name: `P1798V Owner ${tag}` });
    P = await createTestUser({ name: `P1798V Partner ${tag}` });
    [cO, cP] = await Promise.all([signedIn(O), signedIn(P)]);

    const [lo, hi] = [O.user.id, P.user.id].sort();
    const dm = await supabaseAdmin.from('chat_conversations')
      .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: O.user.id, last_message_at: new Date().toISOString() })
      .select('id').single();
    if (dm.error || !dm.data) throw dm.error ?? new Error('dm failed');
    conv = dm.data.id;
    const call = await supabaseAdmin.from('chat_calls')
      .insert({ conversation_id: conv, started_by: O.user.id, answered_at: new Date().toISOString(), ends_at: new Date(Date.now() + 3600_000).toISOString() })
      .select('id').single();
    if (call.error || !call.data) throw call.error ?? new Error('call failed');
    callIds.push(call.data.id);
    const passes = await supabaseAdmin.from('chat_call_passes').insert([O, P].map((u) => ({ call_id: call.data.id, user_id: u.user.id })));
    if (passes.error) throw passes.error;
    for (const c of [cO, cP]) {
      const r = await c.rpc('lg_set_chat_optin', { p_conversation_id: conv, p_opted_in: true });
      if (r.error) throw r.error;
    }

    const st = await supabaseAdmin.from('stories')
      .insert({ author_id: P.user.id, content: `P1798 visual story ${rand()}`, visibility: 'public' }).select('id').single();
    if (st.error || !st.data) throw st.error ?? new Error('story failed');
    storyIds.push(st.data.id);
    await live(8, 9, st.data.id);
    await live(6, 8);
    await live(7, 7);

    const pt = await supabaseAdmin.from('points')
      .insert({ statement: longStatement, first_validator_id: P.user.id, visibility: 'public', system_tags: [] }).select('id').single();
    if (pt.error || !pt.data) throw pt.error ?? new Error('point failed');
    pointIds.push(pt.data.id);
    const pos = await supabaseAdmin.from('point_positions').insert({ point_id: pt.data.id, user_id: P.user.id, position: 'agree' });
    if (pos.error) throw pos.error;
    const msg = await supabaseAdmin.from('chat_messages')
      .insert({ conversation_id: conv, author_id: P.user.id, kind: 'message', attachment_kind: 'point', attachment_id: pt.data.id });
    if (msg.error) throw msg.error;

    await round(7, 5, 9, pt.data.id);
    await round(7, 9, 9, null);
  });

  test.afterAll(async () => {
    const users = [O, P].flatMap((u) => (u?.user?.id ? [u.user.id] : []));
    if (users.length) {
      await supabaseAdmin.from('story_verifications').delete().in('speaker_id', users);
      await supabaseAdmin.from('story_verifications').delete().in('listener_id', users);
      await supabaseAdmin.from('badge_points').delete().in('user_id', users);
    }
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    await purgeChatFor(users, conv ? [conv] : []);
    if (storyIds.length) await supabaseAdmin.from('stories').delete().in('id', storyIds);
    if (pointIds.length) await supabaseAdmin.from('points').delete().in('id', pointIds);
    await deleteTestUsers(users);
  });

  async function setWidth(page: Page, w: number, h: number) {
    await page.setViewportSize({ width: w, height: h });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
  }

  async function calibrationState(page: Page) {
    const header = page.getByText('Listening calibration', { exact: true }).first();
    await expect(header).toBeVisible({ timeout: 20_000 });
    const card = header.locator('xpath=ancestor::div[contains(@class,"flex-col")][1]');
    await expect(card.locator('span.bg-blue-500.rounded-full')).toHaveCount(1, { timeout: 20_000 });
    const left = await card.locator('span.bg-blue-500.rounded-full').evaluate((el) => (el as HTMLElement).style.left);
    const locked = await page.getByText(/to unlock your calibration score/).count();
    return { left, locked, card };
  }

  test('smoke: page loads and has no console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await setTestSession(page, O.email);
    await page.goto('/me/calibration');
    await expect(page.getByRole('heading', { name: 'Listening calibration' })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('tbody tr')).toHaveCount(5, { timeout: 20_000 });
    expect(errors, errors.join('\n')).toEqual([]);
  });

  for (const [w, h] of WIDTHS) {
    test(`screenshots at ${w}px: breakdown, owner profile, visitor profile`, async ({ page, browser }) => {
      fs.mkdirSync(SHOTS, { recursive: true });
      await setTestSession(page, O.email);

      // 1. Breakdown
      await setWidth(page, w, h);
      await page.goto('/me/calibration');
      await expect(page.locator('tbody tr')).toHaveCount(5, { timeout: 20_000 });
      const topicLink = page.locator('tbody a[href^="/chats/c/"]').first();
      await expect(topicLink).toBeVisible();
      expect(await topicLink.getAttribute('href')).toMatch(/^\/chats\/c\//);
      expect(((await topicLink.textContent()) ?? '').trim().length).toBeGreaterThan(20);
      // The full topic stays readable on hover.
      expect(((await topicLink.getAttribute('title')) ?? '').length).toBeGreaterThan(20);
      // The footer averages the 5 rows' gaps: (9-9)+(9-5)+(7-7)+(8-6)+(9-8) = 7, 7 / 5 = 1.4, the profile's gap.
      await expect(page.locator('tfoot')).toContainText('1.4');
      await page.screenshot({ path: `${SHOTS}/breakdown-${w}.png`, fullPage: true });

      // 2. Owner's profile
      await page.goto(`/p/${O.slug}`);
      await setWidth(page, w, h);
      const own = await calibrationState(page);
      expect(own.locked).toBe(0);
      await own.card.locator('span.bg-blue-500.rounded-full').hover().catch(() => {});
      await page.screenshot({ path: `${SHOTS}/profile-owner-${w}.png`, fullPage: true });

      // 3. Visitor, no session
      const ctx = await browser.newContext();
      try {
        const vp = await ctx.newPage();
        await vp.setViewportSize({ width: w, height: h });
        await vp.goto(`/p/${O.slug}`);
        await setWidth(vp, w, h);
        const vis = await calibrationState(vp);
        expect(vis.locked).toBe(0);
        expect(vis.left).toBe(own.left);
        await vp.screenshot({ path: `${SHOTS}/profile-visitor-${w}.png`, fullPage: true });
      } finally {
        await ctx.close();
      }
    });
  }
});

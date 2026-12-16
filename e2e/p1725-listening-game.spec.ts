/**
 * @file p1725-listening-game.spec.ts
 * @description P1725: a real round between two browsers against the TEST server, on the round's thread page of an event
 * chat: request, the Listener's hidden number, the reveal, sliders to 10, End round. The thread page is outside a call, so
 * the accept goes through the RPC. The call screen itself is p1857-calm-call-screen.spec.ts, its layout p1857-call-layout.spec.ts.
 */
import { test, expect, type BrowserContext } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';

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

      // Speaker sees the waiting line with Cancel under it; the asked Listener sees Not now and
      // no text field.
      await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: 15_000 });
      await expect(pageA.getByTestId('listening-waiting-cancel')).toBeVisible();
      await expect(pageB.getByTestId('listening-not-now')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-round-thread').getByRole('textbox')).toHaveCount(0);

      // This thread page is outside a call, so accept via the RPC.
      const liClient = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      const { error: liSignErr } = await liClient.auth.signInWithPassword({ email: listener.email, password: TEST_PASSWORD });
      if (liSignErr) throw liSignErr;
      const { data: roundRow } = await supabaseAdmin.from('call_listening_rounds').select('id').eq('thread_root_id', threadRootId).single();
      const roundId = (roundRow as { id: string }).id;
      const { error: accErr } = await liClient.rpc('lg_accept_round', { p_round_id: roundId });
      if (accErr) throw accErr;

      // Listener sees the 0-10 question. End round is there from the yes on, for both (P1857, D8).
      await expect(pageB.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-end-round-button')).toBeVisible();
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

      // Both sliders reach 10 -> the success view with its End round
      const spClient2 = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      await spClient2.auth.signInWithPassword({ email: speaker.email, password: TEST_PASSWORD });
      const { error: s1 } = await spClient2.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
      if (s1) throw s1;
      // UAT round 3: the second person reaches 10 by dragging their own slider (the real gesture), and it holds.
      await expect(pageB.getByTestId('journey-row').first()).toBeVisible({ timeout: 15_000 });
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
      await pageB.getByTestId('listening-end-round-main').click();
      // P1767: from the 10/10 view it ends at once, with no question.
      await expect(pageA.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 15_000 });
      await expect(pageB.getByTestId('listening-ended-notice')).toBeVisible({ timeout: 15_000 });
    } finally {
      await ctxA?.close();
      await ctxB?.close();
    }
  });
});

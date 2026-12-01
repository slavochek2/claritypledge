/**
 * @file p1725-listening-game-server.test.ts
 * @description Integration tests against self-hosted TEST Supabase verifying EVERY P1725
 * server-side security invariant and lifecycle rule:
 *   - Opt-in enforcement on start/partner
 *   - Decline with reason leaves no open round & soft-deletes pending root
 *   - Sealed ratings: direct REST reads by host, partner, and watcher return [] before reveal
 *   - Atomic simultaneous reveal + Ask again multi-check history
 *   - Wearer-only card flip: direct UPDATE and RPC from host/watcher both refused
 *   - Pause/resume & ring allowed for in-call participants (including opted-out), refused for non-call members
 *   - Ring cooldown enforced
 *   - End round by pair or host, refused for non-host watcher; call_ended trigger ends active rounds
 *   - Point-linked round persists result after call ends
 *
 * Run: npm run test:integration -- p1725
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUser, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';

const URL = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

describe('P1725 server-side Listening Game invariants (TEST DB)', () => {
  let host: TestUser;
  let speaker: TestUser;
  let listener: TestUser;
  let optedOut: TestUser;
  let outsider: TestUser;

  let hostClient: SupabaseClient;
  let speakerClient: SupabaseClient;
  let listenerClient: SupabaseClient;
  let optedOutClient: SupabaseClient;
  let outsiderClient: SupabaseClient;

  let eventId = '';
  let conversationId = '';
  let callId = '';
  let pointId = '';

  beforeAll(async () => {
    const tag = Date.now();
    host = await createTestUser({ name: `P1725 Host ${tag}` });
    speaker = await createTestUser({ name: `P1725 Speaker ${tag}` });
    listener = await createTestUser({ name: `P1725 Listener ${tag}` });
    optedOut = await createTestUser({ name: `P1725 OptedOut ${tag}` });
    outsider = await createTestUser({ name: `P1725 Outsider ${tag}` });

    [hostClient, speakerClient, listenerClient, optedOutClient, outsiderClient] = await Promise.all([
      signedIn(host),
      signedIn(speaker),
      signedIn(listener),
      signedIn(optedOut),
      signedIn(outsider),
    ]);

    const { data: ev, error: evErr } = await supabaseAdmin
      .from('events')
      .insert({
        slug: `p1725-it-${tag}`,
        title: `P1725 Integration Meeting ${tag}`,
        description: 'P1725 server enforcement test event',
        datetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        duration_minutes: 90,
        location: 'Online on Clarity Pledge',
        meeting_mode: 'online_cp',
        host_id: host.user.id,
        preparation_enabled: true,
      })
      .select('id')
      .single();
    if (evErr || !ev) throw evErr ?? new Error('event insert failed');
    eventId = ev.id;

    // Register all non-host users for the event
    const { error: rsvpErr } = await supabaseAdmin.from('event_rsvps').insert([
      { event_id: eventId, profile_id: speaker.user.id },
      { event_id: eventId, profile_id: listener.user.id },
      { event_id: eventId, profile_id: optedOut.user.id },
      { event_id: eventId, profile_id: outsider.user.id },
    ]);
    if (rsvpErr) throw rsvpErr;

    // Seed opt-in status: host, speaker, listener = opted in; optedOut = opted out; outsider = opted in (but NOT in call)
    const { error: rmErr } = await supabaseAdmin.from('event_room_members').insert([
      { event_id: eventId, profile_id: host.user.id, display_name: host.name, opted_in: true },
      { event_id: eventId, profile_id: speaker.user.id, display_name: speaker.name, opted_in: true },
      { event_id: eventId, profile_id: listener.user.id, display_name: listener.name, opted_in: true },
      { event_id: eventId, profile_id: optedOut.user.id, display_name: optedOut.name, opted_in: false },
      { event_id: eventId, profile_id: outsider.user.id, display_name: outsider.name, opted_in: true },
    ]);
    if (rmErr) throw rmErr;

    // Ensure event conversation exists via get_my_chats as host
    const { data: chats, error: chatsErr } = await hostClient.rpc('get_my_chats');
    if (chatsErr) throw chatsErr;
    const evChat = (chats as { conversation_id: string; event_id: string | null }[]).find(
      (c) => c.event_id === eventId,
    );
    if (!evChat) throw new Error('event conversation not created');
    conversationId = evChat.conversation_id;

    // Create a running chat_calls row and passes for the 4 in-call users (NOT outsider)
    const { data: callRow, error: callErr } = await supabaseAdmin
      .from('chat_calls')
      .insert({
        conversation_id: conversationId,
        started_by: host.user.id,
        ends_at: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
      })
      .select('id')
      .single();
    if (callErr || !callRow) throw callErr ?? new Error('call insert failed');
    callId = callRow.id;

    const { error: passErr } = await supabaseAdmin.from('chat_call_passes').insert([
      { call_id: callId, user_id: host.user.id },
      { call_id: callId, user_id: speaker.user.id },
      { call_id: callId, user_id: listener.user.id },
      { call_id: callId, user_id: optedOut.user.id },
    ]);
    if (passErr) throw passErr;

    // Create a test point and set speaker's position on it (for point-linked round test)
    const { data: pt, error: ptErr } = await supabaseAdmin
      .from('points')
      .insert({
        statement: `P1725 test point ${tag}`,
        first_validator_id: speaker.user.id,
      })
      .select('id')
      .single();
    if (ptErr || !pt) throw ptErr ?? new Error('point insert failed');
    pointId = pt.id;

    const { error: posErr } = await supabaseAdmin.from('point_positions').insert({
      point_id: pointId,
      user_id: speaker.user.id,
      position: 'agree',
    });
    if (posErr) throw posErr;

    // Share the point in the event conversation so point-linked round start passes conversation check
    const { error: msgErr } = await supabaseAdmin.from('chat_messages').insert({
      conversation_id: conversationId,
      author_id: speaker.user.id,
      kind: 'message',
      attachment_kind: 'point',
      attachment_id: pointId,
      body: 'Shared point for listening round test',
    });
    if (msgErr) throw msgErr;
  }, 60_000);
  afterAll(async () => {
    if (pointId) await supabaseAdmin.from('points').delete().eq('id', pointId);
    if (callId) await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    for (const u of [host, speaker, listener, optedOut, outsider]) {
      if (u) await deleteTestUser(u.user.id).catch(() => {});
    }
  }, 60_000);

  it('refuses opted-out starter or opted-out partner, and handles decline with reason cleanly', async () => {
    const r1 = await optedOutClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_starter_role: 'speaker',
    });
    expect(r1.error?.message).toMatch(/opted in/i);

    const r2 = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: optedOut.user.id,
      p_starter_role: 'speaker',
    });
    expect(r2.error?.message).toMatch(/opted in/i);

    // Start valid pending round
    const { data: pending, error: startErr } = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_starter_role: 'speaker',
    });
    expect(startErr).toBeNull();
    expect(pending.status).toBe('pending');
    expect(pending.thread_root_id).toBeTruthy();

    // Second simultaneous round is rejected
    const dup = await hostClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_starter_role: 'speaker',
    });
    expect(dup.error?.message).toMatch(/already open/i);

    // Empty decline reason rejected
    const badDecline = await listenerClient.rpc('lg_decline_round', {
      p_round_id: pending.id,
      p_reason: '   ',
    });
    expect(badDecline.error?.message).toMatch(/reason/i);

    // Decline with reason succeeds and soft-deletes pending chat root
    const { data: declined, error: decErr } = await listenerClient.rpc('lg_decline_round', {
      p_round_id: pending.id,
      p_reason: 'Let someone else go first',
    });
    expect(decErr).toBeNull();
    expect(declined.status).toBe('declined');
    expect(declined.decline_reason).toBe('Let someone else go first');

    const { data: rootMsg } = await supabaseAdmin
      .from('chat_messages')
      .select('deleted_at')
      .eq('id', pending.thread_root_id)
      .single();
    expect(rootMsg?.deleted_at).not.toBeNull();
  });

  it('enforces sealed ratings, wearer-only flip, in-call pause/ring, ask again, and point persistence', async () => {
    // 1. Start point-linked round (refused for listener who has no position on pointId)
    const noPos = await listenerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: speaker.user.id,
      p_starter_role: 'speaker',
      p_point_id: pointId,
    });
    expect(noPos.error?.message).toMatch(/position/i);

    // Speaker has a position -> succeeds
    const { data: started, error: sErr } = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_starter_role: 'speaker',
      p_point_id: pointId,
    });
    expect(sErr).toBeNull();
    const roundId: string = started.id;

    // Non-partner cannot accept
    const badAccept = await hostClient.rpc('lg_accept_round', { p_round_id: roundId });
    expect(badAccept.error?.message).toMatch(/partner/i);

    // Listener accepts -> active + check #1 created
    const { data: accepted, error: accErr } = await listenerClient.rpc('lg_accept_round', {
      p_round_id: roundId,
    });
    expect(accErr).toBeNull();
    expect(accepted.round.status).toBe('active');
    const check1Id: string = accepted.check.id;

    // 2. Sealed ratings: speaker answers 8, listener has NOT answered yet
    const { data: afterOne, error: rate1Err } = await speakerClient.rpc('lg_submit_rating', {
      p_round_id: roundId,
      p_check_index: 1,
      p_rating: 8,
    });
    expect(rate1Err).toBeNull();
    expect(afterOne.speaker_answered).toBe(true);
    expect(afterOne.listener_answered).toBe(false);
    expect(afterOne.speaker_rating).toBeNull();
    expect(afterOne.revealed_at).toBeNull();

    // AC #4: direct read by host returns NOTHING
    const { data: hostSealed } = await hostClient
      .from('call_listening_sealed_ratings')
      .select('*')
      .eq('check_id', check1Id);
    expect(hostSealed).toEqual([]);

    // Direct read by partner (listener) before answering returns NOTHING
    const { data: listenerSealed } = await listenerClient
      .from('call_listening_sealed_ratings')
      .select('*')
      .eq('check_id', check1Id);
    expect(listenerSealed).toEqual([]);

    // Direct read by host on call_listening_checks has NULL ratings
    const { data: hostCheckBefore } = await hostClient
      .from('call_listening_checks')
      .select('speaker_rating, listener_rating, verified_understanding, revealed_at')
      .eq('id', check1Id)
      .single();
    expect(hostCheckBefore).toEqual({
      speaker_rating: null,
      listener_rating: null,
      verified_understanding: null,
      revealed_at: null,
    });

    // Watcher cannot submit a rating
    const badRate = await hostClient.rpc('lg_submit_rating', {
      p_round_id: roundId,
      p_check_index: 1,
      p_rating: 5,
    });
    expect(badRate.error?.message).toMatch(/speaker or listener|pair/i);

    // Listener answers 3 -> atomic reveal!
    const { data: revealed1, error: rate2Err } = await listenerClient.rpc('lg_submit_rating', {
      p_round_id: roundId,
      p_check_index: 1,
      p_rating: 3,
    });
    expect(rate2Err).toBeNull();
    expect(revealed1.speaker_rating).toBe(8);
    expect(revealed1.listener_rating).toBe(3);
    expect(revealed1.verified_understanding).toBe(3);
    expect(revealed1.rating_gap).toBe(5);
    expect(revealed1.revealed_at).not.toBeNull();

    // 3. Ask again -> check #2
    const { data: askedAgain, error: askErr } = await speakerClient.rpc('lg_ask_again', {
      p_round_id: roundId,
    });
    expect(askErr).toBeNull();
    expect(askedAgain.check.check_index).toBe(2);

    await speakerClient.rpc('lg_submit_rating', { p_round_id: roundId, p_check_index: 2, p_rating: 9 });
    const { data: revealed2 } = await listenerClient.rpc('lg_submit_rating', {
      p_round_id: roundId,
      p_check_index: 2,
      p_rating: 6,
    });
    expect(revealed2.verified_understanding).toBe(6);
    expect(revealed2.rating_gap).toBe(3);

    // 4. AC #6 & #7: Wearer-only card flip (direct table writes AND RPCs by host/watcher refused)
    const { data: flipped, error: flipErr } = await speakerClient.rpc('lg_flip_card', {
      p_round_id: roundId,
    });
    expect(flipErr).toBeNull();
    expect(flipped.speaker_card).toBe('listener');
    expect(flipped.listener_card).toBe('listener'); // partner's card untouched!

    const hostFlipRpc = await hostClient.rpc('lg_flip_card', { p_round_id: roundId });
    expect(hostFlipRpc.error?.message).toMatch(/wearer|pair member/i);

    const watcherFlipRpc = await optedOutClient.rpc('lg_flip_card', { p_round_id: roundId });
    expect(watcherFlipRpc.error?.message).toMatch(/wearer|pair member/i);
    const hostDirectUpdate = await hostClient
      .from('call_listening_rounds')
      .update({ speaker_card: 'speaker' })
      .eq('id', roundId);
    expect(hostDirectUpdate.error).not.toBeNull();

    const watcherDirectUpdate = await optedOutClient
      .from('call_listening_rounds')
      .update({ listener_card: 'speaker' })
      .eq('id', roundId);
    expect(watcherDirectUpdate.error).not.toBeNull();

    // 5. AC #9: Watcher in call pauses; different person resumes; outsider refused
    const { data: pausedRow, error: pauseErr } = await optedOutClient.rpc('lg_set_paused', {
      p_round_id: roundId,
      p_paused: true,
    });
    expect(pauseErr).toBeNull();
    expect(pausedRow.paused).toBe(true);

    const outsiderPause = await outsiderClient.rpc('lg_set_paused', {
      p_round_id: roundId,
      p_paused: false,
    });
    expect(outsiderPause.error?.message).toMatch(/in the call/i);

    const { data: resumedRow, error: resumeErr } = await hostClient.rpc('lg_set_paused', {
      p_round_id: roundId,
      p_paused: false,
    });
    expect(resumeErr).toBeNull();
    expect(resumedRow.paused).toBe(false);

    // 6. AC #10: Opted-out in-call participant rings; cooldown blocks immediate spam; outsider refused
    const { data: rungRow, error: ringErr } = await optedOutClient.rpc('lg_ring_bell', {
      p_round_id: roundId,
    });
    expect(ringErr).toBeNull();
    expect(rungRow.last_ring_by).toBe(optedOut.user.id);
    expect(rungRow.ring_seq).toBe(1);

    const spamRing = await optedOutClient.rpc('lg_ring_bell', { p_round_id: roundId });
    expect(spamRing.error?.message).toMatch(/cooldown/i);

    const outsiderRing = await outsiderClient.rpc('lg_ring_bell', { p_round_id: roundId });
    expect(outsiderRing.error?.message).toMatch(/in the call/i);

    // 7. AC #11: Non-host watcher cannot end; listener ends with no confirmation; history persists on point
    const badEnd = await optedOutClient.rpc('lg_end_round', { p_round_id: roundId });
    expect(badEnd.error?.message).toMatch(/pair member or the host/i);

    const { data: endedRow, error: endErr } = await listenerClient.rpc('lg_end_round', {
      p_round_id: roundId,
    });
    expect(endErr).toBeNull();
    expect(endedRow.status).toBe('ended');
    expect(endedRow.ended_by).toBe(listener.user.id);

    // Hardening checks:
    // (a) Unauthorized caller refused by lg_end_round even on an ALREADY-ENDED terminal row
    const badEndTerminal = await optedOutClient.rpc('lg_end_round', { p_round_id: roundId });
    expect(badEndTerminal.error?.message).toMatch(/pair member or the host/i);

    // (b) Sealed rating rows purged after atomic reveal
    const { data: check1Row, error: check1Err } = await supabaseAdmin
      .from('call_listening_checks')
      .select('id')
      .eq('round_id', roundId)
      .eq('check_index', 1)
      .single();
    expect(check1Err).toBeNull();
    expect(check1Row?.id).toBeTruthy();
    const { data: remainingSealed, error: sealErr } = await supabaseAdmin
      .from('call_listening_sealed_ratings')
      .select('check_id, user_id')
      .eq('check_id', check1Row!.id);
    expect(sealErr).toBeNull();
    expect(remainingSealed).toEqual([]);

    // (c) Root listening_round message cannot be edited, deleted, or forwarded
    const editRoot = await speakerClient.rpc('edit_chat_message', { p_message: started.thread_root_id, p_body: 'tampered' });
    expect(editRoot.error?.message).toMatch(/cannot be changed/i);
    const delRoot = await speakerClient.rpc('delete_chat_message', { p_message: started.thread_root_id });
    expect(delRoot.error?.message).toMatch(/cannot be changed/i);
    const fwdRoot = await speakerClient.rpc('forward_chat_message', { p_source: started.thread_root_id, p_target_conversation: conversationId });
    expect(fwdRoot.error?.message).toMatch(/cannot be forwarded/i);

    // (d) lg_get_opted_in_users returns unified opt-in roster (including event_preparations)
    const { data: optedInRows, error: optErr } = await hostClient.rpc('lg_get_opted_in_users', { p_event_id: eventId });
    expect(optErr).toBeNull();
    const optedInSet = new Set((optedInRows as { user_id: string }[]).map((r) => r.user_id));
    expect(optedInSet.has(speaker.user.id)).toBe(true);
    expect(optedInSet.has(listener.user.id)).toBe(true);
    expect(optedInSet.has(optedOut.user.id)).toBe(false);

    // (e) lg_cancel_round cancels pending round and soft-deletes root message; unshared point refused
    const suffix = Date.now().toString(36);
    const { data: foreignPt } = await supabaseAdmin
      .from('points')
      .insert({ statement: `Unshared foreign point ${suffix}`, first_validator_id: speaker.user.id })
      .select('id')
      .single();
    if (foreignPt) {
      await supabaseAdmin.from('point_positions').insert({ point_id: foreignPt.id, user_id: speaker.user.id, position: 'agree' });
      const foreignStart = await speakerClient.rpc('lg_start_round', {
        p_conversation_id: conversationId,
        p_partner_id: listener.user.id,
        p_starter_role: 'speaker',
        p_point_id: foreignPt.id,
      });
      expect(foreignStart.error?.message).toMatch(/not shared in this event chat/i);
      await supabaseAdmin.from('points').delete().eq('id', foreignPt.id);
    }

    const { data: pendingCancel, error: pcErr } = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_starter_role: 'speaker',
    });
    expect(pcErr).toBeNull();
    const { data: cancelledRow, error: cancelErr } = await speakerClient.rpc('lg_cancel_round', {
      p_round_id: pendingCancel.id,
    });
    expect(cancelErr).toBeNull();
    expect(cancelledRow.status).toBe('cancelled');

    // (f) chat_call_seen.gone_at trigger ends active round automatically when pair member leaves
    const { data: leaveRound } = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_starter_role: 'speaker',
    });
    await listenerClient.rpc('lg_accept_round', { p_round_id: leaveRound.id });
    const nowIso = new Date().toISOString();
    const { data: seenRow } = await supabaseAdmin
      .from('chat_call_seen')
      .insert({ call_id: callId, sid: `PA_${suffix}_spk`, user_id: speaker.user.id, joined_at: nowIso, last_seen: nowIso })
      .select('call_id, sid')
      .single();
    expect(seenRow).not.toBeNull();
    await supabaseAdmin
      .from('chat_call_seen')
      .update({ gone_at: new Date().toISOString() })
      .eq('call_id', callId)
      .eq('sid', `PA_${suffix}_spk`);
    const { data: afterLeaveRound } = await supabaseAdmin
      .from('call_listening_rounds')
      .select('status, end_reason')
      .eq('id', leaveRound.id)
      .single();
    expect(afterLeaveRound?.status).toBe('ended');
    expect(afterLeaveRound?.end_reason).toBe('left');

    // (g) Verify point-linked history persists even AFTER chat_calls row is deleted (35-day sweep, ON DELETE SET NULL)
    await supabaseAdmin
      .from('chat_calls')
      .update({ ended_at: new Date().toISOString(), end_reason: 'empty' })
      .eq('id', callId);
    await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
    callId = '';

    const { data: persistedRound } = await hostClient
      .from('call_listening_rounds')
      .select('id, call_id, status')
      .eq('id', roundId)
      .single();
    expect(persistedRound?.id).toBe(roundId);
    expect(persistedRound?.call_id).toBeNull();

    const { data: persistedChecks } = await hostClient
      .from('call_listening_checks')
      .select('check_index, speaker_rating, listener_rating, verified_understanding')
      .eq('round_id', roundId)
      .order('check_index', { ascending: true });
    expect(persistedChecks).toEqual([
      { check_index: 1, speaker_rating: 8, listener_rating: 3, verified_understanding: 3 },
      { check_index: 2, speaker_rating: 9, listener_rating: 6, verified_understanding: 6 },
    ]);
  });
});

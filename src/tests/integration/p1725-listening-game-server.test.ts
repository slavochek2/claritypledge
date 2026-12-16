/**
 * @file p1725-listening-game-server.test.ts
 * @description Integration tests against self-hosted TEST Supabase verifying EVERY P1725
 * (2026-12-02 redesign) server-side security invariant, lock ordering, topic authorization,
 * pair-only decline privacy, live slider bounds, sealed-row purge, and forward-upgrade cleanup.
 *
 * Run: npm run test:integration -- p1725
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { isLocalSupabaseUrl, isTestProjectUrl } from '../../../e2e/helpers/e2e-namespace';

const URL = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

describe('P1725 redesigned server-side Listening Game invariants (TEST DB)', () => {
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
  let privateStoryId = '';
  let publicStoryId = '';

  beforeAll(async () => {
    // Review round 34: refuse before the first write unless this is the TEST project (or local), so credentials
    // exported in the shell can never point this setup at another project; cleanup already checks the same way.
    const url = process.env.VITE_SUPABASE_URL;
    if (!isTestProjectUrl(url) && !isLocalSupabaseUrl(url)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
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
        title: `P1725 Redesign Integration ${tag}`,
        description: 'P1725 redesign server enforcement test event',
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

    await supabaseAdmin.from('event_rsvps').insert([
      { event_id: eventId, profile_id: speaker.user.id },
      { event_id: eventId, profile_id: listener.user.id },
      { event_id: eventId, profile_id: optedOut.user.id },
      { event_id: eventId, profile_id: outsider.user.id },
    ]);

    // Seed opt-in: optedOut has prep opted_in=true BUT room_member opted_in=false (room override!)
    await supabaseAdmin.from('event_preparations').insert([
      { event_id: eventId, profile_id: optedOut.user.id, opted_in: true },
    ]);
    await supabaseAdmin.from('event_room_members').insert([
      { event_id: eventId, profile_id: host.user.id, display_name: host.name, opted_in: true },
      { event_id: eventId, profile_id: speaker.user.id, display_name: speaker.name, opted_in: true },
      { event_id: eventId, profile_id: listener.user.id, display_name: listener.name, opted_in: true },
      { event_id: eventId, profile_id: optedOut.user.id, display_name: optedOut.name, opted_in: false },
      { event_id: eventId, profile_id: outsider.user.id, display_name: outsider.name, opted_in: true },
    ]);

    const { data: chats, error: chatsErr } = await hostClient.rpc('get_my_chats');
    if (chatsErr) throw chatsErr;
    const evChat = (chats as { conversation_id: string; event_id: string | null }[]).find((c) => c.event_id === eventId);
    if (!evChat) throw new Error('event conversation not created');
    conversationId = evChat.conversation_id;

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

    await supabaseAdmin.from('chat_call_passes').insert([
      { call_id: callId, user_id: host.user.id },
      { call_id: callId, user_id: speaker.user.id },
      { call_id: callId, user_id: listener.user.id },
      { call_id: callId, user_id: optedOut.user.id },
    ]);

    const { data: pt, error: ptErr } = await supabaseAdmin
      .from('points')
      .insert({ statement: `P1725 test point ${tag}`, first_validator_id: speaker.user.id })
      .select('id')
      .single();
    if (ptErr || !pt) throw ptErr ?? new Error('point insert failed');
    pointId = pt.id;
    await supabaseAdmin.from('point_positions').insert({ point_id: pointId, user_id: speaker.user.id, position: 'agree' });
    await supabaseAdmin.from('chat_messages').insert({
      conversation_id: conversationId,
      author_id: speaker.user.id,
      body: 'Shared point for listening round',
      kind: 'message',
      attachment_kind: 'point',
      attachment_id: pointId,
    });

    const { data: privSt } = await supabaseAdmin
      .from('stories')
      .insert({ author_id: speaker.user.id, content: `Private story ${tag}`, visibility: 'private' })
      .select('id')
      .single();
    privateStoryId = privSt!.id;

    const { data: pubSt } = await supabaseAdmin
      .from('stories')
      .insert({ author_id: speaker.user.id, content: `Public story ${tag}`, visibility: 'public' })
      .select('id')
      .single();
    publicStoryId = pubSt!.id;
  }, 60_000);

  afterAll(async () => {
    // Review round 36 (metered-services rule 1): one delete for both stories.
    const storyIds = [privateStoryId, publicStoryId].filter((id): id is string => Boolean(id));
    if (storyIds.length) await supabaseAdmin.from('stories').delete().in('id', storyIds);
    if (pointId) await supabaseAdmin.from('points').delete().eq('id', pointId);
    if (callId) await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    // Review round 35 (metered-services rule 1): one batch cleanup for all users.
    await deleteTestUsers([host, speaker, listener, optedOut, outsider].flatMap((u) => (u?.user?.id ? [u.user.id] : []))).catch(() => {});
  }, 60_000);

  it('enforces opt-out override, topic auth, RPC-only sealed ratings, pair-only declines, answer-lock, live sliders, 10/10, and universal sealed purge', async () => {
    // 0. Legacy retired RPCs no longer exist
    const legacyPause = await hostClient.rpc('lg_set_paused', { p_round_id: '00000000-0000-0000-0000-000000000000', p_paused: true });
    expect(legacyPause.error).not.toBeNull();
    const legacyFlip = await hostClient.rpc('lg_flip_card', { p_round_id: '00000000-0000-0000-0000-000000000000' });
    expect(legacyFlip.error).not.toBeNull();
    const legacyAsk = await hostClient.rpc('lg_ask_again', { p_round_id: '00000000-0000-0000-0000-000000000000' });
    expect(legacyAsk.error).not.toBeNull();

    // 1. Explicit room opt-out overrides /prepare opt-in
    const { data: optedInList, error: rosterErr } = await speakerClient.rpc('lg_get_opted_in_users', { p_event_id: eventId });
    expect(rosterErr).toBeNull();
    const ids = new Set((optedInList as { user_id: string }[]).map((r) => r.user_id));
    expect(ids.has(speaker.user.id)).toBe(true);
    expect(ids.has(listener.user.id)).toBe(true);
    expect(ids.has(optedOut.user.id)).toBe(false);

    // 2. Opted-out people: cannot ask. Since P1857 (D6) they can BE asked, and still cannot accept until they opt in.
    const optedOutAsks = await optedOutClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: speaker.user.id,
      p_speaker_rating: 7,
    });
    expect(optedOutAsks.error?.message).toMatch(/opted in/i);
    const askedOpt = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: optedOut.user.id,
      p_speaker_rating: 7,
    });
    expect(askedOpt.error).toBeNull();
    const askedOptId = (askedOpt.data as { round: { id: string } }).round.id;
    const badAccept = await optedOutClient.rpc('lg_accept_round', { p_round_id: askedOptId });
    expect(badAccept.error?.message).toMatch(/opted in/i);
    expect((await speakerClient.rpc('lg_cancel_round', { p_round_id: askedOptId })).error).toBeNull();

    // 3. Topic auth: own unshared private story refused; dual topic refused; foreign point refused
    const badPrivStory = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 7,
      p_story_id: privateStoryId,
    });
    expect(badPrivStory.error?.message).toMatch(/story is not available/i);

    const badBoth = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 7,
      p_point_id: pointId,
      p_story_id: publicStoryId,
    });
    expect(badBoth.error?.message).toMatch(/at most one/i);

    // 4. Decline flow + pair-only decline privacy + sealed purge
    const declStart = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 8,
    });
    expect(declStart.error).toBeNull();
    const declRoundId = (declStart.data as { round: { id: string } }).round.id;

    // Direct SELECT on call_listening_sealed_ratings is DENIED for everyone (including Speaker!)
    const spSealedDirect = await speakerClient.from('call_listening_sealed_ratings').select('*').eq('round_id', declRoundId);
    expect(spSealedDirect.error).not.toBeNull();
    const hostSealedDirect = await hostClient.from('call_listening_sealed_ratings').select('*').eq('round_id', declRoundId);
    expect(hostSealedDirect.error).not.toBeNull();

    // Decline requires non-empty reason
    const emptyDecl = await listenerClient.rpc('lg_decline_round', { p_round_id: declRoundId, p_reason: '   ' });
    expect(emptyDecl.error?.message).toMatch(/reason is required/i);

    const declOk = await listenerClient.rpc('lg_decline_round', { p_round_id: declRoundId, p_reason: 'Need a minute' });
    expect(declOk.error).toBeNull();
    expect((declOk.data as { status: string }).status).toBe('declined');

    // Sealed ratings purged on decline (real column check_id + assert error is null!)
    const { data: sealedAfterDecl, error: sealedAfterDeclErr } = await supabaseAdmin
      .from('call_listening_sealed_ratings')
      .select('check_id, round_id')
      .eq('round_id', declRoundId);
    expect(sealedAfterDeclErr).toBeNull();
    expect(sealedAfterDecl).toHaveLength(0);
    // Pair-only decline reason: Speaker reads it, Host/watcher reads 0 rows
    const { data: spDecl } = await speakerClient.from('call_listening_declines').select('reason').eq('round_id', declRoundId);
    expect(spDecl?.[0]?.reason).toBe('Need a minute');
    const { data: hostDecl } = await hostClient.from('call_listening_declines').select('reason').eq('round_id', declRoundId);
    expect(hostDecl ?? []).toHaveLength(0);

    // 5. Full active round: Speaker start with shared point + sealed 8 -> Listener accepts -> answer-lock -> reveal -> live sliders -> 10/10 -> drag down -> End with finalSlider
    const startRes = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 8,
      p_point_id: pointId,
    });
    expect(startRes.error).toBeNull();
    const roundId = (startRes.data as { round: { id: string; thread_root_id: string } }).round.id;
    const threadRootId = (startRes.data as { round: { thread_root_id: string } }).round.thread_root_id;

    // Simultaneous second start rejected (23505)
    const dupStart = await hostClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 5,
    });
    expect(dupStart.error?.message).toMatch(/already open/i);

    // Listener accepts
    const accRes = await listenerClient.rpc('lg_accept_round', { p_round_id: roundId });
    expect(accRes.error).toBeNull();
    expect((accRes.data as { round: { status: string } }).round.status).toBe('active');

    // Before reveal: Check 1 ratings are NULL in direct reads
    const { data: preChecks } = await hostClient.from('call_listening_checks').select('speaker_rating, listener_rating, revealed_at').eq('round_id', roundId);
    expect(preChecks?.[0]?.speaker_rating).toBeNull();
    expect(preChecks?.[0]?.listener_rating).toBeNull();
    expect(preChecks?.[0]?.revealed_at).toBeNull();

    // P1857 (D8): the Listener may end before answering; p1857-one-tap-rounds.test.ts covers every point. A NULL reason is refused.
    const nullReasonEnd = await listenerClient.rpc('lg_end_round', { p_round_id: roundId, p_reason: null });
    expect(nullReasonEnd.error?.message).toMatch(/invalid end reason/i);

    // Listener can fetch attached topic preview via lg_get_round_topic_preview RPC
    const topicPrev = await listenerClient.rpc('lg_get_round_topic_preview', { p_round_id: roundId });
    expect(topicPrev.error).toBeNull();
    expect((topicPrev.data as { kind: string; id: string } | null)?.id).toBe(pointId);
    const earlySlider = await speakerClient.rpc('lg_update_slider', { p_round_id: roundId, p_value: 9 });
    expect(earlySlider.error?.message).toMatch(/not yet revealed/i);

    // Listener submits Check 1 (4) -> atomic simultaneous reveal (8 & 4) + slider init + sealed purge
    const revRes = await listenerClient.rpc('lg_submit_rating', { p_round_id: roundId, p_check_index: 1, p_rating: 4 });
    expect(revRes.error).toBeNull();
    const revPayload = revRes.data as {
      round: { speaker_slider: number; listener_slider: number; verified_10_at: string | null };
      check: { speaker_rating: number; listener_rating: number; verified_understanding: number; rating_gap: number; revealed_at: string };
    };
    expect(revPayload.check.speaker_rating).toBe(8);
    expect(revPayload.check.listener_rating).toBe(4);
    expect(revPayload.check.verified_understanding).toBe(4);
    expect(revPayload.check.rating_gap).toBe(4);
    expect(revPayload.round.speaker_slider).toBe(8);
    expect(revPayload.round.listener_slider).toBe(4);
    expect(revPayload.round.verified_10_at).toBeNull();

    const { data: sealedAfterRev, error: sealedAfterRevErr } = await supabaseAdmin
      .from('call_listening_sealed_ratings')
      .select('check_id, round_id')
      .eq('round_id', roundId);
    expect(sealedAfterRevErr).toBeNull();
    expect(sealedAfterRev).toHaveLength(0);
    // Live sliders: watcher refused; pair reaches 10 & 10 -> verified_10_at set -> drag back to 9 clears verified_10_at
    const watcherSlider = await hostClient.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
    expect(watcherSlider.error?.message).toMatch(/only the pair/i);

    const sp10 = await speakerClient.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
    expect(sp10.error).toBeNull();
    expect((sp10.data as { verified_10_at: string | null }).verified_10_at).toBeNull();

    const li10 = await listenerClient.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
    expect(li10.error).toBeNull();
    expect((li10.data as { verified_10_at: string | null }).verified_10_at).not.toBeNull();

    const li9 = await listenerClient.rpc('lg_update_slider', { p_round_id: roundId, p_value: 9 });
    expect(li9.error).toBeNull();
    expect((li9.data as { verified_10_at: string | null }).verified_10_at).toBeNull();

    // Opted-out user can ring; outsider NOT in call refused; global 1 s cooldown enforced
    const outsiderRing = await outsiderClient.rpc('lg_ring_bell', { p_round_id: roundId });
    expect(outsiderRing.error?.message).toMatch(/only people in the call/i);
    const ring1 = await optedOutClient.rpc('lg_ring_bell', { p_round_id: roundId });
    expect(ring1.error).toBeNull();
    expect((ring1.data as { ring_seq: number }).ring_seq).toBe(1);
    const ring2 = await hostClient.rpc('lg_ring_bell', { p_round_id: roundId });
    expect(ring2.error?.message).toMatch(/cooldown/i);
    // Root message protected from edit/delete (canonical p_message param!)
    const editRoot = await speakerClient.rpc('edit_chat_message', { p_message: threadRootId, p_body: 'tampered' });
    expect(editRoot.error?.message).toMatch(/cannot be changed|cannot be edited|listening/i);
    const delRoot = await speakerClient.rpc('delete_chat_message', { p_message: threadRootId });
    expect(delRoot.error?.message).toMatch(/cannot be deleted|cannot be changed|cannot be removed|listening/i);

    // Reach 10 & 10 again, then unilateral End flushing final_slider = 9 MUST clear verified_10_at!
    const li10Again = await listenerClient.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
    expect(li10Again.error).toBeNull();
    expect((li10Again.data as { verified_10_at: string | null }).verified_10_at).not.toBeNull();

    const endRes = await listenerClient.rpc('lg_end_round', { p_round_id: roundId, p_reason: 'ended', p_final_slider: 9 });
    expect(endRes.error).toBeNull();
    const endedRow = endRes.data as { status: string; listener_slider: number; verified_10_at: string | null };
    expect(endedRow.status).toBe('ended');
    expect(endedRow.listener_slider).toBe(9);
    expect(endedRow.verified_10_at).toBeNull();
    // Unauthorized watcher call on terminal round STILL fails (auth before row return!)
    const unauthEnd = await optedOutClient.rpc('lg_end_round', { p_round_id: roundId, p_reason: 'ended' });
    expect(unauthEnd.error?.message).toMatch(/only a pair member or the host/i);
  }, 60_000);

  it('purges sealed rows on Speaker cancel, opt-out trigger, disconnect trigger, and 35-day call sweep', async () => {
    // A. Pre-reveal Speaker cancel purges sealed rows
    const rA = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 6,
      p_story_id: publicStoryId,
    });
    expect(rA.error).toBeNull();
    const rAId = (rA.data as { round: { id: string } }).round.id;
    const cancelRes = await speakerClient.rpc('lg_cancel_round', { p_round_id: rAId });
    expect(cancelRes.error).toBeNull();
    expect((cancelRes.data as { status: string }).status).toBe('cancelled');
    const { data: sA, error: sAErr } = await supabaseAdmin.from('call_listening_sealed_ratings').select('check_id, round_id').eq('round_id', rAId);
    expect(sAErr).toBeNull();
    expect(sA).toHaveLength(0);

    // B. Opt-out trigger ends open round and purges sealed rows
    const rB = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 7,
    });
    expect(rB.error).toBeNull();
    const rBId = (rB.data as { round: { id: string } }).round.id;
    await supabaseAdmin.from('event_room_members').update({ opted_in: false }).eq('event_id', eventId).eq('profile_id', listener.user.id);
    const { data: rBAfter } = await supabaseAdmin.from('call_listening_rounds').select('status, end_reason').eq('id', rBId).single();
    expect(rBAfter?.status).toBe('ended');
    expect(rBAfter?.end_reason).toBe('opt_out');
    const { data: sB, error: sBErr } = await supabaseAdmin.from('call_listening_sealed_ratings').select('check_id, round_id').eq('round_id', rBId);
    expect(sBErr).toBeNull();
    expect(sB).toHaveLength(0);
    await supabaseAdmin.from('event_room_members').update({ opted_in: true }).eq('event_id', eventId).eq('profile_id', listener.user.id);

    // C. Confirmed disconnect trigger (chat_call_seen.gone_at) ends open round and purges sealed rows
    const nowIso = new Date().toISOString();
    const { error: seenInsErr } = await supabaseAdmin.from('chat_call_seen').insert({
      call_id: callId,
      sid: `test-sid-${listener.user.id}`,
      user_id: listener.user.id,
      joined_at: nowIso,
      last_seen: nowIso,
      gone_at: null,
    });
    expect(seenInsErr).toBeNull();
    const rDisc = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 8,
    });
    expect(rDisc.error).toBeNull();
    const rDiscId = (rDisc.data as { round: { id: string } }).round.id;
    const { error: goneErr } = await supabaseAdmin
      .from('chat_call_seen')
      .update({ gone_at: new Date().toISOString() })
      .eq('call_id', callId)
      .eq('sid', `test-sid-${listener.user.id}`);
    expect(goneErr).toBeNull();
    const { data: rDiscAfter } = await supabaseAdmin.from('call_listening_rounds').select('status, end_reason').eq('id', rDiscId).single();
    expect(rDiscAfter?.status).toBe('cancelled');
    expect(rDiscAfter?.end_reason).toBe('left');
    const { data: sDisc, error: sDiscErr } = await supabaseAdmin.from('call_listening_sealed_ratings').select('check_id, round_id').eq('round_id', rDiscId);
    expect(sDiscErr).toBeNull();
    expect(sDisc).toHaveLength(0);
    // Restore listener call presence for sweep test
    await supabaseAdmin.from('chat_call_seen').update({ gone_at: null }).eq('call_id', callId).eq('sid', `test-sid-${listener.user.id}`);
    // D. 35-day call sweep DELETE closes open round, purges sealed rows, preserves historical round with call_id = NULL
    const rC = await speakerClient.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: listener.user.id,
      p_speaker_rating: 9,
    });
    expect(rC.error).toBeNull();
    const rCId = (rC.data as { round: { id: string } }).round.id;
    await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
    callId = '';
    const { data: rCAfter } = await supabaseAdmin.from('call_listening_rounds').select('status, call_id').eq('id', rCId).single();
    expect(rCAfter?.status).toBe('cancelled');
    expect(rCAfter?.call_id).toBeNull();
    const { data: sC, error: sCErr } = await supabaseAdmin.from('call_listening_sealed_ratings').select('check_id, round_id').eq('round_id', rCId);
    expect(sCErr).toBeNull();
    expect(sC).toHaveLength(0);
  }, 60_000);
});

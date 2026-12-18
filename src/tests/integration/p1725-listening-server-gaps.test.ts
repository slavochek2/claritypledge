/**
 * @file p1725-listening-server-gaps.test.ts
 * @description Integration tests (TEST DB) for P1725 acceptance claims about concurrent starts,
 * topic visibility, sealed-rating privacy, host cancel/end purge, slider refusal after end,
 * and concurrent cancel/accept.
 *
 * Run: npm run test:integration -- p1725-listening-server-gaps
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

describe('P1725 listening game server gaps (TEST DB)', () => {
  let host: TestUser;
  let speaker: TestUser;
  let listener: TestUser;
  let outsider: TestUser;

  let hostClient: SupabaseClient;
  let speakerClient: SupabaseClient;
  let listenerClient: SupabaseClient;
  let outsiderClient: SupabaseClient;

  let eventId = '';
  let conversationId = '';
  let callId = '';
  const pointIds: string[] = [];
  let sharedPointId = '';

  async function startRound(client: SupabaseClient, partner: TestUser, rating = 7, extra: Record<string, unknown> = {}) {
    return client.rpc('lg_start_round', {
      p_conversation_id: conversationId,
      p_partner_id: partner.user.id,
      p_speaker_rating: rating,
      ...extra,
    });
  }
  const roundIdOf = (data: unknown) => (data as { round: { id: string } }).round.id;

  async function openRounds() {
    const { data, error } = await supabaseAdmin
      .from('call_listening_rounds')
      .select('id, status')
      .eq('call_id', callId)
      .in('status', ['pending', 'active']);
    expect(error).toBeNull();
    return data ?? [];
  }
  async function sealedCount(roundId: string) {
    const { data, error } = await supabaseAdmin
      .from('call_listening_sealed_ratings')
      .select('check_id')
      .eq('round_id', roundId);
    expect(error).toBeNull();
    return (data ?? []).length;
  }
  async function statusOf(roundId: string) {
    const { data } = await supabaseAdmin.from('call_listening_rounds').select('status').eq('id', roundId).single();
    return data?.status as string;
  }

  async function newSharedPoint(tag: string, visibility: 'public' | 'private' = 'public') {
    const { data: pt, error } = await supabaseAdmin
      .from('points')
      .insert({ statement: `P1725 gaps point ${tag}`, first_validator_id: speaker.user.id, visibility })
      .select('id')
      .single();
    if (error || !pt) throw error ?? new Error('point insert failed');
    pointIds.push(pt.id);
    await supabaseAdmin.from('point_positions').insert({ point_id: pt.id, user_id: speaker.user.id, position: 'agree' });
    return pt.id as string;
  }
  async function shareInChat(pointId: string) {
    const { data, error } = await supabaseAdmin
      .from('chat_messages')
      .insert({
        conversation_id: conversationId,
        author_id: speaker.user.id,
        body: 'Shared point',
        kind: 'message',
        attachment_kind: 'point',
        attachment_id: pointId,
      })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('message insert failed');
    return data.id as string;
  }

  beforeAll(async () => {
    // Review round 34: refuse before the first write unless this is the TEST project (or local), so credentials
    // exported in the shell can never point this setup at another project; cleanup already checks the same way.
    const url = process.env.VITE_SUPABASE_URL;
    if (!isTestProjectUrl(url) && !isLocalSupabaseUrl(url)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
    const tag = Date.now();
    host = await createTestUser({ name: `P1725G Host ${tag}` });
    speaker = await createTestUser({ name: `P1725G Speaker ${tag}` });
    listener = await createTestUser({ name: `P1725G Listener ${tag}` });
    outsider = await createTestUser({ name: `P1725G Watcher ${tag}` });

    [hostClient, speakerClient, listenerClient, outsiderClient] = await Promise.all([
      signedIn(host),
      signedIn(speaker),
      signedIn(listener),
      signedIn(outsider),
    ]);

    const { data: ev, error: evErr } = await supabaseAdmin
      .from('events')
      .insert({
        slug: `p1725-gaps-${tag}`,
        title: `P1725 Gaps Integration ${tag}`,
        description: 'P1725 server gaps test event',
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
      { event_id: eventId, profile_id: outsider.user.id },
    ]);
    await supabaseAdmin.from('event_room_members').insert([
      { event_id: eventId, profile_id: host.user.id, display_name: host.name, opted_in: true },
      { event_id: eventId, profile_id: speaker.user.id, display_name: speaker.name, opted_in: true },
      { event_id: eventId, profile_id: listener.user.id, display_name: listener.name, opted_in: true },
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
    ]);

    sharedPointId = await newSharedPoint(`shared ${tag}`);
    await shareInChat(sharedPointId);
  }, 60_000);

  afterAll(async () => {
    // Review round 35 (metered-services rule 1): one batch delete per table, never one per row or user.
    if (pointIds.length) await supabaseAdmin.from('points').delete().in('id', pointIds);
    if (callId) await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    await deleteTestUsers([host, speaker, listener, outsider].flatMap((u) => (u?.user?.id ? [u.user.id] : []))).catch(() => {});
  }, 60_000);

  it('claim 1: simultaneous starts from both pair members yield exactly one round, the loser is refused 23505', async () => {
    const [a, b] = await Promise.all([startRound(speakerClient, listener, 6), startRound(listenerClient, speaker, 9)]);
    const results = [a, b];
    const winners = results.filter((r) => r.error === null);
    const losers = results.filter((r) => r.error !== null);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]!.error?.code).toBe('23505');
    expect(losers[0]!.error?.message).toMatch(/already open/i);

    const open = await openRounds();
    expect(open).toHaveLength(1);
    expect(open[0]!.id).toBe(roundIdOf(winners[0]!.data));

    const winnerClient = a.error === null ? speakerClient : listenerClient;
    const cancel = await winnerClient.rpc('lg_cancel_round', { p_round_id: open[0]!.id });
    expect(cancel.error).toBeNull();
    expect(await openRounds()).toHaveLength(0);
  }, 60_000);

  // P1857 D76: a public point needs no sharing, so claims 2 and 3 use a private one.
  it('claim 2: a private point that is not shared in this event chat is refused with 42501', async () => {
    const unsharedId = await newSharedPoint('unshared', 'private');
    const res = await startRound(speakerClient, listener, 7, { p_point_id: unsharedId });
    expect(res.error?.code).toBe('42501');
    expect(res.error?.message).toMatch(/point is not shared/i);

    const missing = await startRound(speakerClient, listener, 7, { p_point_id: '00000000-0000-0000-0000-000000000000' });
    expect(missing.error?.code).toBe('42501');
    expect(await openRounds()).toHaveLength(0);
  }, 60_000);

  it('claim 3: an attachment whose chat message was deleted is refused', async () => {
    const ptId = await newSharedPoint('deleted', 'private');
    const msgId = await shareInChat(ptId);
    const ok = await startRound(speakerClient, listener, 7, { p_point_id: ptId });
    expect(ok.error).toBeNull();
    const okId = roundIdOf(ok.data);
    expect((await speakerClient.rpc('lg_cancel_round', { p_round_id: okId })).error).toBeNull();

    const del = await speakerClient.rpc('delete_chat_message', { p_message: msgId });
    expect(del.error).toBeNull();
    const { data: gone } = await supabaseAdmin.from('chat_messages').select('deleted_at').eq('id', msgId).single();
    expect(gone?.deleted_at).not.toBeNull();

    const res = await startRound(speakerClient, listener, 7, { p_point_id: ptId });
    expect(res.error?.code).toBe('42501');
    expect(res.error?.message).toMatch(/point is not shared/i);
    expect(await openRounds()).toHaveLength(0);
  }, 60_000);

  it('claim 4: before reveal, listener and watcher direct SELECT on sealed ratings returns no rows', async () => {
    const start = await startRound(speakerClient, listener, 8, { p_point_id: sharedPointId });
    expect(start.error).toBeNull();
    const roundId = roundIdOf(start.data);
    expect(await sealedCount(roundId)).toBeGreaterThan(0); // control: row exists

    for (const client of [listenerClient, outsiderClient]) {
      const { data, error } = await client.from('call_listening_sealed_ratings').select('*').eq('round_id', roundId);
      expect(error !== null || (data ?? []).length === 0).toBe(true);
      expect(data ?? []).toHaveLength(0);
    }

    const acc = await listenerClient.rpc('lg_accept_round', { p_round_id: roundId });
    expect(acc.error).toBeNull();
    const { data: afterAccept, error: afterAcceptErr } = await listenerClient
      .from('call_listening_sealed_ratings')
      .select('*')
      .eq('round_id', roundId);
    expect(afterAcceptErr !== null || (afterAccept ?? []).length === 0).toBe(true);
    expect(afterAccept ?? []).toHaveLength(0);

    expect((await speakerClient.rpc('lg_cancel_round', { p_round_id: roundId })).error).toBeNull();
  }, 60_000);

  it('claim 5: host cancel and host end both leave zero sealed rows', async () => {
    const s1 = await startRound(speakerClient, listener, 5);
    expect(s1.error).toBeNull();
    const r1 = roundIdOf(s1.data);
    expect(await sealedCount(r1)).toBeGreaterThan(0);
    const hc = await hostClient.rpc('lg_cancel_round', { p_round_id: r1 });
    expect(hc.error).toBeNull();
    expect((hc.data as { status: string }).status).toBe('cancelled');
    expect(await sealedCount(r1)).toBe(0);

    const s2 = await startRound(speakerClient, listener, 6);
    expect(s2.error).toBeNull();
    const r2 = roundIdOf(s2.data);
    expect((await listenerClient.rpc('lg_accept_round', { p_round_id: r2 })).error).toBeNull();
    expect(await sealedCount(r2)).toBeGreaterThan(0);
    const he = await hostClient.rpc('lg_end_round', { p_round_id: r2, p_reason: 'ended' });
    expect(he.error).toBeNull();
    expect(['ended', 'cancelled']).toContain((he.data as { status: string }).status);
    expect(await sealedCount(r2)).toBe(0);
    expect(await openRounds()).toHaveLength(0);
  }, 60_000);

  it('claim 6: slider RPCs are refused after the round ended', async () => {
    const start = await startRound(speakerClient, listener, 8);
    expect(start.error).toBeNull();
    const roundId = roundIdOf(start.data);
    expect((await listenerClient.rpc('lg_accept_round', { p_round_id: roundId })).error).toBeNull();
    expect((await listenerClient.rpc('lg_submit_rating', { p_round_id: roundId, p_check_index: 1, p_rating: 4 })).error).toBeNull();
    const live = await speakerClient.rpc('lg_update_slider', { p_round_id: roundId, p_value: 9 });
    expect(live.error).toBeNull(); // control: slider works while active

    const end = await listenerClient.rpc('lg_end_round', { p_round_id: roundId, p_reason: 'ended' });
    expect(end.error).toBeNull();
    expect((end.data as { status: string }).status).toBe('ended');

    for (const client of [speakerClient, listenerClient]) {
      const res = await client.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
      expect(res.error?.code).toBe('22023');
      expect(res.error?.message).toMatch(/not active/i);
    }
  }, 60_000);

  it('claim 7: concurrent cancel (speaker) and accept (listener) end in one consistent status', async () => {
    const start = await startRound(speakerClient, listener, 7);
    expect(start.error).toBeNull();
    const roundId = roundIdOf(start.data);

    const [cancel, accept] = await Promise.all([
      speakerClient.rpc('lg_cancel_round', { p_round_id: roundId }),
      listenerClient.rpc('lg_accept_round', { p_round_id: roundId }),
    ]);

    // Server serializes on the conversation lock. Cancel is allowed on a pending OR unrevealed
    // active round, so cancel always succeeds; accept succeeds only if it ran first.
    expect(cancel.error).toBeNull();
    if (accept.error) expect(accept.error.message).toMatch(/not pending/i);
    expect(await statusOf(roundId)).toBe('cancelled');
    expect(await sealedCount(roundId)).toBe(0);
    expect(await openRounds()).toHaveLength(0);
  }, 60_000);
});

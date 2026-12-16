/**
 * @file p1776-listening-chat-server.test.ts
 * @description Integration tests against TEST Supabase for P1776: the Listening Game in dm and group chats
 * (per-chat yes, membership/block/no ending rounds, mirror refused, event chats unchanged).
 *
 * Run: npm run test:integration -- p1776
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { isLocalSupabaseUrl, isTestProjectUrl } from '../../../e2e/helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, deleteTestOrganization, type TestOrganization } from '../../../e2e/helpers/test-organization';
import { purgeChatFor } from '../../../e2e/helpers/test-chat';

const URL = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

describe('P1776 Listening Game in dm and group chats (TEST DB)', () => {
  let A: TestUser, B: TestUser, C: TestUser, D: TestUser, S: TestUser, HOST: TestUser;
  let cA: SupabaseClient, cB: SupabaseClient, cC: SupabaseClient, cD: SupabaseClient, cS: SupabaseClient;
  let org: TestOrganization;
  let eventId = '';
  let eventConvId = '';
  let groupConvId = '';
  let mirrorConvId = '';
  let dmAB = '';
  let dmBC = '';
  let dmAC = '';
  let dmAD = '';
  const convIds: string[] = [];
  const callIds: string[] = [];

  // start_dm refuses strangers (no shared reason), so the dm row is seeded directly, as p1650 does.
  async function dmOf(a: TestUser, b: TestUser): Promise<string> {
    const [lo, hi] = [a.user.id, b.user.id].sort();
    const { data, error } = await supabaseAdmin
      .from('chat_conversations')
      .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: a.user.id, last_message_at: new Date().toISOString() })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('dm insert failed');
    convIds.push(data.id);
    return data.id;
  }

  async function mkCall(convId: string, startedBy: TestUser, people: TestUser[]): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('chat_calls')
      .insert({ conversation_id: convId, started_by: startedBy.user.id, ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('call insert failed');
    callIds.push(data.id);
    const { error: pErr } = await supabaseAdmin.from('chat_call_passes').insert(people.map((p) => ({ call_id: data.id, user_id: p.user.id })));
    if (pErr) throw pErr;
    return data.id;
  }

  async function yes(client: SupabaseClient, convId: string, v = true) {
    const r = await client.rpc('lg_set_chat_optin', { p_conversation_id: convId, p_opted_in: v });
    expect(r.error).toBeNull();
  }

  async function start(client: SupabaseClient, convId: string, partner: TestUser, rating = 7) {
    return client.rpc('lg_start_round', { p_conversation_id: convId, p_partner_id: partner.user.id, p_speaker_rating: rating });
  }

  async function roundRow(id: string) {
    const { data } = await supabaseAdmin.from('call_listening_rounds').select('*').eq('id', id).single();
    return data as { status: string; end_reason: string | null; verified_10_at: string | null; ended_at: string | null };
  }

  beforeAll(async () => {
    const url = process.env.VITE_SUPABASE_URL;
    if (!isTestProjectUrl(url) && !isLocalSupabaseUrl(url)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
    const tag = Date.now();
    const users = await Promise.all(
      ['A', 'B', 'C', 'D', 'S', 'Host'].map((n) => createTestUser({ name: `P1776 ${n} ${tag}` })),
    );
    [A, B, C, D, S, HOST] = users as [TestUser, TestUser, TestUser, TestUser, TestUser, TestUser];
    const clients = await Promise.all([A, B, C, D, S].map(signedIn));
    [cA, cB, cC, cD, cS] = clients as [SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient];

    org = await createTestOrganization({ name: `P1776 org ${tag}`, visibility: 'public' });
    for (const u of [A, B, C]) await createTestMembership(org.id, u.user.id);

    // Chats are ensured by get_my_chats (group per org membership, mirror per person).
    await cA.rpc('get_my_chats');
    await cC.rpc('get_my_chats');
    const { data: g } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org.id).single();
    if (!g) throw new Error('group conversation not created');
    groupConvId = g.id;
    const { data: m } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'mirror').eq('owner_id', A.user.id).single();
    if (!m) throw new Error('mirror conversation not created');
    mirrorConvId = m.id;

    dmAB = await dmOf(A, B);
    dmBC = await dmOf(B, C);
    dmAC = await dmOf(A, C);
    dmAD = await dmOf(A, D);

    await mkCall(dmAB, A, [A, B]);
    await mkCall(dmBC, B, [B, C]);
    await mkCall(dmAC, A, [A, C]);
    await mkCall(dmAD, A, [A, D]);
    await mkCall(groupConvId, A, [A, B, C]);
    await mkCall(mirrorConvId, A, [A, B]);

    // Event chat for the smoke test: the host exists, S has no RSVP.
    const { data: ev, error: evErr } = await supabaseAdmin
      .from('events')
      .insert({
        slug: `p1776-it-${tag}`,
        title: `P1776 event ${tag}`,
        description: 'P1776 event chat unchanged smoke',
        datetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        duration_minutes: 90,
        location: 'Online on Clarity Pledge',
        meeting_mode: 'online_cp',
        host_id: HOST.user.id,
        preparation_enabled: true,
      })
      .select('id')
      .single();
    if (evErr || !ev) throw evErr ?? new Error('event insert failed');
    eventId = ev.id;
    const cHost = await signedIn(HOST);
    const { data: chats } = await cHost.rpc('get_my_chats');
    const evChat = (chats as { conversation_id: string; event_id: string | null }[]).find((c) => c.event_id === eventId);
    if (!evChat) throw new Error('event conversation not created');
    eventConvId = evChat.conversation_id;
  }, 120_000);

  afterAll(async () => {
    const users = [A, B, C, D, S, HOST].flatMap((u) => (u?.user?.id ? [u.user.id] : []));
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    if (users.length) await supabaseAdmin.from('chat_blocks').delete().in('blocker_id', users);
    await purgeChatFor(users, convIds);
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    if (org?.id) await deleteTestOrganization(org.id);
    await deleteTestUsers(users).catch(() => {});
  }, 120_000);

  it('1. dm: both say yes, round runs to a verified 10 and posts a listening_round message', async () => {
    await yes(cA, dmAB);
    await yes(cB, dmAB);
    const started = await start(cA, dmAB, B, 10);
    expect(started.error).toBeNull();
    const roundId = (started.data as { round: { id: string } }).round.id;

    const acc = await cB.rpc('lg_accept_round', { p_round_id: roundId });
    expect(acc.error).toBeNull();
    const sub = await cB.rpc('lg_submit_rating', { p_round_id: roundId, p_check_index: 1, p_rating: 10 });
    expect(sub.error).toBeNull();
    const sl = await cA.rpc('lg_update_slider', { p_round_id: roundId, p_value: 10 });
    expect(sl.error).toBeNull();
    const end = await cA.rpc('lg_end_round', { p_round_id: roundId, p_reason: 'ended' });
    expect(end.error).toBeNull();

    const row = await roundRow(roundId);
    expect(row.status).toBe('ended');
    expect(row.verified_10_at).not.toBeNull();

    const { data: msgs } = await supabaseAdmin
      .from('chat_messages')
      .select('id')
      .eq('conversation_id', dmAB)
      .eq('system_kind', 'listening_round');
    expect((msgs ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it('2. group: a third member sees the round row but never the sealed ratings before reveal', async () => {
    await yes(cA, groupConvId);
    await yes(cB, groupConvId);
    const started = await start(cA, groupConvId, B, 8);
    expect(started.error).toBeNull();
    const roundId = (started.data as { round: { id: string } }).round.id;
    const acc = await cB.rpc('lg_accept_round', { p_round_id: roundId });
    expect(acc.error).toBeNull();

    // Admin proves a sealed row exists, so the zero below is hidden-by-policy, not absent.
    const { data: sealedAdmin } = await supabaseAdmin.from('call_listening_sealed_ratings').select('round_id').eq('round_id', roundId);
    expect((sealedAdmin ?? []).length).toBeGreaterThan(0);

    const third = await cC.from('call_listening_rounds').select('id').eq('id', roundId);
    expect(third.error).toBeNull();
    expect((third.data ?? []).length).toBe(1);

    for (const c of [cB, cC]) {
      const sealed = await c.from('call_listening_sealed_ratings').select('round_id').eq('round_id', roundId);
      expect((sealed.data ?? []).length).toBe(0);
    }

    const end = await cA.rpc('lg_end_round', { p_round_id: roundId, p_reason: 'ended' });
    expect(end.error).toBeNull();
  });

  it('3. with only one yes, asking works but accepting fails: both participants must be opted in (P1857 D6)', async () => {
    await yes(cB, dmBC);
    const r = await start(cB, dmBC, C);
    expect(r.error).toBeNull();
    const id = (r.data as { round: { id: string } }).round.id;
    const acc = await cC.rpc('lg_accept_round', { p_round_id: id });
    expect(acc.error?.message).toContain('both participants must be opted in');
    expect((await cB.rpc('lg_cancel_round', { p_round_id: id })).error).toBeNull();
    const back = await start(cC, dmBC, B);
    expect(back.error?.message).toContain('you must be opted in to ask');
  });

  it('4. a stranger cannot read, answer or start anything in the chat', async () => {
    const list = await cS.rpc('lg_get_chat_optins', { p_conversation_id: dmAB });
    expect(list.error).not.toBeNull();
    const setIn = await cS.rpc('lg_set_chat_optin', { p_conversation_id: dmAB, p_opted_in: true });
    expect(setIn.error).not.toBeNull();
    const st = await start(cS, dmAB, A);
    expect(st.error).not.toBeNull();
    const stG = await start(cS, groupConvId, A);
    expect(stG.error).not.toBeNull();

    const rounds = await cS.from('call_listening_rounds').select('id').in('conversation_id', [dmAB, groupConvId]);
    expect((rounds.data ?? []).length).toBe(0);
    const optins = await cS.from('chat_listening_optins').select('user_id').in('conversation_id', [dmAB, groupConvId]);
    expect((optins.data ?? []).length).toBe(0);
    // Control: the same read as a member returns rows.
    const own = await cA.from('chat_listening_optins').select('user_id').eq('conversation_id', dmAB);
    expect((own.data ?? []).length).toBeGreaterThan(0);
  });

  it('5. a removed group member loses the round and the yes, and must say yes again after rejoining', async () => {
    await yes(cA, groupConvId);
    await yes(cC, groupConvId);
    const started = await start(cA, groupConvId, C, 6);
    expect(started.error).toBeNull();
    const roundId = (started.data as { round: { id: string } }).round.id;

    const del = await supabaseAdmin.from('membership').delete().eq('org_id', org.id).eq('user_id', C.user.id);
    expect(del.error).toBeNull();

    const row = await roundRow(roundId);
    expect(['cancelled', 'ended']).toContain(row.status);
    const { data: opt } = await supabaseAdmin
      .from('chat_listening_optins')
      .select('opted_in')
      .eq('conversation_id', groupConvId)
      .eq('user_id', C.user.id)
      .single();
    expect(opt?.opted_in).toBe(false);

    const rounds = await cC.from('call_listening_rounds').select('id').eq('conversation_id', groupConvId);
    expect((rounds.data ?? []).length).toBe(0);
    const optins = await cC.from('chat_listening_optins').select('user_id').eq('conversation_id', groupConvId);
    expect((optins.data ?? []).length).toBe(0);

    await createTestMembership(org.id, C.user.id);
    // P1857 (D6): C can be asked, and the yes lost with the membership is still needed to accept.
    const again = await start(cA, groupConvId, C, 6);
    expect(again.error).toBeNull();
    const againId = (again.data as { round: { id: string } }).round.id;
    expect((await cC.rpc('lg_accept_round', { p_round_id: againId })).error?.message).toMatch(/opted in/i);
    expect((await cA.rpc('lg_cancel_round', { p_round_id: againId })).error).toBeNull();

    await yes(cC, groupConvId);
    const ok = await start(cA, groupConvId, C, 6);
    expect(ok.error).toBeNull();
    const id2 = (ok.data as { round: { id: string } }).round.id;
    const end2 = await cA.rpc('lg_end_round', { p_round_id: id2, p_reason: 'ended' });
    expect(end2.error).toBeNull();
  });

  it('6. changing yes to no mid-round ends the round', async () => {
    await yes(cA, dmAB);
    await yes(cB, dmAB);
    const started = await start(cA, dmAB, B, 7);
    expect(started.error).toBeNull();
    const roundId = (started.data as { round: { id: string } }).round.id;
    const acc = await cB.rpc('lg_accept_round', { p_round_id: roundId });
    expect(acc.error).toBeNull();

    await yes(cB, dmAB, false);
    const row = await roundRow(roundId);
    expect(['cancelled', 'ended']).toContain(row.status);
    expect(row.end_reason).toBe('opt_out');
  });

  it('7. dm block refuses start, accept and submit, and ends an open round with reason blocked', async () => {
    await yes(cA, dmAD);
    await yes(cD, dmAD);
    const started = await start(cA, dmAD, D, 7);
    expect(started.error).toBeNull();
    const roundId = (started.data as { round: { id: string } }).round.id;

    const blk = await cD.rpc('block_user', { p_other: A.user.id });
    expect(blk.error).toBeNull();

    const row = await roundRow(roundId);
    expect(['cancelled', 'ended']).toContain(row.status);
    expect(row.end_reason).toBe('blocked');

    const again = await start(cA, dmAD, D, 7);
    expect(again.error).not.toBeNull();
    const acc = await cD.rpc('lg_accept_round', { p_round_id: roundId });
    expect(acc.error).not.toBeNull();
    const sub = await cD.rpc('lg_submit_rating', { p_round_id: roundId, p_check_index: 1, p_rating: 5 });
    expect(sub.error).not.toBeNull();
  });

  it('8. mirror chat is refused for yes and start', async () => {
    const setIn = await cA.rpc('lg_set_chat_optin', { p_conversation_id: mirrorConvId, p_opted_in: true });
    expect(setIn.error?.message).toContain('not available in this chat');
    const st = await start(cA, mirrorConvId, B);
    expect(st.error?.message).toContain('not available in this chat');
  });

  it('9. a yes in one chat does not count in another chat', async () => {
    await yes(cA, dmAB);
    await yes(cC, dmAC);
    // P1857 (D6): C may ask; A's yes is in the other chat, so A can neither accept nor ask here.
    const r = await start(cC, dmAC, A);
    expect(r.error).toBeNull();
    const id = (r.data as { round: { id: string } }).round.id;
    expect((await cA.rpc('lg_accept_round', { p_round_id: id })).error?.message).toMatch(/opted in/i);
    expect((await cC.rpc('lg_cancel_round', { p_round_id: id })).error).toBeNull();
    expect((await start(cA, dmAC, C)).error?.message).toMatch(/opted in/i);
  });

  it('10. event chats unchanged: a non-RSVP user still gets "not an event member"', async () => {
    const r = await start(cS, eventConvId, A);
    expect(r.error?.message).toContain('not an event member');
  });
});

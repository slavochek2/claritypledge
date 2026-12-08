/**
 * @file p1798-calibration-rounds.test.ts
 * @description Integration tests against TEST Supabase for P1798: listening calibration counts rounds from calls
 * and meeting rooms as it counts /live records, the same for every visitor. Exact, hand-computed counts and averages
 * for /live only, rounds only and mixed people; rounds that must not count; breakdown faithfulness and row shape;
 * left chats; grants; letters stored as "not rated".
 *
 * Pairs below are (Speaker's number, Listener's number). For a round: the Speaker's number is where the Speaker's
 * slider rested when the round ended; the Listener's number is their check-1 rating.
 *
 * Run: npm run test:integration -- p1798
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { isLocalSupabaseUrl, isTestProjectUrl } from '../../../e2e/helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, deleteTestOrganization, deleteTestMembership, type TestOrganization } from '../../../e2e/helpers/test-organization';
import { purgeChatFor } from '../../../e2e/helpers/test-chat';

const URL = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;

function plainClient(): SupabaseClient {
  return createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = plainClient();
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

type Topic = { point?: string; story?: string } | null;
type Calib = {
  listener_count: number;
  speaker_count: number | null;
  listener_partner_avg: number | null;
  listener_self_avg: number | null;
  speaker_given_avg: number | null;
  speaker_partner_self_avg: number | null;
};
type Diff = {
  id: string; story_id: string | null; listener_rating: number; speaker_rating: number; speaker_name: string | null;
  speaker_slug: string | null; story_title: string | null; created_at: string; sort_order: number | null; kind: string;
  round_id: string | null; conversation_id: string | null; thread_root_id: string | null; topic_text: string | null;
};

describe('P1798 calibration counts rounds (TEST DB)', () => {
  let S: TestUser, S2: TestUser, S3: TestUser, Q: TestUser, L: TestUser, R: TestUser, M: TestUser, U: TestUser, W: TestUser;
  let X: TestUser, SP5: TestUser, SP4: TestUser;
  let cS: SupabaseClient, cS2: SupabaseClient, cS3: SupabaseClient, cQ: SupabaseClient, cL: SupabaseClient, cR: SupabaseClient;
  let cM: SupabaseClient, cU: SupabaseClient, cW: SupabaseClient, cX: SupabaseClient, cSP5: SupabaseClient, cSP4: SupabaseClient;
  let L4: TestUser, R4: TestUser, cL4: SupabaseClient, cR4: SupabaseClient;
  let org1: TestOrganization, org2: TestOrganization;
  let group1 = '', group2 = '';
  let dmSM = '';
  const convIds: string[] = [];
  const callIds: string[] = [];
  const storyIds: string[] = [];
  const pointIds: string[] = [];
  const anon = plainClient();

  // Fixture facts the tests read back.
  const ids = {
    r59: '', r99: '', longTopicPoint: '', publicGroupPoint: '', privatePoint: '', wRound: '',
    mLetterIds: [] as string[],
  };
  const longStatement = `${'A'.repeat(100)}\n${'B'.repeat(100)}`;
  const mSnapshots: { label: string; c: Calib }[] = [];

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
      .insert({ conversation_id: convId, started_by: startedBy.user.id, answered_at: new Date().toISOString(), ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('call insert failed');
    callIds.push(data.id);
    const { error: pErr } = await supabaseAdmin.from('chat_call_passes').insert(people.map((p) => ({ call_id: data.id, user_id: p.user.id })));
    if (pErr) throw pErr;
    return data.id;
  }

  async function mkPoint(author: TestUser, statement: string, visibility: 'public' | 'private' = 'public'): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('points')
      .insert({ statement, first_validator_id: author.user.id, visibility, system_tags: [] })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('point insert failed');
    pointIds.push(data.id);
    return data.id;
  }

  async function mkStory(author: TestUser): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('stories')
      .insert({ author_id: author.user.id, content: `P1798 story ${Date.now()} ${Math.random()}`, visibility: 'public' })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('story insert failed');
    storyIds.push(data.id);
    return data.id;
  }

  async function setPosition(user: TestUser, pointId: string) {
    await supabaseAdmin.from('point_positions').delete().eq('point_id', pointId).eq('user_id', user.user.id);
    const { error } = await supabaseAdmin.from('point_positions').insert({ point_id: pointId, user_id: user.user.id, position: 'agree' });
    if (error) throw error;
  }

  async function sharePoint(convId: string, author: TestUser, pointId: string) {
    const { error } = await supabaseAdmin
      .from('chat_messages')
      .insert({ conversation_id: convId, author_id: author.user.id, kind: 'message', attachment_kind: 'point', attachment_id: pointId });
    if (error) throw error;
  }

  /** /live record by admin (service role, no session needed). */
  async function live(speaker: TestUser, listener: TestUser, sp: number | null, li: number | null, storyId: string | null = null) {
    const { error } = await supabaseAdmin
      .from('story_verifications')
      .insert({ speaker_id: speaker.user.id, listener_id: listener.user.id, story_id: storyId, speaker_rating: sp, listener_rating: li, source: 'live', verified: true });
    if (error) throw error;
  }

  async function startRound(speaker: SupabaseClient, conv: string, listener: TestUser, hidden: number, topic: Topic = null): Promise<string> {
    const started = await speaker.rpc('lg_start_round', {
      p_conversation_id: conv, p_partner_id: listener.user.id, p_speaker_rating: hidden,
      p_point_id: topic?.point ?? null, p_story_id: topic?.story ?? null,
    });
    expect(started.error, 'start').toBeNull();
    return (started.data as { round: { id: string } }).round.id;
  }

  /** Starts, accepts and reveals a round (check 1 submitted by the Listener). Returns its id. */
  async function reveal(speaker: SupabaseClient, conv: string, listener: TestUser, listenerClient: SupabaseClient, hidden: number, li: number, topic: Topic = null): Promise<string> {
    const id = await startRound(speaker, conv, listener, hidden, topic);
    expect((await listenerClient.rpc('lg_accept_round', { p_round_id: id })).error, 'accept').toBeNull();
    expect((await listenerClient.rpc('lg_submit_rating', { p_round_id: id, p_check_index: 1, p_rating: li })).error, 'submit').toBeNull();
    return id;
  }

  async function slide(c: SupabaseClient, id: string, v: number) {
    expect((await c.rpc('lg_update_slider', { p_round_id: id, p_value: v })).error, `slide ${v}`).toBeNull();
  }

  async function endRound(c: SupabaseClient, id: string, reason: 'ended' | 'left' = 'ended') {
    expect((await c.rpc('lg_end_round', { p_round_id: id, p_reason: reason })).error, `end ${reason}`).toBeNull();
  }

  /** A counted round: hidden number differs from the final slider, slides through `via` first, then ends. */
  async function counted(speaker: SupabaseClient, conv: string, listener: TestUser, listenerClient: SupabaseClient, finalSlide: number, li: number,
    opts: { topic?: Topic; via?: number[]; reason?: 'ended' | 'left' } = {}): Promise<string> {
    const hidden = finalSlide === 10 ? 9 : finalSlide + 1;
    const id = await reveal(speaker, conv, listener, listenerClient, hidden, li, opts.topic ?? null);
    for (const v of [...(opts.via ?? []), finalSlide]) await slide(speaker, id, v);
    await endRound(speaker, id, opts.reason ?? 'ended');
    return id;
  }

  async function calibOf(c: SupabaseClient, profile: TestUser): Promise<Calib> {
    const r = await c.rpc('get_profile_calibration', { p_profile_id: profile.user.id });
    expect(r.error, 'get_profile_calibration').toBeNull();
    const rows = Array.isArray(r.data) ? r.data : [r.data];
    expect(rows).toHaveLength(1);
    return rows[0] as Calib;
  }

  /** The same row through the anonymous client, a signed-in stranger and the owner: all identical. */
  async function calibEveryone(profile: TestUser, owner: SupabaseClient): Promise<Calib> {
    const [a, x, o] = [await calibOf(anon, profile), await calibOf(cX, profile), await calibOf(owner, profile)];
    // The Listener side is the same for every visitor (D3); the Speaker numbers go to the owner only
    // (founder, round 1 review): a visitor gets NULL for all three, whatever the owner has.
    const listenerSide = (c: Calib) => ({
      listener_count: c.listener_count, listener_partner_avg: c.listener_partner_avg, listener_self_avg: c.listener_self_avg,
    });
    const noSpeaker = { speaker_count: null, speaker_given_avg: null, speaker_partner_self_avg: null };
    for (const [who, v] of [['anon', a], ['stranger', x]] as const) {
      expect(listenerSide(v), `${who}: Listener side equals owner`).toEqual(listenerSide(o));
      expect({ speaker_count: v.speaker_count, speaker_given_avg: v.speaker_given_avg, speaker_partner_self_avg: v.speaker_partner_self_avg },
        `${who}: no Speaker numbers`).toEqual(noSpeaker);
    }
    expect(o.speaker_count, 'owner: Speaker count present').not.toBeNull();
    return o;
  }

  function expectNums(c: Calib, listenerCount: number, partner: number | null, self: number | null) {
    expect(c.listener_count).toBe(listenerCount);
    if (partner === null) expect(c.listener_partner_avg).toBeNull(); else expect(c.listener_partner_avg).toBeCloseTo(partner, 9);
    if (self === null) expect(c.listener_self_avg).toBeNull(); else expect(c.listener_self_avg).toBeCloseTo(self, 9);
  }

  async function diffsOf(c: SupabaseClient): Promise<Diff[]> {
    const r = await c.rpc('get_my_listener_calibration_diffs');
    expect(r.error, 'get_my_listener_calibration_diffs').toBeNull();
    return r.data as Diff[];
  }

  beforeAll(async () => {
    const url = process.env.VITE_SUPABASE_URL;
    if (!isTestProjectUrl(url) && !isLocalSupabaseUrl(url)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
    const tag = Date.now();
    const names = ['S', 'S2', 'S3', 'Q', 'L', 'R', 'M', 'U', 'W', 'X', 'SP5', 'SP4'];
    const users = await Promise.all(names.map((n) => createTestUser({ name: `P1798 ${n} ${tag}` })));
    [S, S2, S3, Q, L, R, M, U, W, X, SP5, SP4] = users as TestUser[] as [TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser];
    const clients = await Promise.all(users.map(signedIn));
    [cS, cS2, cS3, cQ, cL, cR, cM, cU, cW, cX, cSP5, cSP4] = clients as [SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient];

    [L4, R4] = await Promise.all([createTestUser({ name: `P1798 L4 ${tag}` }), createTestUser({ name: `P1798 R4 ${tag}` })]);
    [cL4, cR4] = await Promise.all([signedIn(L4), signedIn(R4)]);

    const optin = async (c: SupabaseClient, conv: string) => {
      const r = await c.rpc('lg_set_chat_optin', { p_conversation_id: conv, p_opted_in: true });
      if (r.error) throw r.error;
    };
    const mSnap = async (label: string) => { mSnapshots.push({ label, c: await calibOf(cM, M) }); };

    // ---- Direct chats, each with an answered call and both sides opted in.
    dmSM = await dmOf(S, M);
    const dmSR = await dmOf(S, R);
    const dmSU = await dmOf(S, U);
    const dmS2M = await dmOf(S2, M);
    const dmS3M = await dmOf(S3, M);
    const dmMQ = await dmOf(M, Q);
    const dmSP5Q = await dmOf(SP5, Q);
    const dmSP4Q = await dmOf(SP4, Q);
    const dms: [string, TestUser, TestUser, SupabaseClient, SupabaseClient][] = [
      [dmSM, S, M, cS, cM], [dmSR, S, R, cS, cR], [dmSU, S, U, cS, cU], [dmS2M, S2, M, cS2, cM],
      [dmS3M, S3, M, cS3, cM], [dmMQ, M, Q, cM, cQ], [dmSP5Q, SP5, Q, cSP5, cQ], [dmSP4Q, SP4, Q, cSP4, cQ],
    ];
    for (const [conv, a, b, ca, cb] of dms) {
      await mkCall(conv, a, [a, b]);
      await optin(ca, conv);
      await optin(cb, conv);
    }

    // ---- Two meeting rooms (group chats via an org). Room 1: S, S2 play, M watches. Room 2: S with M, then S with W.
    org1 = await createTestOrganization({ name: `P1798 org1 ${tag}`, visibility: 'public' });
    org2 = await createTestOrganization({ name: `P1798 org2 ${tag}`, visibility: 'public' });
    for (const u of [S, S2, M]) await createTestMembership(org1.id, u.user.id);
    for (const u of [S, M, W]) await createTestMembership(org2.id, u.user.id);
    await cS.rpc('get_my_chats');
    const g1 = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org1.id).single();
    const g2 = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org2.id).single();
    if (!g1.data || !g2.data) throw new Error('group conversations not created');
    group1 = g1.data.id;
    group2 = g2.data.id;
    await mkCall(group1, S, [S, S2, M]);
    await mkCall(group2, S, [S, M, W]);
    for (const [c, conv] of [[cS, group1], [cS2, group1], [cM, group1], [cS, group2], [cM, group2], [cW, group2]] as const) await optin(c, conv);

    // ---- LIVE only (L as Listener, partner S): (8,9) (6,8) (7,7) (9,9) (5,6); two about a public story, three storyless.
    const storyA = await mkStory(S);
    const storyB = await mkStory(S);
    await live(S, L, 8, 9, storyA);
    await live(S, L, 6, 8, storyB);
    await live(S, L, 7, 7);
    await live(S, L, 9, 9);
    await live(S, L, 5, 6);

    // ---- ROUNDS only (R as Listener, speaker S): (slid to, check 1) = (9,8) (7,7) (10,9) (6,8) (8,9).
    for (const [sp, li] of [[9, 8], [7, 7], [10, 9], [6, 8], [8, 9]]) await counted(cS, dmSR, R, cR, sp, li);

    // ---- LIVE4: exactly 4 /live Listener records. ROUNDS4: exactly 4 counted rounds as Listener.
    for (const [sp, li] of [[8, 9], [6, 8], [7, 7], [9, 9]]) await live(S, L4, sp, li);
    const dmSR4 = await dmOf(S, R4);
    await mkCall(dmSR4, S, [S, R4]);
    await optin(cS, dmSR4);
    await optin(cR4, dmSR4);
    for (const [sp, li] of [[9, 8], [7, 7], [10, 9], [6, 8]]) await counted(cS, dmSR4, R4, cR4, sp, li);

    // ---- UNDER (U): 2 /live + 2 rounds = 4 counted Listener records.
    await live(S, U, 6, 7);
    await live(S, U, 8, 8);
    await counted(cS, dmSU, U, cU, 7, 8);
    await counted(cS, dmSU, U, cU, 4, 5);

    // ---- MIXED (M): /live (8,9) (6,8) (7,7), rounds (5,9) and (9,9).
    await live(S, M, 8, 9, await mkStory(S));
    await live(S, M, 6, 8);
    await live(S, M, 7, 7);

    // (5,9): a point whose statement is over 140 characters with a newline, shared in the DM; ends as 'left'.
    ids.longTopicPoint = await mkPoint(S, longStatement);
    await setPosition(S, ids.longTopicPoint);
    await sharePoint(dmSM, S, ids.longTopicPoint);
    ids.r59 = await counted(cS, dmSM, M, cM, 5, 9, { topic: { point: ids.longTopicPoint }, reason: 'left' });

    // (9,9) in meeting room 2, public point topic, slider 6 then 9: only the resting value matters.
    ids.publicGroupPoint = await mkPoint(S, 'P1798 public point in the meeting room');
    await setPosition(S, ids.publicGroupPoint);
    await sharePoint(group2, S, ids.publicGroupPoint);
    ids.r99 = await counted(cS, group2, M, cM, 9, 9, { topic: { point: ids.publicGroupPoint }, via: [6] });
    await mSnap('after the two counted rounds');

    // ---- Things that must NOT move M's Listener numbers.
    // declined
    let id = await startRound(cS, dmSM, M, 5);
    expect((await cM.rpc('lg_decline_round', { p_round_id: id, p_reason: 'Need a minute' })).error).toBeNull();
    await mSnap('declined');
    // cancelled by the starter before accept
    id = await startRound(cS, dmSM, M, 5);
    expect((await cS.rpc('lg_cancel_round', { p_round_id: id })).error).toBeNull();
    await mSnap('cancelled');
    // accepted, no check 1, ended by the Speaker (never revealed)
    id = await startRound(cS, dmSM, M, 5);
    expect((await cM.rpc('lg_accept_round', { p_round_id: id })).error).toBeNull();
    await endRound(cS, id);
    await mSnap('ended unrevealed');
    // revealed and ended, the Speaker never moved the slider
    id = await reveal(cS, dmSM, M, cM, 6, 8);
    await endRound(cS, id);
    await mSnap('no slide');
    // pending, left open in its own chat
    await startRound(cS2, dmS2M, M, 5);
    await mSnap('pending');
    // active: accepted, revealed, slid, not ended
    id = await reveal(cS3, dmS3M, M, cM, 8, 9);
    await slide(cS3, id, 3);
    await mSnap('active');
    // watcher in meeting room 1: S speaks, S2 listens, M is a member who only watches
    await counted(cS, group1, S2, cS2, 6, 7);
    await mSnap('watcher');
    // M as the Speaker (counts as M's speaker record)
    await counted(cM, dmMQ, Q, cQ, 4, 5);
    await mSnap('M as speaker');
    // rated letters to M (admin insert, as the old client wrote it: speaker_rating 0)
    for (const sp of [0, null]) {
      const story = await mkStory(S);
      const { data, error } = await supabaseAdmin
        .from('story_verifications')
        .insert({ speaker_id: S.user.id, listener_id: M.user.id, story_id: story, speaker_rating: sp, listener_rating: 9, source: 'letter', verified: false })
        .select('id')
        .single();
      if (error || !data) throw error ?? new Error('letter insert failed');
      ids.mLetterIds.push(data.id);
    }
    await mSnap('letters');

    // ---- Speaker side. SP5: 3 /live + 2 rounds. SP4: 3 /live + 1 round.
    await live(SP5, Q, 7, 8);
    await live(SP5, Q, 6, 6);
    await live(SP5, Q, 9, 7);
    await live(SP5, Q, 5, null); // no Listener rating: not counted
    await live(SP5, Q, null, 8); // no Speaker rating: not counted
    await counted(cSP5, dmSP5Q, Q, cQ, 4, 5);
    await counted(cSP5, dmSP5Q, Q, cQ, 8, 9);
    await live(SP4, Q, 7, 8);
    await live(SP4, Q, 6, 6);
    await live(SP4, Q, 9, 7);
    await counted(cSP4, dmSP4Q, Q, cQ, 4, 5);

    // ---- W: a counted round in meeting room 2 about a private point shared in that chat (not W's, not public).
    ids.privatePoint = await mkPoint(S, 'P1798 private point', 'private');
    await setPosition(S, ids.privatePoint);
    await sharePoint(group2, S, ids.privatePoint);
    ids.wRound = await counted(cS, group2, W, cW, 6, 8, { topic: { point: ids.privatePoint } });
  }, 600_000);

  afterAll(async () => {
    const users = [S, S2, S3, Q, L, R, M, U, W, X, SP5, SP4, L4, R4].flatMap((u) => (u?.user?.id ? [u.user.id] : []));
    if (users.length) {
      await supabaseAdmin.from('story_verifications').delete().in('speaker_id', users);
      await supabaseAdmin.from('story_verifications').delete().in('listener_id', users);
      await supabaseAdmin.from('badge_points').delete().in('user_id', users);
    }
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    await purgeChatFor(users, convIds);
    if (storyIds.length) await supabaseAdmin.from('stories').delete().in('id', storyIds);
    if (pointIds.length) await supabaseAdmin.from('points').delete().in('id', pointIds);
    for (const o of [org1, org2]) if (o?.id) await deleteTestOrganization(o.id);
    await deleteTestUsers(users).catch(() => {});
  }, 180_000);

  it('a1. LIVE only: count 5, partner 7.0, self 7.8 (today\'s baseline), the same for anon, a stranger and the owner', async () => {
    const c = await calibEveryone(L, cL);
    expectNums(c, 5, 7.0, 7.8);
  });

  it('a2. ROUNDS only: count 5, partner 8.0, self 8.2', async () => {
    const c = await calibEveryone(R, cR);
    expectNums(c, 5, 8.0, 8.2);
  });

  it('a3. MIXED: count 5, partner 7.0, self 8.4 (gap +1.4); M\'s one Speaker round does not reach the Speaker numbers', async () => {
    const c = await calibEveryone(M, cM);
    expectNums(c, 5, 7.0, 8.4);
    expect(c.listener_self_avg! - c.listener_partner_avg!).toBeCloseTo(1.4, 9);
    expect(c.speaker_count).toBe(1);
    expect(c.speaker_given_avg).toBeNull();
    expect(c.speaker_partner_self_avg).toBeNull();
  });

  it('a4. UNDER: exactly 4 counted records: count 4, averages NULL', async () => {
    const c = await calibEveryone(U, cU);
    expect(c.listener_count).toBe(4);
    expect(c.listener_partner_avg).toBeNull();
    expect(c.listener_self_avg).toBeNull();
  });

  it('a4b. UNDER, /live only (4 records) and rounds only (4 rounds): count 4, averages NULL, the same for everyone', async () => {
    for (const [p, c] of [[L4, cL4], [R4, cR4]] as const) {
      const r = await calibEveryone(p, c);
      expect(r.listener_count).toBe(4);
      expect(r.listener_partner_avg).toBeNull();
      expect(r.listener_self_avg).toBeNull();
    }
  });

  it('a5. none of the declined, cancelled, unrevealed, no-slide, pending, active, watcher, Speaker-role or letter cases moved M', () => {
    expect(mSnapshots.map((s) => s.label)).toEqual([
      'after the two counted rounds', 'declined', 'cancelled', 'ended unrevealed', 'no slide', 'pending', 'active', 'watcher', 'M as speaker', 'letters',
    ]);
    for (const { label, c } of mSnapshots) {
      expect(c.listener_count, `${label}: count`).toBe(5);
      expect(c.listener_partner_avg, `${label}: partner`).toBeCloseTo(7.0, 9);
      expect(c.listener_self_avg, `${label}: self`).toBeCloseTo(8.4, 9);
    }
    // The watcher's own numbers: M watched room 1 and has no Speaker or Listener record from it.
    expect(mSnapshots.find((s) => s.label === 'watcher')!.c.speaker_count).toBe(0);
    expect(mSnapshots.find((s) => s.label === 'M as speaker')!.c.speaker_count).toBe(1);
  });

  it('a6. the (5,9) round ended as left and the (9,9) round slid 6 then 9; each stored as expected', async () => {
    const { data: r59 } = await supabaseAdmin.from('call_listening_rounds').select('status, end_reason, speaker_slider').eq('id', ids.r59).single();
    expect(r59).toMatchObject({ status: 'ended', end_reason: 'left', speaker_slider: 5 });
    const { data: r99 } = await supabaseAdmin.from('call_listening_rounds').select('status, speaker_slider').eq('id', ids.r99).single();
    expect(r99).toMatchObject({ status: 'ended', speaker_slider: 9 });
  });

  it('b. Speaker side (owner only; visitors get NULL, checked in calibEveryone): 5 records give exact Speaker averages; 4 give NULL; a /live record with a NULL Listener rating is not counted', async () => {
    // SP5 records (given, partner's own): (7,8) (6,6) (9,7) (4,5) (8,9); the NULL-rated /live record is left out.
    const c5 = await calibEveryone(SP5, cSP5);
    expect(c5.speaker_count).toBe(5);
    expect(c5.speaker_given_avg).toBeCloseTo(34 / 5, 9);
    expect(c5.speaker_partner_self_avg).toBeCloseTo(35 / 5, 9);
    expect(c5.listener_count).toBe(0);
    const c4 = await calibEveryone(SP4, cSP4);
    expect(c4.speaker_count).toBe(4);
    expect(c4.speaker_given_avg).toBeNull();
    expect(c4.speaker_partner_self_avg).toBeNull();
  });

  it('c. faithfulness: the owner\'s breakdown rebuilds the profile\'s Listener count and both averages within 1e-9', async () => {
    const rows = await diffsOf(cM);
    const prof = await calibOf(cM, M);
    expect(rows.length).toBe(prof.listener_count);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(Math.abs(mean(rows.map((r) => r.speaker_rating)) - prof.listener_partner_avg!)).toBeLessThan(1e-9);
    expect(Math.abs(mean(rows.map((r) => r.listener_rating)) - prof.listener_self_avg!)).toBeLessThan(1e-9);
    expect(Math.abs(mean(rows.map((r) => r.listener_rating - r.speaker_rating)) - (prof.listener_self_avg! - prof.listener_partner_avg!))).toBeLessThan(1e-9);
  });

  it('d. breakdown row shape: round rows, /live rows, newest first, topic text cut to 140 without line breaks', async () => {
    const rows = await diffsOf(cM);
    expect(rows).toHaveLength(5);
    const dates = rows.map((r) => r.created_at);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(rows.filter((r) => r.kind === 'live')).toHaveLength(3);
    expect(rows.filter((r) => r.kind === 'round')).toHaveLength(2);
    for (const r of rows.filter((x) => x.kind === 'live')) {
      expect(r.round_id).toBeNull();
      expect(r.conversation_id).toBeNull();
      expect(r.topic_text).toBeNull();
    }
    const r59 = rows.find((r) => r.id === ids.r59)!;
    expect(r59).toMatchObject({ kind: 'round', round_id: ids.r59, story_id: null, story_title: null, speaker_rating: 5, listener_rating: 9, conversation_id: dmSM });
    expect(r59.thread_root_id).toBeTruthy();
    expect(r59.topic_text).not.toBeNull();
    expect(r59.topic_text!.length).toBe(140);
    expect(r59.topic_text!).not.toContain('\n');
    expect(r59.topic_text!.startsWith('A'.repeat(100))).toBe(true);
    const r99 = rows.find((r) => r.id === ids.r99)!;
    expect(r99).toMatchObject({ kind: 'round', round_id: ids.r99, story_id: null, story_title: null, speaker_rating: 9, listener_rating: 9, conversation_id: group2, topic_text: 'P1798 public point in the meeting room' });
    // (9,9) ended after (5,9), so it is first.
    expect(rows[0].id).toBe(ids.r99);
    expect(rows[1].id).toBe(ids.r59);
  });

  it('f. grants: anon cannot call the breakdown; nobody can call the internal rule; anon can read the profile numbers', async () => {
    expect((await anon.rpc('get_my_listener_calibration_diffs')).error, 'anon breakdown').not.toBeNull();
    expect((await anon.rpc('_calibration_records', { p_profile: M.user.id })).error, 'anon internal').not.toBeNull();
    expect((await cM.rpc('_calibration_records', { p_profile: M.user.id })).error, 'authenticated internal').not.toBeNull();
    expect((await anon.rpc('get_profile_calibration', { p_profile_id: M.user.id })).error, 'anon profile').toBeNull();
  });

  it('g. letters: a letter rated with the old 0 and with NULL are both stored NULL, and neither is counted', async () => {
    // Admin insert (service role). The signed-in RLS path (policy + p1150 admissibility fixture) is NOT exercised here.
    expect(ids.mLetterIds).toHaveLength(2);
    const { data, error } = await supabaseAdmin.from('story_verifications').select('id, speaker_rating, listener_rating').in('id', ids.mLetterIds);
    expect(error).toBeNull();
    expect(data).toHaveLength(2);
    for (const row of data!) {
      expect(row.speaker_rating).toBeNull();
      expect(row.listener_rating).toBe(9);
    }
    expect((await calibOf(cM, M)).listener_count).toBe(5);
    expect((await diffsOf(cM)).some((r) => ids.mLetterIds.includes(r.id))).toBe(false);
  });

  it('e. left chat: M and W leave their meeting room; rows keep their numbers, lose the link, and only the public topic text stays', async () => {
    const before = await calibOf(cM, M);
    await deleteTestMembership(org2.id, M.user.id);
    await deleteTestMembership(org2.id, W.user.id);

    const after = await calibOf(cM, M);
    expect(after).toEqual(before);
    expectNums(after, 5, 7.0, 8.4);

    const rows = await diffsOf(cM);
    expect(rows).toHaveLength(5);
    const r99 = rows.find((r) => r.id === ids.r99)!;
    expect(r99).toMatchObject({ speaker_rating: 9, listener_rating: 9, conversation_id: null, thread_root_id: null, topic_text: 'P1798 public point in the meeting room' });
    const r59 = rows.find((r) => r.id === ids.r59)!;
    expect(r59.conversation_id).toBe(dmSM);

    const wRows = await diffsOf(cW);
    expect(wRows).toHaveLength(1);
    expect(wRows[0]).toMatchObject({ id: ids.wRound, speaker_rating: 6, listener_rating: 8, conversation_id: null, thread_root_id: null, topic_text: null });
    expect((await calibOf(cW, W)).listener_count).toBe(1);
  });
});

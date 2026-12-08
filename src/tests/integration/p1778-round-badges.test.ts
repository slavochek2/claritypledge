/**
 * @file p1778-round-badges.test.ts
 * @description Integration tests against TEST Supabase for P1778: listening rounds earn badge points on the server
 * (same rules as /live) and appear in Session History (lg_get_my_round_history).
 *
 * The forced-failure AC (a failed award never blocks 10/10) needs a session setting no client can set; it is proven
 * in a rolled-back SQL transaction (see the spec's evidence), not here.
 *
 * Run: npm run test:integration -- p1778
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

type Topic = { point?: string; story?: string } | null;

describe('P1778 round badges and Session History (TEST DB)', () => {
  // A: badge giver. B: listener. C: group watcher. D: not a badge giver. X: stranger.
  let A: TestUser, B: TestUser, C: TestUser, D: TestUser, X: TestUser;
  let cA: SupabaseClient, cB: SupabaseClient, cC: SupabaseClient, cD: SupabaseClient, cX: SupabaseClient;
  let org: TestOrganization;
  let dmAB = '';
  let dmDB = '';
  let groupConv = '';
  const convIds: string[] = [];
  const callIds: string[] = [];
  const storyIds: string[] = [];
  const pointIds: string[] = [];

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

  // Answered, so the ring timeout never ends it mid-suite.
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

  async function mkPoint(author: TestUser, systemTags: string[], statement = `P1778 point ${Date.now()} ${Math.random()}`): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('points')
      .insert({ statement, first_validator_id: author.user.id, visibility: 'public', system_tags: systemTags })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('point insert failed');
    pointIds.push(data.id);
    return data.id;
  }

  async function mkStory(author: TestUser, points: string[]): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('stories')
      .insert({ author_id: author.user.id, content: `P1778 story ${Date.now()}`, visibility: 'public' })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('story insert failed');
    storyIds.push(data.id);
    for (const p of points) {
      const { error: spErr } = await supabaseAdmin.from('story_points').insert({ story_id: data.id, point_id: p, author_id: author.user.id });
      if (spErr) throw spErr;
    }
    return data.id;
  }

  async function setPosition(user: TestUser, pointId: string, position: string | null) {
    await supabaseAdmin.from('point_positions').delete().eq('point_id', pointId).eq('user_id', user.user.id);
    if (position) {
      const { error } = await supabaseAdmin.from('point_positions').insert({ point_id: pointId, user_id: user.user.id, position });
      if (error) throw error;
    }
  }

  async function sharePoint(convId: string, author: TestUser, pointId: string) {
    const { error } = await supabaseAdmin
      .from('chat_messages')
      .insert({ conversation_id: convId, author_id: author.user.id, kind: 'message', attachment_kind: 'point', attachment_id: pointId });
    if (error) throw error;
  }

  /** Starts, accepts and reveals a round. Returns its id. */
  async function play(speaker: SupabaseClient, conv: string, listener: TestUser, listenerClient: SupabaseClient, topic: Topic, sp: number, li: number): Promise<string> {
    const started = await speaker.rpc('lg_start_round', {
      p_conversation_id: conv, p_partner_id: listener.user.id, p_speaker_rating: sp,
      p_point_id: topic?.point ?? null, p_story_id: topic?.story ?? null,
    });
    expect(started.error, 'start').toBeNull();
    const id = (started.data as { round: { id: string } }).round.id;
    expect((await listenerClient.rpc('lg_accept_round', { p_round_id: id })).error, 'accept').toBeNull();
    expect((await listenerClient.rpc('lg_submit_rating', { p_round_id: id, p_check_index: 1, p_rating: li })).error, 'submit').toBeNull();
    return id;
  }

  async function slide(c: SupabaseClient, id: string, v: number) {
    expect((await c.rpc('lg_update_slider', { p_round_id: id, p_value: v })).error, `slide ${v}`).toBeNull();
  }

  async function end(c: SupabaseClient, id: string) {
    expect((await c.rpc('lg_end_round', { p_round_id: id, p_reason: 'ended' })).error, 'end').toBeNull();
  }

  async function badgesOf(user: TestUser, pointId: string) {
    const { data, error } = await supabaseAdmin.from('badge_points').select('*').eq('user_id', user.user.id).eq('point_id', pointId);
    if (error) throw error;
    return data as { round_id: string | null; session_id: string | null; verified_by: string; position: string; story_id: string | null }[];
  }

  type BadgeRead = { earned: boolean; count: number; reason: string | null; point_id: string | null };

  /** lg_get_round_badge through one player's own signed-in client. */
  async function badgeRead(c: SupabaseClient, id: string): Promise<BadgeRead | null> {
    const r = await c.rpc('lg_get_round_badge', { p_round_id: id });
    expect(r.error, 'lg_get_round_badge').toBeNull();
    return r.data as BadgeRead | null;
  }

  async function roundRow(id: string) {
    const { data, error } = await supabaseAdmin.from('call_listening_rounds').select('status, verified_10_at, badge_agreed_at').eq('id', id).single();
    if (error || !data) throw error ?? new Error('round not found');
    return data as { status: string; verified_10_at: string | null; badge_agreed_at: string | null };
  }

  /** A point tagged as an understanding point, and a story that links it. */
  async function mkUnderstandingStory(author: TestUser): Promise<{ point: string; story: string }> {
    const point = await mkPoint(author, ['understanding', 'v1']);
    const story = await mkStory(author, [point]);
    return { point, story };
  }

  /** The Listener changes their existing position through their own signed-in client (the real write path). */
  async function listenerSaves(c: SupabaseClient, user: TestUser, pointId: string, position: string) {
    const r = await c.from('point_positions').update({ position }).eq('point_id', pointId).eq('user_id', user.user.id).select('position');
    expect(r.error, `save ${position}`).toBeNull();
    expect(r.data, `save ${position} changed the Listener's own row`).toHaveLength(1);
  }

  beforeAll(async () => {
    const url = process.env.VITE_SUPABASE_URL;
    if (!isTestProjectUrl(url) && !isLocalSupabaseUrl(url)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
    const tag = Date.now();
    const users = await Promise.all(['A', 'B', 'C', 'D', 'X'].map((n) => createTestUser({ name: `P1778 ${n} ${tag}` })));
    [A, B, C, D, X] = users as [TestUser, TestUser, TestUser, TestUser, TestUser];
    [cA, cB, cC, cD, cX] = (await Promise.all(users.map(signedIn))) as [SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient];

    const { error: certErr } = await supabaseAdmin.from('profiles').update({ is_certifier: true }).eq('id', A.user.id);
    if (certErr) throw certErr;

    dmAB = await dmOf(A, B);
    dmDB = await dmOf(D, B);
    await mkCall(dmAB, A, [A, B]);
    await mkCall(dmDB, D, [D, B]);

    org = await createTestOrganization({ name: `P1778 org ${tag}`, visibility: 'public' });
    for (const u of [A, B, C]) await createTestMembership(org.id, u.user.id);
    await cA.rpc('get_my_chats');
    const { data: g } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org.id).single();
    if (!g) throw new Error('group conversation not created');
    groupConv = g.id;
    await mkCall(groupConv, A, [A, B, C]);

    for (const [c, conv] of [[cA, dmAB], [cB, dmAB], [cD, dmDB], [cB, dmDB], [cA, groupConv], [cB, groupConv], [cC, groupConv]] as const) {
      const r = await c.rpc('lg_set_chat_optin', { p_conversation_id: conv, p_opted_in: true });
      if (r.error) throw r.error;
    }
  }, 180_000);

  afterAll(async () => {
    const users = [A, B, C, D, X].flatMap((u) => (u?.user?.id ? [u.user.id] : []));
    if (users.length) await supabaseAdmin.from('badge_points').delete().in('user_id', users);
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    await purgeChatFor(users, convIds);
    if (storyIds.length) await supabaseAdmin.from('stories').delete().in('id', storyIds);
    if (pointIds.length) await supabaseAdmin.from('points').delete().in('id', pointIds);
    if (org?.id) await deleteTestOrganization(org.id);
    await deleteTestUsers(users).catch(() => {});
  }, 120_000);

  it('1. story round: badge giver speaks, listener agrees, both 10 → exactly one badge, from the round; message for the pair only', async () => {
    const old = await mkPoint(A, ['understanding', 'v1']);
    const cur = await mkPoint(A, ['understanding', 'v2']);
    const other = await mkPoint(A, ['v3']);
    const story = await mkStory(A, [old, cur, other]);
    await setPosition(B, cur, 'agree');
    await setPosition(B, old, 'agree');

    const id = await play(cA, dmAB, B, cB, { story }, 10, 10);
    const rows = await badgesOf(B, cur);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ round_id: id, session_id: null, verified_by: A.user.id, position: 'agree', story_id: story });
    expect(await badgesOf(B, old), 'the highest v-number is the one judged').toHaveLength(0);

    for (const c of [cA, cB]) {
      const r = await c.rpc('lg_get_round_badge', { p_round_id: id });
      expect(r.error).toBeNull();
      expect(r.data).toMatchObject({ earned: true });
      expect((r.data as { count: number }).count).toBeGreaterThanOrEqual(1);
    }
    for (const c of [cX, cD]) {
      const r = await c.rpc('lg_get_round_badge', { p_round_id: id });
      expect(r.data, 'a stranger reads nothing').toBeNull();
    }
    // Badge page count: public read counts it like any other.
    const { count } = await cX.from('badge_points').select('point_id', { count: 'exact', head: true }).eq('user_id', B.user.id);
    expect(count).toBeGreaterThanOrEqual(1);
    await end(cA, id);
  });

  it('2. point round: the point itself when tagged and current; untagged or superseded gives none', async () => {
    const tagged = await mkPoint(A, ['understanding', 'v1']);
    await setPosition(A, tagged, 'agree');
    await setPosition(B, tagged, 'strongly_agree');
    await sharePoint(dmAB, A, tagged);
    const id = await play(cA, dmAB, B, cB, { point: tagged }, 10, 10);
    expect(await badgesOf(B, tagged)).toHaveLength(1);
    await end(cA, id);

    const plain = await mkPoint(A, ['v1']);
    await setPosition(A, plain, 'agree');
    await setPosition(B, plain, 'agree');
    await sharePoint(dmAB, A, plain);
    const id2 = await play(cA, dmAB, B, cB, { point: plain }, 10, 10);
    expect(await badgesOf(B, plain), 'untagged point').toHaveLength(0);
    await end(cA, id2);

    const older = await mkPoint(A, ['understanding', 'v1']);
    const newer = await mkPoint(A, ['understanding', 'v2']);
    await setPosition(A, older, 'agree');
    await setPosition(B, older, 'agree');
    await sharePoint(dmAB, A, older);
    const id3 = await play(cA, dmAB, B, cB, { point: older }, 9, 10);
    // Superseded mid-round, before 10/10: judged at 10/10, so an older version gives none.
    const { error: supErr } = await supabaseAdmin.from('points').update({ superseded_by: newer }).eq('id', older);
    expect(supErr).toBeNull();
    await slide(cA, id3, 10);
    expect(await badgesOf(B, older), 'older version').toHaveLength(0);
    await end(cA, id3);
  });

  it('3. no badge: speaker not a badge giver; neutral, disagree or missing position; no topic; 9/10; already earned', async () => {
    // Speaker D is not a badge giver.
    const p = await mkPoint(D, ['understanding', 'v1']);
    const s = await mkStory(D, [p]);
    await setPosition(B, p, 'agree');
    const id = await play(cD, dmDB, B, cB, { story: s }, 10, 10);
    expect(await badgesOf(B, p)).toHaveLength(0);
    await end(cD, id);

    for (const pos of ['unsure', 'disagree', null]) {
      const q = await mkPoint(A, ['understanding', 'v1']);
      const st = await mkStory(A, [q]);
      await setPosition(B, q, pos);
      const rid = await play(cA, dmAB, B, cB, { story: st }, 10, 10);
      expect(await badgesOf(B, q), `position ${pos}`).toHaveLength(0);
      await end(cA, rid);
    }

    const before = (await supabaseAdmin.from('badge_points').select('id').eq('user_id', B.user.id)).data?.length ?? 0;
    const noTopic = await play(cA, dmAB, B, cB, null, 10, 10);
    const after = (await supabaseAdmin.from('badge_points').select('id').eq('user_id', B.user.id)).data?.length ?? 0;
    expect(after, 'no topic').toBe(before);
    expect((await cB.rpc('lg_get_round_badge', { p_round_id: noTopic })).data).toMatchObject({ earned: false });
    await end(cA, noTopic);

    const nine = await mkPoint(A, ['understanding', 'v1']);
    const st9 = await mkStory(A, [nine]);
    await setPosition(B, nine, 'agree');
    const r9 = await play(cA, dmAB, B, cB, { story: st9 }, 10, 9);
    expect(await badgesOf(B, nine), '9/10').toHaveLength(0);
    await end(cA, r9);

    // Already earned: a second round on the same point leaves one badge, from the first round.
    const again = await mkPoint(A, ['understanding', 'v1']);
    const stAgain = await mkStory(A, [again]);
    await setPosition(B, again, 'agree');
    const first = await play(cA, dmAB, B, cB, { story: stAgain }, 10, 10);
    await end(cA, first);
    const second = await play(cA, dmAB, B, cB, { story: stAgain }, 10, 10);
    const rows = await badgesOf(B, again);
    expect(rows).toHaveLength(1);
    expect(rows[0].round_id).toBe(first);
    expect((await cB.rpc('lg_get_round_badge', { p_round_id: second })).data).toMatchObject({ earned: false });
    await end(cA, second);
  });

  it('3b. direct server calls: a watcher or stranger cannot move a slider; nobody can reach 10/10 alone', async () => {
    const p = await mkPoint(A, ['understanding', 'v1']);
    const st = await mkStory(A, [p]);
    await setPosition(B, p, 'agree');
    const id = await play(cA, dmAB, B, cB, { story: st }, 6, 5);
    for (const c of [cX, cC, cD]) {
      expect((await c.rpc('lg_update_slider', { p_round_id: id, p_value: 10 })).error, 'not a player').not.toBeNull();
    }
    // The listener sets only their own number; the speaker's stays where it is.
    await slide(cB, id, 10);
    await slide(cB, id, 9);
    await slide(cB, id, 10);
    expect(await badgesOf(B, p), 'never both at 10').toHaveLength(0);
    await end(cA, id);
  });

  it('4. slider: reaching 10/10 awards once; away and back awards nothing more; agreeing at 10/10 earns on the spot; agreeing after leaving 10/10 earns on the next reach', async () => {
    const p = await mkPoint(A, ['understanding', 'v1']);
    const st = await mkStory(A, [p]);
    await setPosition(B, p, 'agree');
    const id = await play(cA, dmAB, B, cB, { story: st }, 10, 8);
    await slide(cB, id, 10);
    expect(await badgesOf(B, p)).toHaveLength(1);
    await slide(cB, id, 7);
    await slide(cB, id, 10);
    expect(await badgesOf(B, p)).toHaveLength(1);
    // Moving away does not take it back.
    await slide(cA, id, 3);
    expect(await badgesOf(B, p)).toHaveLength(1);
    await end(cA, id);

    const q = await mkPoint(A, ['understanding', 'v1']);
    const st2 = await mkStory(A, [q]);
    const id2 = await play(cA, dmAB, B, cB, { story: st2 }, 10, 10);
    expect(await badgesOf(B, q), 'no position at the first 10/10').toHaveLength(0);
    expect((await roundRow(id2)).badge_agreed_at, 'nothing agreed yet').toBeNull();
    // UAT 1 item 2: still at 10/10 and active, the Listener's agreement earns at once.
    await setPosition(B, q, 'agree');
    const onTheSpot = await badgesOf(B, q);
    expect(onTheSpot, 'agreeing at 10/10 earns on the spot').toHaveLength(1);
    expect(onTheSpot[0].round_id).toBe(id2);
    expect((await roundRow(id2)).badge_agreed_at, 'the round carries the signal').not.toBeNull();
    await end(cA, id2);

    // Separate round: leave 10/10 first, then agree. Earns nothing until the pair is back at 10/10.
    const q2 = await mkPoint(A, ['understanding', 'v1']);
    const st3 = await mkStory(A, [q2]);
    const id3 = await play(cA, dmAB, B, cB, { story: st3 }, 10, 10);
    expect(await badgesOf(B, q2), 'no position at the first 10/10').toHaveLength(0);
    await slide(cB, id3, 9);
    await setPosition(B, q2, 'agree');
    expect(await badgesOf(B, q2), 'agreeing after leaving 10/10 earns nothing').toHaveLength(0);
    await slide(cB, id3, 10);
    const back = await badgesOf(B, q2);
    expect(back, 'coming back to 10/10 earns it').toHaveLength(1);
    expect(back[0].round_id).toBe(id3);
    await end(cA, id3);
  });

  it('5. a badge giver\'s direct insert without a session, or with a round, is refused', async () => {
    const p = await mkPoint(A, ['understanding', 'v1']);
    const { data: anyRound } = await supabaseAdmin.from('call_listening_rounds').select('id').eq('conversation_id', dmAB).limit(1).single();
    const noSource = await cA.from('badge_points').insert({ user_id: B.user.id, point_id: p, verified_by: A.user.id, position: 'agree' });
    expect(noSource.error, 'no session').not.toBeNull();
    const withRound = await cA.from('badge_points').insert({ user_id: B.user.id, point_id: p, verified_by: A.user.id, position: 'agree', round_id: anyRound!.id });
    expect(withRound.error, 'a round').not.toBeNull();
    expect(await badgesOf(B, p)).toHaveLength(0);
  });

  it('6. the badge outlives the call and the chat', async () => {
    const tag = Date.now();
    const E = await createTestUser({ name: `P1778 E ${tag}` });
    const cE = await signedIn(E);
    try {
      const dm = await dmOf(A, E);
      const call = await mkCall(dm, A, [A, E]);
      await cA.rpc('lg_set_chat_optin', { p_conversation_id: dm, p_opted_in: true });
      await cE.rpc('lg_set_chat_optin', { p_conversation_id: dm, p_opted_in: true });
      const p1 = await mkPoint(A, ['understanding', 'v1']);
      const s1 = await mkStory(A, [p1]);
      await setPosition(E, p1, 'agree');
      const id = await play(cA, dm, E, cE, { story: s1 }, 10, 10);
      await end(cA, id);
      expect(await badgesOf(E, p1)).toHaveLength(1);

      // Deleting the call record keeps the round (call_id is SET NULL since P1725) and the badge.
      expect((await supabaseAdmin.from('chat_calls').delete().eq('id', call)).error).toBeNull();
      const rows = await badgesOf(E, p1);
      expect(rows).toHaveLength(1);
      expect(rows[0].round_id).toBe(id);

      const call2 = await mkCall(dm, A, [A, E]);
      const p2 = await mkPoint(A, ['understanding', 'v1']);
      const s2 = await mkStory(A, [p2]);
      await setPosition(E, p2, 'agree');
      const id2 = await play(cA, dm, E, cE, { story: s2 }, 10, 10);
      await end(cA, id2);
      callIds.push(call2);
      expect((await supabaseAdmin.from('chat_conversations').delete().eq('id', dm)).error).toBeNull();
      const gone = await supabaseAdmin.from('call_listening_rounds').select('id').eq('id', id2);
      expect(gone.data, 'the chat took its rounds').toEqual([]);
      const kept = await badgesOf(E, p2);
      expect(kept, 'deleting the chat leaves the badge').toHaveLength(1);
      expect(kept[0].round_id).toBeNull();
    } finally {
      await supabaseAdmin.from('badge_points').delete().eq('user_id', E.user.id);
      await deleteTestUsers([E.user.id]).catch(() => {});
    }
  });

  it('U1a. reason and point_id: sealed before 10/10; the seven positions map as the spec says; the point goes to the Listener only', async () => {
    // Before 10/10 nothing about the reason is returned, to either player.
    const early = await mkUnderstandingStory(A);
    await setPosition(B, early.point, 'unsure');
    const earlyId = await play(cA, dmAB, B, cB, { story: early.story }, 10, 8);
    for (const [who, c] of [['speaker', cA], ['listener', cB]] as const) {
      const r = await badgeRead(c, earlyId);
      expect(r, `${who} before 10/10`).toMatchObject({ earned: false, reason: null, point_id: null });
    }
    await end(cA, earlyId);

    // At 10/10 with positions saved BEFORE the pair got there (agree and strongly_agree would award, so they are not here).
    const cases: [string | null, string][] = [
      [null, 'no_position'],
      ['unsure', 'no_position'],
      ['somewhat_agree', 'no_position'],
      ['somewhat_disagree', 'disagrees'],
      ['disagree', 'disagrees'],
      ['strongly_disagree', 'disagrees'],
    ];
    for (const [pos, reason] of cases) {
      const t = await mkUnderstandingStory(A);
      await setPosition(B, t.point, pos);
      const id = await play(cA, dmAB, B, cB, { story: t.story }, 10, 10);
      expect(await badgesOf(B, t.point), `position ${pos}: no badge`).toHaveLength(0);
      const forListener = await badgeRead(cB, id);
      const forSpeaker = await badgeRead(cA, id);
      expect(forListener, `listener, position ${pos}`).toMatchObject({ earned: false, reason, point_id: t.point });
      expect(forSpeaker, `speaker, position ${pos}`).toMatchObject({ earned: false, reason, point_id: null });
      await end(cA, id);
    }
  });

  it('U1b. reason: already_earned beats the position; none when no badge was ever possible; earned by this round gives none', async () => {
    // Already earned on this point in an earlier round, the Listener now "unsure".
    const t = await mkUnderstandingStory(A);
    await setPosition(B, t.point, 'agree');
    const first = await play(cA, dmAB, B, cB, { story: t.story }, 10, 10);
    expect(await badgesOf(B, t.point)).toHaveLength(1);
    await end(cA, first);
    await setPosition(B, t.point, 'unsure');
    const second = await play(cA, dmAB, B, cB, { story: t.story }, 10, 10);
    for (const [who, c] of [['speaker', cA], ['listener', cB]] as const) {
      const r = await badgeRead(c, second);
      expect(r, `${who}: already earned`).toMatchObject({ earned: false, reason: 'already_earned', point_id: null });
    }
    expect(await badgesOf(B, t.point), 'still the one badge').toHaveLength(1);
    await end(cA, second);

    // Speaker is not a badge giver.
    const d = await mkUnderstandingStory(D);
    await setPosition(B, d.point, 'unsure');
    const idD = await play(cD, dmDB, B, cB, { story: d.story }, 10, 10);
    for (const [who, c] of [['speaker D', cD], ['listener', cB]] as const) {
      expect(await badgeRead(c, idD), `${who}: not a badge giver`).toMatchObject({ earned: false, reason: 'none', point_id: null });
    }
    await end(cD, idD);

    // A story with no understanding point.
    const plain = await mkPoint(A, ['v3']);
    const plainStory = await mkStory(A, [plain]);
    await setPosition(B, plain, 'unsure');
    const idPlain = await play(cA, dmAB, B, cB, { story: plainStory }, 10, 10);
    for (const [who, c] of [['speaker', cA], ['listener', cB]] as const) {
      expect(await badgeRead(c, idPlain), `${who}: no understanding point`).toMatchObject({ earned: false, reason: 'none', point_id: null });
    }
    await end(cA, idPlain);

    // No topic.
    const idNone = await play(cA, dmAB, B, cB, null, 10, 10);
    for (const [who, c] of [['speaker', cA], ['listener', cB]] as const) {
      expect(await badgeRead(c, idNone), `${who}: no topic`).toMatchObject({ earned: false, reason: 'none', point_id: null });
    }
    await end(cA, idNone);

    // Earned by this round: earned true, and no reason line.
    const e = await mkUnderstandingStory(A);
    await setPosition(B, e.point, 'agree');
    const idE = await play(cA, dmAB, B, cB, { story: e.story }, 10, 10);
    expect(await badgesOf(B, e.point)).toHaveLength(1);
    for (const [who, c] of [['speaker', cA], ['listener', cB]] as const) {
      const r = await badgeRead(c, idE);
      expect(r, `${who}: earned`).toMatchObject({ earned: true, reason: 'none', point_id: null });
    }
    await end(cA, idE);
  });

  it('U1c. a watcher and a stranger read nothing from lg_get_round_badge (the whole result is null)', async () => {
    const t = await mkUnderstandingStory(A);
    await setPosition(B, t.point, 'unsure');
    const id = await play(cA, groupConv, B, cB, { story: t.story }, 10, 10);
    // Control: the players of the very same round do read the reason.
    expect(await badgeRead(cA, id), 'speaker reads it').toMatchObject({ reason: 'no_position', point_id: null });
    expect(await badgeRead(cB, id), 'listener reads it').toMatchObject({ reason: 'no_position', point_id: t.point });
    expect(await badgeRead(cC, id), 'watcher').toBeNull();
    expect(await badgeRead(cX, id), 'stranger').toBeNull();
    await end(cA, id);
  });

  it('U2a. agree on the spot: unsure, disagree or strongly_agree at 10/10, then the Listener agrees, earns once with the right row', async () => {
    // unsure -> agree, through the Listener's own client.
    const u = await mkUnderstandingStory(A);
    await setPosition(B, u.point, 'unsure');
    const idU = await play(cA, dmAB, B, cB, { story: u.story }, 10, 10);
    expect(await badgesOf(B, u.point), 'nothing yet').toHaveLength(0);
    expect(await badgeRead(cB, idU)).toMatchObject({ earned: false, reason: 'no_position' });
    await listenerSaves(cB, B, u.point, 'agree');
    const rowsU = await badgesOf(B, u.point);
    expect(rowsU).toHaveLength(1);
    expect(rowsU[0]).toMatchObject({ round_id: idU, session_id: null, verified_by: A.user.id, position: 'agree', story_id: u.story });
    expect((await roundRow(idU)).badge_agreed_at).not.toBeNull();
    for (const [who, c] of [['speaker', cA], ['listener', cB]] as const) {
      expect(await badgeRead(c, idU), `${who}: reason flips to earned`).toMatchObject({ earned: true, reason: 'none', point_id: null });
    }
    await end(cA, idU);

    // unsure -> strongly_agree (separate round and point).
    const s = await mkUnderstandingStory(A);
    await setPosition(B, s.point, 'unsure');
    const idS = await play(cA, dmAB, B, cB, { story: s.story }, 10, 10);
    await listenerSaves(cB, B, s.point, 'strongly_agree');
    const rowsS = await badgesOf(B, s.point);
    expect(rowsS).toHaveLength(1);
    expect(rowsS[0]).toMatchObject({ round_id: idS, verified_by: A.user.id, position: 'strongly_agree', story_id: s.story });
    await end(cA, idS);

    // disagree -> agree.
    const d = await mkUnderstandingStory(A);
    await setPosition(B, d.point, 'disagree');
    const idD = await play(cA, dmAB, B, cB, { story: d.story }, 10, 10);
    expect(await badgeRead(cB, idD)).toMatchObject({ earned: false, reason: 'disagrees', point_id: d.point });
    await listenerSaves(cB, B, d.point, 'agree');
    const rowsD = await badgesOf(B, d.point);
    expect(rowsD).toHaveLength(1);
    expect(rowsD[0]).toMatchObject({ round_id: idD, verified_by: A.user.id, position: 'agree' });
    await end(cA, idD);
  });

  it('U2b. unsure, agree, unsure, agree inside the window still leaves exactly one badge', async () => {
    const t = await mkUnderstandingStory(A);
    await setPosition(B, t.point, 'unsure');
    const id = await play(cA, dmAB, B, cB, { story: t.story }, 10, 10);
    await listenerSaves(cB, B, t.point, 'agree');
    expect(await badgesOf(B, t.point), 'first agree').toHaveLength(1);
    await listenerSaves(cB, B, t.point, 'unsure');
    expect(await badgesOf(B, t.point), 'unsure takes nothing back').toHaveLength(1);
    await listenerSaves(cB, B, t.point, 'agree');
    const rows = await badgesOf(B, t.point);
    expect(rows, 'second agree adds nothing').toHaveLength(1);
    expect(rows[0].round_id).toBe(id);
    await end(cA, id);
  });

  it('U2c. only the Listener\'s own write counts: the Speaker\'s own agree, and writes to the Listener\'s row by the Speaker, a watcher or a stranger, earn nothing', async () => {
    // Speaker saves their OWN position agree while the pair is at 10/10.
    const s = await mkUnderstandingStory(A);
    await setPosition(B, s.point, 'unsure');
    const idS = await play(cA, dmAB, B, cB, { story: s.story }, 10, 10);
    await setPosition(A, s.point, 'agree');
    expect(await badgesOf(B, s.point), 'the Speaker agreeing is not the Listener agreeing').toHaveLength(0);
    expect(await badgesOf(A, s.point), 'and the Speaker earns nothing either').toHaveLength(0);
    // Control: the window was open the whole time.
    await listenerSaves(cB, B, s.point, 'agree');
    expect(await badgesOf(B, s.point), 'control: the Listener\'s own agree earns').toHaveLength(1);
    await end(cA, idS);

    // Speaker, watcher and stranger try to write the Listener's row (group call: C is a real watcher).
    const w = await mkUnderstandingStory(A);
    await setPosition(B, w.point, 'unsure');
    const idW = await play(cA, groupConv, B, cB, { story: w.story }, 10, 10);
    for (const [who, c] of [['speaker', cA], ['watcher', cC], ['stranger', cX]] as const) {
      const up = await c.from('point_positions').upsert({ point_id: w.point, user_id: B.user.id, position: 'agree' }, { onConflict: 'point_id,user_id' }).select('position');
      expect(up.error !== null || (up.data ?? []).length === 0, `${who} upsert is refused or changes no row`).toBe(true);
      const upd = await c.from('point_positions').update({ position: 'agree' }).eq('point_id', w.point).eq('user_id', B.user.id).select('position');
      expect(upd.error !== null || (upd.data ?? []).length === 0, `${who} update is refused or changes no row`).toBe(true);
      const { data: row } = await supabaseAdmin.from('point_positions').select('position').eq('point_id', w.point).eq('user_id', B.user.id).single();
      expect(row, `${who}: the Listener's position is untouched`).toMatchObject({ position: 'unsure' });
      expect(await badgesOf(B, w.point), `${who}: no badge`).toHaveLength(0);
    }
    // Control: the same window still earns for the Listener's own save.
    await listenerSaves(cB, B, w.point, 'agree');
    expect(await badgesOf(B, w.point), 'control: the Listener\'s own agree earns').toHaveLength(1);
    await end(cA, idW);
  });

  it('U2d. no earning outside the window: after End round at 10/10, or when the Speaker is not a badge giver', async () => {
    // End round keeps verified_10_at, but the round is no longer active.
    const e = await mkUnderstandingStory(A);
    await setPosition(B, e.point, 'unsure');
    const idE = await play(cA, dmAB, B, cB, { story: e.story }, 10, 10);
    await end(cA, idE);
    expect((await roundRow(idE)).status).toBe('ended');
    await listenerSaves(cB, B, e.point, 'agree');
    expect(await badgesOf(B, e.point), 'agreeing after End round').toHaveLength(0);

    // Speaker D is not a badge giver: a position at 10/10 earns nothing.
    const d = await mkUnderstandingStory(D);
    await setPosition(B, d.point, 'unsure');
    const idD = await play(cD, dmDB, B, cB, { story: d.story }, 10, 10);
    await listenerSaves(cB, B, d.point, 'agree');
    expect(await badgesOf(B, d.point), 'Speaker not a badge giver').toHaveLength(0);
    await end(cD, idD);
  });

  it('U1d. an understanding point the Listener cannot read gives reason none and no point_id; the same shape with a public point gives no_position', async () => {
    // Control: a PUBLIC understanding point, Listener without a position, at 10/10.
    const pub = await mkUnderstandingStory(A);
    await setPosition(B, pub.point, null);
    const idPub = await play(cA, dmAB, B, cB, { story: pub.story }, 10, 10);
    expect(await badgeRead(cB, idPub), 'control, listener: a public point is readable').toMatchObject({ earned: false, reason: 'no_position', point_id: pub.point });
    expect(await badgeRead(cA, idPub), 'control, speaker').toMatchObject({ earned: false, reason: 'no_position', point_id: null });
    await end(cA, idPub);

    // The Speaker's PRIVATE understanding point, linked into the Speaker's story, not shared into the chat.
    // mkPoint makes public points only and a point's visibility cannot change after creation, so this fixture point is
    // inserted private directly through supabaseAdmin (tracked for cleanup like the others).
    const { data: privRow, error: privErr } = await supabaseAdmin
      .from('points')
      .insert({ statement: `P1778 private point ${Date.now()} ${Math.random()}`, first_validator_id: A.user.id, visibility: 'private', system_tags: ['understanding', 'v1'] })
      .select('id, visibility')
      .single();
    expect(privErr, 'fixture: the private point is created').toBeNull();
    expect(privRow, 'fixture: the point is private').toMatchObject({ visibility: 'private' });
    const privPoint = privRow!.id as string;
    pointIds.push(privPoint);
    // A private point can only sit in a private story; that story is shared into the chat as a story card (so the
    // round may use it as a topic), while the point itself is NOT shared as a point card.
    const { data: privStory, error: privStoryErr } = await supabaseAdmin
      .from('stories')
      .insert({ author_id: A.user.id, content: `P1778 private story ${Date.now()}`, visibility: 'private' })
      .select('id')
      .single();
    expect(privStoryErr, 'fixture: the private story is created').toBeNull();
    storyIds.push(privStory!.id);
    const { error: linkErr } = await supabaseAdmin.from('story_points').insert({ story_id: privStory!.id, point_id: privPoint, author_id: A.user.id });
    expect(linkErr, 'fixture: the private point is linked into the private story').toBeNull();
    const { error: shareErr } = await supabaseAdmin
      .from('chat_messages')
      .insert({ conversation_id: dmAB, author_id: A.user.id, kind: 'message', attachment_kind: 'story', attachment_id: privStory!.id });
    expect(shareErr, 'fixture: the story card is shared into the chat').toBeNull();
    const priv = { point: privPoint, story: privStory!.id as string };
    await setPosition(B, priv.point, null);
    const idPriv = await play(cA, dmAB, B, cB, { story: priv.story }, 10, 10);
    for (const [who, c] of [['listener', cB], ['speaker', cA]] as const) {
      expect(await badgeRead(c, idPriv), `${who}: an unreadable understanding point gives none, no point id, not earned`).toMatchObject({ earned: false, reason: 'none', point_id: null });
    }
    expect(await badgesOf(B, priv.point), 'no badge for a point the Listener cannot read').toHaveLength(0);

    // Review round 2: the positions policies do not check that the point is readable, and story_points shows its id, so
    // a hand-made write of agree on it must still earn nothing, on the spot or by coming back to 10/10.
    await setPosition(B, priv.point, 'unsure');
    await listenerSaves(cB, B, priv.point, 'agree');
    expect(await badgesOf(B, priv.point), 'a hand-made agree on an unreadable point earns nothing on the spot').toHaveLength(0);
    await slide(cB, idPriv, 9);
    await slide(cB, idPriv, 10);
    expect(await badgesOf(B, priv.point), 'nor by coming back to 10/10').toHaveLength(0);
    await end(cA, idPriv);
  });

  it('U2e. agreeing with a different point at 10/10 earns nothing; agreeing with the understanding point earns exactly one', async () => {
    const understanding = await mkPoint(A, ['understanding', 'v1']);
    const other = await mkPoint(A, ['v3']);
    const story = await mkStory(A, [understanding, other]);
    await setPosition(B, understanding, 'unsure');
    await setPosition(B, other, 'unsure');
    const id = await play(cA, dmAB, B, cB, { story }, 10, 10);
    expect(await badgesOf(B, understanding), 'nothing before any agreement').toHaveLength(0);

    await listenerSaves(cB, B, other, 'agree');
    expect(await badgesOf(B, other), 'the untagged point earns no badge').toHaveLength(0);
    expect(await badgesOf(B, understanding), 'agreeing with a different point earns nothing on the understanding point').toHaveLength(0);
    expect((await roundRow(id)).badge_agreed_at, 'the round carries no signal').toBeNull();

    // Control: the same window, the understanding point.
    await listenerSaves(cB, B, understanding, 'agree');
    const rows = await badgesOf(B, understanding);
    expect(rows, 'control: agreeing with the understanding point earns exactly one').toHaveLength(1);
    expect(rows[0].round_id, 'control: the badge comes from this round').toBe(id);
    expect(await badgesOf(B, other), 'the other point still has none').toHaveLength(0);
    await end(cA, id);
  });

  // The window cases that need a call of their own: a fresh DM (a conversation runs one call at a time, and the
  // suite's calls stay alive for the other tests) with its own Listener, as test 6 does.
  async function freshPair(label: string) {
    const E = await createTestUser({ name: `P1778 ${label} ${Date.now()}` });
    const cE = await signedIn(E);
    const dm = await dmOf(A, E);
    const call = await mkCall(dm, A, [A, E]);
    for (const c of [cA, cE]) {
      const r = await c.rpc('lg_set_chat_optin', { p_conversation_id: dm, p_opted_in: true });
      if (r.error) throw r.error;
    }
    // The Speaker is seen in the call (gone_at NULL), so that leaving is a real change of gone_at.
    const { error: seenErr } = await supabaseAdmin
      .from('chat_call_seen')
      .insert({ call_id: call, sid: `p1778-${label}-${Date.now()}`, user_id: A.user.id, joined_at: new Date().toISOString(), last_seen: new Date().toISOString() });
    if (seenErr) throw seenErr;
    return { E, cE, dm, call };
  }

  // Control for U2f and U2g: a fresh pair CAN earn on the spot, so their "earns nothing" is the closed window, not a fixture
  // that could never award (a Listener the trigger does not count as in the call would also earn nothing).
  it('U2f0. control: in a fresh pair, the Listener agreeing at 10/10 earns at once', async () => {
    const { E, cE, dm } = await freshPair('control');
    try {
      const t = await mkUnderstandingStory(A);
      await setPosition(E, t.point, 'unsure');
      const id = await play(cA, dm, E, cE, { story: t.story }, 10, 10);
      expect(await badgesOf(E, t.point), 'nothing before the agree').toHaveLength(0);
      await listenerSaves(cE, E, t.point, 'agree');
      const got = await badgesOf(E, t.point);
      expect(got, 'a fresh pair earns on the spot').toHaveLength(1);
      expect(got[0].round_id).toBe(id);
    } finally {
      await supabaseAdmin.from('badge_points').delete().eq('user_id', E.user.id);
      await deleteTestUsers([E.user.id]).catch(() => {});
    }
  });

  it('U2f. the Speaker leaving the call ends the round, and the Listener agreeing afterwards earns nothing', async () => {
    const { E, cE, call, dm } = await freshPair('leave');
    try {
      const t = await mkUnderstandingStory(A);
      await setPosition(E, t.point, 'unsure');
      const id = await play(cA, dm, E, cE, { story: t.story }, 10, 10);
      expect((await roundRow(id)).status, 'control: the round is active at 10/10').toBe('active');
      expect(await badgesOf(E, t.point)).toHaveLength(0);

      const { error: goneErr } = await supabaseAdmin.from('chat_call_seen').update({ gone_at: new Date().toISOString() }).eq('call_id', call).eq('user_id', A.user.id);
      expect(goneErr, 'fixture: the Speaker is marked gone').toBeNull();
      expect((await roundRow(id)).status, 'the Speaker leaving ends the round').toBe('ended');

      await listenerSaves(cE, E, t.point, 'agree');
      expect(await badgesOf(E, t.point), 'agreeing after the Speaker left earns nothing').toHaveLength(0);
    } finally {
      await supabaseAdmin.from('badge_points').delete().eq('user_id', E.user.id);
      await deleteTestUsers([E.user.id]).catch(() => {});
    }
  });

  it('U2g. the call ending closes the window: the Listener agreeing afterwards earns nothing', async () => {
    const { E, cE, call, dm } = await freshPair('callend');
    try {
      const t = await mkUnderstandingStory(A);
      await setPosition(E, t.point, 'unsure');
      const id = await play(cA, dm, E, cE, { story: t.story }, 10, 10);
      expect((await roundRow(id)).status, 'control: the round is active at 10/10').toBe('active');

      const { error: endErr } = await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'hung_up' }).eq('id', call);
      expect(endErr, 'fixture: the call is ended').toBeNull();

      await listenerSaves(cE, E, t.point, 'agree');
      expect(await badgesOf(E, t.point), 'agreeing after the call ended earns nothing').toHaveLength(0);
    } finally {
      await supabaseAdmin.from('badge_points').delete().eq('user_id', E.user.id);
      await deleteTestUsers([E.user.id]).catch(() => {});
    }
  });

  it('7. Session History: both players see a finished round, by date, with name, topic and number; watchers, leavers, declined and cancelled do not', async () => {
    const p = await mkPoint(A, ['v1'], 'P1778 history topic');
    const st = await mkStory(A, [p]);
    const { error: stErr } = await supabaseAdmin.from('stories').update({ content: 'P1778 history story' }).eq('id', st);
    expect(stErr).toBeNull();
    const id = await play(cA, groupConv, B, cB, { story: st }, 7, 6);
    await slide(cA, id, 8);
    await end(cA, id);

    // Declined and cancelled rounds.
    const dec = await cA.rpc('lg_start_round', { p_conversation_id: groupConv, p_partner_id: B.user.id, p_speaker_rating: 5 });
    expect(dec.error).toBeNull();
    const decId = (dec.data as { round: { id: string } }).round.id;
    expect((await cB.rpc('lg_decline_round', { p_round_id: decId, p_reason: 'Need a minute' })).error).toBeNull();
    const can = await cA.rpc('lg_start_round', { p_conversation_id: groupConv, p_partner_id: B.user.id, p_speaker_rating: 5 });
    expect(can.error).toBeNull();
    const canId = (can.data as { round: { id: string } }).round.id;
    expect((await cA.rpc('lg_cancel_round', { p_round_id: canId })).error).toBeNull();

    type Row = { round_id: string; created_at: string; role: string; other_name: string; chat_name: string | null; topic_text: string | null; final_number: number | null; conversation_id: string };
    for (const [c, other, role] of [[cA, B, 'speaker'], [cB, A, 'listener']] as const) {
      const r = await c.rpc('lg_get_my_round_history', {});
      expect(r.error).toBeNull();
      const rows = r.data as Row[];
      const row = rows.find((x) => x.round_id === id);
      expect(row, 'listed').toBeTruthy();
      expect(row).toMatchObject({ role, other_name: other.name ?? expect.any(String), topic_text: 'P1778 history story', final_number: 6, conversation_id: groupConv });
      expect(row!.chat_name).toBeTruthy();
      expect(rows.some((x) => x.round_id === decId || x.round_id === canId), 'declined and cancelled absent').toBe(false);
      const dates = rows.map((x) => x.created_at);
      expect([...dates].sort().reverse()).toEqual(dates);
    }
    const watcher = await cC.rpc('lg_get_my_round_history', {});
    expect((watcher.data as Row[]).some((x) => x.round_id === id), 'watcher').toBe(false);
    expect((await cX.rpc('lg_get_my_round_history', {})).data).toEqual([]);

    // Paging: one at a time continues after the last row.
    const page1 = (await cA.rpc('lg_get_my_round_history', { p_limit: 1 })).data as Row[];
    expect(page1).toHaveLength(1);
    const page2 = (await cA.rpc('lg_get_my_round_history', { p_limit: 1, p_before_at: page1[0].created_at, p_before_id: page1[0].round_id })).data as Row[];
    expect(page2).toHaveLength(1);
    expect(page2[0].round_id).not.toBe(page1[0].round_id);
    // A cursor with only the time still pages (rows strictly older), never an empty page.
    const timeOnly = (await cA.rpc('lg_get_my_round_history', { p_before_at: new Date(Date.now() + 60_000).toISOString() })).data as Row[];
    expect(timeOnly.some((x) => x.round_id === id)).toBe(true);

    // A player who left the chat no longer sees it.
    const { error: lErr } = await supabaseAdmin.from('membership').delete().eq('org_id', org.id).eq('user_id', B.user.id);
    expect(lErr).toBeNull();
    const left = await cB.rpc('lg_get_my_round_history', {});
    expect((left.data as Row[]).some((x) => x.round_id === id), 'left the chat').toBe(false);
  });
});

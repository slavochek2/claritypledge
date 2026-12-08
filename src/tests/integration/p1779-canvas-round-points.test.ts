/**
 * @file p1779-canvas-round-points.test.ts
 * @description Integration tests against TEST Supabase for P1779: a listening round about a point from a Clarity
 * Canvas both players can open. Listing, starting, accepting and every per-viewer read, with a stranger to the canvas
 * checked through their own session.
 *
 * Run: npm run test:integration -- p1779
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { isLocalSupabaseUrl, isTestProjectUrl } from '../../../e2e/helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, deleteTestOrganization, type TestOrganization } from '../../../e2e/helpers/test-organization';
import { purgeChatFor } from '../../../e2e/helpers/test-chat';

const URL = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;
const T = 60_000;

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

interface Item { point_id: string; statement: string; box: string; canvas_id: string; canvas_name: string; canvas_title: string | null; owner_id: string; owner_name: string | null; has_position: boolean }
interface Listing { items: Item[]; has_more: boolean }

describe('P1779 canvas points in listening rounds (TEST DB)', () => {
  let A: TestUser, B: TestUser, C: TestUser;
  let cA: SupabaseClient, cB: SupabaseClient, cC: SupabaseClient;
  let org: TestOrganization;
  let dmAB = '';
  let groupConvId = '';
  const convIds: string[] = [];
  const callIds: string[] = [];
  const canvasIds: string[] = [];
  const pointIds: string[] = [];
  const tag = Date.now().toString(36);

  async function dmOf(a: TestUser, b: TestUser): Promise<string> {
    const [lo, hi] = [a.user.id, b.user.id].sort();
    const { data, error } = await supabaseAdmin
      .from('chat_conversations')
      .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: a.user.id, last_message_at: new Date().toISOString() })
      .select('id').single();
    if (error || !data) throw error ?? new Error('dm insert failed');
    convIds.push(data.id);
    return data.id;
  }

  async function mkCall(convId: string, startedBy: TestUser, people: TestUser[]) {
    const { data, error } = await supabaseAdmin
      .from('chat_calls')
      .insert({ conversation_id: convId, started_by: startedBy.user.id, ends_at: new Date(Date.now() + 3600_000).toISOString() })
      .select('id').single();
    if (error || !data) throw error ?? new Error('call insert failed');
    callIds.push(data.id);
    const { error: pErr } = await supabaseAdmin.from('chat_call_passes').insert(people.map((p) => ({ call_id: data.id, user_id: p.user.id })));
    if (pErr) throw pErr;
  }

  /** A canvas with one published version (the insert trigger publishes it) and, optionally, an unpublished draft. */
  async function mkCanvas(owner: TestUser, name: string, title: string | null): Promise<{ id: string; ver: string }> {
    const { data, error } = await supabaseAdmin.from('canvases').insert({ owner_id: owner.user.id, name, title }).select('id').single();
    if (error || !data) throw error ?? new Error('canvas insert failed');
    canvasIds.push(data.id);
    const ver = name;
    // Creating the canvas may already create its first version; make sure it exists and is published.
    const v = await supabaseAdmin.from('canvas_versions').upsert({ canvas_id: data.id, owner_id: owner.user.id, name: ver }, { onConflict: 'canvas_id,name', ignoreDuplicates: true });
    if (v.error) throw v.error;
    const { data: vr } = await supabaseAdmin.from('canvas_versions').select('published_at').eq('canvas_id', data.id).eq('name', ver).single();
    if (!vr?.published_at) throw new Error('fixture: the first version is not published');
    return { id: data.id, ver };
  }

  async function mkPoint(owner: TestUser, ver: string, box: string, statement: string): Promise<string> {
    const { data, error } = await supabaseAdmin.from('points').insert({
      statement, first_validator_id: owner.user.id, visibility: 'private', tags: [], system_tags: [box, `canvas_${ver}`],
    }).select('id').single();
    if (error || !data) throw error ?? new Error('point insert failed');
    pointIds.push(data.id);
    return data.id;
  }

  async function position(user: TestUser, pointId: string) {
    const { error } = await supabaseAdmin.from('point_positions').upsert({ point_id: pointId, user_id: user.user.id, position: 'agree' }, { onConflict: 'point_id,user_id' });
    if (error) throw error;
  }

  async function shareWith(canvasId: string, person: TestUser) {
    const { error } = await supabaseAdmin.from('canvas_audience').insert({ canvas_id: canvasId, kind: 'person', profile_id: person.user.id });
    if (error) throw error;
  }

  async function list(c: SupabaseClient, conv: string, listener: TestUser, q: string | null = null, boxTags: string[] | null = null, offset = 0): Promise<Listing> {
    const { data, error } = await c.rpc('lg_list_canvas_round_points', {
      p_conversation_id: conv, p_listener_id: listener.user.id, p_query: q, p_box_tags: boxTags, p_offset: offset,
    });
    expect(error).toBeNull();
    return data as Listing;
  }

  async function start(c: SupabaseClient, conv: string, partner: TestUser, pointId: string | null, canvasId: string | null, rating = 10) {
    const call = () => c.rpc('lg_start_round', {
      p_conversation_id: conv, p_partner_id: partner.user.id, p_speaker_rating: rating, p_point_id: pointId, p_canvas_id: canvasId,
    });
    const first = await call();
    // The fixture call can be ended by the server's own call sweep during a long run: start a fresh one, once.
    if (first.error?.message !== 'listening_game: no active call') return first;
    await mkCall(conv, A, conv === dmAB ? [A, B] : [A, B, C]);
    return call();
  }

  /** Ends any open round in a chat so the next test can start one. */
  async function clearRounds(conv: string) {
    await supabaseAdmin.from('call_listening_rounds').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('conversation_id', conv).in('status', ['pending', 'active']);
  }

  let shared: { id: string; ver: string }; // A's, shared with B
  let sharedPoint = '';
  let bCanvas: { id: string; ver: string }; // B's, shared with A
  let bPoint = '';
  let onlyMine: { id: string; ver: string }; // A's, nobody else
  let onlyMinePoint = '';
  let linkOnly: { id: string; ver: string }; // A's, open by link, shared with nobody
  let linkPoint = '';
  let groupCanvas: { id: string; ver: string }; // A's, shared with B only, used in the group (C is a stranger)
  let groupPoint = '';

  beforeAll(async () => {
    if (!isTestProjectUrl(URL) && !isLocalSupabaseUrl(URL)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
    const users = await Promise.all(['A', 'B', 'C'].map((n) => createTestUser({ name: `P1779 ${n} ${tag}` })));
    [A, B, C] = users as [TestUser, TestUser, TestUser];
    [cA, cB, cC] = (await Promise.all([A, B, C].map(signedIn))) as [SupabaseClient, SupabaseClient, SupabaseClient];

    org = await createTestOrganization({ name: `P1779 org ${tag}`, visibility: 'public' });
    for (const u of [A, B, C]) await createTestMembership(org.id, u.user.id);
    await cA.rpc('get_my_chats');
    const { data: g } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org.id).single();
    if (!g) throw new Error('group conversation not created');
    groupConvId = g.id;
    dmAB = await dmOf(A, B);
    await mkCall(dmAB, A, [A, B]);
    await mkCall(groupConvId, A, [A, B, C]);
    for (const conv of [dmAB, groupConvId]) {
      for (const c of [cA, cB, cC]) await c.rpc('lg_set_chat_optin', { p_conversation_id: conv, p_opted_in: true });
    }

    shared = await mkCanvas(A, `p1779s${tag}`, `Zebra plan ${tag}`);
    sharedPoint = await mkPoint(A, shared.ver, 'canvas:problem', `P1779 shared point ${tag}`);
    await position(A, sharedPoint);
    await shareWith(shared.id, B);

    bCanvas = await mkCanvas(B, `p1779b${tag}`, null);
    bPoint = await mkPoint(B, bCanvas.ver, 'canvas:solution', `P1779 b point ${tag}`);
    await position(B, bPoint);
    await shareWith(bCanvas.id, A);

    onlyMine = await mkCanvas(A, `p1779m${tag}`, `Only mine ${tag}`);
    onlyMinePoint = await mkPoint(A, onlyMine.ver, 'canvas:problem', `P1779 only mine ${tag}`);
    await position(A, onlyMinePoint);

    linkOnly = await mkCanvas(A, `p1779l${tag}`, `Link only ${tag}`);
    linkPoint = await mkPoint(A, linkOnly.ver, 'canvas:problem', `P1779 link point ${tag}`);
    await position(A, linkPoint);
    const lk = await supabaseAdmin.from('canvases').update({ general_access: 'link', link_token: randomBytes(16).toString('hex') }).eq('id', linkOnly.id);
    if (lk.error) throw lk.error;

    groupCanvas = await mkCanvas(A, `p1779g${tag}`, `Group canvas ${tag}`);
    groupPoint = await mkPoint(A, groupCanvas.ver, 'canvas:metrics', `P1779 secret group point ${tag}`);
    await position(A, groupPoint);
    await shareWith(groupCanvas.id, B);
  }, 120_000);

  afterAll(async () => {
    const users = [A, B, C].flatMap((u) => (u?.user?.id ? [u.user.id] : []));
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    await purgeChatFor(users, convIds);
    if (pointIds.length) await supabaseAdmin.from('points').delete().in('id', pointIds);
    if (canvasIds.length) await supabaseAdmin.from('canvases').delete().in('id', canvasIds);
    if (org?.id) await deleteTestOrganization(org.id);
    await deleteTestUsers(users).catch(() => {});
  }, 120_000);

  it('1. a canvas shared with the partner is found by its name and by its box, and plays to 10/10; their canvas shared with you too', async () => {
    const byTitle = await list(cA, dmAB, B, 'zebra');
    expect(byTitle.items.map((i) => i.point_id)).toContain(sharedPoint);
    const hit = byTitle.items.find((i) => i.point_id === sharedPoint)!;
    expect(hit).toMatchObject({ canvas_id: shared.id, box: 'canvas:problem', has_position: true, owner_id: A.user.id });
    const byBox = await list(cA, dmAB, B, 'probl', ['canvas:problem']);
    expect(byBox.items.map((i) => i.point_id)).toContain(sharedPoint);

    const started = await start(cA, dmAB, B, sharedPoint, shared.id, 10);
    expect(started.error).toBeNull();
    const roundId = (started.data as { round: { id: string } }).round.id;
    expect((await cB.rpc('lg_accept_round', { p_round_id: roundId })).error).toBeNull();
    expect((await cB.rpc('lg_submit_rating', { p_round_id: roundId, p_check_index: 1, p_rating: 10 })).error).toBeNull();
    const { data: row } = await supabaseAdmin.from('call_listening_rounds').select('verified_10_at').eq('id', roundId).single();
    expect(row!.verified_10_at).not.toBeNull();
    const preview = await cB.rpc('lg_get_round_topic_preview', { p_round_id: roundId });
    expect((preview.data as { text: string }).text).toBe(`P1779 shared point ${tag}`);
    await clearRounds(dmAB);

    // B's canvas shared with A: B is the Speaker.
    expect((await list(cB, dmAB, A)).items.map((i) => i.point_id)).toContain(bPoint);
    const s2 = await start(cB, dmAB, A, bPoint, bCanvas.id, 10);
    expect(s2.error).toBeNull();
    const r2 = (s2.data as { round: { id: string } }).round.id;
    expect((await cA.rpc('lg_accept_round', { p_round_id: r2 })).error).toBeNull();
    expect((await cA.rpc('lg_submit_rating', { p_round_id: r2, p_check_index: 1, p_rating: 10 })).error).toBeNull();
    await clearRounds(dmAB);
  }, T);

  it('2-3. a canvas only you can open, and one open by link but shared with nobody, are not listed and are refused like a made-up id', async () => {
    const ids = (await list(cA, dmAB, B)).items.map((i) => i.point_id);
    expect(ids).not.toContain(onlyMinePoint);
    expect(ids).not.toContain(linkPoint);
    const madeUp = await start(cA, dmAB, B, crypto.randomUUID(), shared.id);
    expect(madeUp.error).not.toBeNull();
    for (const [p, c] of [[onlyMinePoint, onlyMine.id], [linkPoint, linkOnly.id]] as const) {
      const r = await start(cA, dmAB, B, p, c);
      expect(r.error?.message).toBe(madeUp.error!.message);
      expect(r.error?.code).toBe(madeUp.error!.code);
    }
  }, T);

  it('9. a made-up point, a made-up canvas, and a point without your position on a canvas you cannot open all get the same answer', async () => {
    const madeUpPoint = await start(cB, dmAB, A, crypto.randomUUID(), shared.id);
    const madeUpCanvas = await start(cB, dmAB, A, sharedPoint, crypto.randomUUID());
    // B holds no position on A's only-mine point, and cannot open that canvas.
    const noPosNoAccess = await start(cB, dmAB, A, onlyMinePoint, onlyMine.id);
    for (const r of [madeUpCanvas, noPosNoAccess]) {
      expect(r.error?.message).toBe(madeUpPoint.error!.message);
      expect(r.error?.code).toBe(madeUpPoint.error!.code);
    }
    // And the canvas point checked against the wrong canvas is the same refusal.
    const wrongCanvas = await start(cA, dmAB, B, sharedPoint, bCanvas.id);
    expect(wrongCanvas.error?.message).toBe(madeUpPoint.error!.message);
  }, T);

  it('D3. a canvas point with no position is listed, start asks for the position, and after the canvas write it starts', async () => {
    const p = await mkPoint(A, shared.ver, 'canvas:segments', `P1779 no position yet ${tag}`);
    const item = (await list(cA, dmAB, B)).items.find((i) => i.point_id === p);
    expect(item?.has_position).toBe(false);
    const refused = await start(cA, dmAB, B, p, shared.id);
    expect(refused.error?.message).toMatch(/set your position/);
    const set = await cA.rpc('canvas_set_position', { p_owner: A.user.id, p_name: shared.ver, p_point: p, p_position: 'agree', p_reasoning: null, p_link_token: null });
    expect(set.error).toBeNull();
    expect((await list(cA, dmAB, B)).items.find((i) => i.point_id === p)?.has_position).toBe(true);
    const ok = await start(cA, dmAB, B, p, shared.id);
    expect(ok.error).toBeNull();
    await clearRounds(dmAB);
  }, T);

  it('4. a watcher who cannot open the canvas sees no text, cannot read the canvas id, and cannot read the point', async () => {
    const started = await start(cA, groupConvId, B, groupPoint, groupCanvas.id, 8);
    expect(started.error).toBeNull();
    const roundId = (started.data as { round: { id: string; thread_root_id: string } }).round.id;
    expect((await cB.rpc('lg_accept_round', { p_round_id: roundId })).error).toBeNull();

    // The pair reads it (control).
    expect((await cB.rpc('lg_get_round_topic_preview', { p_round_id: roundId })).data).toMatchObject({ text: `P1779 secret group point ${tag}` });
    // The watcher: no preview, no point row, no canvas link, and nothing in the round row or chat line names the canvas.
    const pv = await cC.rpc('lg_get_round_topic_preview', { p_round_id: roundId });
    expect(pv.error).toBeNull();
    expect(pv.data).toBeNull();
    expect((await cC.from('points').select('statement').eq('id', groupPoint)).data ?? []).toHaveLength(0);
    const link = await cC.from('call_listening_round_canvases').select('*').eq('round_id', roundId);
    expect((link.data ?? []).length).toBe(0);
    const { data: adminLink } = await supabaseAdmin.from('call_listening_round_canvases').select('canvas_id').eq('round_id', roundId);
    expect(adminLink, 'control: the link exists').toEqual([{ canvas_id: groupCanvas.id }]);
    const { data: roundRows } = await cC.from('call_listening_rounds').select('*').eq('id', roundId);
    expect(JSON.stringify(roundRows)).not.toContain(groupCanvas.id);
    const { data: lines } = await cC.from('chat_messages').select('body').eq('conversation_id', groupConvId).eq('system_kind', 'listening_round');
    const all = JSON.stringify(lines);
    expect(all).not.toContain(groupCanvas.id);
    expect(all).not.toContain('secret group point');
    // Live positions: the watcher cannot read positions on the point.
    expect((await cC.from('point_positions').select('position').eq('point_id', groupPoint)).data ?? []).toHaveLength(0);
    // The watcher's own listing with A as listener does not show it either.
    expect((await list(cC, groupConvId, A)).items.map((i) => i.point_id)).not.toContain(groupPoint);

    const { data: checks } = await cC.from('call_listening_checks').select('*').eq('round_id', roundId);
    expect(JSON.stringify(checks ?? [])).not.toContain('secret group point');
    expect(JSON.stringify(checks ?? [])).not.toContain(groupCanvas.id);
    // Access ends during the round: the text disappears from B's next read; the round goes on.
    await supabaseAdmin.from('canvas_audience').delete().eq('canvas_id', groupCanvas.id).eq('profile_id', B.user.id);
    expect((await cB.rpc('lg_get_round_topic_preview', { p_round_id: roundId })).data).toBeNull();
    expect((await cB.rpc('lg_submit_rating', { p_round_id: roundId, p_check_index: 1, p_rating: 7 })).error).toBeNull();
    await shareWith(groupCanvas.id, B);
    await clearRounds(groupConvId);
  }, T);

  it('5. draft and replaced points are not listed and are refused', async () => {
    // A newer draft version of the shared canvas, opened the real way (published versions cannot be unpublished).
    const { data: baseVer } = await supabaseAdmin.from('canvas_versions').select('id').eq('canvas_id', shared.id).eq('name', shared.ver).single();
    const opened = await cA.rpc('canvas_draft_open', { p_from_version: baseVer!.id });
    expect(opened.error).toBeNull();
    const draftVer = (opened.data as { version_name: string }).version_name;
    expect(draftVer).toBeTruthy();
    const draftPoint = await mkPoint(A, draftVer, 'canvas:problem', `P1779 draft only ${tag}`);
    await position(A, draftPoint);
    const replaced = await mkPoint(A, shared.ver, 'canvas:problem', `P1779 replaced ${tag}`);
    const successor = await mkPoint(A, `${shared.ver}x`, 'canvas:problem', `P1779 successor ${tag}`);
    await position(A, replaced);
    expect((await supabaseAdmin.from('points').update({ superseded_by: successor }).eq('id', replaced)).error).toBeNull();
    const ids = (await list(cA, dmAB, B)).items.map((i) => i.point_id);
    expect(ids).not.toContain(draftPoint);
    expect(ids).not.toContain(replaced);
    const madeUp = await start(cA, dmAB, B, crypto.randomUUID(), shared.id);
    for (const p of [draftPoint, replaced]) {
      expect((await start(cA, dmAB, B, p, shared.id)).error?.message).toBe(madeUp.error!.message);
    }
  }, T);

  it('6. access removed between picking and starting, and between asking and accepting, is refused', async () => {
    expect((await list(cA, dmAB, B)).items.map((i) => i.point_id)).toContain(sharedPoint);
    await supabaseAdmin.from('canvas_audience').delete().eq('canvas_id', shared.id).eq('profile_id', B.user.id);
    expect((await start(cA, dmAB, B, sharedPoint, shared.id)).error).not.toBeNull();
    await shareWith(shared.id, B);

    const s = await start(cA, dmAB, B, sharedPoint, shared.id);
    expect(s.error).toBeNull();
    const roundId = (s.data as { round: { id: string } }).round.id;
    await supabaseAdmin.from('canvas_audience').delete().eq('canvas_id', shared.id).eq('profile_id', B.user.id);
    const acc = await cB.rpc('lg_accept_round', { p_round_id: roundId });
    expect(acc.error?.message).toMatch(/no longer available/);
    // Still usable: the request can be declined and the Speaker can cancel.
    expect((await cA.rpc('lg_cancel_round', { p_round_id: roundId })).error).toBeNull();
    await shareWith(shared.id, B);
    await clearRounds(dmAB);
  }, T);

  it('8. with more than 50 canvas points, a search finds one beyond the first page', async () => {
    const big = await mkCanvas(A, `p1779x${tag}`, `Big canvas ${tag}`);
    await shareWith(big.id, B);
    const rows = Array.from({ length: 55 }, (_, i) => ({
      statement: `P1779 filler ${i} ${tag}`, first_validator_id: A.user.id, visibility: 'private', tags: [], system_tags: ['canvas:channels', `canvas_${big.ver}`],
    }));
    const { data, error } = await supabaseAdmin.from('points').insert(rows).select('id, statement');
    expect(error).toBeNull();
    for (const r of data ?? []) pointIds.push(r.id);
    const first = await list(cA, dmAB, B);
    expect(first.items).toHaveLength(50);
    expect(first.has_more).toBe(true);
    const last = (data ?? []).find((r) => r.statement === `P1779 filler 54 ${tag}`)!;
    const firstIds = first.items.map((i) => i.point_id);
    const target = firstIds.includes(last.id) ? (data ?? []).find((r) => !firstIds.includes(r.id))! : last;
    const found = await list(cA, dmAB, B, target.statement);
    expect(found.items.map((i) => i.point_id)).toEqual([target.id]);
    const second = await list(cA, dmAB, B, null, null, 50);
    expect(second.items.map((i) => i.point_id)).not.toContain(first.items[0].point_id);
  }, T);

  it('10. listing and picking change no chat or canvas row', async () => {
    const countMsgs = async () => (await supabaseAdmin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('conversation_id', dmAB)).count;
    const before = await countMsgs();
    const { data: ptBefore } = await supabaseAdmin.from('points').select('*').eq('id', sharedPoint).single();
    await list(cA, dmAB, B, 'zebra');
    await list(cA, dmAB, B);
    expect(await countMsgs()).toBe(before);
    const { data: ptAfter } = await supabaseAdmin.from('points').select('*').eq('id', sharedPoint).single();
    expect(ptAfter).toEqual(ptBefore);
  }, T);

  it('review: a partner-canvas point with no position of yours: the canvas write saves it, then the round starts', async () => {
    const p = await mkPoint(B, bCanvas.ver, 'canvas:problem', `P1779 B no A position ${tag}`);
    // Searched for: an earlier test filled the first page with another canvas's points.
    expect((await list(cA, dmAB, B, `B no A position ${tag}`)).items.find((i) => i.point_id === p)?.has_position).toBe(false);
    const set = await cA.rpc('canvas_set_position', { p_owner: B.user.id, p_name: bCanvas.ver, p_point: p, p_position: 'agree', p_reasoning: null, p_link_token: null });
    expect(set.error).toBeNull();
    const ok = await start(cA, dmAB, B, p, bCanvas.id);
    expect(ok.error).toBeNull();
    await clearRounds(dmAB);
  }, T);

  it('review: a canvas shared with a group both belong to is listed (scoped candidates still find group entries)', async () => {
    const gc = await mkCanvas(B, `p1779o${tag}`, `Org canvas ${tag}`);
    const gp = await mkPoint(B, gc.ver, 'canvas:love', `P1779 org point ${tag}`);
    const { error } = await supabaseAdmin.from('canvas_audience').insert({ canvas_id: gc.id, kind: 'group', org_id: org.id });
    expect(error).toBeNull();
    expect((await list(cA, groupConvId, B, `org point ${tag}`)).items.map((i) => i.point_id)).toContain(gp);
    // Control: C is in the org too, so the same canvas is listed for A with listener C.
    expect((await list(cA, groupConvId, C, `org point ${tag}`)).items.map((i) => i.point_id)).toContain(gp);
  }, T);

  it('review: deleting the canvas while a round waits: accept is refused and the words disappear', async () => {
    const dc = await mkCanvas(A, `p1779z${tag}`, `Doomed ${tag}`);
    const dp = await mkPoint(A, dc.ver, 'canvas:problem', `P1779 doomed point ${tag}`);
    await position(A, dp);
    await shareWith(dc.id, B);
    const s = await start(cA, dmAB, B, dp, dc.id);
    expect(s.error).toBeNull();
    const roundId = (s.data as { round: { id: string } }).round.id;
    expect((await supabaseAdmin.from('canvases').delete().eq('id', dc.id)).error).toBeNull();
    const { data: link } = await supabaseAdmin.from('call_listening_round_canvases').select('canvas_id').eq('round_id', roundId);
    expect(link, 'the round stays a canvas round, with no canvas').toEqual([{ canvas_id: null }]);
    expect((await cB.rpc('lg_accept_round', { p_round_id: roundId })).error?.message).toMatch(/no longer available/);
    expect((await cB.rpc('lg_get_round_topic_preview', { p_round_id: roundId })).data).toBeNull();
    expect((await cA.rpc('lg_get_round_topic_preview', { p_round_id: roundId })).data).toBeNull();
    await clearRounds(dmAB);
  }, T);

  it('review 2: a canvas whose newest published version has another name: listed from that version, and the position write by canvas name works', async () => {
    const c2 = await mkCanvas(B, `p1779v${tag}`, `Two versions ${tag}`);
    const v2 = `p1779v${tag}_v2`;
    expect((await supabaseAdmin.from('canvas_versions').insert({ canvas_id: c2.id, owner_id: B.user.id, name: v2 })).error).toBeNull();
    const old = await mkPoint(B, c2.ver, 'canvas:problem', `P1779 v1 only ${tag}`);
    const cur = await mkPoint(B, v2, 'canvas:problem', `P1779 v2 point ${tag}`);
    await shareWith(c2.id, A);
    const ids = (await list(cA, dmAB, B, `${tag}`)).items.filter((i) => i.canvas_id === c2.id).map((i) => i.point_id);
    expect(ids).toEqual([cur]);
    expect(ids).not.toContain(old);
    // The client passes the canvas's own name (canvas_name), not the version's.
    const item = (await list(cA, dmAB, B, `v2 point ${tag}`)).items.find((i) => i.point_id === cur)!;
    expect(item.canvas_name).toBe(c2.ver);
    const set = await cA.rpc('canvas_set_position', { p_owner: B.user.id, p_name: item.canvas_name, p_point: cur, p_position: 'agree', p_reasoning: null, p_link_token: null });
    expect(set.error).toBeNull();
  }, T);

  it('review 5: a canvas point also shared in the chat starts as a chat round, with no canvas link', async () => {
    const p = await mkPoint(A, shared.ver, 'canvas:problem', `P1779 also in chat ${tag}`);
    await position(A, p);
    expect((await supabaseAdmin.from('chat_messages').insert({ conversation_id: dmAB, author_id: A.user.id, body: 'shared', kind: 'message', attachment_kind: 'point', attachment_id: p })).error).toBeNull();
    const s = await start(cA, dmAB, B, p, shared.id);
    expect(s.error).toBeNull();
    const roundId = (s.data as { round: { id: string } }).round.id;
    const { data: link } = await supabaseAdmin.from('call_listening_round_canvases').select('canvas_id').eq('round_id', roundId);
    expect(link).toEqual([]);
    await clearRounds(dmAB);
  }, T);

  it('a person who is not in the chat lists nothing', async () => {
    const outsider = await list(cC, dmAB, A);
    expect(outsider.items).toHaveLength(0);
  }, T);
});

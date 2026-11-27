/**
 * P1733 Clarify topic sets (migrations 20261127052608_p1733_clarify_topics.sql, 20261127053428_p1733_fix_round_1.sql) on the test database.
 *   npm run test:integration -- src/tests/integration/p1733-clarify-topics.test.ts
 * The model is never called: runs are begun and completed through the service-role worker functions with hand-written results and topics,
 * as p1631-clarify-drafts.test.ts does. Fixtures (users, DM, recording room and seats) follow p1631-recording-clarify.test.ts.
 * Every refusal has a control beside it, so a server that refuses everything cannot pass.
 */
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';

type Row = Record<string, any>;
const URL_ = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const TAG = `P1733 ${RUN}`;
const noSession = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!, noSession);
const A = admin as unknown as SupabaseClient;

async function signIn(u: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL_, ANON, noSession);
  const { error } = await c.auth.signInWithPassword({ email: u.email, password: TEST_PASSWORD });
  if (error) throw new Error(`sign-in failed: ${error.message}`);
  return c;
}
const rpc = (c: SupabaseClient, fn: string, args: Row = {}) => c.rpc(fn, args) as unknown as Promise<{ data: any; error: any }>;
async function ok(c: SupabaseClient, fn: string, args: Row = {}): Promise<any> {
  const { data, error } = await rpc(c, fn, args);
  if (error) throw new Error(`${fn}: ${error.code} ${error.message}`);
  return data;
}

const users: TestUser[] = [];
async function mk(label: string) {
  const u = await createTestUser({ name: `P1733 ${label} ${RUN}` });
  users.push(u);
  return { u, c: await signIn(u), id: u.user.id as string, name: `P1733 ${label} ${RUN}` };
}
type Who = Awaited<ReturnType<typeof mk>>;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(randomUUID().replace(/-/g, '').slice(0, 6), (c) => ALPHABET[c.charCodeAt(0) % 32]).join('');
const roomIds: string[] = [];
const sessionIds: string[] = [];

async function dm(x: Who, y: Who): Promise<string> {
  const [lo, hi] = [x.id, y.id].sort();
  const made = await admin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: x.id }).select('id').single();
  if (made.error) throw new Error(`fixture dm: ${made.error.message}`);
  return made.data.id as string;
}
async function room(conv: string, people: Who[]): Promise<{ id: string; seat: Record<string, string> }> {
  const r = await admin.from('transcribe_rooms').insert({ code: newCode(), conversation_id: conv }).select('id').single();
  if (r.error) throw new Error(`fixture room: ${r.error.message}`);
  roomIds.push(r.data.id);
  const seat: Record<string, string> = {};
  for (const p of people) {
    const s = await admin.from('clarity_sessions').insert({ creator_name: p.name, creator_profile_id: p.id, state: {}, demo_status: 'waiting', partnership_status: 'pending', is_private: false }).select('id').single();
    if (s.error) throw new Error(`fixture session: ${s.error.message}`);
    sessionIds.push(s.data.id);
    const m = await admin.from('transcribe_room_members').insert({ room_id: r.data.id, profile_id: p.id, display_name: p.name, session_id: s.data.id, consent_given_at: new Date().toISOString() }).select('id').single();
    if (m.error) throw new Error(`fixture seat: ${m.error.message}`);
    seat[p.id] = m.data.id as string;
  }
  return { id: r.data.id as string, seat };
}
/** a live line at an explicit time (ms since epoch) */
async function lineAt(roomId: string, memberId: string, text: string, at: number): Promise<string> {
  const r = await admin.from('transcribe_messages').insert({ room_id: roomId, member_id: memberId, text: `${TAG} ${text}`, spoken_at: new Date(at).toISOString() }).select('id').single();
  if (r.error) throw new Error(`fixture line: ${r.error.message}`);
  return r.data.id as string;
}

const draftRow = async (id: string) => (await admin.from('clarify_drafts').select('*').eq('id', id).single()).data as Row;
const token = async (id: string) => (await draftRow(id)).spend_id as string | null;
const setRow = async (id: string) => (await admin.from('clarify_topic_sets').select('*').eq('id', id).single()).data as Row;
const spendRow = async (id: string) => (await admin.from('mirror_ai_spend').select('*').eq('id', id).single()).data as Row;
const goodResult = (stmt: string, ids: string[]) => ({ decision: 'draft', statement: stmt, cited: { a: ids, b: [] } });
const idsOf = (run: Row): string[] => [run.source_message.id, ...run.surrounding_chat.map((x: Row) => x.id)];
const rowBy = (run: Row, needle: string): string => {
  const all: Row[] = [run.source_message, ...run.surrounding_chat];
  const hit = all.find((x) => String(x.text).includes(needle));
  if (!hit) throw new Error(`no row with ${needle}`);
  return hit.id as string;
};

/** nothing active and the throwaway user's daily spend cleared, so each scenario tests its own rule rather than the per-person cap */
async function settle(who: Who) {
  const act = (await admin.from('clarify_drafts').select('id, state').eq('owner_id', who.id).in('state', ['queued', 'running'])).data ?? [];
  for (const d of act) {
    if (d.state === 'queued') await ok(A, '_clarify_begin_run', { p_draft: d.id });
    await ok(A, '_clarify_fail', { p_draft: d.id, p_code: 'test_cleanup', p_usd: 0, p_run: await token(d.id) });
  }
  await admin.from('mirror_ai_spend').delete().eq('owner_id', who.id).eq('bucket', 'canvas');
}
/** begin a queued draft the way the edge function does */
const beginRun = (draft: string) => ok(A, '_clarify_begin_run', { p_draft: draft });
const failRun = async (draft: string) => ok(A, '_clarify_fail', { p_draft: draft, p_code: 'test_cleanup', p_usd: 0, p_run: await token(draft) });
let seq = 0;
const completeRun = async (draft: string, cite: string[], topics: any, kept?: string[]) =>
  ok(A, '_clarify_complete_run', {
    p_draft: draft, p_result: goodResult(`${TAG} point ${++seq}`, cite), p_usd: 0.01, p_run: await token(draft), p_topics: topics,
    ...(kept ? { p_kept: kept } : {}),
  });

async function pressMsg(who: Who, source: string) {
  await settle(who);
  const s = await ok(who.c, 'clarify_start', { p_source: source });
  expect(s.status).toBe('started');
  const run = await beginRun(s.draft_id);
  expect(run.status).toBe('run');
  return { draft: s.draft_id as string, root: s.thread_root_id as string, run };
}
async function pressChat(who: Who, conv: string) {
  await settle(who);
  const s = await ok(who.c, 'clarify_start_chat', { p_conversation: conv, p_draft: true });
  expect(s.status).toBe('started');
  const run = await beginRun(s.draft_id);
  expect(run.status).toBe('run');
  return { draft: s.draft_id as string, root: s.thread_root_id as string, run };
}
async function pressRec(who: Who, roomId: string) {
  await settle(who);
  const s = await ok(who.c, 'clarify_start_recording', { p_room: roomId });
  expect(s.status).toBe('started');
  const run = await beginRun(s.draft_id);
  expect(run.status).toBe('run');
  return { draft: s.draft_id as string, root: s.thread_root_id as string, run, reused: s.reused as boolean };
}
const topicsOf = async (who: Who, root: string): Promise<Row[]> => ok(who.c, 'get_clarify_topics', { p_thread_root: root });

/** a "Show 5 more" run through the worker functions; returns what each step answered and the spend row right after the settle */
async function moreRun(who: Who, set: string, topics: any, usd: number | null = 0.01) {
  await admin.from('mirror_ai_spend').delete().eq('owner_id', who.id).eq('bucket', 'canvas');
  const b = await ok(A, '_clarify_more_begin', { p_set: set, p_owner: who.id });
  if (b.status !== 'run') return { begin: b };
  const runId = b.run_token as string;
  const sp0 = await spendRow(runId);
  const done = await ok(A, '_clarify_more_complete', { p_set: set, p_run: runId, p_topics: topics, p_usd: usd });
  return { begin: b, reservedState: sp0.state, done, spend: await spendRow(runId) };
}

let a: Who;
let b: Who;
let c3: Who;
let d4: Who;
let conv: string;
const msgs: Row[] = [];

beforeAll(async () => {
  a = await mk('A');
  b = await mk('B');
  c3 = await mk('C');
  d4 = await mk('D');
  conv = await dm(a, b);
  const send = async (who: Who, body: string) => {
    const r = await ok(who.c, 'send_chat_message', { p_conversation: conv, p_body: body, p_client_id: randomUUID() });
    msgs.push(r);
    return r;
  };
  await send(b, `${TAG} I think we should wait a month before the pricing change.`);
  await send(a, `${TAG} Waiting costs us the quarter.`);
  await send(b, `${TAG} The pressed line: pricing needs a trial first.`);
  await send(a, `${TAG} Fine, but who decides?`);
});

afterAll(async () => {
  const ids = users.map((u) => u.user.id);
  await admin.from('points').delete().like('statement', `${TAG}%`);
  await admin.from('mirror_ai_spend').delete().in('owner_id', ids);
  if (roomIds.length) await admin.from('transcribe_rooms').delete().in('id', roomIds);
  if (sessionIds.length) await admin.from('clarity_sessions').delete().in('id', sessionIds);
  await deleteTestUsers(ids);
});

describe('P1733 clarify topics', () => {
  let draft = '';
  let root = '';
  let setId = '';
  let rWait = '';
  let rCost = '';
  let rTrial = '';
  let rWho = '';
  let readIds: string[] = [];
  const topicByLabel = (set: Row, label: string): Row => set.topics.find((t: Row) => t.label === label);

  it('1. validation at store: valid topics kept and cleaned, invalid ones dropped, the drafted one linked to the press draft', async () => {
    const p = await pressMsg(a, msgs[2]!.id);
    draft = p.draft; root = p.root;
    expect(p.run.want_topics, 'a press asks for topics').toBe(true);
    const ids = idsOf(p.run);
    rWait = rowBy(p.run, 'wait a month'); rCost = rowBy(p.run, 'Waiting costs'); rTrial = rowBy(p.run, 'pricing needs a trial'); rWho = rowBy(p.run, 'who decides');
    readIds = ids;
    const QUOTE = 'wait a month before the pricing change';
    const topics = [
      { label: 'Pricing timing', row_ids: [rWait], quote: QUOTE },
      { label: 'Ghost topic', row_ids: [randomUUID()] },                       // an id outside the read set: dropped
      { label: '#Trial first #now', row_ids: [rTrial] },                       // hashtags stripped
      { label: '   ', row_ids: [rCost] },                                      // blank: dropped
      { label: 'L'.repeat(120), row_ids: [rCost, rWho] },                      // cut to 80
      { label: 'Pricing timing again', row_ids: [rWait], quote: QUOTE },       // same rows and quote as the first: dropped
      { label: 'Who decides', row_ids: [rWho], quote: 'this sentence is nowhere in the row' }, // kept, quote null
      { label: 'Waiting costs', row_ids: [rCost], drafted: true },             // linked to the press draft
    ];
    const done = await completeRun(draft, [rTrial], topics);
    expect(done.status).toBe('done');
    const sets = await topicsOf(a, root);
    expect(sets).toHaveLength(1);
    const s = sets[0];
    setId = s.id;
    expect(s.press_draft_id).toBe(draft);
    expect(s.scope).toBe('message');
    expect(s.topics.map((t: Row) => t.label)).toEqual(['Pricing timing', 'Trial first now', 'L'.repeat(80), 'Who decides', 'Waiting costs']);
    expect(topicByLabel(s, 'Pricing timing').quote, 'an exact quote is kept').toBe(QUOTE);
    expect(topicByLabel(s, 'Trial first now').label.includes('#')).toBe(false);
    expect(topicByLabel(s, 'L'.repeat(80)).label).toHaveLength(80);
    expect(topicByLabel(s, 'Who decides').quote, 'a quote that is not in the row is nulled, the topic stays').toBeNull();
    expect(s.topics.some((t: Row) => t.label === 'Ghost topic' || t.label === 'Pricing timing again')).toBe(false);
    const linked = s.topics.filter((t: Row) => t.draft_id === draft);
    expect(linked.map((t: Row) => t.label), 'only the topic the model marked is linked').toEqual(['Waiting costs']);
    expect(linked[0].draft_state).toBe('done');
    expect(s.topics.filter((t: Row) => t.draft_id !== null)).toHaveLength(1);
    // the stored set is bound to the rows the run read
    const row = await setRow(setId);
    expect([...row.read_ids].sort()).toEqual([...ids].sort());
    // control: a follow-up draft (Another point) is not a press and asks for no topics
    const another = await ok(a.c, 'clarify_another', { p_thread_root: root });
    const r2 = await beginRun(another.draft_id);
    expect(r2.status).toBe('run');
    expect(r2.want_topics, 'a follow-up draft does not ask for topics').toBeUndefined();
    await failRun(another.draft_id);
  });

  it('1b. control: with an explicit drafted:false on earlier topics the marked topic is linked, not the one the draft cites', async () => {
    const p = await pressMsg(a, msgs[1]!.id);
    const rA = rowBy(p.run, 'wait a month');
    const rB = rowBy(p.run, 'Waiting costs');
    await completeRun(p.draft, [rA], [{ label: 'Cited one', row_ids: [rA], drafted: false }, { label: 'Marked one', row_ids: [rB], drafted: true }]);
    const s = (await topicsOf(a, p.root))[0];
    expect(s.topics.filter((t: Row) => t.draft_id === p.draft).map((t: Row) => t.label)).toEqual(['Marked one']);
    await settle(a);
  });

  it('2. owner only: others read nothing and pick nothing; clients cannot call the worker functions or read the tables', async () => {
    const sets = await topicsOf(a, root);
    const topicId = sets[0].topics[0].id as string;
    expect(sets[0].topics, 'control: the owner reads them').toHaveLength(5);
    expect(await topicsOf(b, root), 'another participant').toEqual([]);
    expect(await topicsOf(c3, root), 'an outsider').toEqual([]);
    expect((await rpc(b.c, 'clarify_topic_pick', { p_topic: topicId })).error?.code, 'pick of someone else\'s topic').toBe('42501');
    expect((await rpc(c3.c, 'clarify_topic_pick', { p_topic: randomUUID() })).error?.code, 'pick of an unknown topic').toBe('42501');
    const begin = await rpc(a.c, '_clarify_begin_run', { p_draft: draft });
    expect(begin.error?.code, 'client calls _clarify_begin_run').toBe('42501');
    const more = await rpc(a.c, '_clarify_more_begin', { p_set: setId, p_owner: a.id });
    expect(more.error?.code, 'client calls _clarify_more_begin').toBe('42501');
    expect((await a.c.from('clarify_topics').select('id').limit(1)).error, 'select clarify_topics').toBeTruthy();
    expect((await a.c.from('clarify_topic_sets').select('id').limit(1)).error, 'select clarify_topic_sets').toBeTruthy();
    // control: the service role reads both
    expect((await admin.from('clarify_topics').select('id').eq('set_id', setId)).data).toHaveLength(5);
  });

  it('3. pick by id: the draft reads only the set\'s stored rows with the topic\'s rows pressed; one draft per topic; busy while another is active', async () => {
    await settle(a);
    const sets = await topicsOf(a, root);
    const wait = topicByLabel(sets[0], 'Pricing timing');
    const trial = topicByLabel(sets[0], 'Who decides');
    const drafted = sets[0].topics.find((t: Row) => t.draft_id === draft) as Row; // whichever topic the press draft is linked to (test 1 checks which)
    expect(drafted, 'premise: the press draft is linked to some topic').toBeTruthy();
    // control: a topic that already has its draft opens it
    expect(await ok(a.c, 'clarify_topic_pick', { p_topic: drafted.id })).toMatchObject({ status: 'open', draft_id: draft });
    // a line written after the press must never reach the pick
    const late = await ok(b.c, 'send_chat_message', { p_conversation: conv, p_body: `${TAG} written after the press`, p_client_id: randomUUID() });
    const pick = await ok(a.c, 'clarify_topic_pick', { p_topic: wait.id });
    expect(pick.status).toBe('started');
    expect(pick.draft_id).toBeTruthy();
    expect(pick.draft_id).not.toBe(draft);
    const run = await beginRun(pick.draft_id);
    expect(run.status).toBe('run');
    expect(run.scope).toBe('topic');
    expect(run.focus_ids).toEqual([rWait]);
    expect(run.picked_topic).toEqual({ label: 'Pricing timing', quote: 'wait a month before the pricing change' });
    expect(run.owner_instruction, 'a label is data, never an instruction').toBeNull();
    const chatIds: string[] = run.surrounding_chat.map((x: Row) => x.id);
    const setRead = (await setRow(setId)).read_ids as string[];
    expect(chatIds.every((i) => setRead.includes(i)), 'only the set\'s stored rows').toBe(true);
    expect(chatIds).not.toContain(late.id);
    const order = msgs.map((m) => m.id as string).filter((i) => chatIds.includes(i));
    expect(chatIds, 'oldest first').toEqual(order);
    expect(chatIds.length, 'control: the context is not empty').toBeGreaterThan(0);
    expect(run.source_message).toMatchObject({ id: rWait, is_pressed: true });
    // one draft per topic: a second pick opens the same draft (even while it runs)
    expect(await ok(a.c, 'clarify_topic_pick', { p_topic: wait.id })).toMatchObject({ status: 'open', draft_id: pick.draft_id });
    expect((await admin.from('clarify_topics').select('id').eq('draft_id', pick.draft_id)).data).toHaveLength(1);
    // a pick while another draft is active
    expect(await ok(a.c, 'clarify_topic_pick', { p_topic: trial.id })).toEqual({ status: 'busy' });
    // control: once it is finished the same pick starts
    await failRun(pick.draft_id);
    const next = await ok(a.c, 'clarify_topic_pick', { p_topic: trial.id });
    expect(next.status).toBe('started');
    expect(next.draft_id).not.toBe(pick.draft_id);
    await settle(a);
  });

  it('4. Show 5 more: only new topics, exhausted when none, the cap after 3 runs, cap failure reads capped, spend is never left reserved', async () => {
    await settle(a);
    const before = (await topicsOf(a, root))[0].topics.length;
    const r1 = await moreRun(a, setId, [
      { label: 'New angle', row_ids: [rWho, rTrial] },
      { label: 'Same as first', row_ids: [rWait], quote: 'wait a month before the pricing change' }, // duplicate of a shown topic
    ]);
    expect(r1.begin.status).toBe('run');
    expect(r1.begin.scope).toBe('topics_more');
    expect(r1.begin.shown_topics).toHaveLength(before);
    expect(r1.begin.shown_topics[0]).toHaveProperty('label');
    expect(r1.begin.shown_topics[0]).toHaveProperty('row_ids');
    expect(r1.reservedState, 'reserved while running').toBe('reserved');
    expect(r1.done).toMatchObject({ status: 'done', added: 1 });
    expect(r1.spend.state).toBe('settled');
    let s = (await topicsOf(a, root))[0];
    expect(s.topics).toHaveLength(before + 1);
    expect(topicByLabel(s, 'New angle').run).toBe(1);
    expect(s).toMatchObject({ more_runs: 1, more_state: 'idle' });
    // a run with nothing new: exhausted, and the next begin says so
    const r2 = await moreRun(a, setId, [{ label: 'Same again', row_ids: [rWait], quote: 'wait a month before the pricing change' }]);
    expect(r2.done).toMatchObject({ status: 'done', added: 0 });
    expect(r2.spend.state).toBe('settled');
    s = (await topicsOf(a, root))[0];
    expect(s).toMatchObject({ more_runs: 2, more_state: 'exhausted' });
    expect(s.topics).toHaveLength(before + 1);
    expect((await moreRun(a, setId, [])).begin).toEqual({ status: 'exhausted' });
    // the cap: a fresh set so exhaustion does not come first
    const p = await pressChat(a, conv);
    const rows = idsOf(p.run);
    expect(rows.length).toBeGreaterThanOrEqual(4);
    await completeRun(p.draft, [rows[0]!], [{ label: 'First', row_ids: [rows[0]!] }]);
    const set2 = (await topicsOf(a, p.root))[0].id as string;
    const pairs = [[rows[0]!, rows[1]!], [rows[0]!, rows[2]!], [rows[1]!, rows[2]!]];
    for (let i = 0; i < 3; i++) {
      const r = await moreRun(a, set2, [{ label: `Extra ${i}`, row_ids: pairs[i]! }]);
      expect(r.done, `run ${i + 1}`).toMatchObject({ status: 'done', added: 1 });
      expect(r.spend.state).toBe('settled');
    }
    const capped = (await topicsOf(a, p.root))[0];
    expect(capped).toMatchObject({ more_runs: 3, more_state: 'idle' });
    expect(capped.topics).toHaveLength(4);
    expect((await moreRun(a, set2, [{ label: 'Fourth', row_ids: [rows[1]!, rows[3]!] }])).begin).toEqual({ status: 'cap_reached' });
    // _clarify_more_fail: a plain failure reads failed and releases the reservation; 'cap' reads capped; pressing again retries
    const p3 = await pressChat(a, conv);
    const rows3 = idsOf(p3.run);
    await completeRun(p3.draft, [rows3[0]!], [{ label: 'Only', row_ids: [rows3[0]!] }]);
    const set3 = (await topicsOf(a, p3.root))[0].id as string;
    await admin.from('mirror_ai_spend').delete().eq('owner_id', a.id).eq('bucket', 'canvas');
    const f1 = await ok(A, '_clarify_more_begin', { p_set: set3, p_owner: a.id });
    expect(f1.status).toBe('run');
    expect(await ok(A, '_clarify_more_fail', { p_set: set3, p_run: f1.run_token, p_code: 'boom', p_usd: null })).toBe(true);
    expect((await spendRow(f1.run_token)).state, 'released, not reserved').toBe('released');
    expect((await topicsOf(a, p3.root))[0].more_state).toBe('failed');
    const f2 = await ok(A, '_clarify_more_begin', { p_set: set3, p_owner: a.id });
    expect(f2.status, 'control: pressing again after a failure runs').toBe('run');
    expect(await ok(A, '_clarify_more_fail', { p_set: set3, p_run: f2.run_token, p_code: 'cap', p_usd: 0 })).toBe(true);
    expect((await spendRow(f2.run_token)).state).toBe('settled');
    expect((await topicsOf(a, p3.root))[0]).toMatchObject({ more_state: 'capped' });
    // nothing of this user's spend is still reserved
    expect((await admin.from('mirror_ai_spend').select('id').eq('owner_id', a.id).eq('state', 'reserved')).data).toHaveLength(0);
    await settle(a);
  });

  describe('recording', () => {
    let rm: { id: string; seat: Record<string, string> };
    let t0 = 0;
    const L: string[] = [];
    let recRoot = '';
    let newLine = '';

    it('7. minute anchors are minutes since the recording started', async () => {
      const conv2 = await dm(a, c3);
      rm = await room(conv2, [a, c3]);
      t0 = Date.now() - 20 * 60_000;
      L.push(await lineAt(rm.id, rm.seat[c3.id]!, 'we should cut the budget now', t0));
      L.push(await lineAt(rm.id, rm.seat[a.id]!, 'the budget cut hurts hiring', t0 + 3 * 60_000 + 10_000));
      L.push(await lineAt(rm.id, rm.seat[c3.id]!, 'who owns the hiring plan', t0 + 7 * 60_000));
      const p = await pressRec(a, rm.id);
      recRoot = p.root;
      expect(p.reused).toBe(false);
      expect(p.run.want_topics, 'a recording press asks for topics').toBe(true);
      expect(idsOf(p.run).sort()).toEqual([...L].sort());
      await completeRun(p.draft, [L[1]!], [
        { label: 'Budget cut', row_ids: [L[0]!], quote: 'cut the budget now' },
        { label: 'Hiring harm', row_ids: [L[1]!] },
        { label: 'Hiring plan owner', row_ids: [L[2]!] },
        { label: 'Both ends', row_ids: [L[2]!, L[0]!] },
      ]);
      const s = (await topicsOf(a, recRoot))[0];
      expect(s.scope).toBe('recording');
      expect(topicByLabel(s, 'Budget cut')).toMatchObject({ anchor_minute: 0, quote: 'cut the budget now' });
      expect(topicByLabel(s, 'Hiring harm').anchor_minute).toBe(3);
      expect(topicByLabel(s, 'Hiring plan owner').anchor_minute).toBe(7);
      expect(topicByLabel(s, 'Both ends').anchor_minute, 'the earliest cited line').toBe(0);
      // control: text scopes carry no minute
      const textSet = (await topicsOf(a, root))[0];
      expect(textSet.topics.every((t: Row) => t.anchor_minute === null)).toBe(true);
      expect(s.partial_minutes, 'all lines read, none older').toBeNull();
    });

    it('5. a second press in the same recording makes a new set; a pick from the old set reads only the old read set', async () => {
      newLine = await lineAt(rm.id, rm.seat[a.id]!, 'a brand new line after the first press', t0 + 9 * 60_000);
      const p = await pressRec(a, rm.id);
      expect(p.reused, 'same thread').toBe(true);
      expect(p.root).toBe(recRoot);
      expect(idsOf(p.run)).toContain(newLine);
      await completeRun(p.draft, [newLine], [{ label: 'The new line', row_ids: [newLine] }, { label: 'Hiring harm, restated', row_ids: [L[1]!, L[2]!] }]);
      const sets = await topicsOf(a, recRoot);
      expect(sets).toHaveLength(2);
      const [oldSet, newSet] = sets;
      expect(oldSet.created_at <= newSet.created_at).toBe(true);
      const oldRead = (await setRow(oldSet.id)).read_ids as string[];
      const newRead = (await setRow(newSet.id)).read_ids as string[];
      expect(oldRead).not.toContain(newLine);
      expect(newRead).toContain(newLine);
      // pick from the OLD set: no draft is linked to its non-press topics
      await settle(a);
      const pick = await ok(a.c, 'clarify_topic_pick', { p_topic: topicByLabel(oldSet, 'Hiring plan owner').id });
      expect(pick.status).toBe('started');
      const run = await beginRun(pick.draft_id);
      expect(run.status).toBe('run');
      const seen = idsOf(run);
      expect(seen).not.toContain(newLine);
      expect(seen.every((i) => oldRead.includes(i))).toBe(true);
      expect(run.focus_ids).toEqual([L[2]]);
      // control: a pick from the NEW set (a topic the press draft is not linked to) reads that set, which holds the new line
      await failRun(pick.draft_id);
      const pickNew = await ok(a.c, 'clarify_topic_pick', { p_topic: topicByLabel(newSet, 'Hiring harm, restated').id });
      expect(pickNew.status).toBe('started');
      const runNew = await beginRun(pickNew.draft_id);
      expect(idsOf(runNew)).toContain(newLine);
      await failRun(pickNew.draft_id);
      await settle(a);
    });

    it('6b. partial_minutes: set only when lines were trimmed (strict subset of sent ids); null when all were read', async () => {
      const conv3 = await dm(a, d4);
      const rm3 = await room(conv3, [a, d4]);
      const base = Date.now() - 30 * 60_000;
      const _l0 = await lineAt(rm3.id, rm3.seat[d4.id]!, 'early line', base); // read but never cited: the line the trim dropped
      const l1 = await lineAt(rm3.id, rm3.seat[a.id]!, 'middle line', base + 3 * 60_000 + 10_000);
      const l2 = await lineAt(rm3.id, rm3.seat[d4.id]!, 'late line', base + 7 * 60_000);
      const p1 = await pressRec(a, rm3.id);
      await completeRun(p1.draft, [l2], [{ label: 'Late', row_ids: [l2] }], [l1, l2]); // the edge function dropped the oldest line
      const s1 = (await topicsOf(a, p1.root))[0];
      expect(s1.partial_minutes, 'ceil of the 230 s between the kept lines').toBe(4);
      expect(s1.partial_messages).toBeNull();
      expect((await setRow(s1.id)).read_ids.sort()).toEqual([l1, l2].sort());
      // control: the next press in the same room sends and keeps everything
      const p2 = await pressRec(a, rm3.id);
      await completeRun(p2.draft, [l2], [{ label: 'Late again', row_ids: [l2] }], idsOf(p2.run));
      const sets = await topicsOf(a, p1.root);
      expect(sets).toHaveLength(2);
      expect(sets[1].partial_minutes).toBeNull();
      expect(sets[1].partial_messages).toBeNull();
      await settle(a);
    });
  });

  it('6a. partial_messages: set when rows were trimmed, null when the whole chat was read', async () => {
    const trimmed = await pressChat(a, conv);
    const rows = idsOf(trimmed.run);
    expect(rows.length).toBeGreaterThanOrEqual(4);
    const kept = rows.slice(0, rows.length - 1);
    await completeRun(trimmed.draft, [kept[0]!], [{ label: 'Kept row', row_ids: [kept[0]!] }], kept);
    const s1 = (await topicsOf(a, trimmed.root))[0];
    expect(s1.scope).toBe('chat');
    expect(s1.partial_messages).toBe(kept.length);
    expect(s1.partial_minutes).toBeNull();
    // control: nothing trimmed and no older messages
    const whole = await pressChat(a, conv);
    const rows2 = idsOf(whole.run);
    await completeRun(whole.draft, [rows2[0]!], [{ label: 'Whole chat', row_ids: [rows2[0]!] }], rows2);
    const s2 = (await topicsOf(a, whole.root))[0];
    expect(s2.partial_messages).toBeNull();
    expect(s2.partial_minutes).toBeNull();
    await settle(a);
  });

  it('8. erasure removes the sets that read the erased person\'s words, settles an in-flight more-run, and leaves other sets', async () => {
    const e1 = await mk('E1');
    const e2 = await mk('E2');
    const e3 = await mk('E3');
    const c12 = await dm(e1, e2);
    const c13 = await dm(e1, e3);
    const m2 = await ok(e2.c, 'send_chat_message', { p_conversation: c12, p_body: `${TAG} e2 says ship it friday`, p_client_id: randomUUID() });
    await ok(e1.c, 'send_chat_message', { p_conversation: c12, p_body: `${TAG} e1 wants a review first`, p_client_id: randomUUID() });
    const m3 = await ok(e3.c, 'send_chat_message', { p_conversation: c13, p_body: `${TAG} e3 says wait for the audit`, p_client_id: randomUUID() });
    const pa = await pressMsg(e1, m2.id);
    await completeRun(pa.draft, [pa.run.source_message.id], [{ label: 'Ship date', row_ids: [pa.run.source_message.id] }]);
    const pb = await pressMsg(e1, m3.id);
    await completeRun(pb.draft, [pb.run.source_message.id], [{ label: 'Audit', row_ids: [pb.run.source_message.id] }]);
    const setA = (await topicsOf(e1, pa.root))[0].id as string;
    const setB = (await topicsOf(e1, pb.root))[0].id as string;
    // an in-flight "Show 5 more" on the set that read e2's words
    await admin.from('mirror_ai_spend').delete().eq('owner_id', e1.id).eq('bucket', 'canvas');
    const more = await ok(A, '_clarify_more_begin', { p_set: setA, p_owner: e1.id });
    expect(more.status).toBe('run');
    expect((await spendRow(more.run_token)).state, 'premise: reserved').toBe('reserved');
    const er = await admin.rpc('erase_chat_data_for', { p_uid: e2.id });
    expect(er.error).toBeNull();
    expect((await admin.from('clarify_topic_sets').select('id').eq('id', setA)).data, 'the set that read e2').toHaveLength(0);
    expect((await admin.from('clarify_topics').select('id').eq('set_id', setA)).data, 'and its topics').toHaveLength(0);
    expect((await spendRow(more.run_token)).state, 'the in-flight run is charged, never left reserved').toBe('settled');
    expect((await topicsOf(e1, pa.root)), 'nothing left to read').toEqual([]);
    // control: the set that never read e2's words stays
    expect((await admin.from('clarify_topic_sets').select('id').eq('id', setB)).data).toHaveLength(1);
    expect((await topicsOf(e1, pb.root))[0].topics.map((t: Row) => t.label)).toEqual(['Audit']);
    expect((await admin.from('mirror_ai_spend').select('id').eq('owner_id', e1.id).eq('state', 'reserved')).data).toHaveLength(0);
    // a late completion of the dead run settles nothing twice and adds nothing
    const late = await ok(A, '_clarify_more_complete', { p_set: setA, p_run: more.run_token, p_topics: [], p_usd: 0.5 });
    expect(late.status).toBe('gone');
    expect(Number((await spendRow(more.run_token)).actual_usd), 'not charged twice').toBeCloseTo(Number(more.reserved_usd), 6);
    await settle(e1);
  });

  it('9. reload: topics persist across separate sign-ins and match the stored rows', async () => {
    const c1 = await signIn(a.u);
    const c2 = await signIn(a.u);
    const first = await ok(c1, 'get_clarify_topics', { p_thread_root: root });
    const second = await ok(c2, 'get_clarify_topics', { p_thread_root: root });
    expect(second).toEqual(first);
    expect(first).toHaveLength(1);
    const stored = (await admin.from('clarify_topics').select('id, label').eq('set_id', setId)).data as Row[];
    expect(stored.length).toBeGreaterThanOrEqual(6);
    expect(first[0].topics.map((t: Row) => t.id).sort()).toEqual(stored.map((t) => t.id).sort());
    expect(first[0].topics.map((t: Row) => t.label)).toContain('Pricing timing');
    expect(first[0].topics.map((t: Row) => t.label)).toContain('New angle');
    // control: a different user's fresh sign-in still reads nothing
    expect(await ok(await signIn(b.u), 'get_clarify_topics', { p_thread_root: root })).toEqual([]);
    expect(readIds.length).toBeGreaterThan(0);
  });
});

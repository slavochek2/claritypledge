/**
 * P1733 Clarify topic sets (migration 20261127052608_p1733_clarify_topics.sql and its fix rounds 053428, 054316, 055044, 060504, 061843, 062709, 063309) on the test database.
 *   npm run test:integration -- src/tests/integration/p1733-clarify-topics.test.ts
 * The model is never called: runs are begun and completed through the service-role worker functions with hand-written results and topics,
 * as p1631-clarify-drafts.test.ts does. Fixtures (users, DM, recording room and seats) follow p1631-recording-clarify.test.ts.
 * Every refusal has a control beside it, so a server that refuses everything cannot pass.
 */
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { topicsOf as parseTopics } from '../../../supabase/functions/clarify-draft/clarify-parse';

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
/** every stored set of a thread, oldest first, read from the tables (the owner read hides all but the newest press's set), shaped like topicsOf rows */
async function storedSets(root: string): Promise<Row[]> {
  const { data: sets, error } = await admin.from('clarify_topic_sets').select('*').eq('thread_root_id', root).order('created_at', { ascending: true });
  if (error) throw new Error(`storedSets: ${error.message}`);
  const out: Row[] = [];
  for (const s of sets ?? []) {
    const { data: topics, error: te } = await admin.from('clarify_topics').select('*').eq('set_id', s.id).order('position', { ascending: true });
    if (te) throw new Error(`storedSets topics: ${te.message}`);
    out.push({ ...s, topics: topics ?? [] });
  }
  return out;
}
/** the draft row's point exists in points */
async function expectPointOf(draftId: string) {
  const d = await draftRow(draftId);
  expect(d.point_id, 'the press draft has a point').toBeTruthy();
  const p = await admin.from('points').select('id').eq('id', d.point_id).maybeSingle();
  expect(p.error).toBeNull();
  expect(p.data?.id, 'a points row exists for the draft point').toBe(d.point_id);
}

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
      const shown = await topicsOf(a, recRoot);
      expect(shown, 'the owner read returns only the newest press set').toHaveLength(1);
      expect(shown[0].press_draft_id).toBe(p.draft);
      const stored = await storedSets(recRoot);
      expect(stored).toHaveLength(2);
      const oldSet = stored[0]!;
      const newSet = shown[0];
      expect(oldSet.press_draft_id).not.toBe(p.draft);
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
      expect(sets, 'only the newest press set is returned').toHaveLength(1);
      expect(sets[0].press_draft_id).toBe(p2.draft);
      expect(sets[0].partial_minutes).toBeNull();
      expect(sets[0].partial_messages).toBeNull();
      const stored = await storedSets(p1.root);
      expect(stored, 'the older set still exists').toHaveLength(2);
      expect(stored[0]!.id).toBe(s1.id);
      expect(stored[0]!.partial_minutes).toBe(4);
      await settle(a);
    });

    it('18. a newer recording press hides the older press\'s list, also while it runs and when it found no topics', async () => {
      const g18 = await mk('G18');
      const conv18 = await dm(a, g18);
      const rm18 = await room(conv18, [a, g18]);
      const base = Date.now() - 20 * 60_000;
      const m0 = await lineAt(rm18.id, rm18.seat[g18.id]!, 'first line of eighteen', base);
      const m1 = await lineAt(rm18.id, rm18.seat[a.id]!, 'second line of eighteen', base + 2 * 60_000);
      const p1 = await pressRec(a, rm18.id);
      await completeRun(p1.draft, [m1], [{ label: 'First', row_ids: [m0] }, { label: 'Second', row_ids: [m1] }]);
      const first = await topicsOf(a, p1.root);
      expect(first, 'control: one press, its set is returned').toHaveLength(1);
      expect(first[0].press_draft_id).toBe(p1.draft);
      await lineAt(rm18.id, rm18.seat[g18.id]!, 'third line of eighteen', base + 4 * 60_000);
      await settle(a);
      const s2 = await ok(a.c, 'clarify_start_recording', { p_room: rm18.id });
      expect(s2.status).toBe('started');
      expect(s2.thread_root_id).toBe(p1.root);
      const run2 = await beginRun(s2.draft_id);
      expect(run2.status).toBe('run');
      expect(await topicsOf(a, p1.root), 'press 2 is running: the older list is hidden').toEqual([]);
      await completeRun(s2.draft_id, [m1], null);
      expect(await topicsOf(a, p1.root), 'press 2 found no topics: still hidden').toEqual([]);
      const stored = await storedSets(p1.root);
      expect(stored, 'hidden, not deleted').toHaveLength(1);
      expect(stored[0]!.id).toBe(first[0].id);
      await settle(a);
    });

    it('19. a set whose press card was deleted is still returned until a newer press exists, then hidden (round 11)', async () => {
      const g19 = await mk('G19');
      const conv19 = await dm(a, g19);
      const rm19 = await room(conv19, [a, g19]);
      const base = Date.now() - 20 * 60_000;
      const m0 = await lineAt(rm19.id, rm19.seat[g19.id]!, 'first line of nineteen', base);
      const m1 = await lineAt(rm19.id, rm19.seat[a.id]!, 'second line of nineteen', base + 2 * 60_000);
      const p1 = await pressRec(a, rm19.id);
      await completeRun(p1.draft, [m1], [{ label: 'First', row_ids: [m0] }, { label: 'Second', row_ids: [m1] }]);
      const s1 = (await topicsOf(a, p1.root))[0];
      expect(s1.topics.length, 'S1 has at least 2 topics').toBeGreaterThanOrEqual(2);
      const del = await ok(a.c, 'clarify_draft_delete', { p_draft: p1.draft });
      expect(del.status, 'the owner deleted the finished, unpublished press card').toBe('ok');
      const stored = await storedSets(p1.root);
      expect(stored, 'S1 stays stored').toHaveLength(1);
      expect(stored[0]!.id).toBe(s1.id);
      expect(stored[0]!.press_draft_id, 'the foreign key set the press pointer to null').toBeNull();
      const before = await topicsOf(a, p1.root);
      expect(before.map((s) => s.id), 'control: no newer press yet, S1 is still returned').toEqual([s1.id]);
      await lineAt(rm19.id, rm19.seat[g19.id]!, 'third line of nineteen', base + 4 * 60_000);
      await settle(a);
      const s2 = await ok(a.c, 'clarify_start_recording', { p_room: rm19.id });
      expect(s2.status).toBe('started');
      expect(s2.thread_root_id).toBe(p1.root);
      const run2 = await beginRun(s2.draft_id);
      expect(run2.status).toBe('run');
      const after = await topicsOf(a, p1.root);
      expect(after.map((s) => s.id), 'a newer press exists: the card-less S1 is hidden').not.toContain(s1.id);
      expect((await storedSets(p1.root)).map((s) => s.id), 'hidden, not deleted').toContain(s1.id);
      await completeRun(s2.draft_id, [m1], null);
      await settle(a);
    });

    it('20. with both press cards deleted, only the newer set is returned (round 12)', async () => {
      const g20 = await mk('G20');
      const conv20 = await dm(a, g20);
      const rm20 = await room(conv20, [a, g20]);
      const base = Date.now() - 20 * 60_000;
      const m0 = await lineAt(rm20.id, rm20.seat[g20.id]!, 'first line of twenty', base);
      const m1 = await lineAt(rm20.id, rm20.seat[a.id]!, 'second line of twenty', base + 2 * 60_000);
      const p1 = await pressRec(a, rm20.id);
      await completeRun(p1.draft, [m1], [{ label: 'First', row_ids: [m0] }, { label: 'Second', row_ids: [m1] }]);
      const s1 = (await topicsOf(a, p1.root))[0];
      await lineAt(rm20.id, rm20.seat[g20.id]!, 'third line of twenty', base + 4 * 60_000);
      const m3 = await lineAt(rm20.id, rm20.seat[a.id]!, 'fourth line of twenty', base + 6 * 60_000);
      await settle(a);
      const p2 = await pressRec(a, rm20.id);
      expect(p2.root, 'the second press is in the same thread').toBe(p1.root);
      await completeRun(p2.draft, [m3], [{ label: 'Third', row_ids: [m3] }, { label: 'Fourth', row_ids: [m1, m3] }]);
      const stored = await storedSets(p1.root);
      expect(stored, 'both sets are stored').toHaveLength(2);
      const s2 = stored.find((s) => s.id !== s1.id)!;
      // control: before any delete, only the newer press's set is returned
      expect((await topicsOf(a, p1.root)).map((s) => s.id), 'control: before deleting, only S2').toEqual([s2.id]);
      await settle(a);
      const del1 = await ok(a.c, 'clarify_draft_delete', { p_draft: p1.draft });
      expect(del1.status).toBe('ok');
      expect((await topicsOf(a, p1.root)).map((s) => s.id), 'P1 card deleted: still only S2').toEqual([s2.id]);
      const del2 = await ok(a.c, 'clarify_draft_delete', { p_draft: p2.draft });
      expect(del2.status).toBe('ok');
      expect((await storedSets(p1.root)).map((s) => s.id).sort(), 'both sets stay stored').toEqual([s1.id, s2.id].sort());
      expect((await storedSets(p1.root)).every((s) => s.press_draft_id === null), 'both press pointers are null').toBe(true);
      expect((await topicsOf(a, p1.root)).map((s) => s.id), 'both cards deleted: only the newer set is returned').toEqual([s2.id]);
    });

    it('21. a retried older press does not replace the newer press\'s list (round 13)', async () => {
      const g21 = await mk('G21');
      const conv21 = await dm(a, g21);
      const rm21 = await room(conv21, [a, g21]);
      const base = Date.now() - 20 * 60_000;
      const m0 = await lineAt(rm21.id, rm21.seat[g21.id]!, 'first line of twentyone', base);
      const m1 = await lineAt(rm21.id, rm21.seat[a.id]!, 'second line of twentyone', base + 2 * 60_000);
      const p1 = await pressRec(a, rm21.id);
      await failRun(p1.draft); // P1 fails, so a newer press is allowed
      expect((await draftRow(p1.draft)).state).toBe('failed');
      await lineAt(rm21.id, rm21.seat[g21.id]!, 'third line of twentyone', base + 4 * 60_000);
      const m3 = await lineAt(rm21.id, rm21.seat[a.id]!, 'fourth line of twentyone', base + 6 * 60_000);
      const p2 = await pressRec(a, rm21.id);
      expect(p2.root, 'same thread').toBe(p1.root);
      await completeRun(p2.draft, [m3], [{ label: 'Third', row_ids: [m3] }, { label: 'Fourth', row_ids: [m1, m3] }]);
      const s2 = (await storedSets(p1.root)).find((s) => s.press_draft_id === p2.draft)!;
      expect(s2, 'S2 is stored').toBeTruthy();
      expect((await topicsOf(a, p1.root)).map((s) => s.id), 'control: before the retry only S2').toEqual([s2.id]);
      // retry the older press (the owner, through the client RPC) and complete it: its set is stored after S2
      await settle(a);
      const re = await ok(a.c, 'clarify_retry', { p_draft: p1.draft });
      expect(re.status).toBe('started');
      const run1 = await beginRun(p1.draft);
      expect(run1.status).toBe('run');
      await completeRun(p1.draft, [m1], [{ label: 'First', row_ids: [m0] }, { label: 'Second', row_ids: [m1] }]);
      const s1 = (await storedSets(p1.root)).find((s) => s.press_draft_id === p1.draft)!;
      expect(s1, 'S1 is stored').toBeTruthy();
      expect(Date.parse(s1.created_at), 'S1 was stored later than S2').toBeGreaterThan(Date.parse(s2.created_at));
      const p1Row = await draftRow(p1.draft);
      expect((await setRow(s1.id)).press_created_at, 'S1 carries its press\'s created_at').toBe(p1Row.created_at);
      expect((await topicsOf(a, p1.root)).map((s) => s.id), 'the retried older press does not replace the newer list').toEqual([s2.id]);
      const del = await ok(a.c, 'clarify_draft_delete', { p_draft: p1.draft });
      expect(del.status).toBe('ok');
      expect((await topicsOf(a, p1.root)).map((s) => s.id), 'P1 card deleted: still only S2').toEqual([s2.id]);
      expect((await setRow(s1.id)).press_created_at, 'the copied value survives the card').toBe(p1Row.created_at);
    });

    it('22. "Show 5 more" on a superseded set answers gone and reserves nothing (round 14)', async () => {
      const g22 = await mk('G22');
      const conv22 = await dm(a, g22);
      const rm22 = await room(conv22, [a, g22]);
      const base = Date.now() - 20 * 60_000;
      const m0 = await lineAt(rm22.id, rm22.seat[g22.id]!, 'first line of twentytwo', base);
      const m1 = await lineAt(rm22.id, rm22.seat[a.id]!, 'second line of twentytwo', base + 2 * 60_000);
      const p1 = await pressRec(a, rm22.id);
      await completeRun(p1.draft, [m1], [{ label: 'First', row_ids: [m0] }, { label: 'Second', row_ids: [m1] }]);
      const s1 = (await topicsOf(a, p1.root))[0];
      const spendCount = async () => (await admin.from('mirror_ai_spend').select('id').eq('owner_id', a.id).eq('bucket', 'canvas')).data!.length;
      // control: S1 is the newest set, so "Show 5 more" is not gone (a run is begun, then failed so nothing stays running)
      const ctl = await moreRun(a, s1.id, [{ label: 'Extra one', row_ids: [m0, m1] }]);
      expect(ctl.begin.status, 'control: the newest set begins a run').toBe('run');
      await settle(a);
      // a newer press exists (running): S1 is superseded
      await lineAt(rm22.id, rm22.seat[g22.id]!, 'third line of twentytwo', base + 4 * 60_000);
      const m3 = await lineAt(rm22.id, rm22.seat[a.id]!, 'fourth line of twentytwo', base + 6 * 60_000);
      const p2 = await pressRec(a, rm22.id);
      expect(p2.root).toBe(p1.root);
      const spendBefore = await spendCount();
      const runsBefore = (await setRow(s1.id)).more_runs;
      const g1 = await ok(A, '_clarify_more_begin', { p_set: s1.id, p_owner: a.id });
      expect(g1.status, 'a newer press (running) supersedes S1').toBe('gone');
      expect(await spendCount(), 'nothing reserved').toBe(spendBefore);
      expect((await setRow(s1.id)).more_runs, 'more_runs unchanged').toBe(runsBefore);
      expect((await setRow(s1.id)).more_state, 'S1 not running').not.toBe('running');
      // P2 completes with topics: S2 is the newest set; S1 stays gone and S2 is not
      await completeRun(p2.draft, [m3], [{ label: 'Third', row_ids: [m3] }, { label: 'Fourth', row_ids: [m1, m3] }]);
      const s2 = (await storedSets(p1.root)).find((s) => s.press_draft_id === p2.draft)!;
      expect(s2).toBeTruthy();
      await settle(a);
      const spend2 = await spendCount();
      const g2 = await ok(A, '_clarify_more_begin', { p_set: s1.id, p_owner: a.id });
      expect(g2.status, 'a newer set supersedes S1').toBe('gone');
      expect(await spendCount()).toBe(spend2);
      // only a newer set exists, its press card deleted: still gone for S1
      expect((await ok(a.c, 'clarify_draft_delete', { p_draft: p2.draft })).status).toBe('ok');
      const g3 = await ok(A, '_clarify_more_begin', { p_set: s1.id, p_owner: a.id });
      expect(g3.status, 'the newer set outlives its card').toBe('gone');
      expect(await spendCount()).toBe(spend2);
      expect((await setRow(s1.id)).more_runs).toBe(runsBefore);
      // control: the newest set (S2, card deleted) is not gone
      const c2 = await moreRun(a, s2.id, [{ label: 'Extra', row_ids: [m1] }]);
      expect(c2.begin.status, 'control: the newest set begins a run').toBe('run');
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

  it('10. a charged "Show 5 more" failure counts toward the 3 presses; a released one does not', async () => {
    const p = await pressChat(a, conv);
    const rows = idsOf(p.run);
    await completeRun(p.draft, [rows[0]!], [{ label: 'Only', row_ids: [rows[0]!] }]);
    const set = (await topicsOf(a, p.root))[0].id as string;
    await admin.from('mirror_ai_spend').delete().eq('owner_id', a.id).eq('bucket', 'canvas');
    const released = await ok(A, '_clarify_more_begin', { p_set: set, p_owner: a.id });
    expect(released.status).toBe('run');
    expect(await ok(A, '_clarify_more_fail', { p_set: set, p_run: released.run_token, p_code: 'boom', p_usd: null })).toBe(true);
    expect((await topicsOf(a, p.root))[0].more_runs, 'a run the model never reached').toBe(0);
    // round 7: a refusal before generating (the provider's cap included) is settled at 0 and costs nothing, so it does not count either
    const refused = await ok(A, '_clarify_more_begin', { p_set: set, p_owner: a.id });
    expect(refused.status).toBe('run');
    expect(await ok(A, '_clarify_more_fail', { p_set: set, p_run: refused.run_token, p_code: 'cap', p_usd: 0 })).toBe(true);
    expect((await topicsOf(a, p.root))[0], 'a cost-free cap').toMatchObject({ more_runs: 0, more_state: 'capped' });
    const charged = await ok(A, '_clarify_more_begin', { p_set: set, p_owner: a.id });
    expect(charged.status).toBe('run');
    expect(await ok(A, '_clarify_more_fail', { p_set: set, p_run: charged.run_token, p_code: 'boom', p_usd: 0.01 })).toBe(true);
    expect((await topicsOf(a, p.root))[0].more_runs, 'a charged failure').toBe(1);
    await settle(a);
  });

  it('11. a picked topic whose set erasure removed is not begun as an ordinary draft: it fails source_gone', async () => {
    const e1 = await mk('G1');
    const e2 = await mk('G2');
    const cv = await dm(e1, e2);
    const m2 = await ok(e2.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} g2 says ship it friday`, p_client_id: randomUUID() });
    await ok(e1.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} g1 wants a review first`, p_client_id: randomUUID() });
    const p = await pressMsg(e1, m2.id);
    const ids = idsOf(p.run);
    await completeRun(p.draft, [p.run.source_message.id], [
      { label: 'Ship date', row_ids: [p.run.source_message.id], drafted: true },
      { label: 'Review first', row_ids: [ids[ids.length - 1]!] },
    ]);
    const s = (await topicsOf(e1, p.root))[0];
    const pick = await ok(e1.c, 'clarify_topic_pick', { p_topic: topicByLabel(s, 'Review first').id });
    expect(pick.status).toBe('started');
    expect((await draftRow(pick.draft_id)).topic_pick, 'a pick is marked on its draft').toBe(true);
    expect((await draftRow(p.draft)).topic_pick, 'control: the press is not').toBe(false);
    const er = await admin.rpc('erase_chat_data_for', { p_uid: e2.id });
    expect(er.error).toBeNull();
    expect((await admin.from('clarify_topic_sets').select('id').eq('id', s.id)).data, 'premise: the set is gone').toHaveLength(0);
    expect(await beginRun(pick.draft_id)).toEqual({ status: 'gone' });
    expect(await draftRow(pick.draft_id)).toMatchObject({ state: 'failed', error_code: 'source_gone' });
    await settle(e1);
  });

  it('12. a topic whose quoted row was deleted is picked with no quote; one whose quoted row survives keeps it', async () => {
    const f1 = await mk('H1');
    const f2 = await mk('H2');
    const cv = await dm(f1, f2);
    const send = (who: Who, body: string) => ok(who.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} ${body}`, p_client_id: randomUUID() });
    const m1 = await send(f2, 'alpha one is the plan');
    const m2 = await send(f1, 'beta two is the risk');
    const m3 = await send(f2, 'gamma three is the date');
    const m4 = await send(f1, 'delta four is the owner');
    const p = await pressChat(f1, cv);
    await completeRun(p.draft, [m4.id], [
      { label: 'Alpha', row_ids: [m1.id, m2.id], quote: 'alpha one is the plan' },
      { label: 'Gamma', row_ids: [m3.id, m4.id], quote: 'gamma three is the date' },
      { label: 'The pressed one', row_ids: [m4.id], drafted: true }, // the press draft links here, so Alpha and Gamma can be picked
    ]);
    const s = (await topicsOf(f1, p.root))[0];
    expect(topicByLabel(s, 'Alpha').quote, 'premise: the quote was stored').toBe('alpha one is the plan');
    const del = await admin.from('chat_messages').update({ body: null, deleted_at: new Date().toISOString() }).eq('id', m1.id);
    expect(del.error).toBeNull();
    const pickA = await ok(f1.c, 'clarify_topic_pick', { p_topic: topicByLabel(s, 'Alpha').id });
    expect(pickA.status).toBe('started');
    const runA = await beginRun(pickA.draft_id);
    expect(runA.status).toBe('run');
    expect(runA.picked_topic).toEqual({ label: 'Alpha', quote: null });
    await failRun(pickA.draft_id);
    const pickG = await ok(f1.c, 'clarify_topic_pick', { p_topic: topicByLabel(s, 'Gamma').id });
    expect(pickG.status).toBe('started');
    const runG = await beginRun(pickG.draft_id);
    expect(runG.picked_topic).toEqual({ label: 'Gamma', quote: 'gamma three is the date' });
    await failRun(pickG.draft_id);
    await settle(f1);
  });

  it('13. an abandoned "Show 5 more" is settled at the owner\'s next press and counts toward the 3', async () => {
    const o = await mk('O13');
    const q = await mk('Q13');
    const cv = await dm(o, q);
    for (const [who, body] of [[q, 'one'], [o, 'two'], [q, 'three']] as const) {
      await ok(who.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} ${body} abandoned`, p_client_id: randomUUID() });
    }
    const p1 = await pressChat(o, cv);
    const r1 = idsOf(p1.run);
    await completeRun(p1.draft, [r1[0]!], [{ label: 'Old', row_ids: [r1[0]!] }]);
    const old = (await topicsOf(o, p1.root))[0].id as string;
    const p2 = await pressChat(o, cv);
    const r2 = idsOf(p2.run);
    await completeRun(p2.draft, [r2[0]!], [{ label: 'Fresh', row_ids: [r2[0]!] }]);
    const fresh = (await topicsOf(o, p2.root))[0].id as string;
    await admin.from('mirror_ai_spend').delete().eq('owner_id', o.id).eq('bucket', 'canvas');
    const abandoned = await ok(A, '_clarify_more_begin', { p_set: old, p_owner: o.id });
    expect(abandoned.status).toBe('run');
    const stale = new Date(Date.now() - 6 * 60_000).toISOString();
    expect((await admin.from('clarify_topic_sets').update({ more_started_at: stale }).eq('id', old)).error).toBeNull();
    const running = await ok(A, '_clarify_more_begin', { p_set: fresh, p_owner: o.id });
    expect(running.status, 'control premise: a second set can run').toBe('run');
    // the owner's next press (no settle(): it would clear the spend rows under test)
    const s = await ok(o.c, 'clarify_start_chat', { p_conversation: cv, p_draft: true });
    expect(s.status).toBe('started');
    expect((await beginRun(s.draft_id)).status).toBe('run');
    expect(await setRow(old)).toMatchObject({ more_state: 'failed', more_error: 'abandoned', more_runs: 1 });
    const sp = await spendRow(abandoned.run_token);
    expect(sp.state).toBe('settled');
    expect(Number(sp.actual_usd)).toBeCloseTo(Number(sp.reserved_usd), 6);
    // control: a running set that was not backdated is left alone
    expect(await setRow(fresh)).toMatchObject({ more_state: 'running', more_runs: 0 });
    expect((await spendRow(running.run_token)).state).toBe('reserved');
    await failRun(s.draft_id);
    expect(await ok(A, '_clarify_more_fail', { p_set: fresh, p_run: running.run_token, p_code: 'test_cleanup', p_usd: null })).toBe(true);
    await settle(o);
  });

  it('14. a message press records partial_messages when the trim dropped rows, null when it read everything', async () => {
    const x = await mk('X14');
    const y = await mk('Y14');
    const cv = await dm(x, y);
    const last: string[] = [];
    for (let i = 0; i < 4; i++) {
      const m = await ok((i % 2 ? x : y).c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} trim line ${i}`, p_client_id: randomUUID() });
      last.push(m.id);
    }
    const trimmed = await pressMsg(x, last[3]!);
    const sent = idsOf(trimmed.run);
    expect(sent.length).toBeGreaterThanOrEqual(4);
    const kept = sent.slice(0, sent.length - 1);
    await completeRun(trimmed.draft, [kept[0]!], [{ label: 'Kept', row_ids: [kept[0]!] }], kept);
    const s1 = (await topicsOf(x, trimmed.root))[0];
    expect(s1.scope).toBe('message');
    expect(s1.partial_messages).toBe(kept.length);
    expect(s1.partial_minutes).toBeNull();
    // control: a fresh DM, everything sent is kept
    const x2 = await mk('X14b');
    const y2 = await mk('Y14b');
    const cv2 = await dm(x2, y2);
    const m1 = await ok(y2.c, 'send_chat_message', { p_conversation: cv2, p_body: `${TAG} whole one`, p_client_id: randomUUID() });
    await ok(x2.c, 'send_chat_message', { p_conversation: cv2, p_body: `${TAG} whole two`, p_client_id: randomUUID() });
    const whole = await pressMsg(x2, m1.id);
    const all = idsOf(whole.run);
    await completeRun(whole.draft, [all[0]!], [{ label: 'Whole', row_ids: [all[0]!] }], all);
    const s2 = (await topicsOf(x2, whole.root))[0];
    expect(s2.partial_messages).toBeNull();
    expect(s2.partial_minutes).toBeNull();
    await settle(x);
    await settle(x2);
  });

  it('15. a topic pick is never a press, even when its thread has no other draft left', async () => {
    const o = await mk('O15');
    const q = await mk('Q15');
    const cv = await dm(o, q);
    const m = await ok(q.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} pick one is the plan`, p_client_id: randomUUID() });
    await ok(o.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} pick two is the risk`, p_client_id: randomUUID() });
    const p = await pressMsg(o, m.id);
    const ids = idsOf(p.run);
    await completeRun(p.draft, [ids[0]!], [
      { label: 'Plan', row_ids: [ids[0]!], drafted: false },
      { label: 'Risk', row_ids: [ids[ids.length - 1]!], drafted: false },
    ]);
    const s = (await topicsOf(o, p.root))[0];
    expect(s.topics.length).toBeGreaterThanOrEqual(2);
    expect((await admin.from('clarify_drafts').delete().eq('id', p.draft)).error).toBeNull();
    const after = await setRow(s.id);
    expect(after.id, 'the set survives its press draft').toBe(s.id);
    expect(after.press_draft_id).toBeNull();
    const pick = await ok(o.c, 'clarify_topic_pick', { p_topic: topicByLabel(s, 'Risk').id });
    expect(pick.status).toBe('started');
    const row = await draftRow(pick.draft_id);
    expect(row.topic_pick).toBe(true);
    expect(row.is_press, 'with no other draft in the thread, only NOT NEW.topic_pick keeps this false').toBe(false);
    const run = await beginRun(pick.draft_id);
    expect(run.status).toBe('run');
    expect(run.scope).toBe('topic');
    expect(run).not.toHaveProperty('want_topics');
    await failRun(pick.draft_id);
    await settle(o);
  });

  it('23. a label the parser sends is stored unchanged: the server rule leaves it as it is under this database\'s locale (Codex r17 #4, r18 #2)', async () => {
    const o = await mk('O16');
    const q = await mk('Q16');
    const cv = await dm(o, q);
    const first = await ok(q.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} label parity 0`, p_client_id: randomUUID() });
    for (let i = 1; i < 7; i += 1) await ok(o.c, 'send_chat_message', { p_conversation: cv, p_body: `${TAG} label parity ${i}`, p_client_id: randomUUID() });
    const p = await pressMsg(o, first.id);
    const ids = idsOf(p.run);
    expect(ids.length, 'one row per raw label').toBeGreaterThanOrEqual(7);
    const raw = [
      'Price\u0007terms',
      '\u0085'.repeat(200) + 'Pricing',
      'Tab\u180eand\u00a0nbsp\u2003em\ufeffzw',
      'x'.repeat(79) + '\u0085Y',
      ' \u3000Lead and trail\u2029 ',
      'Emoji \u{1F600} ' + '\u00e9'.repeat(80),
      'a\u001f\u001cb\u202fc\u1680d',
    ];
    const sent = parseTopics(raw.map((label, i) => ({ label, row_ids: [ids[i]!], drafted: false })));
    expect(sent, 'every raw label has text, so the parser keeps all of them').toHaveLength(raw.length);
    // a run stores at most 5 topics: the press takes the first 5, one "Show 5 more" run the rest
    const done = await completeRun(p.draft, [ids[0]!], sent.slice(0, 5));
    expect(done.status).toBe('done');
    const setId16 = (await topicsOf(o, p.root))[0].id as string;
    const more = await moreRun(o, setId16, sent.slice(5));
    expect(more.done).toMatchObject({ status: 'done', added: 2 });
    const stored = (await topicsOf(o, p.root))[0].topics.map((t: Row) => t.label);
    expect(stored, 'stored exactly as sent').toEqual(sent.map((t) => t.label));
    await settle(o);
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

  describe('long text and short text', () => {
    let org: string | undefined;
    afterAll(async () => {
      if (org) {
        const { error } = await admin.from('organization').delete().eq('id', org);
        if (error) throw new Error(`cleanup organization: ${error.message}`);
      }
    });

    it('16. a long pasted text in a group chat: three topics on one row, quote anchors kept, a pick carries label and quote', async () => {
      const o = await admin.from('organization').insert({ slug: `p1733g-${RUN}`, name: `${TAG} org` }).select('id').single();
      if (o.error) throw new Error(`fixture org: ${o.error.message}`);
      org = o.data.id as string;
      const old = new Date(Date.now() - 3_600_000).toISOString();
      for (const who of [a, b]) {
        const m = await admin.from('membership').insert({ org_id: org, user_id: who.id, accepted_at: old });
        if (m.error) throw new Error(`fixture membership: ${m.error.message}`);
      }
      const g = await admin.from('chat_conversations').insert({ kind: 'group', org_id: org }).select('id').single();
      if (g.error) throw new Error(`fixture group chat: ${g.error.message}`);
      const gconv = g.data.id as string;
      const Q1 = 'The launch date slips unless we cut scope now.';
      const Q2 = 'Support has no capacity for a second queue.';
      const Q3 = 'Finance wants the refund policy settled first.';
      const long = await ok(a.c, 'send_chat_message', { p_conversation: gconv, p_body: `${TAG} ${Q1} ${Q2} ${Q3}`, p_client_id: randomUUID() });
      const p = await pressMsg(a, long.id);
      const rLong = rowBy(p.run, 'launch date slips');
      const done = await completeRun(p.draft, [rLong], [
        { label: 'Launch scope', row_ids: [rLong], quote: Q1, drafted: true },
        { label: 'Support capacity', row_ids: [rLong], quote: Q2 },
        { label: 'Refund policy', row_ids: [rLong], quote: Q3 },
      ]);
      expect(done.status).toBe('done');
      const sets = await topicsOf(a, p.root);
      expect(sets).toHaveLength(1);
      const s = sets[0];
      expect(s.press_draft_id).toBe(p.draft);
      await expectPointOf(p.draft);
      // the group peer is a member of the chat but not the owner: reads nothing, picks nothing
      expect(await topicsOf(b, p.root)).toEqual([]);
      const bPick = await rpc(b.c, 'clarify_topic_pick', { p_topic: topicByLabel(s, 'Refund policy').id });
      expect(bPick.error, 'a non-owner pick is refused').not.toBeNull();
      expect(bPick.error.code).toBe('42501');
      expect(s.topics).toHaveLength(3);
      expect(topicByLabel(s, 'Launch scope').quote).toBe(Q1);
      expect(topicByLabel(s, 'Support capacity').quote).toBe(Q2);
      expect(topicByLabel(s, 'Refund policy').quote).toBe(Q3);
      expect(s.topics.filter((t: Row) => t.draft_id !== s.press_draft_id), 'the topics other than the drafted one').toHaveLength(2);
      expect(topicByLabel(s, 'Launch scope').draft_id).toBe(p.draft);
      const pick = await ok(a.c, 'clarify_topic_pick', { p_topic: topicByLabel(s, 'Refund policy').id });
      expect(pick.status).toBe('started');
      const run = await beginRun(pick.draft_id);
      expect(run.status).toBe('run');
      expect(run.picked_topic).toEqual({ label: 'Refund policy', quote: Q3 });
      expect(run.focus_ids).toEqual([rLong]);
      await failRun(pick.draft_id);
      await settle(a);
      // control: a quote that is not in the row verbatim is stored as null
      const p2 = await pressMsg(a, long.id);
      await completeRun(p2.draft, [rowBy(p2.run, 'launch date slips')], [
        { label: 'Launch scope', row_ids: [rLong], quote: Q1, drafted: true }, // a real quote, so the nulled one below is not a same-rows-same-quote duplicate
        { label: 'Invented quote', row_ids: [rLong], quote: 'Finance wants the refund policy settled LAST.' },
      ]);
      const s2 = (await topicsOf(a, p2.root)).find((x: Row) => x.press_draft_id === p2.draft) as Row;
      expect(s2, 'control: the second press has its own set').toBeTruthy();
      expect(topicByLabel(s2, 'Invented quote').quote).toBeNull();
      await settle(a);
    });

    it('17. a short single message drafts a point; no topics or only the drafted one leaves nothing to list', async () => {
      // no topics at all: the draft completes, no set is stored
      const p = await pressMsg(a, msgs[3]!.id);
      const done = await completeRun(p.draft, [rowBy(p.run, 'who decides')], null);
      expect(done.status, 'it still drafts a point').toBe('done');
      expect((await draftRow(p.draft)).state).toBe('done');
      await expectPointOf(p.draft);
      expect(await topicsOf(a, p.root), 'no topics: no set').toEqual([]);
      await settle(a);
      // only the drafted topic: the set is stored, with zero non-drafted topics (the UI hides the control at N = 0)
      const q = await pressMsg(a, msgs[3]!.id);
      const done2 = await completeRun(q.draft, [rowBy(q.run, 'who decides')], [{ label: 'Who decides', row_ids: [rowBy(q.run, 'who decides')], drafted: true }]);
      expect(done2.status).toBe('done');
      expect((await draftRow(q.draft)).state).toBe('done');
      await expectPointOf(q.draft);
      const sets = (await topicsOf(a, q.root)).filter((x: Row) => x.press_draft_id === q.draft);
      expect(sets, 'the press has its one set').toHaveLength(1);
      expect(sets[0].topics, 'the set holds only the drafted topic').toHaveLength(1);
      expect(sets[0].topics.filter((t: Row) => t.draft_id !== sets[0].press_draft_id), 'zero non-drafted topics').toHaveLength(0);
      await settle(a);
      // a one-message conversation: the press reads exactly that message; an empty topics array stores no set
      const e = await mk('E');
      const f = await mk('F');
      const cEF = await dm(e, f);
      const only = await ok(e.c, 'send_chat_message', { p_conversation: cEF, p_body: `${TAG} The only message in this chat.`, p_client_id: randomUUID() });
      const r = await pressMsg(e, only.id);
      expect(idsOf(r.run)).toEqual([only.id]);
      const done3 = await completeRun(r.draft, [only.id], []);
      expect(done3.status).toBe('done');
      await expectPointOf(r.draft);
      expect(await topicsOf(e, r.root), 'an empty topics array: no set').toEqual([]);
      await settle(e);
    });
  });
});

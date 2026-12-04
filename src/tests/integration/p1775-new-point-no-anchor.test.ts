/**
 * P1775 New point in a chat or call where nobody has typed (migration 20261204100000_p1775_new_point_without_anchor.sql), on the test database.
 *   npm run test:integration -- src/tests/integration/p1775-new-point-no-anchor.test.ts
 * Fixtures follow p1631-clarify-scope.test.ts: users from createTestUser, chats written with the admin client, drafts begun and completed through the
 * service-role worker functions with hand-written results. The model is never called.
 */
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';

type Row = Record<string, any>;
const URL_ = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const TAG = `P1775 ${RUN}`;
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
  const name = `P1775 ${label} ${RUN}`;
  const u = await createTestUser({ name });
  users.push(u);
  return { u, c: await signIn(u), id: u.user.id as string, name };
}
type Who = Awaited<ReturnType<typeof mk>>;

async function dm(x: Who, y: Who): Promise<string> {
  const [lo, hi] = [x.id, y.id].sort();
  const made = await admin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: x.id }).select('id').single();
  if (made.error) throw new Error(`fixture dm: ${made.error.message}`);
  return made.data.id as string;
}
const eventIds: string[] = [];
async function eventChat(host: Who, guest: Who): Promise<string> {
  const e = await admin.from('events').insert({
    slug: `p1775-${RUN}-${eventIds.length}`, title: `${TAG} event`, description: 'x', datetime: new Date(Date.now() + 86_400_000).toISOString(), location: 'x', host_id: host.id,
  }).select('id').single();
  if (e.error) throw new Error(`fixture event: ${e.error.message}`);
  eventIds.push(e.data.id as string);
  const r = await admin.from('event_rsvps').insert({ event_id: e.data.id, profile_id: guest.id });
  if (r.error) throw new Error(`fixture rsvp: ${r.error.message}`);
  const have = await admin.from('chat_conversations').select('id').eq('kind', 'event').eq('event_id', e.data.id).maybeSingle();
  if (have.data?.id) return have.data.id as string;
  const ins = await admin.from('chat_conversations').insert({ kind: 'event', event_id: e.data.id }).select('id').single();
  if (ins.error) throw new Error(`fixture event chat: ${ins.error.message}`);
  return ins.data.id as string;
}
const orgIds: string[] = [];
async function groupChat(members: Who[]): Promise<{ conv: string; org: string }> {
  const o = await admin.from('organization').insert({ slug: `p1775-${RUN}-${orgIds.length}`, name: `${TAG} org` }).select('id').single();
  if (o.error) throw new Error(`fixture org: ${o.error.message}`);
  const org = o.data.id as string;
  orgIds.push(org);
  const old = new Date(Date.now() - 3_600_000).toISOString();
  for (const who of members) {
    const m = await admin.from('membership').insert({ org_id: org, user_id: who.id, accepted_at: old });
    if (m.error) throw new Error(`fixture membership: ${m.error.message}`);
  }
  const have = await admin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org).maybeSingle();
  if (have.data?.id) return { conv: have.data.id as string, org };
  const g = await admin.from('chat_conversations').insert({ kind: 'group', org_id: org }).select('id').single();
  if (g.error) throw new Error(`fixture group chat: ${g.error.message}`);
  return { conv: g.data.id as string, org };
}
const typed = async (conv: string, author: Who, body: string, extra: Row = {}) => {
  const r = await admin.from('chat_messages').insert({ conversation_id: conv, author_id: author.id, body, kind: 'message', ...extra }).select('id').single();
  if (r.error) throw new Error(`fixture typed message: ${r.error.message}`);
  return r.data.id as string;
};
const draftRow = async (id: string) => (await admin.from('clarify_drafts').select('*').eq('id', id).single()).data as Row;
const msgRow = async (id: string) => (await admin.from('chat_messages').select('*').eq('id', id).maybeSingle()).data as Row | null;
const chatRows = async (conv: string) => ((await admin.from('chat_messages').select('id').eq('conversation_id', conv)).data ?? []) as Row[];
const goodResult = (stmt: string, ids: string[]) => ({ decision: 'draft', statement: stmt, cited: { a: ids, b: [] } });

async function settle(who: Who) {
  await admin.from('clarify_drafts').update({ state: 'failed', error_code: 'test_cleanup' }).eq('owner_id', who.id).in('state', ['queued', 'running']);
  await admin.from('mirror_ai_spend').delete().eq('owner_id', who.id).eq('bucket', 'canvas');
}
/** the press: an anchor-less thread in the owner's Mirror */
async function press(who: Who, conv: string) {
  await settle(who);
  const s = await ok(who.c, 'clarify_start_chat', { p_conversation: conv, p_draft: false });
  expect(s.status).toBe('started');
  expect(s.draft_id).toBeNull();
  return s as { thread_root_id: string; mirror_conversation_id: string };
}
/** the worker's begin (returns the run it would send) */
async function beginRun(who: Who, draft: string): Promise<Row> {
  await admin.from('mirror_ai_spend').delete().eq('owner_id', who.id).eq('bucket', 'canvas');
  return ok(A, '_clarify_begin', { p_draft: draft });
}
/** reply → begin → complete with a point and an 'agree' position */
async function replyToCard(who: Who, root: string, text: string, label: string) {
  const r = await ok(who.c, 'clarify_message', { p_thread_root: root, p_text: text });
  expect(r.status).toBe('started');
  const run = await beginRun(who, r.draft_id);
  expect(run.status).toBe('run');
  const done = await ok(A, '_clarify_complete', { p_draft: r.draft_id, p_result: goodResult(`${TAG} ${label}`, [r.message_id]), p_usd: 0.01, p_run: (await draftRow(r.draft_id)).spend_id });
  expect(done.status).toBe('done');
  const up = await who.c.from('point_positions').upsert({ point_id: done.point_id, user_id: who.id, position: 'agree' }, { onConflict: 'point_id,user_id' });
  if (up.error) throw new Error(`position: ${up.error.message}`);
  return { draft: r.draft_id as string, point: done.point_id as string, reply: r.message_id as string, run };
}

let a: Who; let b: Who; let c3: Who; let d4: Who; let e5: Who; let f6: Who; let g7: Who;
beforeAll(async () => {
  a = await mk('A'); b = await mk('B'); c3 = await mk('C'); d4 = await mk('D'); e5 = await mk('E'); f6 = await mk('F'); g7 = await mk('G');
});
afterAll(async () => {
  const ids = users.map((u) => u.user.id);
  await admin.from('points').delete().like('statement', `${TAG}%`);
  await admin.from('mirror_ai_spend').delete().in('owner_id', ids);
  if (eventIds.length) await admin.from('events').delete().in('id', eventIds);
  if (orgIds.length) await admin.from('organization').delete().in('id', orgIds);
  await deleteTestUsers(ids);
});

describe('P1775 New point with nothing typed, per chat kind', () => {
  it.each(['dm', 'group', 'event'] as const)('%s: press → Mirror thread, reply → draft from the owner only, Publish posts to the main chat', async (kind) => {
    const conv = kind === 'dm' ? await dm(a, b) : kind === 'group' ? (await groupChat([a, b])).conv : await eventChat(a, b);
    // a call where people only spoke: transcribed lines from both, at the top level
    await typed(conv, b, `${TAG} spoken by B`, { is_transcription: true });
    await typed(conv, a, `${TAG} spoken by A`, { is_transcription: true });
    const before = (await chatRows(conv)).length;
    const s = await press(a, conv);
    const root = await msgRow(s.thread_root_id);
    expect(root!.conversation_id, 'the root is in the Mirror').toBe(s.mirror_conversation_id);
    expect(root!.forwarded_from_message_id).toBeNull();
    expect(root!.forward_snapshot.new_point).toBe(true);
    expect(root!.forward_snapshot.conversation_kind).toBe(kind);
    expect(root!.forward_snapshot).not.toHaveProperty('body');
    const t = (await admin.from('clarify_threads').select('*').eq('root_id', s.thread_root_id).single()).data as Row;
    expect(t.source_conversation_id).toBe(conv);
    expect((await chatRows(conv)).length, 'nothing reaches the source chat at the press').toBe(before);
    // second member cannot read the thread root
    expect((await b.c.from('chat_messages').select('id').eq('id', s.thread_root_id)).data ?? []).toHaveLength(0);

    // someone types in the source chat between the press and the reply
    await typed(conv, b, `${TAG} typed by B after the press`);
    const card = await replyToCard(a, s.thread_root_id, `${TAG} my claim ${kind}`, `point ${kind}`);
    expect(card.run.source_message.text).toContain(`my claim ${kind}`);
    expect(card.run.thread).toEqual([]);
    expect(card.run.surrounding_chat, 'no line of the source chat, spoken or typed').toEqual([]);
    const d = await draftRow(card.draft);
    expect(d.source_conversation_id).toBe(conv);
    expect(d.sent_ids).toEqual([card.reply]);
    expect(d.public_warning_needed).toBe(false);
    expect((await chatRows(conv)).length, 'still nothing before Publish').toBe(before + 1);

    const pub = await ok(a.c, 'clarify_publish', { p_draft: card.draft, p_client_id: randomUUID() });
    expect(pub.status).toBe('published');
    expect(pub.conversation_id).toBe(conv);
    expect(pub.thread_root_id).toBeNull();
    const posted = await msgRow(pub.message_id);
    expect(posted!.conversation_id).toBe(conv);
    expect(posted!.attachment_id).toBe(card.point);
  });

  it('Public publish works from an anchor-less DM thread', async () => {
    const conv = await dm(a, c3);
    const s = await press(a, conv);
    const card = await replyToCard(a, s.thread_root_id, `${TAG} public claim`, 'public point');
    const vis = await ok(a.c, 'clarify_set_visibility', { p_draft: card.draft, p_visibility: 'public' });
    expect(vis.status ?? 'ok').not.toBe('refused');
    const pub = await ok(a.c, 'clarify_publish', { p_draft: card.draft, p_client_id: randomUUID(), p_visibility: 'public' });
    expect(pub.status).toBe('published');
    expect(pub.conversation_id).toBe(conv);
    const p = (await admin.from('points').select('visibility').eq('id', (await draftRow(card.draft)).point_id).single()).data as Row;
    expect(p.visibility).toBe('public');
  });

  it('a DM title carries the other person’s erase ref', async () => {
    const conv = await dm(a, d4);
    const s = await press(a, conv);
    const root = await msgRow(s.thread_root_id);
    expect(root!.forward_snapshot.conversation_title).toBe(d4.name);
    expect(root!.forward_snapshot.conversation_title_ref).toBeTruthy();
  });
});

describe('P1775 access, retry and controls', () => {
  it('a person removed from the group after the press is refused at the reply and at Publish, and nothing is posted', async () => {
    const g = await groupChat([a, b]);
    const s = await press(a, g.conv);
    const card = await replyToCard(a, s.thread_root_id, `${TAG} before removal`, 'removed card');
    const del = await admin.from('membership').delete().eq('org_id', g.org).eq('user_id', a.id);
    expect(del.error).toBeNull();
    const before = (await chatRows(g.conv)).length;
    const r = await rpc(a.c, 'clarify_message', { p_thread_root: s.thread_root_id, p_text: `${TAG} after removal` });
    expect(r.error?.code).toBe('42501');
    const r2 = await rpc(a.c, 'clarify_another', { p_thread_root: s.thread_root_id });
    expect(r2.error?.code).toBe('42501');
    const pub = await ok(a.c, 'clarify_publish', { p_draft: card.draft, p_client_id: randomUUID() });
    expect(pub.status).toBe('refused');
    expect((await chatRows(g.conv)).length).toBe(before);
  });

  it('a run started after removal fails no_access', async () => {
    const g = await groupChat([a, b]);
    const s = await press(a, g.conv);
    const r = await ok(a.c, 'clarify_message', { p_thread_root: s.thread_root_id, p_text: `${TAG} queued then removed` });
    await admin.from('membership').delete().eq('org_id', g.org).eq('user_id', a.id);
    const run = await beginRun(a, r.draft_id);
    expect(run.status).toBe('gone');
    expect((await draftRow(r.draft_id)).error_code).toBe('no_access');
  });

  it('deleting the only draft and asking again works; Retry after a failed run works', async () => {
    const conv = await dm(a, e5);
    const s = await press(a, conv);
    const card = await replyToCard(a, s.thread_root_id, `${TAG} first try`, 'to delete');
    const del = await ok(a.c, 'clarify_draft_delete', { p_draft: card.draft });
    expect(del.status ?? 'deleted').not.toBe('refused');
    expect((await admin.from('clarify_drafts').select('id').eq('thread_root_id', s.thread_root_id)).data).toHaveLength(0);
    await settle(a);
    const again = await ok(a.c, 'clarify_message', { p_thread_root: s.thread_root_id, p_text: `${TAG} second try` });
    expect(again.status).toBe('started');
    expect((await draftRow(again.draft_id)).source_conversation_id).toBe(conv);
    const run = await beginRun(a, again.draft_id);
    expect(run.status).toBe('run');
    expect(run.surrounding_chat).toEqual([]);
    await ok(A, '_clarify_fail', { p_draft: again.draft_id, p_code: 'model_error', p_usd: 0, p_run: (await draftRow(again.draft_id)).spend_id });
    const retry = await ok(a.c, 'clarify_retry', { p_draft: again.draft_id });
    expect(retry.status).toBe('started');
    const run2 = await beginRun(a, again.draft_id);
    expect(run2.status).toBe('run');
    expect(run2.source_message.text).toContain('second try');
    await settle(a);
    // Another with every draft deleted reads the owner's newest reply, from the recorded chat
    await ok(a.c, 'clarify_draft_delete', { p_draft: again.draft_id });
    const another = await ok(a.c, 'clarify_another', { p_thread_root: s.thread_root_id });
    expect(another.status).toBe('started');
    expect((await draftRow(another.draft_id)).source_conversation_id).toBe(conv);
    await settle(a);
  });

  it('review F1: deleting the thread root never turns a queued run into a read of the source chat, and later replies are refused', async () => {
    const owner = await mk('rootdel');
    const other = await mk('rootdel other');
    const conv = await dm(owner, other);
    const s = await press(owner, conv);
    const r = await ok(owner.c, 'clarify_message', { p_thread_root: s.thread_root_id, p_text: `${TAG} root delete claim` });
    await typed(conv, other, `${TAG} typed by other after`);
    expect((await rpc(owner.c, 'delete_chat_message', { p_message: s.thread_root_id })).error).toBeNull();
    expect((await msgRow(s.thread_root_id))!.deleted_at).not.toBeNull();
    const run = await beginRun(owner, r.draft_id);
    expect(run.status).toBe('run');
    expect(run.surrounding_chat, 'no line of the source chat').toEqual([]);
    expect(run.source_message.id).toBe(r.message_id);
    await settle(owner);
    for (const [fn, args] of [['clarify_message', { p_text: `${TAG} after delete` }], ['clarify_another', {}]] as const) {
      const x = await rpc(owner.c, fn, { p_thread_root: s.thread_root_id, ...args });
      expect(x.error?.code, `${fn} after the root is deleted`).toBe('42501');
    }
  });

  it('review Codex #4: an anchored New point whose anchor and root are deleted never re-anchors on another line', async () => {
    for (const delRoot of [false, true]) {
      const owner = await mk(`reanchor ${delRoot}`);
      const other = await mk(`reanchor other ${delRoot}`);
      const conv = await dm(owner, other);
      const anchor = await typed(conv, other, `${TAG} typed anchor to delete`);
      const s = await press(owner, conv);
      expect((await msgRow(s.thread_root_id))!.forwarded_from_message_id).toBe(anchor);
      await typed(conv, other, `${TAG} spoken after the press`, { is_transcription: true });
      const r = await ok(owner.c, 'clarify_message', { p_thread_root: s.thread_root_id, p_text: `${TAG} reply` });
      expect((await rpc(other.c, 'delete_chat_message', { p_message: anchor })).error).toBeNull();
      expect((await msgRow(anchor))!.deleted_at, 'the anchor is really deleted').not.toBeNull();
      if (delRoot) expect((await rpc(owner.c, 'delete_chat_message', { p_message: s.thread_root_id })).error).toBeNull();
      expect((await beginRun(owner, r.draft_id)).status, 'only a transcribed line is left: no anchor').toBe('gone');
      expect((await draftRow(r.draft_id)).error_code).toBe('source_gone');
      expect((await draftRow(r.draft_id)).source_message_id).toBe(anchor);
      await settle(owner);
    }
  });

  it('CONTROL for the re-anchor probe: a whole-chat Clarify (not New point) in a DM still re-anchors on a spoken line', async () => {
    const owner = await mk('reanchor control');
    const other = await mk('reanchor control other');
    const conv = await dm(owner, other);
    const anchor = await typed(conv, other, `${TAG} typed anchor to delete`);
    await settle(owner);
    const s = await ok(owner.c, 'clarify_start_chat', { p_conversation: conv, p_draft: true });
    expect(s.status).toBe('started');
    const spoken = await typed(conv, other, `${TAG} spoken after the press`, { is_transcription: true, created_at: new Date(Date.now() - 1000).toISOString() });
    expect((await rpc(other.c, 'delete_chat_message', { p_message: anchor })).error).toBeNull();
    expect((await beginRun(owner, s.draft_id)).status).toBe('run');
    expect((await draftRow(s.draft_id)).source_message_id).toBe(spoken);
    await settle(owner);
  });

  it('review GLM #1: a deleted source chat leaves the thread readable and Publish answers needs_target', async () => {
    const owner = await mk('chatdel');
    const other = await mk('chatdel other');
    const conv = await dm(owner, other);
    const s = await press(owner, conv);
    const card = await replyToCard(owner, s.thread_root_id, `${TAG} chat delete claim`, 'chat delete');
    const del = await admin.from('chat_conversations').delete().eq('id', conv);
    expect(del.error).toBeNull();
    const t = await ok(owner.c, 'get_clarify_thread', { p_thread_root: s.thread_root_id });
    expect(t.drafts.map((d: Row) => d.id)).toContain(card.draft);
    const pub = await ok(owner.c, 'clarify_publish', { p_draft: card.draft, p_client_id: randomUUID() });
    expect(pub).toMatchObject({ status: 'refused', code: 'needs_target' });
  });

  it('Clarify on a whole empty chat (p_draft true) still answers empty', async () => {
    const conv = await dm(a, f6);
    await settle(a);
    expect((await ok(a.c, 'clarify_start_chat', { p_conversation: conv, p_draft: true })).status).toBe('empty');
  });

  it('a chat with a typed message keeps the anchored path (control)', async () => {
    const conv = await dm(a, g7);
    const m = await typed(conv, g7, `${TAG} typed anchor`);
    const s = await press(a, conv);
    const root = await msgRow(s.thread_root_id);
    expect(root!.forwarded_from_message_id).toBe(m);
    expect((await admin.from('clarify_threads').select('source_conversation_id').eq('root_id', s.thread_root_id).single()).data!.source_conversation_id).toBeNull();
  });

  it('a non-member cannot press New point', async () => {
    const conv = await dm(b, c3);
    await settle(a);
    const r = await rpc(a.c, 'clarify_start_chat', { p_conversation: conv, p_draft: false });
    expect(r.error?.code).toBe('42501');
  });
});

describe('P1775 erase', () => {
  it('erasing the other person in a DM removes their name; erasing the owner removes the thread and drafts', async () => {
    const owner = await mk('owner');
    const other = await mk('other');
    const conv = await dm(owner, other);
    const s = await press(owner, conv);
    const card = await replyToCard(owner, s.thread_root_id, `${TAG} erase claim`, 'erase card');
    const e1 = await other.c.rpc('erase_my_account');
    expect(e1.error).toBeNull();
    const root = await msgRow(s.thread_root_id);
    expect(root!.forward_snapshot.conversation_title).not.toBe(other.name);
    expect(root!.forward_snapshot).not.toHaveProperty('conversation_title_ref');
    const e2 = await owner.c.rpc('erase_my_account');
    expect(e2.error).toBeNull();
    expect((await admin.from('clarify_threads').select('root_id').eq('root_id', s.thread_root_id)).data).toHaveLength(0);
    expect((await admin.from('clarify_drafts').select('id').eq('id', card.draft)).data).toHaveLength(0);
  });
});

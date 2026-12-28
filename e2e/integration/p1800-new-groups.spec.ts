/**
 * @file p1800-new-groups.spec.ts
 * @description P1800: the server side of "New group": circle_create_group, circle_add_people, circle_rename,
 * circle_remove, the system lines (circle_event_text, get_my_chats), the host-by-earliest-join rule, the 20-people
 * limit of one request (P1892: groups have no size limit), and the daily-limit and block rules every way in shares.
 * Against the real TEST database.
 * Each refusal sits next to a passing control. No browser page.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1800-new-groups.spec.ts
 */
import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestAgentAccount, deleteTestAgentAccount } from '../helpers/test-agent-account';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { signIn, ok, refused, purgeChatFor, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

interface Person { u: TestUser; id: string; first: string }
interface Created { conversation_id: string | null; refused: Array<{ id: string; reason: string }> }

const people: Person[] = [];
const made: string[] = [];
const restricted: string[] = [];

let H: Person; let A: Person;
let sH: SignedIn; let sA: SignedIn;

async function mk(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  const p = { u, id: u.user.id, first };
  people.push(p);
  return p;
}

/** A direct chat between two people: what makes can_message_profile true for the pair. */
async function dm(a: Person, b: Person): Promise<void> {
  const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
  const { data, error } = await supabaseAdmin.from('chat_conversations')
    .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: a.id }).select('id').single();
  if (error?.code === '23505') return; // the pair already has its direct chat (an earlier test made it)
  if (error || !data) throw new Error(`insert dm: ${error?.message}`);
  made.push((data as { id: string }).id);
}

async function block(blocker: string, blocked: string): Promise<void> {
  const { error } = await supabaseAdmin.from('chat_blocks').insert({ blocker_id: blocker, blocked_id: blocked });
  if (error) throw new Error(`seed block: ${error.message}`);
}

const ref = (p: Person, handle = false) => (handle ? { id: p.id, handle: p.u.slug } : { id: p.id });

async function createGroup(who: SignedIn, title: string | null, ps: Array<{ id: string; handle?: string }>): Promise<Created> {
  const r = await ok<Created>(who.client.rpc('circle_create_group', { p_title: title, p_people: ps }), 'circle_create_group');
  if (r.conversation_id) made.push(r.conversation_id);
  return r;
}

const addPeople = (who: SignedIn, conv: string, ps: Array<{ id: string; handle?: string }>) =>
  who.client.rpc('circle_add_people', { p_conversation: conv, p_people: ps });

async function activeMembers(conv: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from('chat_circle_members').select('profile_id')
    .eq('conversation_id', conv).is('left_at', null);
  return ((data ?? []) as Array<{ profile_id: string }>).map((r) => r.profile_id).sort();
}

async function circlesBy(uid: string): Promise<number> {
  const { count } = await supabaseAdmin.from('chat_conversations').select('id', { count: 'exact', head: true })
    .eq('kind', 'circle').eq('created_by', uid);
  return count ?? 0;
}

interface ChatRow { conversation_id: string; kind: string; title: string | null; last_body: string | null }
const myChats = (c: SupabaseClient) => ok<ChatRow[]>(c.rpc('get_my_chats'), 'get_my_chats');

const pass = (uid: string, conv: string) =>
  supabaseAdmin.rpc('chat_call_issue_pass', { p_uid: uid, p_conversation: conv, p_session: randomUUID() });

async function lines(conv: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from('chat_messages').select('body,created_at')
    .eq('conversation_id', conv).eq('system_kind', 'circle_event').order('created_at');
  const out: string[] = [];
  for (const r of (data ?? []) as Array<{ body: string }>) {
    out.push(await ok<string>(supabaseAdmin.rpc('circle_event_text', { p_body: r.body }), 'circle_event_text'));
  }
  return out;
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1800-new-groups: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  H = await mk('Hosty'); A = await mk('Amber');
  sH = await signIn(H.u); sA = await signIn(A.u);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  const ids = people.map((p) => p.id);
  const step = async (what: string, f: () => PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await f();
    if (error) console.warn(`[p1800 cleanup] ${what}: ${error.message}`);
  };
  if (restricted.length) await step('restrictions', () => supabaseAdmin.from('account_restrictions').delete().in('profile_id', restricted));
  if (made.length) await purgeChatFor([], made);
  if (ids.length) {
    await step('circles by creator', () => supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids));
    await step('blocks by', () => supabaseAdmin.from('chat_blocks').delete().in('blocker_id', ids));
    await step('blocks of', () => supabaseAdmin.from('chat_blocks').delete().in('blocked_id', ids));
    await step('mirror chats', () => supabaseAdmin.from('chat_conversations').delete().eq('kind', 'mirror').in('owner_id', ids));
    await purgeChatFor(ids);
  }
  for (const p of people) await deleteTestUser(p.id);
});

test('1. create with two people (one by handle): three members, unnamed shows names, rename sets title and a line', async () => {
  const P = await mk('PickA'); const Q = await mk('PickB');
  await dm(H, P); // P by id; Q is a stranger found by exact handle
  const r = await createGroup(sH, null, [ref(P), ref(Q, true)]);
  expect(r.refused).toEqual([]);
  const conv = r.conversation_id!;
  expect(await activeMembers(conv)).toEqual([H.id, P.id, Q.id].sort());

  const sP = await signIn(P.u);
  const unnamed = (await myChats(sP.client)).find((c) => c.conversation_id === conv)!;
  expect(unnamed.kind).toBe('circle');
  // P1947 D5: everyone reads the same default, the host last. P and Q joined in one transaction, so either may come first.
  expect([`${P.first}, ${Q.first} & ${H.first}`, `${Q.first}, ${P.first} & ${H.first}`]).toContain(unnamed.title);
  expect(unnamed.last_body).toBe(`${H.first} Tester added ${Q.first} Tester`);

  await ok(sH.client.rpc('circle_rename', { p_conversation: conv, p_title: '  Weekend  ' }), 'rename');
  const named = (await myChats(sP.client)).find((c) => c.conversation_id === conv)!;
  expect(named.title).toBe('Weekend');
  expect(named.last_body).toBe(`${H.first} Tester renamed the group to Weekend`);
  await ok(sH.client.rpc('circle_rename', { p_conversation: conv, p_title: 'Weekend' }), 'rename unchanged');
  expect((await lines(conv)).filter((l) => l.includes('renamed')), 'unchanged name writes no line').toHaveLength(1);
  await ok(sH.client.rpc('circle_rename', { p_conversation: conv, p_title: '' }), 'clear name');
  expect((await lines(conv)).at(-1)).toBe(`${H.first} Tester removed the group name`);
  const err = await refused(sH.client.rpc('circle_rename', { p_conversation: conv, p_title: 'x'.repeat(61) }), 'name over 60');
  expect(err.code).toBe('22001');
});

test('2. refused on create: blocked with the adder, an agent, the admin, a non-messageable person; none added creates nothing', async () => {
  const blockedP = await mk('BlkAdder'); const stranger = await mk('NoDm'); const okP = await mk('OkPick');
  await dm(H, blockedP); await dm(H, okP);
  await block(blockedP.id, H.id);
  const ag = await createTestAgentAccount();
  try {
    const { data: admin } = await supabaseAdmin.from('profiles').select('id').eq('is_admin', true).neq('id', H.id).limit(1).maybeSingle();
    const bad = [ref(blockedP), { id: ag.profileId }, ref(stranger), ...(admin ? [{ id: (admin as { id: string }).id }] : [])];

    const before = await circlesBy(H.id);
    const none = await createGroup(sH, 'Nobody', bad);
    expect(none.conversation_id, 'nobody could be added: not created').toBeNull();
    expect(none.refused.map((x) => x.id).sort()).toEqual(bad.map((x) => x.id).sort());
    expect(await circlesBy(H.id), 'no chat row persisted').toBe(before);

    const some = await createGroup(sH, 'Some', [...bad, ref(okP)]);
    expect(some.conversation_id, 'control: one allowed person creates it').not.toBeNull();
    expect(some.refused).toHaveLength(bad.length);
    expect(await activeMembers(some.conversation_id!)).toEqual([H.id, okP.id].sort());
  } finally {
    await deleteTestAgentAccount(ag.profileId);
  }
});

test('3. offered but refused: restricted, block with a member, block between two people chosen together', async () => {
  const R = await mk('Restr'); const C1 = await mk('PairOne'); const C2 = await mk('PairTwo'); const M = await mk('Member'); const X = await mk('XBlock');
  for (const p of [R, C1, C2, M, X]) await dm(H, p);
  const { error } = await supabaseAdmin.from('account_restrictions').insert({ profile_id: R.id });
  if (error) throw new Error(`restrict: ${error.message}`);
  restricted.push(R.id);
  await block(C1.id, C2.id);
  await block(X.id, M.id);

  const r = await createGroup(sH, null, [ref(R), ref(C1), ref(C2), ref(M)]);
  expect(await activeMembers(r.conversation_id!), 'first chosen of a blocked pair wins').toEqual([H.id, C1.id, M.id].sort());
  expect(r.refused.map((x) => x.id).sort()).toEqual([R.id, C2.id].sort());
  expect(r.refused.every((x) => x.reason === 'not_allowed'), 'a block reads like any other refusal').toBe(true);

  // block with an existing member, through Add people; a free person is the control
  const free = await mk('FreeAdd'); await dm(H, free);
  const res = await ok<{ refused: Array<{ id: string }> }>(addPeople(sH, r.conversation_id!, [ref(X), ref(free)]), 'add people');
  expect(res.refused.map((x) => x.id)).toEqual([X.id]);
  expect(await activeMembers(r.conversation_id!)).toContain(free.id);
});

test('4. a non-host is refused (42501) for rename, add people, let in, remove and a new link; the host is the control', async () => {
  const P = await mk('NHPick'); const T = await mk('NHTarget'); await dm(H, P); await dm(H, T);
  const r = await createGroup(sH, 'Host only', [ref(P)]);
  await dm(H, A);
  const conv = r.conversation_id!;
  await ok(addPeople(sH, conv, [ref(A)]), 'add A');
  const refusals = [
    sA.client.rpc('circle_rename', { p_conversation: conv, p_title: 'hijack' }),
    addPeople(sA, conv, [ref(T)]),
    sA.client.rpc('circle_let_in', { p_conversation: conv, p_profile: T.id }),
    sA.client.rpc('circle_remove', { p_conversation: conv, p_profile: P.id }),
    sA.client.rpc('circle_new_link', { p_conversation: conv }),
  ];
  for (const [i, p] of refusals.entries()) expect((await refused(p, `non-host call ${i}`)).code).toBe('42501');
  expect(await activeMembers(conv), 'nothing changed').toEqual([H.id, P.id, A.id].sort());
  expect(await ok<string>(sH.client.rpc('circle_remove', { p_conversation: conv, p_profile: P.id }), 'host removes'), 'control').toBe('ok');
});

test('5. email invite for a blocked pair asks to join; left or removed people are refused with left', async () => {
  const P = await mk('InvPick'); const Z = await mk('InvZ'); await dm(H, P); await dm(H, Z);
  const r = await createGroup(sH, null, [ref(P)]);
  const conv = r.conversation_id!;
  await block(Z.id, P.id); // Z and the member P have a block; Z is not blocked with the host
  const h = randomBytes(32).toString('hex');
  const prep = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: H.id, p_conversation: conv, p_email: Z.u.email, p_token_hash: h });
  expect(prep.error, prep.error?.message).toBeNull();
  const red = await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: Z.id });
  expect((red.data as { outcome: string }).outcome, 'a blocked pair is not seated by the email').not.toBe('member');
  expect(await activeMembers(conv)).not.toContain(Z.id);
  const li = await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: conv, p_profile: Z.id }), 'let in');
  expect(li, 'Let in refuses them too').not.toBe('ok');

  // removed and left people
  expect(await ok<string>(sH.client.rpc('circle_remove', { p_conversation: conv, p_profile: P.id }), 'remove P')).toBe('ok');
  expect(await ok<string>(sH.client.rpc('circle_add_person', { p_conversation: conv, p_profile: P.id }), 'add removed')).toBe('left');
  await dm(H, A); await ok(addPeople(sH, conv, [ref(A)]), 'add A');
  await ok(sA.client.rpc('circle_leave', { p_conversation: conv }), 'A leaves');
  expect(await ok<string>(sH.client.rpc('circle_add_person', { p_conversation: conv, p_profile: A.id }), 'add leaver')).toBe('left');
  expect(await lines(conv)).toContain(`${A.first} Tester left`);
});

test('6. one Add names at most 20 people; two concurrent adds of a blocked pair never both succeed', async () => {
  const P = await mk('CapPick'); await dm(H, P);
  const r = await createGroup(sH, null, [ref(P)]);
  // P1892: a group has no size limit any more (info.cap is a number no group reaches); one request takes at most 20.
  const over = Array.from({ length: 21 }, () => ({ id: randomUUID() }));
  expect((await refused(addPeople(sH, r.conversation_id!, over), '21 in one Add')).code).toBe('22023');
  const twenty = await ok<{ refused: unknown[] }>(addPeople(sH, r.conversation_id!, over.slice(0, 20)), 'control: 20 in one Add');
  expect(twenty.refused, 'the request is taken; unknown ids are refused one by one').toHaveLength(20);

  for (let round = 0; round < 3; round++) {
    const X = await mk(`RaceX${round}`); const Y = await mk(`RaceY${round}`); await dm(H, X); await dm(H, Y);
    await block(X.id, Y.id);
    const g = await createGroup(sH, null, [ref(P)]);
    const res = await Promise.all([
      sH.client.rpc('circle_add_person', { p_conversation: g.conversation_id!, p_profile: X.id }),
      sH.client.rpc('circle_add_person', { p_conversation: g.conversation_id!, p_profile: Y.id }),
    ]);
    const oks = res.filter((x) => x.data === 'ok').length;
    expect(oks, `round ${round}: at most one of a blocked pair`).toBeLessThanOrEqual(1);
    expect(oks, 'control: one of them got in').toBe(1);
  }
});

test('7. leave and remove: out of the chat, no call pass, not a member; leaving writes a line', async () => {
  const P = await mk('LvPick'); const Q = await mk('RmPick'); await dm(H, P); await dm(H, Q);
  const sP = await signIn(P.u);
  const r = await createGroup(sH, null, [ref(P), ref(Q)]);
  const conv = r.conversation_id!;
  expect(['42501', '55000']).not.toContain((await pass(P.id, conv)).error?.code);
  await supabaseAdmin.from('chat_call_passes').delete().in('user_id', [P.id, Q.id]);

  await ok(sP.client.rpc('circle_leave', { p_conversation: conv }), 'P leaves');
  expect((await pass(P.id, conv)).error?.code, 'the leaver gets no pass').toBe('42501');
  expect((await myChats(sP.client)).some((c) => c.conversation_id === conv)).toBe(false);

  expect(await ok<string>(sH.client.rpc('circle_remove', { p_conversation: conv, p_profile: Q.id }), 'remove Q')).toBe('ok');
  expect((await pass(Q.id, conv)).error?.code, 'the removed person gets no pass').toBe('42501');
  expect(await activeMembers(conv)).toEqual([H.id]);
  expect(await ok<string>(sH.client.rpc('circle_remove', { p_conversation: conv, p_profile: H.id }), 'remove self')).toBe('self');
  expect(await ok<string>(sH.client.rpc('circle_remove', { p_conversation: conv, p_profile: Q.id }), 'remove again')).toBe('not_member');
  expect(await lines(conv)).toEqual([
    `${H.first} Tester added ${P.first} Tester`, `${H.first} Tester added ${Q.first} Tester`,
    `${P.first} Tester left`, `${H.first} Tester removed ${Q.first} Tester`,
  ]);
  // group lines are never edited, deleted by hand, or forwarded
  const { data: line } = await supabaseAdmin.from('chat_messages').select('id').eq('conversation_id', conv)
    .eq('system_kind', 'circle_event').eq('author_id', H.id).limit(1).single();
  const lineId = (line as { id: string }).id;
  expect((await refused(sH.client.rpc('edit_chat_message', { p_message: lineId, p_body: 'x' }), 'edit line')).code).toBe('22023');
  expect((await refused(sH.client.rpc('delete_chat_message', { p_message: lineId }), 'delete line')).code).toBe('22023');
});

test('8. host: earliest joined, in chosen order; a returning creator is not host again', async () => {
  const P = await mk('HoPick'); const Q = await mk('HoPick2'); await dm(H, P); await dm(H, Q);
  const sP = await signIn(P.u);
  const r = await createGroup(sH, null, [ref(Q), ref(P)]); // Q chosen first
  const conv = r.conversation_id!;
  const sQ = await signIn(Q.u);
  const info = (c: SignedIn) => ok<{ is_host: boolean; code: string }>(c.client.rpc('circle_info', { p_conversation: conv }), 'info');
  expect((await info(sH)).is_host).toBe(true);
  const code = (await info(sH)).code;
  await ok(sH.client.rpc('circle_leave', { p_conversation: conv }), 'creator leaves');
  expect((await info(sQ)).is_host, 'the first chosen is host').toBe(true);
  expect((await info(sP)).is_host).toBe(false);

  await ok(sH.client.rpc('circle_ask', { p_code: code }), 'creator asks back');
  expect(await ok<string>(sQ.client.rpc('circle_let_in', { p_conversation: conv, p_profile: H.id }), 'let in')).toBe('ok');
  expect((await info(sH)).is_host, 'a returning creator is not host').toBe(false);
  expect((await info(sQ)).is_host).toBe(true);
});

test('9. adding someone with no direct chat counts toward the 20 a day; one with a chat counts nothing', async () => {
  const Hb = await mk('Budget'); const sHb = await signIn(Hb.u);
  // Known starts the direct chat: one Hb started would itself count toward Hb's 20 (P1751).
  const S1 = await mk('BudS1'); const S2 = await mk('BudS2'); const Known = await mk('BudKnown'); await dm(Known, Hb);
  // 19 people already added by Hb (no direct chat with any), seeded into another chat: made here, so the test does
  // not depend on what else lives on TEST.
  const seeds: string[] = [];
  for (let i = 0; i < 19; i++) seeds.push((await mk(`BudSeed${i}`)).id);
  const { data: seedChat, error } = await supabaseAdmin.from('chat_conversations').insert({ kind: 'circle', created_by: Hb.id }).select('id').single();
  if (error || !seedChat) throw new Error(`seed chat: ${error?.message}`);
  made.push((seedChat as { id: string }).id);
  const { error: me } = await supabaseAdmin.from('chat_circle_members').insert(
    seeds.map((id) => ({ conversation_id: (seedChat as { id: string }).id, profile_id: id, way: 'added', added_by: Hb.id })));
  if (me) throw new Error(`seed members: ${me.message}`);

  const r = await createGroup(sHb, null, [{ id: Known.id }]);
  const conv = r.conversation_id!;
  const res = await ok<{ refused: Array<{ id: string; reason: string }> }>(addPeople(sHb, conv, [ref(S1, true), ref(S2, true)]), 'add two strangers');
  expect(res.refused, 'the 20th counts, the 21st is refused and named').toEqual([{ id: S2.id, reason: 'too_many' }]);
  expect(await activeMembers(conv)).toEqual([Hb.id, Known.id, S1.id].sort());
  // a person with a direct chat still goes in at the limit
  const Known2 = await mk('BudKnown2'); await dm(Known2, Hb);
  expect((await ok<{ refused: unknown[] }>(addPeople(sHb, conv, [ref(Known2)]), 'add known')).refused, 'control: a direct chat counts nothing').toEqual([]);
});

test('10. a removed member is taken out of a running call by the sweep; a member is kept (control)', async () => {
  const Q = await mk('SwQ'); await dm(H, Q);
  const sQ = await signIn(Q.u);
  const conv = (await createGroup(sH, null, [ref(Q)])).conversation_id!;
  const issued = await pass(Q.id, conv);
  expect(issued.error, 'a member gets a pass, which starts the call').toBeNull();
  const callId = (issued.data as { call_id: string }).call_id;
  const { data: tok } = await sQ.client.auth.getSession();
  const session = JSON.parse(Buffer.from(tok.session!.access_token.split('.')[1]!, 'base64url').toString('utf8')).session_id as string;
  const sid = 'PA_removed_0';
  const here = [{ sid, identity: Q.id, joined_at: Math.floor(Date.now() / 1000), camera: false, session }];

  // Take the sweep's lease so no scheduled run acts meanwhile (as p1711-room-calls and p1787-call-limits do).
  const lease = randomUUID();
  const state = () => supabaseAdmin.from('chat_call_sweep_state');
  const deadline = Date.now() + 70_000;
  for (;;) {
    const iso = (ms: number) => new Date(ms).toISOString();
    const { data, error } = await state().update({ lease_id: lease, lease_until: iso(Date.now() + 300_000) })
      .eq('id', true).or(`lease_until.is.null,lease_until.lt.${iso(Date.now() - 5_000)}`).select('id');
    if (error) throw new Error(`sweep lease: ${error.message}`);
    if (data && data.length) break;
    if (Date.now() > deadline) throw new Error('sweep lease: a sweep run held it for over 70 s');
    await new Promise((r) => setTimeout(r, 2_000));
  }
  try {
    const sweep = () => ok<{ remove: string[] }>(supabaseAdmin.rpc('chat_call_sweep_call', {
      p_lease: lease, p_call: callId, p_room_exists: true, p_participants: here,
    }), 'sweep');
    expect((await sweep()).remove, 'control: a member in the call is kept').toEqual([]);
    expect(await ok<string>(sH.client.rpc('circle_remove', { p_conversation: conv, p_profile: Q.id }), 'remove Q')).toBe('ok');
    expect((await sweep()).remove, 'the removed member is taken out of the running call').toEqual([sid]);
  } finally {
    await state().update({ lease_id: null, lease_until: null }).eq('id', true).eq('lease_id', lease);
    await supabaseAdmin.from('chat_call_seen').delete().eq('call_id', callId);
    await supabaseAdmin.from('chat_call_passes').delete().eq('call_id', callId);
    await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
  }
});

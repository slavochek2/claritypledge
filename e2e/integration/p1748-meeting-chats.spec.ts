/**
 * @file p1748-meeting-chats.spec.ts
 * @description P1748: a meeting is a group chat made by people (kind 'circle'), against the real TEST database.
 * Who may read it and call in it, ask / let in / decline, host-only calls, blocks at the door, the cap (the call limit), concurrent
 * ways in, two meetings kept apart, the re-created chat functions, email invites (service role) and leaving.
 * Each refusal sits next to a passing control. No browser page.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1748-meeting-chats.spec.ts
 */
import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, deleteTestUsers, generateTestEmail, generateTestSlug, TEST_PASSWORD, type TestUser } from '../helpers/test-user';
import { createTestAgentAccount, deleteTestAgentAccount, type TestAgentAccount } from '../helpers/test-agent-account';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { signIn, ok, refused, purgeChatFor, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

interface Meeting { id: string; code: string }
interface Person { u: TestUser; id: string; first: string }

const people: Person[] = [];
const made: string[] = []; // every chat row this file made
const adminProfiles: string[] = []; // profiles flipped to is_admin
const restricted: string[] = []; // profiles given an account_restrictions row
let agent: TestAgentAccount | undefined;

let H: Person; let A: Person; let B: Person; let S: Person; let N: Person;
let sH: SignedIn; let sA: SignedIn; let sB: SignedIn; let sS: SignedIn; let sN: SignedIn;

async function mk(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  const p = { u, id: u.user.id, first };
  people.push(p);
  return p;
}

const hash = () => randomBytes(32).toString('hex');

/** circle_create as `who`; tracked for cleanup. */
async function create(who: SignedIn, title?: string): Promise<Meeting> {
  const r = await ok<{ conversation_id: string; code: string }>(
    who.client.rpc('circle_create', title ? { p_title: title } : {}), 'circle_create');
  made.push(r.conversation_id);
  return { id: r.conversation_id, code: r.code };
}

/** A meeting row made by the service role (for a creator who cannot sign in or cannot create), host as its first member. */
async function createAdmin(creatorId: string): Promise<string> {
  const { data, error } = await supabaseAdmin.from('chat_conversations')
    .insert({ kind: 'circle', created_by: creatorId }).select('id').single();
  if (error || !data) throw new Error(`insert circle: ${error?.message}`);
  const id = (data as { id: string }).id;
  made.push(id);
  const { error: me } = await supabaseAdmin.from('chat_circle_members').insert({ conversation_id: id, profile_id: creatorId, way: 'host' });
  if (me) throw new Error(`insert host member: ${me.message}`);
  return id;
}

async function addMember(conv: string, uid: string, joinedAt?: string): Promise<void> {
  const row: Record<string, unknown> = { conversation_id: conv, profile_id: uid, way: 'link' };
  if (joinedAt) row.joined_at = joinedAt;
  const { error } = await supabaseAdmin.from('chat_circle_members').insert(row);
  if (error) throw new Error(`addMember: ${error.message}`);
}

async function addRequest(conv: string, uid: string): Promise<void> {
  const { error } = await supabaseAdmin.from('chat_circle_requests').insert({ conversation_id: conv, profile_id: uid, status: 'waiting' });
  if (error) throw new Error(`addRequest: ${error.message}`);
}

async function memberRow(conv: string, uid: string): Promise<{ joined_at: string; left_at: string | null } | null> {
  const { data } = await supabaseAdmin.from('chat_circle_members').select('joined_at,left_at')
    .eq('conversation_id', conv).eq('profile_id', uid).maybeSingle();
  return (data as { joined_at: string; left_at: string | null } | null) ?? null;
}

// P1800: the member cap is the call limit; read it from the meeting itself (the host's session).
async function capOf(c: SupabaseClient, conv: string): Promise<number> {
  const { data, error } = await c.rpc('circle_info', { p_conversation: conv });
  expect(error, error?.message).toBeNull();
  const cap = (data as { cap: number }).cap;
  expect(cap, 'the call limit').toBeGreaterThan(2);
  return cap;
}

async function activeCount(conv: string): Promise<number> {
  const { count } = await supabaseAdmin.from('chat_circle_members').select('profile_id', { count: 'exact', head: true })
    .eq('conversation_id', conv).is('left_at', null);
  return count ?? 0;
}

async function requestStatus(conv: string, uid: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('chat_circle_requests').select('status')
    .eq('conversation_id', conv).eq('profile_id', uid).maybeSingle();
  return (data as { status: string } | null)?.status ?? null;
}

async function seedMessage(conv: string, authorId: string, body: string): Promise<string> {
  const { data, error } = await supabaseAdmin.from('chat_messages')
    .insert({ conversation_id: conv, author_id: authorId, body }).select('id').single();
  if (error || !data) throw new Error(`seed message: ${error?.message}`);
  return (data as { id: string }).id;
}

/** What a signed-in client can read of one chat's messages (RLS: a non-member sees none). */
async function readMessages(c: SupabaseClient, conv: string): Promise<string[]> {
  // People's messages only: P1800's membership lines ("B left") are system lines the server writes.
  const { data, error } = await c.from('chat_messages').select('id').eq('conversation_id', conv)
    .or('system_kind.is.null,system_kind.neq.circle_event');
  if (error) throw new Error(`read messages: ${error.message}`);
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
}

interface ChatRow { conversation_id: string; kind: string; title: string | null }
async function myChats(c: SupabaseClient): Promise<ChatRow[]> {
  return ok<ChatRow[]>(c.rpc('get_my_chats'), 'get_my_chats');
}

const pass = (uid: string, conv: string) =>
  supabaseAdmin.rpc('chat_call_issue_pass', { p_uid: uid, p_conversation: conv, p_session: randomUUID() });

/** Ask through the link and have the host let them in (the real path). */
async function joinByLink(m: Meeting, host: SignedIn, who: SignedIn): Promise<void> {
  const asked = await ok<{ state: string }>(who.client.rpc('circle_ask', { p_code: m.code }), 'ask');
  expect(asked.state).toBe('waiting');
  expect(await ok<string>(host.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: who.userId }), 'let in')).toBe('ok');
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1748-meeting-chats: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  H = await mk('Hosty'); A = await mk('Amber'); B = await mk('Bryn'); S = await mk('Stranger'); N = await mk('Ninth');
  sH = await signIn(H.u); sA = await signIn(A.u); sB = await signIn(B.u); sS = await signIn(S.u); sN = await signIn(N.u);
});

test.afterAll(async () => {
  test.setTimeout(180_000); // cleanup deletes every test user one by one; 30 s ran out under machine load
  const ids = people.map((p) => p.id);
  const step = async (what: string, f: () => PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await f();
    if (error) console.warn(`[p1748 cleanup] ${what}: ${error.message}`);
  };
  if (restricted.length) await step('restrictions', () => supabaseAdmin.from('account_restrictions').delete().in('profile_id', restricted));
  if (adminProfiles.length) await step('is_admin', () => supabaseAdmin.from('profiles').update({ is_admin: false }).in('id', adminProfiles));
  if (made.length) await purgeChatFor([], made);
  if (ids.length) {
    await step('circles by creator', () => supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids));
    await step('blocks by', () => supabaseAdmin.from('chat_blocks').delete().in('blocker_id', ids));
    await step('blocks of', () => supabaseAdmin.from('chat_blocks').delete().in('blocked_id', ids));
    await step('mirror chats', () => supabaseAdmin.from('chat_conversations').delete().eq('kind', 'mirror').in('owner_id', ids));
    await purgeChatFor(ids);
  }
  if (agent) {
    await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').eq('created_by', agent.profileId);
    await deleteTestAgentAccount(agent.profileId);
  }
  for (const p of people) await deleteTestUser(p.id);
});

test('1. create and list: 22-char code, titled Meeting while alone, then the other first name', async () => {
  const m = await create(sH);
  expect(m.code).toMatch(/^[A-Za-z0-9_-]{22}$/);

  const alone = (await myChats(sH.client)).find((c) => c.conversation_id === m.id);
  expect(alone, 'the creator lists the new meeting').toBeTruthy();
  expect(alone!.kind).toBe('circle');
  expect(alone!.title).toBe('Meeting');

  await joinByLink(m, sH, sA);

  const forHost = (await myChats(sH.client)).find((c) => c.conversation_id === m.id);
  const forMember = (await myChats(sA.client)).find((c) => c.conversation_id === m.id);
  expect(forHost!.title, 'host sees the other first name').toBe(A.first);
  expect(forMember!.title, 'member sees the host first name').toBe(H.first);

  // A given title wins over the names.
  const titled = await create(sH, `Standup ${RUN}`);
  expect((await myChats(sH.client)).find((c) => c.conversation_id === titled.id)!.title).toBe(`Standup ${RUN}`);
});

test('2. a stranger cannot read, cannot get a call pass, cannot circle_info; a member can', async () => {
  const m = await create(sH);
  const msg = await seedMessage(m.id, H.id, `hello ${RUN}`);

  // controls: the member
  expect(await readMessages(sH.client, m.id)).toEqual([msg]);
  const info = await ok<{ is_host: boolean; members: number; code: string }>(sH.client.rpc('circle_info', { p_conversation: m.id }), 'member circle_info');
  expect(info.is_host).toBe(true);
  expect(info.code).toBe(m.code);
  const memberPass = await pass(H.id, m.id);
  expect(['42501', '55000'], `member pass is past the access and switch rules: ${memberPass.error?.code ?? 'ok'}`).not.toContain(memberPass.error?.code);

  // refusals: the stranger
  expect(await readMessages(sS.client, m.id), 'a stranger reads nothing').toEqual([]);
  const strangerPass = await pass(S.id, m.id);
  expect(strangerPass.error, 'the stranger is refused a pass').not.toBeNull();
  expect(strangerPass.error!.code).toBe('42501');
  const e = await refused(sS.client.rpc('circle_info', { p_conversation: m.id }), 'stranger circle_info');
  expect(e.code).toBe('42501');
  expect((await myChats(sS.client)).some((c) => c.conversation_id === m.id)).toBe(false);
  await supabaseAdmin.from('chat_call_passes').delete().in('user_id', [H.id, S.id]);
});

test('3. ask, let in, decline, new link', async () => {
  const m = await create(sH);

  const peek = await ok<{ state: string }>(sS.client.rpc('circle_peek', { p_code: m.code }), 'peek');
  expect(peek.state).toBe('can_ask');
  expect((await ok<{ state: string }>(sS.client.rpc('circle_ask', { p_code: m.code }), 'ask')).state).toBe('waiting');
  const waiting = await ok<Array<{ profile_id: string }>>(sH.client.rpc('circle_waiting', { p_conversation: m.id }), 'waiting');
  expect(waiting.map((w) => w.profile_id)).toEqual([S.id]);
  // control: letting in someone who is not waiting is 'gone', not a membership
  expect(await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: N.id }), 'let in nobody')).toBe('gone');
  expect(await memberRow(m.id, N.id)).toBeNull();

  expect(await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: S.id }), 'let in')).toBe('ok');
  const after = await ok<{ state: string; conversation_id: string }>(sS.client.rpc('circle_peek', { p_code: m.code }), 'peek member');
  expect(after.state).toBe('member');
  expect(after.conversation_id).toBe(m.id);

  // decline: stays declined on re-ask until the host makes a new link
  expect((await ok<{ state: string }>(sN.client.rpc('circle_ask', { p_code: m.code }), 'N asks')).state).toBe('waiting');
  await ok(sH.client.rpc('circle_decline', { p_conversation: m.id, p_profile: N.id }), 'decline');
  expect((await ok<{ state: string }>(sN.client.rpc('circle_ask', { p_code: m.code }), 'N asks again')).state).toBe('declined');
  expect((await ok<{ state: string }>(sN.client.rpc('circle_peek', { p_code: m.code }), 'N peeks')).state).toBe('declined');
  expect(await memberRow(m.id, N.id)).toBeNull();

  const fresh = await ok<string>(sH.client.rpc('circle_new_link', { p_conversation: m.id }), 'new link');
  expect(fresh).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(fresh).not.toBe(m.code);
  expect((await ok<{ state: string }>(sN.client.rpc('circle_peek', { p_code: m.code }), 'old code')).state, 'the old code is gone').toBe('gone');
  expect((await ok<{ state: string }>(sA.client.rpc('circle_peek', { p_code: m.code }), 'old code for anyone')).state).toBe('gone');
  expect((await ok<{ state: string }>(sN.client.rpc('circle_peek', { p_code: fresh }), 'new code')).state, 'the declined person can ask again').toBe('can_ask');
  expect((await ok<{ state: string }>(sN.client.rpc('circle_ask', { p_code: fresh }), 'ask on new code')).state).toBe('waiting');
});

test('4. host-only calls raise 42501 for a member; waiting is empty for a non-host', async () => {
  const m = await create(sH);
  await joinByLink(m, sH, sA);
  await addRequest(m.id, S.id);
  await addRequest(m.id, N.id);

  for (const [what, call] of [
    ['let_in', () => sA.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: S.id })],
    ['decline', () => sA.client.rpc('circle_decline', { p_conversation: m.id, p_profile: S.id })],
    ['new_link', () => sA.client.rpc('circle_new_link', { p_conversation: m.id })],
  ] as const) {
    const e = await refused(call(), `non-host ${what}`);
    expect(e.code, `non-host ${what}`).toBe('42501');
  }
  expect(await requestStatus(m.id, S.id), 'the refused calls changed nothing').toBe('waiting');
  expect(await memberRow(m.id, S.id)).toBeNull();

  const forMember = await ok<unknown[]>(sA.client.rpc('circle_waiting', { p_conversation: m.id }), 'member waiting');
  expect(forMember, 'a non-host sees no waiting list').toHaveLength(0);
  const forHost = await ok<Array<{ profile_id: string }>>(sH.client.rpc('circle_waiting', { p_conversation: m.id }), 'host waiting');
  expect(forHost.map((w) => w.profile_id).sort()).toEqual([S.id, N.id].sort());

  // controls: the host's own calls succeed
  await ok(sH.client.rpc('circle_decline', { p_conversation: m.id, p_profile: N.id }), 'host decline');
  expect(await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: S.id }), 'host let in')).toBe('ok');
  expect(await ok<string>(sH.client.rpc('circle_new_link', { p_conversation: m.id }), 'host new link')).not.toBe(m.code);
});

test('5. blocks: let_in refuses a block with a member either way; the host never sees someone blocked with them', async () => {
  const m = await create(sH);
  await joinByLink(m, sH, sA);
  const X = await mk('BlkX'); const Y = await mk('BlkY'); const Z = await mk('BlkZ');
  for (const p of [X, Y, Z]) await addRequest(m.id, p.id);

  // a member blocks the waiting person (real block_user), and a waiting person blocks the member (row seeded)
  await ok(sA.client.rpc('block_user', { p_other: X.id }), 'A blocks X');
  const { error: be } = await supabaseAdmin.from('chat_blocks').insert({ blocker_id: Y.id, blocked_id: A.id });
  if (be) throw new Error(`seed block: ${be.message}`);

  expect(await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: X.id }), 'let in X')).toBe('blocked');
  expect(await memberRow(m.id, X.id), 'X is not a member').toBeNull();
  expect(await requestStatus(m.id, X.id)).toBe('declined');
  expect(await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: Y.id }), 'let in Y')).toBe('blocked');
  expect(await memberRow(m.id, Y.id), 'Y is not a member').toBeNull();
  // control: unblocked Z gets in
  expect(await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: Z.id }), 'let in Z')).toBe('ok');
  expect(await memberRow(m.id, Z.id)).not.toBeNull();

  // blocks with the HOST: never in the waiting list (either direction); an unblocked asker is
  const m2 = await create(sH);
  const V1 = await mk('HBlkA'); const V2 = await mk('HBlkB'); const U = await mk('HBlkC');
  for (const p of [V1, V2, U]) await addRequest(m2.id, p.id);
  await ok(sH.client.rpc('block_user', { p_other: V1.id }), 'host blocks V1');
  const { error: be2 } = await supabaseAdmin.from('chat_blocks').insert({ blocker_id: V2.id, blocked_id: H.id });
  if (be2) throw new Error(`seed block: ${be2.message}`);
  const list = (await ok<Array<{ profile_id: string }>>(sH.client.rpc('circle_waiting', { p_conversation: m2.id }), 'waiting')).map((w) => w.profile_id);
  expect(list, 'the unblocked asker appears').toContain(U.id);
  expect(list, 'blocked by the host').not.toContain(V1.id);
  expect(list, 'blocked the host').not.toContain(V2.id);
  expect(await ok<string>(sH.client.rpc('circle_let_in', { p_conversation: m2.id, p_profile: V1.id }), 'let in V1')).toBe('gone');
  expect(await memberRow(m2.id, V1.id)).toBeNull();
});

// P1800 founder decision 2: the member cap is the call limit (people_per_call), no longer a literal 8.
test('6a. two let-ins at once one below the cap: one ok, one full, never more than the cap', async () => {
  const m = await create(sH);
  const { data: info, error: ie } = await sH.client.rpc('circle_info', { p_conversation: m.id });
  expect(ie, ie?.message).toBeNull();
  const cap = (info as { cap: number }).cap;
  expect(cap, 'the call limit').toBeGreaterThan(2);
  const fillers: Person[] = [];
  for (let i = 0; i < cap - 2; i++) fillers.push(await mk(`Fill${i}`));
  for (const f of fillers) await addMember(m.id, f.id);
  expect(await activeCount(m.id)).toBe(cap - 1);
  const W1 = await mk('RaceW1'); const W2 = await mk('RaceW2');
  await addRequest(m.id, W1.id); await addRequest(m.id, W2.id);

  const results = await Promise.all([
    sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: W1.id }),
    sH.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: W2.id }),
  ]);
  for (const r of results) expect(r.error, `let_in error: ${r.error?.message}`).toBeNull();
  expect(results.map((r) => r.data as string).sort()).toEqual(['full', 'ok']);
  expect(await activeCount(m.id)).toBe(cap);
});

test('6b. let in vs block at once, 3 times: a let-in that says ok came before the block; otherwise blocked', async () => {
  for (let round = 1; round <= 3; round++) {
    // B hosts, A is a member and blocks the waiting person while B lets them in.
    const m = await create(sB);
    await addMember(m.id, A.id);
    const X = await mk(`BRace${round}`);
    await addRequest(m.id, X.id);

    const [li, bl] = await Promise.all([
      sB.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: X.id }),
      sA.client.rpc('block_user', { p_other: X.id }),
    ]);
    expect(li.error, `round ${round} let_in error: ${li.error?.message}`).toBeNull();
    expect(bl.error, `round ${round} block error: ${bl.error?.message}`).toBeNull();

    const { data: block } = await supabaseAdmin.from('chat_blocks').select('created_at')
      .eq('blocker_id', A.id).eq('blocked_id', X.id).single();
    const row = await memberRow(m.id, X.id);
    expect(['ok', 'blocked'], `round ${round}: ${String(li.data)}`).toContain(li.data);
    if (li.data === 'ok') {
      expect(row, `round ${round}: ok means a member`).not.toBeNull();
      expect(new Date((block as { created_at: string }).created_at).getTime(),
        `round ${round}: the block row (${(block as { created_at: string }).created_at}) is after the join (${row!.joined_at})`)
        .toBeGreaterThanOrEqual(new Date(row!.joined_at).getTime());
    } else {
      expect(row, `round ${round}: blocked means not a member`).toBeNull();
    }
    await supabaseAdmin.from('chat_blocks').delete().eq('blocker_id', A.id).eq('blocked_id', X.id);
  }
});

test('7. cap: one below the cap a person in waiting can ask; at the cap peek and ask say full', async () => {
  const m = await create(sH);
  const cap = await capOf(sH.client, m.id);
  const fillers: Person[] = [];
  for (let i = 0; i < cap - 2; i++) fillers.push(await mk(`Cap${i}`));
  for (const f of fillers) await addMember(m.id, f.id);
  expect(await activeCount(m.id)).toBe(cap - 1);
  // control: room left
  expect((await ok<{ state: string }>(sN.client.rpc('circle_peek', { p_code: m.code }), `peek at ${cap - 1}`)).state).toBe('can_ask');

  const last = await mk('CapLast');
  await addMember(m.id, last.id);
  expect(await activeCount(m.id)).toBe(cap);
  expect((await ok<{ state: string }>(sN.client.rpc('circle_peek', { p_code: m.code }), `peek at ${cap}`)).state).toBe('full');
  expect((await ok<{ state: string }>(sN.client.rpc('circle_ask', { p_code: m.code }), `ask at ${cap}`)).state).toBe('full');
  expect(await requestStatus(m.id, N.id), 'a full ask records nothing').toBeNull();
});

test('8. two meetings by one host are isolated', async () => {
  const one = await create(sH);
  const two = await create(sH);
  const m1 = await seedMessage(one.id, H.id, `one ${RUN}`);
  const m2 = await seedMessage(two.id, H.id, `two ${RUN}`);
  await joinByLink(two, sH, sA);

  expect(await readMessages(sA.client, two.id), 'control: A reads the second').toEqual([m2]);
  expect(await myChats(sA.client).then((r) => r.some((c) => c.conversation_id === two.id))).toBe(true);
  expect(await readMessages(sA.client, one.id), 'A reads nothing of the first').toEqual([]);
  expect(await myChats(sA.client).then((r) => r.some((c) => c.conversation_id === one.id))).toBe(false);
  expect((await refused(sA.client.rpc('circle_info', { p_conversation: one.id }), 'info of the first')).code).toBe('42501');
  expect(await readMessages(sH.client, one.id), 'the host still reads the first').toEqual([m1]);
});

test('9. re-created functions work in a meeting chat: opt-in, opt-in list, mirror_ask', async () => {
  const m = await create(sH);
  await joinByLink(m, sH, sA);

  const set = await ok<{ opted_in?: boolean }>(sA.client.rpc('lg_set_chat_optin', { p_conversation_id: m.id, p_opted_in: true }), 'member opts in');
  expect(set).toBeTruthy();
  const list = await ok<Array<{ user_id: string; opted_in: boolean }>>(
    sA.client.rpc('lg_get_chat_optins', { p_conversation_id: m.id }), 'member reads opt-ins');
  const mine = list.find((r) => r.user_id === A.id);
  expect(mine, 'the opt-ins list names the member').toBeTruthy();
  expect(mine!.opted_in).toBe(true);
  // control above; refusals: a stranger
  expect((await refused(sS.client.rpc('lg_set_chat_optin', { p_conversation_id: m.id, p_opted_in: true }), 'stranger opt-in')).code).toBe('42501');
  expect((await refused(sS.client.rpc('lg_get_chat_optins', { p_conversation_id: m.id }), 'stranger opt-in list')).code).toBe('42501');

  const asked = await ok<{ context_conversation_id: string }>(
    sA.client.rpc('mirror_ask', { p_channel: m.id, p_body: `what did they mean ${RUN}` }), 'member mirror_ask');
  expect(asked.context_conversation_id).toBe(m.id);
  expect((await refused(sS.client.rpc('mirror_ask', { p_channel: m.id, p_body: 'let me in' }), 'stranger mirror_ask')).code).toBe('42501');
});

test('10a. invites: host-only, agent, restricted', async () => {
  const m = await create(sH);
  await joinByLink(m, sH, sA);
  const prepare = (uid: string, conv: string, email: string, h = hash()) =>
    supabaseAdmin.rpc('circle_invite_prepare', { p_uid: uid, p_conversation: conv, p_email: email, p_token_hash: h });

  // control: the host
  const good = await prepare(H.id, m.id, `invite-a-${RUN}@example.com`);
  expect(good.error, good.error?.message).toBeNull();
  expect((good.data as { outcome: string }).outcome).toBe('send');
  // refusal: a member who is not the host
  const nonHost = await prepare(A.id, m.id, `invite-b-${RUN}@example.com`);
  expect(nonHost.error?.code).toBe('42501');

  // agent account as the host of a meeting made for it
  agent = await createTestAgentAccount();
  const agentMeeting = await createAdmin(agent.profileId);
  const byAgent = await prepare(agent.profileId, agentMeeting, `invite-c-${RUN}@example.com`);
  expect(byAgent.error, 'an agent host is refused').not.toBeNull();
  expect(byAgent.error!.code).toBe('42501');

  // restricted account as host; control just before restricting
  const R = await mk('Restrict');
  const rMeeting = await createAdmin(R.id);
  const before = await prepare(R.id, rMeeting, `invite-d-${RUN}@example.com`);
  expect(before.error, before.error?.message).toBeNull();
  const { error: re } = await supabaseAdmin.from('account_restrictions').insert({ profile_id: R.id });
  if (re) throw new Error(`restrict: ${re.message}`);
  restricted.push(R.id);
  const byRestricted = await prepare(R.id, rMeeting, `invite-e-${RUN}@example.com`);
  expect(byRestricted.error, 'a restricted host is refused').not.toBeNull();
  expect(byRestricted.error!.code).toBe('42501');
  expect(byRestricted.error!.hint ?? byRestricted.error!.message).toContain('p1763_restricted');
});

test('10b. invites: limits (20 a day per inviter, 3 an hour per address) and skip for a member', async () => {
  const prepare = (uid: string, conv: string, email: string) =>
    supabaseAdmin.rpc('circle_invite_prepare', { p_uid: uid, p_conversation: conv, p_email: email, p_token_hash: hash() });

  // 21st in a day
  const I = await mk('Inviter');
  const im = await createAdmin(I.id);
  const rows = Array.from({ length: 19 }, (_, i) => ({
    token_hash: hash(), conversation_id: im, email: `bulk${i}-${RUN}@example.com`, invited_by: I.id,
    expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
  }));
  const { error: ie } = await supabaseAdmin.from('chat_circle_invites').insert(rows);
  if (ie) throw new Error(`seed invites: ${ie.message}`);
  const twentieth = await prepare(I.id, im, `twentieth-${RUN}@example.com`);
  expect(twentieth.error, `20th invite is allowed: ${twentieth.error?.message}`).toBeNull();
  const twentyFirst = await prepare(I.id, im, `twentyfirst-${RUN}@example.com`);
  expect(twentyFirst.error, 'the 21st in a day is refused').not.toBeNull();
  expect(twentyFirst.error!.code).toBe('54000');

  // 4th to the same address in an hour
  const J = await mk('Inviter2');
  const jm = await createAdmin(J.id);
  const same = `same-${RUN}@example.com`;
  for (let i = 1; i <= 3; i++) {
    const r = await prepare(J.id, jm, same);
    expect(r.error, `invite ${i} to one address: ${r.error?.message}`).toBeNull();
  }
  const fourth = await prepare(J.id, jm, same);
  expect(fourth.error, 'the 4th to one address in an hour is refused').not.toBeNull();
  expect(fourth.error!.code).toBe('54000');

  // existing member's address: skip. A not-yet-member's address: send.
  const K = await mk('Inviter3');
  const km = await createAdmin(K.id);
  const member = await mk('InvMember');
  await addMember(km, member.id);
  const skip = await prepare(K.id, km, member.u.email);
  expect(skip.error, skip.error?.message).toBeNull();
  expect((skip.data as { outcome: string }).outcome).toBe('skip');
  const outsider = await mk('InvOutsider');
  const send = await prepare(K.id, km, outsider.u.email);
  expect(send.error, send.error?.message).toBeNull();
  expect((send.data as { outcome: string }).outcome).toBe('send');
});

test('10c. invites: redeem spends once, a wrong user does not spend; peek says restricted for an admin address', async () => {
  const host = await mk('InvHost');
  const m = await createAdmin(host.id);
  const prepare = async (email: string): Promise<string> => {
    const h = hash();
    const r = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: host.id, p_conversation: m, p_email: email, p_token_hash: h });
    if (r.error) throw new Error(`prepare: ${r.error.message}`);
    expect((r.data as { outcome: string }).outcome).toBe('send');
    return h;
  };
  const redeem = (h: string, uid: string) => supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: uid });
  const peek = (h: string) => supabaseAdmin.rpc('circle_invite_peek', { p_token_hash: h });
  const usedAt = async (h: string) =>
    ((await supabaseAdmin.from('chat_circle_invites').select('used_at').eq('token_hash', h).single()).data as { used_at: string | null }).used_at;

  // spends once
  const R1 = await mk('Redeem1');
  const h1 = await prepare(R1.u.email);
  expect(((await peek(h1)).data as { state: string }).state, 'peek spends nothing').toBe('ok');
  expect(await usedAt(h1)).toBeNull();
  const first = await redeem(h1, R1.id);
  expect(first.error, first.error?.message).toBeNull();
  expect((first.data as { outcome: string; conversation_id: string }).outcome).toBe('member');
  expect((first.data as { conversation_id: string }).conversation_id).toBe(m);
  expect(await memberRow(m, R1.id)).not.toBeNull();
  expect(await usedAt(h1)).not.toBeNull();
  expect(((await redeem(h1, R1.id)).data as { outcome: string }).outcome).toBe('used');
  expect(((await peek(h1)).data as { state: string }).state).toBe('used');

  // wrong user: mismatch, nothing spent, a correct redeem afterwards still works
  const R2 = await mk('Redeem2'); const R3 = await mk('Redeem3');
  const h2 = await prepare(R2.u.email);
  const wrong = await redeem(h2, R3.id);
  expect(wrong.error, wrong.error?.message).toBeNull();
  expect((wrong.data as { outcome: string }).outcome).toBe('mismatch');
  expect(await usedAt(h2), 'a mismatch does not spend the ticket').toBeNull();
  expect(await memberRow(m, R3.id), 'the wrong user did not get in').toBeNull();
  expect(((await redeem(h2, R2.id)).data as { outcome: string }).outcome).toBe('member');
  expect(await memberRow(m, R2.id)).not.toBeNull();

  // peek for an admin's address
  // Only one admin may exist (unique_admin), so a second cannot be made: use the existing admin's address on an
  // invite row of our own (nothing is mailed, the row goes with the meeting). Skipped when TEST has no admin.
  const { data: adm } = await supabaseAdmin.from('profiles').select('id').eq('is_admin', true).limit(1).maybeSingle();
  if (!adm) {
    test.info().annotations.push({ type: 'skip-subcase', description: 'no admin profile on TEST' });
    return;
  }
  const { data: au } = await supabaseAdmin.auth.admin.getUserById((adm as { id: string }).id);
  const admEmail = au?.user?.email?.toLowerCase();
  if (!admEmail) {
    test.info().annotations.push({ type: 'skip-subcase', description: 'admin has no email' });
    return;
  }
  const hAdm = hash();
  const { error: ie } = await supabaseAdmin.from('chat_circle_invites').insert({
    token_hash: hAdm, conversation_id: m, email: admEmail, invited_by: host.id,
    expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
  });
  if (ie) throw new Error(`seed admin invite: ${ie.message}`);
  expect(((await peek(hAdm)).data as { state: string }).state).toBe('restricted');
  expect(((await redeem(hAdm, (adm as { id: string }).id)).data as { outcome: string }).outcome, 'redeem agrees').toBe('restricted');
  expect(await usedAt(hAdm), 'restricted does not spend').toBeNull();
});

test('11. leave: the leaver is out of list, reads and calls; host passes on; the last one out closes the link', async () => {
  const m = await create(sH);
  const early = new Date(Date.now() - 120_000).toISOString();
  const late = new Date(Date.now() - 60_000).toISOString();
  await addMember(m.id, A.id, early);
  await addMember(m.id, B.id, late);
  const msg = await seedMessage(m.id, H.id, `leave ${RUN}`);

  // B leaves: out everywhere; A (still in) is the control
  await ok(sB.client.rpc('circle_leave', { p_conversation: m.id }), 'B leaves');
  expect((await memberRow(m.id, B.id))!.left_at).not.toBeNull();
  expect((await myChats(sB.client)).some((c) => c.conversation_id === m.id), 'out of B\'s list').toBe(false);
  expect(await readMessages(sB.client, m.id), 'B reads nothing').toEqual([]);
  const leaverPass = await pass(B.id, m.id);
  expect(leaverPass.error?.code, 'the leaver is refused a pass').toBe('42501');
  expect(await readMessages(sA.client, m.id), 'control: A still reads').toEqual([msg]);
  const stillPass = await pass(A.id, m.id);
  expect(['42501', '55000']).not.toContain(stillPass.error?.code);
  await supabaseAdmin.from('chat_call_passes').delete().in('user_id', [A.id, B.id]);

  // the host leaves: the earliest-joined remaining member (A) becomes host
  expect((await ok<{ is_host: boolean }>(sA.client.rpc('circle_info', { p_conversation: m.id }), 'A info')).is_host, 'A is not host yet').toBe(false);
  await ok(sH.client.rpc('circle_leave', { p_conversation: m.id }), 'host leaves');
  expect((await ok<{ is_host: boolean }>(sA.client.rpc('circle_info', { p_conversation: m.id }), 'A info after')).is_host, 'host passed to A').toBe(true);

  // control: the link is alive while A is in; last one out closes it
  expect((await ok<{ state: string }>(sS.client.rpc('circle_peek', { p_code: m.code }), 'peek before')).state).toBe('can_ask');
  await ok(sA.client.rpc('circle_leave', { p_conversation: m.id }), 'last leaves');
  expect((await ok<{ state: string }>(sS.client.rpc('circle_peek', { p_code: m.code }), 'peek after')).state).toBe('gone');
  expect((await ok<{ state: string }>(sS.client.rpc('circle_ask', { p_code: m.code }), 'ask after')).state).toBe('gone');
});

test('12. review fixes: a new account takes its seat after sign-in; a block is never revealed; restricted joiners; stale links', async () => {
  const host = await mk('FixHost');
  const sHost = await signIn(host.u);
  const m = await create(sHost);
  const prepare = (email: string, h = hash(), uid = host.id, conv = m.id) =>
    supabaseAdmin.rpc('circle_invite_prepare', { p_uid: uid, p_conversation: conv, p_email: email, p_token_hash: h });
  const redeem = (h: string, uid: string) => supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: uid });
  const peekInv = async (h: string) => (await supabaseAdmin.rpc('circle_invite_peek', { p_token_hash: h })).data as { state: string; code: string | null };
  const outcome = (r: { data: unknown }) => (r.data as { outcome: string }).outcome;

  // H1: an account with no profile yet (what the press creates) gets 'pending', then the link page seats it once
  // the sign-in has made the profile.
  const email = generateTestEmail();
  const { data: au, error: ae } = await supabaseAdmin.auth.admin.createUser({ email, password: TEST_PASSWORD, email_confirm: true });
  if (ae || !au.user) throw new Error(`createUser: ${ae?.message}`);
  const newId = au.user.id;
  try {
    const h = hash();
    expect(outcome(await prepare(email, h))).toBe('send');
    const r = await redeem(h, newId);
    expect(r.error, r.error?.message).toBeNull();
    expect(outcome(r), 'no profile yet: the seat is kept, not an FK error').toBe('pending');
    expect((r.data as { code: string }).code).toBe(m.code);
    expect(await memberRow(m.id, newId), 'not a member before the profile exists').toBeNull();
    expect((await peekInv(h)).state, 'the ticket is spent').toBe('used');

    // the sign-in callback makes the profile (AuthCallbackPage); copy a test profile's shape
    const { data: tpl } = await supabaseAdmin.from('profiles').select('*').eq('id', host.id).single();
    const slug = generateTestSlug('Newcomer');
    const { error: pe } = await supabaseAdmin.from('profiles').insert({
      ...(tpl as Record<string, unknown>), id: newId, email, slug, name: `Newcomer${RUN} Tester`,
    });
    if (pe) throw new Error(`profile: ${pe.message}`);
    const sNew = await signIn({ user: au.user, email, slug, name: `Newcomer${RUN} Tester` } as TestUser);
    const first = await ok<{ state: string; conversation_id: string }>(sNew.client.rpc('circle_peek', { p_code: m.code }), 'peek seats');
    expect(first.state, 'the link page takes the kept seat').toBe('member');
    expect(first.conversation_id).toBe(m.id);
    expect((await supabaseAdmin.from('chat_circle_members').select('way').eq('conversation_id', m.id).eq('profile_id', newId).single()).data)
      .toEqual({ way: 'email' });
    const { count: pending } = await supabaseAdmin.from('chat_circle_invites').select('token_hash', { count: 'exact', head: true })
      .eq('pending_uid', newId);
    expect(pending, 'the claim is cleared').toBe(0);
    // control: someone else with no kept seat only gets can_ask
    expect((await ok<{ state: string }>(sS.client.rpc('circle_peek', { p_code: m.code }), 'stranger')).state).toBe('can_ask');
  } finally {
    await supabaseAdmin.from('chat_circle_members').delete().eq('profile_id', newId);
    await deleteTestUsers([newId]);
  }

  // M1: an address whose account has a block with the host answers and counts exactly like an unblocked one
  const blocked = await mk('FixBlocked'); const open = await mk('FixOpen');
  const { error: be } = await supabaseAdmin.from('chat_blocks').insert({ blocker_id: blocked.id, blocked_id: host.id });
  if (be) throw new Error(`block: ${be.message}`);
  for (const who of [blocked, open]) {
    const said: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await prepare(who.u.email);
      said.push(r.error ? `err:${r.error.code}` : outcome(r));
    }
    // the outcome differs only in whether mail goes out ('skip' vs 'send' never reaches the host: both answer ok)
    expect(said.slice(0, 3).every((x) => x === 'skip' || x === 'send'), `${who.first}: ${said}`).toBe(true);
    expect(said[3], `${who.first}: the 4th in an hour is refused either way`).toBe('err:54000');
  }
  const { data: skipRows } = await supabaseAdmin.from('chat_circle_invites').select('used_at').eq('email', blocked.u.email.toLowerCase());
  expect((skipRows as Array<{ used_at: string | null }>).length, 'skipped sends are recorded').toBe(3);
  expect((skipRows as Array<{ used_at: string | null }>).every((r) => r.used_at !== null), 'and never redeemable').toBe(true);

  // M2: a restricted account cannot ask through the link, and an invite to it is refused without being spent
  const R = await mk('FixRestricted');
  const sR = await signIn(R.u);
  const hR = hash();
  expect(outcome(await prepare(R.u.email, hR))).toBe('send');
  expect((await ok<{ state: string }>(sR.client.rpc('circle_peek', { p_code: m.code }), 'control peek')).state).toBe('can_ask');
  const { error: re } = await supabaseAdmin.from('account_restrictions').insert({ profile_id: R.id });
  if (re) throw new Error(`restrict: ${re.message}`);
  restricted.push(R.id);
  expect((await ok<{ state: string }>(sR.client.rpc('circle_ask', { p_code: m.code }), 'restricted ask')).state).toBe('gone');
  expect(await requestStatus(m.id, R.id)).toBeNull();
  expect((await peekInv(hR)).state).toBe('restricted');
  expect(outcome(await redeem(hR, R.id))).toBe('restricted');
  expect((await peekInv(hR)).state, 'restricted does not spend').toBe('restricted');

  // M3 + L1: a used ticket shows the link only while it is the link it was sent with; a new link clears waiters
  const W = await mk('FixWaiter'); const sW = await signIn(W.u);
  const U = await mk('FixUsed');
  const hU = hash();
  expect(outcome(await prepare(U.u.email, hU))).toBe('send');
  expect(outcome(await redeem(hU, U.id))).toBe('member');
  expect((await peekInv(hU)).code, 'control: same link').toBe(m.code);
  expect((await ok<{ state: string }>(sW.client.rpc('circle_ask', { p_code: m.code }), 'W asks')).state).toBe('waiting');
  const fresh = await ok<string>(sHost.client.rpc('circle_new_link', { p_conversation: m.id }), 'new link');
  expect(fresh).not.toBe(m.code);
  expect((await peekInv(hU)).code, 'a replaced link is never handed out').toBeNull();
  expect(await requestStatus(m.id, W.id), 'waiters on the old link are cleared').toBeNull();

  // an invite from someone who has since left puts the person on the waiting list instead of adding them
  const L = await mk('FixLeaver'); const sL = await signIn(L.u);
  const T = await mk('FixTarget');
  const m2 = await create(sL);
  await joinByLink(m2, sL, sHost);
  const hT = hash();
  expect(outcome(await prepare(T.u.email, hT, L.id, m2.id))).toBe('send');
  await ok(sL.client.rpc('circle_leave', { p_conversation: m2.id }), 'inviter leaves');
  expect(outcome(await redeem(hT, T.id))).toBe('ask');
  expect(await memberRow(m2.id, T.id)).toBeNull();
  expect(await requestStatus(m2.id, T.id)).toBe('waiting');
});

test('13. invite rows are deleted a day after they expire; a recent expiry stays', async () => {
  const host = await mk('PurgeHost');
  const m = await createAdmin(host.id);
  const day = 864e5;
  const old = hash(); const recent = hash();
  const { error } = await supabaseAdmin.from('chat_circle_invites').insert([
    { token_hash: old, conversation_id: m, email: `purge-old-${RUN}@example.com`, invited_by: host.id,
      created_at: new Date(Date.now() - 9 * day).toISOString(), expires_at: new Date(Date.now() - 2 * day).toISOString() },
    { token_hash: recent, conversation_id: m, email: `purge-recent-${RUN}@example.com`, invited_by: host.id,
      created_at: new Date(Date.now() - 7.5 * day).toISOString(), expires_at: new Date(Date.now() - 0.5 * day).toISOString() },
  ]);
  if (error) throw new Error(`seed: ${error.message}`);
  const r = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: host.id, p_conversation: m, p_email: `purge-new-${RUN}@example.com`, p_token_hash: hash() });
  expect(r.error, r.error?.message).toBeNull();
  const left = async (h: string) => (await supabaseAdmin.from('chat_circle_invites').select('token_hash').eq('token_hash', h)).data?.length;
  expect(await left(old), 'expired over a day ago: deleted').toBe(0);
  expect(await left(recent), 'control: expired under a day ago stays').toBe(1);
});

test('14. an agent cannot ask or be invited in; a Let in racing an email redeem one below the cap never passes the cap', async () => {
  const host = await mk('RaceHost');
  const sHost = await signIn(host.u);
  const m = await create(sHost);

  // agent: sign it in (a test-only password), then every way in says no
  const ag = await createTestAgentAccount();
  try {
    const { error: pwe } = await supabaseAdmin.auth.admin.updateUserById(ag.profileId, { password: TEST_PASSWORD, email_confirm: true });
    if (pwe) throw new Error(`agent password: ${pwe.message}`);
    const sAg = await signIn({ user: { id: ag.profileId }, email: ag.email, slug: ag.slug, name: ag.name } as unknown as TestUser);
    expect((await ok<{ state: string }>(sAg.client.rpc('circle_peek', { p_code: m.code }), 'agent peek')).state).toBe('gone');
    expect((await ok<{ state: string }>(sAg.client.rpc('circle_ask', { p_code: m.code }), 'agent ask')).state).toBe('gone');
    expect(await requestStatus(m.id, ag.profileId)).toBeNull();
    const skip = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: host.id, p_conversation: m.id, p_email: ag.email, p_token_hash: hash() });
    expect((skip.data as { outcome: string }).outcome, 'an invite to an agent is skipped').toBe('skip');
    const hAg = hash();
    const { error: ie } = await supabaseAdmin.from('chat_circle_invites').insert({
      token_hash: hAg, conversation_id: m.id, email: ag.email.toLowerCase(), invited_by: host.id,
      expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
    });
    if (ie) throw new Error(`seed agent invite: ${ie.message}`);
    expect(((await supabaseAdmin.rpc('circle_invite_peek', { p_token_hash: hAg })).data as { state: string }).state).toBe('restricted');
    expect(((await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: hAg, p_uid: ag.profileId })).data as { outcome: string }).outcome).toBe('restricted');
    expect(await memberRow(m.id, ag.profileId)).toBeNull();
  } finally {
    await supabaseAdmin.from('chat_circle_invites').delete().eq('email', ag.email.toLowerCase());
    await deleteTestAgentAccount(ag.profileId);
  }

  // race: cap - 1 members, one waiter, one fresh invitee; Let in and the redeem at once, twice
  for (let round = 0; round < 2; round++) {
    const r = await create(sHost);
    const cap = await capOf(sHost.client, r.id);
    for (let i = 0; i < cap - 2; i++) await addMember(r.id, (await mk(`RFill${round}${i}`)).id);
    expect(await activeCount(r.id)).toBe(cap - 1);
    const waiter = await mk(`RWait${round}`); await addRequest(r.id, waiter.id);
    const invitee = await mk(`RInv${round}`);
    const h = hash();
    const prep = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: host.id, p_conversation: r.id, p_email: invitee.u.email, p_token_hash: h });
    expect((prep.data as { outcome: string }).outcome).toBe('send');
    const [letIn, redeemed] = await Promise.all([
      sHost.client.rpc('circle_let_in', { p_conversation: r.id, p_profile: waiter.id }),
      supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: invitee.id }),
    ]);
    expect(letIn.error, letIn.error?.message).toBeNull();
    expect(redeemed.error, redeemed.error?.message).toBeNull();
    const pair = [letIn.data as string, (redeemed.data as { outcome: string }).outcome].join('/');
    expect(['ok/full', 'full/member'], `round ${round}: ${pair}`).toContain(pair);
    expect(await activeCount(r.id), 'never more than the cap').toBe(cap);
  }
});

test('15. a new link made while a new account signs in: the old link still takes that account\'s seat, and only that one', async () => {
  const host = await mk('RelinkHost');
  const sHost = await signIn(host.u);
  const stranger = await mk('RelinkStranger');
  const sStr = await signIn(stranger.u);
  const made: string[] = [];
  // an invite pressed by a brand-new account, its profile made later by the sign-in callback
  const pressNew = async (conv: string, label: string) => {
    const email = generateTestEmail();
    const { data: au, error: ae } = await supabaseAdmin.auth.admin.createUser({ email, password: TEST_PASSWORD, email_confirm: true });
    if (ae || !au.user) throw new Error(`createUser: ${ae?.message}`);
    made.push(au.user.id);
    const h = hash();
    const prep = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: host.id, p_conversation: conv, p_email: email, p_token_hash: h });
    expect((prep.data as { outcome: string }).outcome).toBe('send');
    const r = await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: au.user.id });
    expect((r.data as { outcome: string }).outcome).toBe('pending');
    const { data: tpl } = await supabaseAdmin.from('profiles').select('*').eq('id', host.id).single();
    const slug = generateTestSlug(label);
    const { error: pe } = await supabaseAdmin.from('profiles').insert({
      ...(tpl as Record<string, unknown>), id: au.user.id, email, slug, name: `${label}${RUN} Tester`,
    });
    if (pe) throw new Error(`profile: ${pe.message}`);
    return { id: au.user.id, s: await signIn({ user: au.user, email, slug, name: `${label}${RUN} Tester` } as TestUser) };
  };
  try {
    const m = await create(sHost);
    const newcomer = await pressNew(m.id, 'Relinked');
    const fresh = await ok<string>(sHost.client.rpc('circle_new_link', { p_conversation: m.id }), 'new link');
    expect(fresh).not.toBe(m.code);
    // a stranger on the old link: gone, nothing revealed
    expect((await ok<{ state: string }>(sStr.client.rpc('circle_peek', { p_code: m.code }), 'stranger old')).state).toBe('gone');
    // the newcomer, sent to the old link by the press: seated
    const got = await ok<{ state: string; conversation_id: string }>(newcomer.s.client.rpc('circle_peek', { p_code: m.code }), 'newcomer old');
    expect(got.state, 'the old link still takes the kept seat').toBe('member');
    expect(got.conversation_id).toBe(m.id);
    expect(await memberRow(m.id, newcomer.id)).not.toBeNull();
    // once seated, the old link is just an old link again
    expect((await ok<{ state: string }>(newcomer.s.client.rpc('circle_peek', { p_code: m.code }), 'newcomer again')).state).toBe('gone');

    // a meeting that filled meanwhile: the kept invite is used, the old link says it no longer works, nothing seated
    const f = await create(sHost);
    const late = await pressNew(f.id, 'RelinkLate');
    const fcap = await capOf(sHost.client, f.id);
    for (let i = 0; i < fcap - 1; i++) await addMember(f.id, (await mk(`RelFill${i}`)).id);
    expect(await activeCount(f.id)).toBe(fcap);
    await ok<string>(sHost.client.rpc('circle_new_link', { p_conversation: f.id }), 'new link f');
    expect((await ok<{ state: string }>(late.s.client.rpc('circle_peek', { p_code: f.code }), 'late old')).state).toBe('gone');
    expect(await memberRow(f.id, late.id)).toBeNull();
    expect(await activeCount(f.id), 'never more than the cap').toBe(fcap);
  } finally {
    await supabaseAdmin.from('chat_circle_members').delete().in('profile_id', made);
    await deleteTestUsers(made);
  }
});

test('16. under an old link a kept invite that cannot seat leaves nothing behind; a closed meeting never shadows an open one', async () => {
  const host = await mk('Relink2Host');
  const sHost = await signIn(host.u);
  const inviter = await mk('Relink2Inviter');
  const sInv = await signIn(inviter.u);
  const made: string[] = [];
  const newAccount = async () => {
    const email = generateTestEmail();
    const { data: au, error: ae } = await supabaseAdmin.auth.admin.createUser({ email, password: TEST_PASSWORD, email_confirm: true });
    if (ae || !au.user) throw new Error(`createUser: ${ae?.message}`);
    made.push(au.user.id);
    return { user: au.user, email };
  };
  const press = async (who: { user: { id: string }; email: string }, conv: string, by: string) => {
    const h = hash();
    const prep = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: by, p_conversation: conv, p_email: who.email, p_token_hash: h });
    expect(prep.error, `prepare: ${prep.error?.message}`).toBeNull();
    expect((prep.data as { outcome: string }).outcome).toBe('send');
    const r = await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: who.user.id });
    expect(r.error, `redeem: ${r.error?.message}`).toBeNull();
    expect((r.data as { outcome: string }).outcome).toBe('pending');
  };
  const profileAndSignIn = async (who: { user: { id: string }; email: string }, label: string) => {
    const { data: tpl } = await supabaseAdmin.from('profiles').select('*').eq('id', host.id).single();
    const slug = generateTestSlug(label);
    const { error: pe } = await supabaseAdmin.from('profiles').insert({
      ...(tpl as Record<string, unknown>), id: who.user.id, email: who.email, slug, name: `${label}${RUN} Tester`,
    });
    if (pe) throw new Error(`profile: ${pe.message}`);
    return signIn({ user: who.user, email: who.email, slug, name: `${label}${RUN} Tester` } as unknown as TestUser);
  };
  try {
    // the inviter leaves and the host makes a new link while the newcomer signs in: told 'gone', and no hidden request
    const m = await create(sInv);
    await joinByLink(m, sInv, sHost);
    const a = await newAccount();
    await press(a, m.id, inviter.id);
    await ok(sInv.client.rpc('circle_leave', { p_conversation: m.id }), 'inviter (the host) leaves');
    await ok<string>(sHost.client.rpc('circle_new_link', { p_conversation: m.id }), 'the next host makes a new link');
    const sA = await profileAndSignIn(a, 'Relink2A');
    expect((await ok<{ state: string }>(sA.client.rpc('circle_peek', { p_code: m.code }), 'old code')).state).toBe('gone');
    expect(await requestStatus(m.id, a.user.id), 'no request the person was never told about').toBeNull();
    expect(await memberRow(m.id, a.user.id)).toBeNull();

    // two kept invites: an older one to an open meeting, a newer one to a meeting since closed
    const open = await create(sHost);
    const hostB = await mk('Relink2HostB');
    const sB = await signIn(hostB.u);
    const closed = await create(sB);
    const b = await newAccount();
    await press(b, open.id, host.id);
    await press(b, closed.id, hostB.id);
    await ok(sB.client.rpc('circle_leave', { p_conversation: closed.id }), 'last leaves: closed');
    await ok<string>(sHost.client.rpc('circle_new_link', { p_conversation: open.id }), 'new link open');
    const sBn = await profileAndSignIn(b, 'Relink2B');
    const got = await ok<{ state: string; conversation_id: string }>(sBn.client.rpc('circle_peek', { p_code: open.code }), 'old code open');
    expect(got.state, 'the open meeting\'s kept seat is taken, not shadowed by the closed one').toBe('member');
    expect(got.conversation_id).toBe(open.id);
  } finally {
    await supabaseAdmin.from('chat_circle_members').delete().in('profile_id', made);
    await deleteTestUsers(made);
  }
});

test('17. an old code finds only the meeting it was handed out for; a refusal made since is never erased', async () => {
  const host = await mk('Relink3Host');
  const sHost = await signIn(host.u);
  const made: string[] = [];
  const newAccount = async () => {
    const email = generateTestEmail();
    const { data: au, error: ae } = await supabaseAdmin.auth.admin.createUser({ email, password: TEST_PASSWORD, email_confirm: true });
    if (ae || !au.user) throw new Error(`createUser: ${ae?.message}`);
    made.push(au.user.id);
    return { user: au.user, email };
  };
  const press = async (who: { user: { id: string }; email: string }, conv: string, by: string, expected: string) => {
    const h = hash();
    const prep = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: by, p_conversation: conv, p_email: who.email, p_token_hash: h });
    expect(prep.error, `prepare: ${prep.error?.message}`).toBeNull();
    expect((prep.data as { outcome: string }).outcome).toBe('send');
    const r = await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: who.user.id });
    expect(r.error, `redeem: ${r.error?.message}`).toBeNull();
    expect((r.data as { outcome: string }).outcome).toBe(expected);
  };
  const profileAndSignIn = async (who: { user: { id: string }; email: string }, label: string) => {
    const { data: tpl } = await supabaseAdmin.from('profiles').select('*').eq('id', host.id).single();
    const slug = generateTestSlug(label);
    const { error: pe } = await supabaseAdmin.from('profiles').insert({
      ...(tpl as Record<string, unknown>), id: who.user.id, email: who.email, slug, name: `${label}${RUN} Tester`,
    });
    if (pe) throw new Error(`profile: ${pe.message}`);
    return signIn({ user: who.user, email: who.email, slug, name: `${label}${RUN} Tester` } as unknown as TestUser);
  };
  try {
    // two kept invites: a typo'd code seats nothing and burns neither; each meeting's own code takes its own seat
    const a = await create(sHost);
    const hostB = await mk('Relink3HostB'); const sB = await signIn(hostB.u);
    const b = await create(sB);
    const u = await newAccount();
    await press(u, a.id, host.id, 'pending');
    await press(u, b.id, hostB.id, 'pending');
    const sU = await profileAndSignIn(u, 'Relink3U');
    expect((await ok<{ state: string }>(sU.client.rpc('circle_peek', { p_code: 'zzzz-typo' }), 'typo')).state).toBe('gone');
    expect(await memberRow(a.id, u.user.id)).toBeNull();
    expect(await memberRow(b.id, u.user.id)).toBeNull();
    const { count: kept } = await supabaseAdmin.from('chat_circle_invites').select('token_hash', { count: 'exact', head: true })
      .eq('pending_uid', u.user.id);
    expect(kept, 'both kept invites survive a typo').toBe(2);
    await ok<string>(sHost.client.rpc('circle_new_link', { p_conversation: a.id }), 'new link a');
    const gotA = await ok<{ state: string; conversation_id: string }>(sU.client.rpc('circle_peek', { p_code: a.code }), 'old code a');
    expect(gotA.state).toBe('member');
    expect(gotA.conversation_id, 'the old code of A seats in A, never in B').toBe(a.id);
    expect(await memberRow(b.id, u.user.id), 'B untouched').toBeNull();

    // a kept invite (first press), then a second invite after sign-in that puts the person on the waiting list,
    // the host declines, makes a new link: the old code of the first press must not erase the decline
    const L = await mk('Relink3Leaver'); const sL = await signIn(L.u);
    const m = await create(sL);
    await joinByLink(m, sL, sHost);
    const v = await newAccount();
    const h1 = hash(); const h2 = hash();
    for (const h of [h1, h2]) {
      const prep = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: L.id, p_conversation: m.id, p_email: v.email, p_token_hash: h });
      expect((prep.data as { outcome: string }).outcome).toBe('send');
    }
    const r1 = await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h1, p_uid: v.user.id });
    expect((r1.data as { outcome: string }).outcome, 'first press, no profile yet').toBe('pending');
    const sV = await profileAndSignIn(v, 'Relink3V');
    await ok(sL.client.rpc('circle_leave', { p_conversation: m.id }), 'inviter leaves: the other member is host');
    await ok<string>(sHost.client.rpc('circle_new_link', { p_conversation: m.id }), 'new link m');
    const r2 = await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h2, p_uid: v.user.id });
    expect((r2.data as { outcome: string }).outcome, 'second press: inviter gone, so wait').toBe('ask');
    await ok(sHost.client.rpc('circle_decline', { p_conversation: m.id, p_profile: v.user.id }), 'host declines');
    expect(await requestStatus(m.id, v.user.id)).toBe('declined');
    // control: the first press's claim is still kept when the old code is opened
    const { count: keptV } = await supabaseAdmin.from('chat_circle_invites').select('token_hash', { count: 'exact', head: true })
      .eq('pending_uid', v.user.id);
    expect(keptV).toBe(1);
    expect((await ok<{ state: string }>(sV.client.rpc('circle_peek', { p_code: m.code }), 'old code m')).state).toBe('gone');
    expect(await requestStatus(m.id, v.user.id), 'the refusal stands').toBe('declined');
  } finally {
    await supabaseAdmin.from('chat_circle_members').delete().in('profile_id', made);
    await deleteTestUsers(made);
  }
});

test('18. a person restricted after asking is hidden from the waiting list and cannot be let in', async () => {
  const host = await mk('BarHost');
  const sHost = await signIn(host.u);
  const m = await create(sHost);
  const R = await mk('BarAsker');
  const sR = await signIn(R.u);
  expect((await ok<{ state: string }>(sR.client.rpc('circle_ask', { p_code: m.code }), 'asks')).state).toBe('waiting');
  const before = await ok<Array<{ profile_id: string }>>(sHost.client.rpc('circle_waiting', { p_conversation: m.id }), 'waiting before');
  expect(before.map((w) => w.profile_id), 'control: visible before the restriction').toContain(R.id);
  restricted.push(R.id);
  const { error: re } = await supabaseAdmin.from('account_restrictions').insert({ profile_id: R.id });
  if (re) throw new Error(`restrict: ${re.message}`);
  const after = await ok<Array<{ profile_id: string }>>(sHost.client.rpc('circle_waiting', { p_conversation: m.id }), 'waiting after');
  expect(after.map((w) => w.profile_id), 'hidden once restricted').not.toContain(R.id);
  expect(await ok<string>(sHost.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: R.id }), 'let in')).toBe('gone');
  expect(await memberRow(m.id, R.id), 'never added').toBeNull();
});

test('19. a waiter restricted after asking no longer holds one of the 20 waiting places', async () => {
  test.setTimeout(240_000);
  const host = await mk('CapHost');
  const sHost = await signIn(host.u);
  const m = await create(sHost);
  const waiters: Person[] = [];
  for (let i = 0; i < 20; i += 5) {
    waiters.push(...(await Promise.all([0, 1, 2, 3, 4].map((j) => mk(`Cap${i + j}`)))));
  }
  for (const w of waiters) await addRequest(m.id, w.id);
  const N = await mk('CapNew');
  const sN = await signIn(N.u);
  expect((await ok<{ state: string }>(sN.client.rpc('circle_ask', { p_code: m.code }), 'ask at 20')).state, 'control: 20 waiting is full').toBe('full');
  restricted.push(waiters[0].id);
  const { error: re } = await supabaseAdmin.from('account_restrictions').insert({ profile_id: waiters[0].id });
  if (re) throw new Error(`restrict: ${re.message}`);
  expect((await ok<{ state: string }>(sN.client.rpc('circle_ask', { p_code: m.code }), 'ask after')).state, 'a hidden waiter frees a place').toBe('waiting');
});

test('20. an invite that falls back to asking says full when the meeting filled, and records no wait', async () => {
  test.setTimeout(240_000);
  const host = await mk('FullInvHost');
  const m = await createAdmin(host.id);
  const T = await mk('FullInvT');
  await addMember(m, T.id);
  const { error: le } = await supabaseAdmin.from('chat_circle_members').update({ left_at: new Date().toISOString() })
    .eq('conversation_id', m).eq('profile_id', T.id);
  if (le) throw new Error(`leave: ${le.message}`);
  const h = hash();
  const prep = await supabaseAdmin.rpc('circle_invite_prepare', { p_uid: host.id, p_conversation: m, p_email: T.u.email, p_token_hash: h });
  expect(prep.error, prep.error?.message).toBeNull();
  expect((prep.data as { outcome: string }).outcome).toBe('send');
  const sHostFull = await signIn(host.u);
  const cap = await capOf(sHostFull.client, m);
  const others = await Promise.all(Array.from({ length: cap - 1 }, (_, i) => mk(`FullInv${i}`)));
  for (const o of others) await addMember(m, o.id);
  expect(await activeCount(m), 'control: the meeting is full').toBe(cap);
  const r = await supabaseAdmin.rpc('circle_invite_redeem', { p_token_hash: h, p_uid: T.id });
  expect(r.error, r.error?.message).toBeNull();
  expect((r.data as { outcome: string }).outcome, 'a left member invited back into a full meeting').toBe('full');
  expect(await requestStatus(m, T.id), 'no wait recorded at the cap').toBeNull();
});

test('21. a member name with a leading space still gives a first name in the derived title', async () => {
  const host = await mk('SpHost');
  const m = await createAdmin(host.id);
  const A = await mk('SpA');
  const G = await mk('SpG');
  await addMember(m, A.id);
  await addMember(m, G.id);
  const { error } = await supabaseAdmin.from('profiles').update({ name: `  ${A.first} Tester` }).eq('id', A.id);
  if (error) throw new Error(`rename: ${error.message}`);
  const t = await ok<string>(supabaseAdmin.rpc('_chat_circle_title', { p_conversation: m, p_viewer: host.id }), 'title');
  expect(t).toBe(`${A.first}, ${G.first}`);
});

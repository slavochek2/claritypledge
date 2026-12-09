/**
 * @file p1820-meeting-add-person.spec.ts
 * @description P1820: the host adds a person to a meeting (circle_add_person), members read who is in it
 * (circle_members), and circle_never_added lists the admin ids, against the real TEST database. Each refusal sits
 * next to a passing control. The daily limit (20 rows to seed) and the full meeting (8 accounts) are left to the P1748 spec's cap test and review. No browser page.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1820-meeting-add-person.spec.ts
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { signIn, ok, refused, purgeChatFor, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

interface Person { u: TestUser; id: string; first: string }

const people: Person[] = [];
const made: string[] = []; // every chat row this file made
const restricted: string[] = []; // profiles given an account_restrictions row

let H: Person; let A: Person; let S: Person;
let sH: SignedIn; let sA: SignedIn; let sS: SignedIn;

async function mk(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  const p = { u, id: u.user.id, first };
  people.push(p);
  return p;
}

/** A meeting with `host` as its first member (service role, like P1748's createAdmin). */
async function meeting(host: Person): Promise<string> {
  const { data, error } = await supabaseAdmin.from('chat_conversations')
    .insert({ kind: 'circle', created_by: host.id }).select('id').single();
  if (error || !data) throw new Error(`insert circle: ${error?.message}`);
  const id = (data as { id: string }).id;
  made.push(id);
  const { error: me } = await supabaseAdmin.from('chat_circle_members').insert({ conversation_id: id, profile_id: host.id, way: 'host' });
  if (me) throw new Error(`insert host member: ${me.message}`);
  return id;
}

async function addMember(conv: string, uid: string): Promise<void> {
  const { error } = await supabaseAdmin.from('chat_circle_members').insert({ conversation_id: conv, profile_id: uid, way: 'link' });
  if (error) throw new Error(`addMember: ${error.message}`);
}

/** A direct chat between two people: what makes can_message_profile true for the pair. */
async function dm(a: Person, b: Person): Promise<void> {
  const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
  const { data, error } = await supabaseAdmin.from('chat_conversations')
    .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: a.id }).select('id').single();
  if (error || !data) throw new Error(`insert dm: ${error?.message}`);
  made.push((data as { id: string }).id);
}

const add = (who: SignedIn, conv: string, target: Person) =>
  who.client.rpc('circle_add_person', { p_conversation: conv, p_profile: target.id });

const members = async (who: SignedIn, conv: string) =>
  (await ok<string[]>(who.client.rpc('circle_members', { p_conversation: conv }), 'circle_members')).sort();

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1820-meeting-add-person: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  H = await mk('Hosty'); A = await mk('Amber'); S = await mk('Stranger');
  sH = await signIn(H.u); sA = await signIn(A.u); sS = await signIn(S.u);
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  const ids = people.map((p) => p.id);
  const step = async (what: string, f: () => PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await f();
    if (error) console.warn(`[p1820 cleanup] ${what}: ${error.message}`);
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

test('1. the host adds a person they can message: ok, way added by the host, listed, then member', async () => {
  const X = await mk('AddX');
  await dm(H, X);
  const conv = await meeting(H);

  expect(await ok<string>(add(sH, conv, X), 'host adds X')).toBe('ok');
  const { data: row } = await supabaseAdmin.from('chat_circle_members').select('way,added_by,left_at')
    .eq('conversation_id', conv).eq('profile_id', X.id).single();
  expect(row).toEqual({ way: 'added', added_by: H.id, left_at: null });
  expect(await members(sH, conv)).toEqual([H.id, X.id].sort());
  expect(await ok<string>(add(sH, conv, X), 'add X again')).toBe('member');
});

test('2. a non-host member cannot add (42501); circle_members is empty for a stranger, filled for a member', async () => {
  const X = await mk('AddY');
  await dm(A, X);
  await dm(H, X);
  const conv = await meeting(H);
  await addMember(conv, A.id);

  const e = await refused(add(sA, conv, X), 'member adds');
  expect(e.code).toBe('42501');
  const { data: none } = await supabaseAdmin.from('chat_circle_members').select('profile_id')
    .eq('conversation_id', conv).eq('profile_id', X.id);
  expect(none, 'the refused call added nobody').toEqual([]);

  expect(await members(sA, conv), 'control: a member lists the members').toEqual([H.id, A.id].sort());
  expect(await members(sS, conv), 'a stranger lists nobody').toEqual([]);
  // control: the host's own add goes through
  expect(await ok<string>(add(sH, conv, X), 'host adds X')).toBe('ok');
});

test('3. a block between the person and another member answers not_allowed, never blocked', async () => {
  const blockedP = await mk('BlkP'); const freeP = await mk('FreeP');
  await dm(H, blockedP); await dm(H, freeP);
  const conv = await meeting(H);
  await addMember(conv, A.id);
  const { error: be } = await supabaseAdmin.from('chat_blocks').insert({ blocker_id: blockedP.id, blocked_id: A.id });
  if (be) throw new Error(`seed block: ${be.message}`);

  const r = await ok<string>(add(sH, conv, blockedP), 'add blocked person');
  expect(r).toBe('not_allowed');
  expect(r).not.toBe('blocked');
  const { data: row } = await supabaseAdmin.from('chat_circle_members').select('profile_id')
    .eq('conversation_id', conv).eq('profile_id', blockedP.id);
  expect(row, 'the blocked person is not a member').toEqual([]);
  expect(await ok<string>(add(sH, conv, freeP), 'add unblocked person'), 'control').toBe('ok');
});

test('4. a restricted host adds nobody (not_allowed); lifted, the same add is ok', async () => {
  const Hr = await mk('RestrHost'); const sHr = await signIn(Hr.u);
  const X1 = await mk('RestrT1'); const X2 = await mk('RestrT2');
  await dm(Hr, X1); await dm(Hr, X2);
  const conv = await meeting(Hr);

  const { error: re } = await supabaseAdmin.from('account_restrictions').insert({ profile_id: Hr.id });
  if (re) throw new Error(`restrict: ${re.message}`);
  restricted.push(Hr.id);
  expect(await ok<string>(add(sHr, conv, X1), 'restricted host adds')).toBe('not_allowed');
  const { data: row } = await supabaseAdmin.from('chat_circle_members').select('profile_id')
    .eq('conversation_id', conv).eq('profile_id', X1.id);
  expect(row, 'nobody was added').toEqual([]);

  const { error: de } = await supabaseAdmin.from('account_restrictions').delete().eq('profile_id', Hr.id);
  if (de) throw new Error(`unrestrict: ${de.message}`);
  expect(await ok<string>(add(sHr, conv, X2), 'lifted host adds a fresh target'), 'control').toBe('ok');
});

test('5. someone who was a member and left is refused with left; a fresh person is ok', async () => {
  const L = await mk('Leaver'); const sL = await signIn(L.u);
  const F = await mk('FreshT');
  await dm(H, L); await dm(H, F);
  const conv = await meeting(H);
  await addMember(conv, L.id);
  await ok(sL.client.rpc('circle_leave', { p_conversation: conv }), 'L leaves');
  const { data: lrow } = await supabaseAdmin.from('chat_circle_members').select('left_at')
    .eq('conversation_id', conv).eq('profile_id', L.id).single();
  expect((lrow as { left_at: string | null }).left_at, 'L has left').not.toBeNull();

  expect(await ok<string>(add(sH, conv, L), 'add the leaver')).toBe('left');
  expect(await members(sH, conv), 'the leaver is not listed').not.toContain(L.id);
  expect(await ok<string>(add(sH, conv, F), 'add a fresh person'), 'control').toBe('ok');
});

// P1820 /finish round 2 (Gemini 5): someone the host cannot message, and the admin, whom can_message_profile lets
// through, are both refused; a messageable person in the same meeting is the control.
test('5b. a stranger the host cannot message and the admin are not_allowed; a messageable person is ok', async () => {
  const T = await mk('StrangerT');
  const C = await mk('ControlT');
  await dm(H, C);
  const conv = await meeting(H);
  expect(await ok<string>(add(sH, conv, T), 'add a stranger')).toBe('not_allowed');
  const { data: admin } = await supabaseAdmin.from('profiles').select('id').eq('is_admin', true).neq('id', H.id).limit(1).maybeSingle();
  if (admin) {
    const r = await ok<string>(sH.client.rpc('circle_add_person', { p_conversation: conv, p_profile: (admin as { id: string }).id }), 'add the admin');
    expect(r).toBe('not_allowed');
  }
  expect(await ok<string>(add(sH, conv, C), 'add a messageable person'), 'control').toBe('ok');
  expect(await members(sH, conv)).not.toContain(T.id);
});

test('6. circle_never_added returns the admin ids for a signed-in user', async () => {
  const ids = await ok<string[]>(sA.client.rpc('circle_never_added'), 'circle_never_added');
  expect(Array.isArray(ids)).toBe(true);
  const { data: admins } = await supabaseAdmin.from('profiles').select('id,is_admin').eq('is_admin', true);
  const adminIds = ((admins ?? []) as Array<{ id: string; is_admin: boolean }>).map((p) => p.id).sort();
  expect([...ids].sort()).toEqual(adminIds);
  for (const a of (admins ?? []) as Array<{ is_admin: boolean }>) expect(a.is_admin).toBe(true);
});

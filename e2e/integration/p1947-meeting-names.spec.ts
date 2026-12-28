/**
 * @file p1947-meeting-names.spec.ts
 * @description P1947 on the real TEST database: the default name of a meeting or New group as each member's own chat list
 * reads it (host alone, joins, leaves, host leaves, guests only, 28 people), the typed name, and where neither may go: the
 * link page, a kept Clarify copy, the row itself, someone who left. No browser page.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1947-meeting-names.spec.ts
 */
import { randomBytes } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { anonClient, ok, purgeChatFor, RUN, signIn, type SignedIn } from '../helpers/test-chat';
import { CURRENT_TERMS_VERSION } from '../../src/lib/constants';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

interface Meeting { id: string; code: string }
interface Person extends SignedIn { u: TestUser; first: string }

const users: string[] = [];
const guests: string[] = [];
const chats: string[] = [];
let slava: Person; let anna: Person; let ben: Person; let chris: Person;

async function person(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  users.push(u.user.id);
  return { ...(await signIn(u)), u, first };
}

async function guest(name: string): Promise<SignedIn> {
  const client = anonClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user || !data.session) throw new Error(`anonymous sign-in: ${error?.message}`);
  guests.push(data.user.id);
  await ok(client.rpc('guest_enter', { p_name: name, p_terms_version: CURRENT_TERMS_VERSION }), 'guest_enter');
  return { client, userId: data.user.id };
}

async function meeting(title: string | null = null): Promise<Meeting> {
  const r = await ok<{ conversation_id: string; code: string }>(slava.client.rpc('circle_create', { p_title: title }), 'circle_create');
  chats.push(r.conversation_id);
  return { id: r.conversation_id, code: r.code };
}

/** Asks through the link and is let in by the host: the real way in. */
async function join(m: Meeting, who: SignedIn): Promise<void> {
  await ok(who.client.rpc('circle_ask', { p_code: m.code }), 'ask');
  expect(await ok<string>(slava.client.rpc('circle_let_in', { p_conversation: m.id, p_profile: who.userId }), 'let in')).toBe('ok');
}

const leave = (m: Meeting, who: SignedIn) => ok(who.client.rpc('circle_leave', { p_conversation: m.id }), 'leave');

/** The name in this person's own chat list. */
async function nameFor(who: SignedIn, id: string): Promise<string | null | undefined> {
  const rows = await ok<Array<{ conversation_id: string; title: string | null }>>(who.client.rpc('get_my_chats'), 'get_my_chats');
  return rows.find((r) => r.conversation_id === id)?.title;
}

const stored = async (id: string) => {
  const { data, error } = await supabaseAdmin.from('chat_conversations').select('title').eq('id', id).single();
  if (error) throw new Error(error.message);
  return data.title as string | null;
};

test.beforeAll(async () => {
  test.setTimeout(240_000);
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('p1947: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  [slava, anna, ben, chris] = await Promise.all([person('Slava'), person('Anna'), person('Ben'), person('Chris')]);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  await purgeChatFor([...users, ...guests], chats);
  for (const id of guests) await supabaseAdmin.auth.admin.deleteUser(id);
  await deleteTestUsers(users);
});

test('the default follows who is in it, and everyone reads the same one', async () => {
  const m = await meeting();
  expect(await nameFor(slava, m.id)).toBe(`${slava.first}'s meeting`);

  await join(m, anna);
  for (const p of [slava, anna]) expect(await nameFor(p, m.id)).toBe(`${anna.first} & ${slava.first}`);

  await join(m, ben);
  await join(m, chris);
  for (const p of [slava, anna, ben, chris]) expect(await nameFor(p, m.id)).toBe(`${anna.first}, ${ben.first}, ${chris.first} & ${slava.first}`);

  // The transcription list reads it through the same rule; someone who left is not a member, so gets no members' names.
  const inTranscriptions = (who: SignedIn) =>
    ok<string>(supabaseAdmin.rpc('_transcribe_chat_name', { p_conversation: m.id, p_event: null, p_uid: who.userId }), 'transcription name');
  expect(await inTranscriptions(anna)).toBe(`${anna.first}, ${ben.first}, ${chris.first} & ${slava.first}`);
  await leave(m, anna);
  expect(await nameFor(slava, m.id)).toBe(`${ben.first}, ${chris.first} & ${slava.first}`);
  expect(await nameFor(anna, m.id)).toBeUndefined();
  expect(await inTranscriptions(anna)).toBe('Meeting');

  await leave(m, slava); // Ben joined first of those left, so he is the host now
  expect(await nameFor(chris, m.id)).toBe(`${chris.first} & ${ben.first}`);
  await leave(m, chris);
  expect(await nameFor(ben, m.id)).toBe(`${ben.first}'s meeting`);
  expect(await stored(m.id), 'nothing was ever stored').toBeNull();
});

test('only guests left: join order, no host; one guest alone reads just their name', async () => {
  const m = await meeting();
  const three: SignedIn[] = [];
  for (const n of ['Ana', 'Ben', 'Chris']) {
    const g = await guest(n);
    await join(m, g);
    three.push(g);
  }
  expect(await nameFor(three[0]!, m.id)).toBe(`Ana, Ben, Chris & ${slava.first}`);
  await leave(m, slava);
  for (const g of three) expect(await nameFor(g, m.id)).toBe('Ana, Ben & Chris');
  await leave(m, three[1]!);
  await leave(m, three[2]!);
  expect(await nameFor(three[0]!, m.id)).toBe('Ana');
});

test('27 others: three names, +24, and the host', async () => {
  const m = await meeting();
  await join(m, anna);
  await join(m, ben);
  await join(m, chris);
  // Each account is noted as soon as it exists, and all are waited for, so one that fails leaves none behind on TEST.
  const made = await Promise.allSettled(Array.from({ length: 24 }, async (_, i) => {
    const u = await createTestUser({ name: `Crowd${i} ${RUN}` });
    users.push(u.user.id);
    return u;
  }));
  const crowd = made.map((r) => { if (r.status === 'rejected') throw r.reason; return r.value; });
  const { error } = await supabaseAdmin.from('chat_circle_members')
    .insert(crowd.map((u) => ({ conversation_id: m.id, profile_id: u.user.id, way: 'link' })));
  if (error) throw new Error(`crowd: ${error.message}`);
  for (const p of [slava, chris]) expect(await nameFor(p, m.id)).toBe(`${anna.first}, ${ben.first}, ${chris.first} +24 & ${slava.first}`);
});

test('a typed name wins for everyone, and clearing it brings the default back', async () => {
  const m = await meeting('Product demo');
  await join(m, anna);
  for (const p of [slava, anna]) expect(await nameFor(p, m.id)).toBe('Product demo');
  await ok(slava.client.rpc('circle_rename', { p_conversation: m.id, p_title: '' }), 'clear');
  for (const p of [slava, anna]) expect(await nameFor(p, m.id)).toBe(`${anna.first} & ${slava.first}`);
});

test('a New group without a name follows the same rule', async () => {
  const r = await ok<{ conversation_id: string }>(
    slava.client.rpc('circle_create_group', { p_title: null, p_people: [{ id: anna.userId, handle: anna.u.slug }] }), 'circle_create_group');
  chats.push(r.conversation_id);
  for (const p of [slava, anna]) expect(await nameFor(p, r.conversation_id)).toBe(`${anna.first} & ${slava.first}`);
});

test('the invitation gets the typed name only; the link shows the host only', async () => {
  const prepare = async (m: Meeting) => ok<{ outcome: string; title: string | null }>(supabaseAdmin.rpc('circle_invite_prepare', {
    p_uid: slava.userId, p_conversation: m.id, p_email: `p1947-${RUN}-${randomBytes(4).toString('hex')}@example.com`, p_token_hash: randomBytes(32).toString('hex'),
  }), 'prepare');
  const secret = `Talk about ${anna.first}'s role`;
  const named = await meeting(secret);
  const unnamed = await meeting();
  await join(unnamed, anna);
  expect(await prepare(named)).toMatchObject({ outcome: 'send', title: secret });
  expect(await prepare(unnamed)).toMatchObject({ outcome: 'send', title: null });

  for (const m of [named, unnamed]) {
    const seen = [
      await ok(anonClient().rpc('circle_door', { p_code: m.code }), 'door'),
      await ok(chris.client.rpc('circle_peek', { p_code: m.code }), 'peek'),
      await ok(chris.client.rpc('circle_ask', { p_code: m.code }), 'ask'),
    ].map((x) => JSON.stringify(x));
    for (const s of seen) {
      expect(s, 'control: the host is there').toContain(slava.first);
      expect(s).not.toContain(anna.first);
      expect(s).not.toContain('Talk about');
    }
  }
});

test('a kept Clarify copy: "Meeting" when unnamed, the typed name when there is one', async () => {
  for (const [title, expected] of [[null, 'Meeting'], ['Product demo', 'Product demo']] as const) {
    const m = await meeting(title);
    await join(m, anna);
    const { data, error } = await supabaseAdmin.from('chat_messages')
      .insert({ conversation_id: m.id, author_id: slava.userId, body: 'Is this what you meant?' }).select('id').single();
    if (error) throw new Error(error.message);
    const copy = await ok<{ forward_snapshot: { conversation_title: string } }>(anna.client.rpc('clarify_chat_message', { p_source: data.id }), 'clarify');
    expect(copy.forward_snapshot.conversation_title).toBe(expected);
    expect(JSON.stringify(copy.forward_snapshot)).not.toContain(`${anna.first} & ${slava.first}`);
  }
});

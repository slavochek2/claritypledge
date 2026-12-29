/**
 * @file p1964-circle-left.spec.ts
 * @description P1964: circle_left, who was in a group or meeting and is not now. Against the real TEST server, through the
 * anon key like the app: who is listed and in which order, who is not, and who may ask. Each refusal sits next to a passing
 * control. No browser page.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1964-circle-left.spec.ts
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { anonClient, ok, refused, purgeChatFor, signIn, type SignedIn } from '../helpers/test-chat';
import { testDbSql } from '../helpers/test-db-sql';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

const TERMS = 'v2.1';
interface Meeting { conversation_id: string; code: string }
interface Left { profile_id: string; is_guest: boolean }

const users: TestUser[] = [];
const guests: string[] = [];
const chats: string[] = [];
let host: SignedIn;
let leaver: SignedIn;
let removed: SignedIn;
let outsider: SignedIn;
let guest: SignedIn;
let meeting: Meeting;

async function newGuest(name: string): Promise<SignedIn> {
  const client = anonClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) throw new Error(`anonymous sign-in: ${error?.message}`);
  guests.push(data.user.id);
  await ok(client.rpc('guest_enter', { p_name: name, p_terms_version: TERMS }), 'guest_enter');
  return { client, userId: data.user.id };
}
async function letIn(who: SignedIn) {
  await ok(who.client.rpc('circle_ask', { p_code: meeting.code }), 'ask');
  expect(await ok(host.client.rpc('circle_let_in', { p_conversation: meeting.conversation_id, p_profile: who.userId }), 'let in')).toBe('ok');
}
const leave = (who: SignedIn) => ok(who.client.rpc('circle_leave', { p_conversation: meeting.conversation_id }), 'leave');
const readLeft = (who: SignedIn) => ok<Left[]>(who.client.rpc('circle_left', { p_conversation: meeting.conversation_id }), 'circle_left');
const membersNow = async () => (await ok<string[]>(host.client.rpc('circle_members', { p_conversation: meeting.conversation_id }), 'members')).sort();

test.beforeAll(async () => {
  for (const name of ['Host', 'Leaver', 'Removed', 'Outsider']) users.push(await createTestUser({ name: `E2E ${name} P1964` }));
  host = await signIn(users[0]);
  leaver = await signIn(users[1]);
  removed = await signIn(users[2]);
  outsider = await signIn(users[3]);
  meeting = await ok<Meeting>(host.client.rpc('circle_create', {}), 'circle_create');
  chats.push(meeting.conversation_id);
  guest = await newGuest('Gia Guest');
  for (const who of [leaver, removed, guest]) await letIn(who);
});

test.afterAll(async () => {
  await purgeChatFor([...users.map((u) => u.user.id), ...guests], chats);
  for (const id of guests) await supabaseAdmin.auth.admin.deleteUser(id);
  await deleteTestUsers(users.map((u) => u.user.id));
});

test('nobody has left: empty, for a member', async () => {
  expect(await membersNow()).toEqual([host, leaver, removed, guest].map((w) => w.userId).sort()); // control: they are in it
  expect(await readLeft(host)).toEqual([]);
});

test('a guest in the meeting is refused, though they may read its members', async () => {
  expect(await ok<string[]>(guest.client.rpc('circle_members', { p_conversation: meeting.conversation_id }), 'control')).toContain(guest.userId);
  const e = (await refused(guest.client.rpc('circle_left', { p_conversation: meeting.conversation_id }), 'a guest asks who left')) as { code?: string; hint?: string };
  expect(e.code).toBe('42501');
  expect(e.hint).toBe('p1809_guest');
});

test('left, removed and call ended are all listed, most recent first; only the guest is marked; members are unchanged', async () => {
  await leave(leaver);
  expect(await ok(host.client.rpc('circle_remove', { p_conversation: meeting.conversation_id, p_profile: removed.userId }), 'remove')).toBe('ok');
  // What _held_call_ended writes when the call ends (as in p1809-held-accounts.spec.ts).
  await testDbSql(`UPDATE public.chat_circle_members SET left_at = now() WHERE conversation_id = '${meeting.conversation_id}' AND profile_id = '${guest.userId}'`);

  const rows = await readLeft(host);
  expect(rows.map((r) => [r.profile_id, r.is_guest])).toEqual([[guest.userId, true], [removed.userId, false], [leaver.userId, false]]);
  expect(rows.map((r) => Object.keys(r).sort())[0], 'it does not say which way, nor when').toEqual(['is_guest', 'profile_id']);
  expect(await membersNow()).toEqual([host.userId]);
  expect(await ok(host.client.rpc('circle_guests', { p_conversation: meeting.conversation_id }), 'guests')).toEqual([]);
  // The names the list shows: a member reads a departed guest's profile.
  const { data } = await host.client.from('profiles').select('id,name').eq('id', guest.userId);
  expect(data).toEqual([{ id: guest.userId, name: 'Gia Guest' }]);
});

test('nobody outside the meeting reads it: not a stranger, not the people who left, not a signed-out visitor', async () => {
  expect(await readLeft(host), 'control').toHaveLength(3);
  expect(await readLeft(outsider)).toEqual([]);
  expect(await readLeft(leaver)).toEqual([]);
  expect(await readLeft(removed)).toEqual([]);
  expect((await refused(guest.client.rpc('circle_left', { p_conversation: meeting.conversation_id }), 'the guest who left')).code).toBe('42501');
  expect((await refused(anonClient().rpc('circle_left', { p_conversation: meeting.conversation_id }), 'signed out')).code).toBe('42501');
  // The table itself stays closed.
  await refused(host.client.from('chat_circle_members').select('profile_id').eq('conversation_id', meeting.conversation_id), 'the table');
});

test('someone who came back is only among the members, and reads the list again', async () => {
  await letIn(leaver);
  expect((await readLeft(host)).map((r) => r.profile_id)).toEqual([guest.userId, removed.userId]);
  expect(await membersNow()).toEqual([host.userId, leaver.userId].sort());
  expect(await readLeft(leaver)).toHaveLength(2);
});

test('the 100 most recent, no more', async () => {
  // Seats that ended long ago, for any profiles there are: they give no access, and go with this chat. The later the id, the
  // more recent: neither the ids' own order nor the order they were written in passes for the right one.
  const [{ n }] = (await testDbSql(`WITH old AS (
      INSERT INTO public.chat_circle_members (conversation_id, profile_id, joined_at, left_at, way)
      SELECT '${meeting.conversation_id}', p.id, now() - interval '3 days', now() - interval '1 day' - (row_number() OVER (ORDER BY p.id DESC)) * interval '1 minute', 'link'
        FROM (SELECT id FROM public.profiles ORDER BY id LIMIT 130) p
      ON CONFLICT DO NOTHING RETURNING 1)
    SELECT count(*)::int AS n FROM old`)) as Array<{ n: number }>;
  expect(n, 'control: more than the limit').toBeGreaterThan(105);
  const rows = await readLeft(host);
  expect(rows).toHaveLength(100);
  expect(rows.slice(0, 2).map((r) => r.profile_id)).toEqual([guest.userId, removed.userId]);
  // The answer has no times: the order is checked against the seats themselves.
  const seats = (await testDbSql(`SELECT profile_id, extract(epoch FROM left_at)::float8 AS at FROM public.chat_circle_members
    WHERE conversation_id = '${meeting.conversation_id}' AND left_at IS NOT NULL`)) as Array<{ profile_id: string; at: number }>;
  expect(rows.map((r) => r.profile_id)).toEqual(seats.sort((a, b) => b.at - a.at).slice(0, 100).map((s) => s.profile_id));
});

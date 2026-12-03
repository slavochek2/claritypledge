/**
 * @file P1774: get_my_chats never picks a removed listening-round line as a chat's last message.
 * CONTROLS: a deleted ordinary message, another removed system line and a live round line are still picked.
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestOrganization, createTestMembership, deleteTestOrganization, type TestOrganization } from '../helpers/test-organization';
import { signIn, ok, purgeChatFor, RUN, type SignedIn } from '../helpers/test-chat';

let org: TestOrganization;
const users: TestUser[] = [];
let sA: SignedIn;
let dm: string;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  org = await createTestOrganization({ name: `P1774 org ${RUN}` });
  for (const n of ['A', 'B']) {
    const u = await createTestUser({ name: `P1774${n} ${RUN}` });
    users.push(u);
    await createTestMembership(org.id, u.user.id);
  }
  sA = await signIn(users[0]!);
  dm = await ok<string>(sA.client.rpc('start_dm', { p_other: users[1]!.user.id }), 'start dm');
});

test.afterAll(async () => {
  await purgeChatFor(users.map((u) => u.user.id));
  for (const u of users) await deleteTestUser(u.user.id);
  if (org) await deleteTestOrganization(org.id);
});

const base = Date.now() - 60_000;
async function line(second: number, over: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.from('chat_messages')
    .insert({ conversation_id: dm, author_id: users[1]!.user.id, body: 'words', kind: 'message', created_at: new Date(base + second * 1000).toISOString(), ...over })
    .select('id').single();
  if (error) throw error;
  return data.id as string;
}
async function lastId() {
  const rows = await ok<{ conversation_id: string; last_message_id: string; last_body: string | null }[]>(sA.client.rpc('get_my_chats'), 'get_my_chats');
  const row = rows.find((r) => r.conversation_id === dm);
  expect(row).toBeDefined();
  return row!.last_message_id;
}

test('the last message skips a removed round line and nothing else', async () => {
  const gone = { body: null, deleted_at: new Date().toISOString() };
  const first = await line(1, {});
  expect(await lastId()).toBe(first);
  await line(2, { ...gone, system_kind: 'listening_round' });
  expect(await lastId()).toBe(first);
  const deleted = await line(3, gone);
  expect(await lastId()).toBe(deleted);
  const otherSystem = await line(4, { ...gone, system_kind: 'call' });
  expect(await lastId()).toBe(otherSystem);
  const live = await line(5, { body: '{"v":1}', system_kind: 'listening_round' });
  expect(await lastId()).toBe(live);
});

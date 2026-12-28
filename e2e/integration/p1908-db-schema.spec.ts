/**
 * @file p1908-db-schema.spec.ts
 * @description P1908: the breakout-room functions on TEST, each called as its real caller (the signed-in host, a signed-in
 * member, an outsider, or the service role as call-pass does). No browser page. The rules in depth (deadlines, sweep, threads,
 * cleanup split) are in scripts/test-p1908-breakouts.sh, which runs in a rolled-back transaction.
 *
 * Migrations covered: 20261226161039_p1908_breakout_rooms, 20261226162135_p1908_breakout_actions,
 * 20261226164244_p1908_back_to_main, 20261226165127_p1908_pass_seat.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1908-db-schema.spec.ts
 */
// e2e-exclusive: shares the TEST server's call sweep (a running call is ended by it when nobody is connected).
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { RUN, purgeChatFor, signIn, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const users: TestUser[] = [];
let host: SignedIn;
let member: SignedIn;
let outsider: SignedIn;
let conv = '';
let call = '';

interface Copy { session: string; rev: number; open: boolean; choose: boolean; rooms: { id: string; name: string; root: string }[]; people: Record<string, { assigned: string | null; current: string | null; prompt: boolean; seat: number }> }

async function rpc(c: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await c.rpc(fn, args);
  return { data: data as unknown, code: error?.code ?? null, message: error?.message ?? null };
}
/** What call-pass does for a signed-in person. */
const pass = (who: SignedIn, room: string | null) => rpc(supabaseAdmin, 'chat_call_issue_pass', { p_uid: who.userId, p_conversation: conv, p_session: randomUUID(), p_room: room });
async function copy(): Promise<Copy> {
  const { data, error } = await supabaseAdmin.from('chat_calls').select('breakout').eq('id', call).single();
  if (error) throw new Error(`read the copy: ${error.message}`);
  return data.breakout as Copy;
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) throw new Error('p1908-db-schema: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  for (const l of ['RoomH', 'RoomM', 'RoomO']) users.push(await createTestUser({ name: `${l} ${RUN}` }));
  [host, member, outsider] = [await signIn(users[0]), await signIn(users[1]), await signIn(users[2])];
  const made = await rpc(host.client, 'circle_create', {});
  if (made.code) throw new Error(`circle_create: ${made.message}`);
  conv = (made.data as { conversation_id: string }).conversation_id;
  const steps = [
    supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv),
    supabaseAdmin.from('chat_circle_members').insert({ conversation_id: conv, profile_id: member.userId, way: 'added' }),
    supabaseAdmin.from('chat_call_allow').insert([host, member].map((p) => ({ user_id: p.userId }))),
    supabaseAdmin.from('plan_exempt').insert({ user_id: host.userId }), // Premium
  ];
  for (const s of steps) { const { error } = await s; if (error) throw new Error(`setup: ${error.message}`); }
  for (const who of [host, member]) { const r = await pass(who, null); if (r.code) throw new Error(`join: ${r.code} ${r.message}`); }
  const { data, error } = await supabaseAdmin.from('chat_calls').select('id').eq('conversation_id', conv).is('ended_at', null).single();
  if (error) throw new Error(`the call: ${error.message}`);
  call = data.id;
});

test.afterAll(async () => {
  const ids = users.map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  if (!ids.length) return;
  await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  await supabaseAdmin.from('plan_exempt').delete().in('user_id', ids);
  await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
  await purgeChatFor(ids);
  await deleteTestUsers(ids);
});

test('the tables are closed to clients', async () => {
  for (const t of ['chat_breakout_sessions', 'chat_breakout_rooms', 'chat_breakout_people', 'chat_breakout_stays']) {
    const { data, error } = await host.client.from(t).select('*').limit(1);
    expect(error !== null || (data ?? []).length === 0, `${t} is not readable by the host`).toBe(true);
  }
  expect((await rpc(host.client, 'chat_call_issue_pass', { p_uid: host.userId, p_conversation: conv, p_session: randomUUID(), p_room: null })).code).not.toBeNull();
});

test('only the host opens rooms, and only the host is offered them', async () => {
  const args = { p_call: call, p_rooms: [{ name: 'Red' }, { name: 'Blue' }], p_people: { [member.userId]: 0 }, p_seconds: null, p_choose: false }; // off: the strict rule, for the next test
  expect((await rpc(host.client, 'chat_call_host_view', { p_call: call })).data).toMatchObject({ breakout: 'ok' });
  expect((await rpc(member.client, 'chat_call_breakout_open', args)).code).toBe('42501');
  expect((await rpc(outsider.client, 'chat_call_breakout_open', args)).code).toBe('42501');
  expect((await rpc(host.client, 'chat_call_breakout_open', args)).code).toBeNull();
  expect((await rpc(host.client, 'chat_call_breakout_open', args)).code).toBe('CC041');
  const c = await copy();
  expect([c.open, c.rooms.map((r) => r.name)]).toEqual([true, ['Red', 'Blue']]);
  expect(c.people[member.userId]).toMatchObject({ assigned: c.rooms[0].id, current: null, prompt: true });
  const { data } = await member.client.from('chat_messages').select('id, system_kind').eq('id', c.rooms[0].root).single();
  expect(data?.system_kind).toBe('breakout_room');
});

test('a pass goes only to a room the person was given; every pass has its own number', async () => {
  const c = await copy();
  expect((await pass(member, c.rooms[1].id)).code).not.toBeNull();
  const before = c.people[member.userId].seat;
  expect((await pass(member, c.rooms[0].id)).code).toBeNull();
  expect((await copy()).people[member.userId]).toMatchObject({ current: c.rooms[0].id, prompt: false, seat: before + 1 });
  expect((await pass(member, c.rooms[0].id)).code).toBeNull(); // the same room from another device
  expect((await copy()).people[member.userId].seat).toBe(before + 2);
  expect((await pass(member, call)).code).toBeNull(); // the call's own id: back to the main room
  expect((await copy()).people[member.userId].current).toBeNull();
});

test('the switch lets a person choose a room; only the host turns it, and off the server refuses', async () => {
  const c = await copy();
  const turn = (who: SignedIn, on: boolean) => rpc(who.client, 'chat_call_breakout_choose', { p_call: call, p_on: on });
  for (const who of [member, outsider]) expect((await turn(who, true)).code).toBe('42501');
  expect((await copy()).choose).toBe(false); // as it was opened
  expect((await turn(host, true)).code).toBeNull();
  expect((await copy()).choose).toBe(true);
  expect((await pass(member, c.rooms[1].id)).code).toBeNull();
  expect((await turn(host, false)).code).toBeNull();
  expect((await copy()).people[member.userId].current).toBe(c.rooms[1].id); // nobody is moved
  expect((await pass(member, c.rooms[0].id)).code).not.toBeNull();
  expect((await pass(member, call)).code).toBeNull();
});

test('edit, not now and close; then the rooms take nobody', async () => {
  let c = await copy();
  expect((await rpc(member.client, 'chat_call_breakout_edit', { p_call: call, p_rooms: c.rooms, p_people: {}, p_timer: false, p_seconds: null })).code).toBe('42501');
  expect((await rpc(host.client, 'chat_call_breakout_edit', { p_call: call, p_rooms: c.rooms.map((r) => ({ id: r.id, name: r.name })), p_people: { [member.userId]: 1 }, p_timer: false, p_seconds: null })).code).toBeNull();
  c = await copy();
  expect(c.people[member.userId]).toMatchObject({ assigned: c.rooms[1].id, prompt: true });
  expect((await rpc(member.client, 'chat_call_breakout_prompt', { p_call: call })).code).toBeNull();
  expect((await copy()).people[member.userId].prompt).toBe(false);
  expect((await pass(member, c.rooms[1].id)).code).toBeNull();

  expect((await rpc(member.client, 'chat_call_breakout_close', { p_call: call, p_now: true })).code).toBe('42501');
  expect((await rpc(host.client, 'chat_call_breakout_close', { p_call: call, p_now: true })).code).toBeNull();
  expect((await pass(member, c.rooms[1].id)).code).not.toBeNull();
  expect((await pass(member, call)).code).toBeNull();
  expect((await copy()).open).toBe(false);
});

test('rooms opened without a word about the switch let people choose', async () => {
  expect((await rpc(host.client, 'chat_call_breakout_open', { p_call: call, p_rooms: [{ name: 'Red' }, { name: 'Blue' }], p_people: {}, p_seconds: null })).code).toBeNull();
  const c = await copy();
  expect([c.open, c.choose]).toEqual([true, true]);
  expect((await pass(member, c.rooms[1].id)).code).toBeNull(); // nobody gave them this room
});

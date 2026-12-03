/**
 * @file p1750-calls-go-live.spec.ts
 * @description P1750: the P1711 go-live migration against TEST. The founder-only gate is lifted, every dm/group/event chat has
 * calls on and no mirror chat does, a BEFORE INSERT trigger gives every new chat the right value (any creating path),
 * a mirror chat can never be switched on (CHECK), and the rollback (founder_only = true) stops the offer and the pass for
 * a member who is not on the allow list while an allow-listed member keeps both. No browser page, no pass is printed.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1750-calls-go-live.spec.ts
 */
// e2e-exclusive: writes the chat_call_settings singleton (founder_only) for the whole server.
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import {
  createTestOrganization, createTestMembership, deleteTestOrganization, type TestOrganization,
} from '../helpers/test-organization';
import { createTestEvent, deleteTestEvent, type TestEvent } from '../helpers/test-event';
import { signIn, RUN, purgeChatFor, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

let A: TestUser; // allow-listed in the rollback test
let B: TestUser; // never allow-listed
let C: TestUser; // second side of an admin-inserted dm
let M: TestUser; // owner of an admin-inserted mirror chat
let sa: SignedIn;
let sb: SignedIn;
let orgShared: TestOrganization | undefined; // A and B share it so start_dm is allowed
let orgGroup: TestOrganization | undefined; // fresh org for the admin-inserted group chat
let event: TestEvent | undefined;
let appDm = '';
const made: string[] = []; // every chat row this file inserted
let founderOnlyBefore: boolean | null = null;
/** When P1750's migration was applied to TEST (2026-12-01); chats created before it were backfilled. */
const MIGRATED_AT = '2026-12-01T00:00:00Z';

const settings = () => supabaseAdmin.from('chat_call_settings');

async function readFounderOnly(): Promise<boolean> {
  const { data, error } = await settings().select('founder_only').eq('id', true).single();
  if (error || !data) throw new Error(`settings read: ${error?.message}`);
  return data.founder_only as boolean;
}

async function insertChat(row: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabaseAdmin.from('chat_conversations').insert(row).select('id').single();
  if (error || !data) throw new Error(`insert chat ${String(row.kind)}: ${error?.message}`);
  const id = (data as { id: string }).id;
  made.push(id);
  return id;
}

async function callsOf(id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from('chat_conversations').select('calls_enabled').eq('id', id).single();
  if (error || !data) throw new Error(`read chat: ${error?.message}`);
  return data.calls_enabled as boolean;
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1750-calls-go-live: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `GoLiveA ${RUN}` });
  B = await createTestUser({ name: `GoLiveB ${RUN}` });
  C = await createTestUser({ name: `GoLiveC ${RUN}` });
  M = await createTestUser({ name: `GoLiveM ${RUN}` });
  orgShared = await createTestOrganization({ name: `GoLive shared org ${RUN}` });
  await createTestMembership(orgShared.id, A.user.id);
  await createTestMembership(orgShared.id, B.user.id);
  orgGroup = await createTestOrganization({ name: `GoLive group org ${RUN}` });
  event = await createTestEvent(A.user.id);
  sa = await signIn(A);
  sb = await signIn(B);
  founderOnlyBefore = await readFounderOnly();
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  const failures: string[] = [];
  const step = async (name: string, fn: () => PromiseLike<{ error: { message: string } | null } | undefined>) => {
    try {
      const r = await fn();
      if (r && r.error) failures.push(name);
    } catch {
      failures.push(name);
    }
  };
  // Put the gate back to the value read before the tests (review round 1: never force it open on a server where it was on).
  if (founderOnlyBefore !== null) {
    const prior = founderOnlyBefore;
    await step('founder_only', () => settings().update({ founder_only: prior }).eq('id', true));
  }
  const ids = [A, B, C, M].filter(Boolean).map((u) => u.user.id);
  if (ids.length) await step('allow list', () => supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  await step('chats', () => purgeChatFor(ids, [...made, appDm].filter(Boolean)));
  if (ids.length) await step('mirror chats', () => supabaseAdmin.from('chat_conversations').delete().eq('kind', 'mirror').in('owner_id', ids));
  if (orgShared) {
    const id = orgShared.id;
    await step('shared org chat', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    await step('shared org', () => deleteTestOrganization(id));
  }
  if (orgGroup) {
    const id = orgGroup.id;
    await step('group org chat', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    await step('group org', () => deleteTestOrganization(id));
  }
  if (event) {
    const id = event.id;
    await step('event chat', () => supabaseAdmin.from('chat_conversations').delete().eq('event_id', id));
    await step('event', () => deleteTestEvent(id));
  }
  for (const [i, u] of [A, B, C, M].entries()) {
    if (u) await step(`user ${i + 1}`, () => deleteTestUser(u.user.id));
  }
  if (failures.length) throw new Error(`p1750 cleanup failed at: ${failures.join(', ')}`);
});

test('a. after the migration the gate is lifted and every chat is in the right state', async () => {
  expect(founderOnlyBefore, 'founder_only is false after the migration').toBe(false);
  const { count: off, error: e1 } = await supabaseAdmin.from('chat_conversations')
    .select('id', { count: 'exact', head: true }).in('kind', ['dm', 'group', 'event']).eq('calls_enabled', false)
    // Only chats that existed when the migration ran: later chats belong to other specs, which may switch their own off.
    .lt('created_at', MIGRATED_AT);
  expect(e1).toBeNull();
  expect(off, 'dm/group/event chats from before the migration with calls off').toBe(0);
  const { count: on, error: e2 } = await supabaseAdmin.from('chat_conversations')
    .select('id', { count: 'exact', head: true }).eq('kind', 'mirror').eq('calls_enabled', true);
  expect(e2).toBeNull();
  expect(on, 'mirror chats with calls on').toBe(0);
});

test('b. a new chat of each kind gets calls on, except mirror; a dm made through start_dm too', async () => {
  const [lo, hi] = [A.user.id, C.user.id].sort();
  const dm = await insertChat({ kind: 'dm', dm_user_a: lo, dm_user_b: hi });
  const group = await insertChat({ kind: 'group', org_id: orgGroup!.id });
  const ev = await insertChat({ kind: 'event', event_id: event!.id });
  const mirror = await insertChat({ kind: 'mirror', owner_id: M.user.id });
  expect([await callsOf(dm), await callsOf(group), await callsOf(ev), await callsOf(mirror)]).toEqual([true, true, true, false]);

  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  appDm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  if (!appDm) throw new Error('could not resolve conversation id');
  expect(await callsOf(appDm), 'dm from start_dm').toBe(true);
});

test('c. a mirror chat can never have calls: an update is rejected, an insert is forced off', async () => {
  const { data: mirror } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'mirror').eq('owner_id', M.user.id).single();
  const id = (mirror as { id: string }).id;
  const { error } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', id);
  expect(error, 'the constraint rejects the update').not.toBeNull();
  expect(error?.code).toBe('23514');
  expect(error?.message).toContain('chat_conversations_mirror_no_calls');
  expect(await callsOf(id)).toBe(false);

  // An insert naming calls_enabled = true never reaches the constraint: the trigger sets it first (design: it overrides).
  const mirror2Owner = await createTestUser({ name: `GoLiveM2 ${RUN}` });
  try {
    const forced = await insertChat({ kind: 'mirror', owner_id: mirror2Owner.user.id, calls_enabled: true });
    expect(await callsOf(forced), 'insert with true is forced to false').toBe(false);
  } finally {
    await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'mirror').eq('owner_id', mirror2Owner.user.id);
    await deleteTestUser(mirror2Owner.user.id);
  }
});

test('d. rollback: founder_only = true stops the offer and the pass for a non-allow-listed member, not for an allow-listed one', async () => {
  expect(appDm, 'test b made the direct chat this test needs').not.toBe('');
  expect(founderOnlyBefore, 'the gate was read before the tests, so it can be put back').not.toBeNull();
  const { error: ae } = await supabaseAdmin.from('chat_call_allow').insert({ user_id: A.user.id });
  if (ae) throw new Error(`allow: ${ae.message}`);
  const issue = (uid: string) => supabaseAdmin.rpc('chat_call_issue_pass', {
    p_uid: uid, p_conversation: appDm, p_session: crypto.randomUUID(),
  });
  let restoreError: string | null = null; // thrown after the cleanup, never from inside it (no-unsafe-finally)
  try {
    // Gate open: B is offered the call control (control for the closed case below).
    const open = await sb.client.rpc('chat_call_offered', { p_conversation: appDm });
    expect(open.error).toBeNull();
    expect(open.data, 'B is offered calls while the gate is open').toBe(true);

    const { error: se } = await settings().update({ founder_only: true }).eq('id', true);
    if (se) throw new Error(`set founder_only: ${se.message}`);
    expect(await callsOf(appDm), 'the chat keeps its switch on').toBe(true);

    const offB = await sb.client.rpc('chat_call_offered', { p_conversation: appDm });
    expect(offB.error).toBeNull();
    expect(offB.data, 'B (not on the list) is not offered').toBe(false);
    const offA = await sa.client.rpc('chat_call_offered', { p_conversation: appDm });
    expect(offA.error).toBeNull();
    expect(offA.data, 'A (on the list) is offered').toBe(true);

    const refusedB = await issue(B.user.id);
    expect(refusedB.error?.code, 'B gets not_open (CC001) at the pass').toBe('CC001');
    const { count } = await supabaseAdmin.from('chat_call_passes').select('id', { count: 'exact', head: true }).eq('user_id', B.user.id);
    expect(count, 'no pass row for B').toBe(0);
    // A is past the founder gate: in a direct chat the next rule is "not answered" (CC012, P1711 D18), and a TEST sweep
    // outage gives CC003; any other error fails.
    const forA = await issue(A.user.id);
    expect([null, 'CC012', 'CC003'], `A's pass: ${forA.error?.code ?? 'ok'}`).toContain(forA.error ? forA.error.code : null);
  } finally {
    const { error } = await settings().update({ founder_only: founderOnlyBefore as boolean }).eq('id', true);
    restoreError = error ? error.message : null;
    await supabaseAdmin.from('chat_call_passes').delete().in('user_id', [A.user.id, B.user.id]);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', appDm);
  }
  if (restoreError) throw new Error(`restore founder_only: ${restoreError}`);
  expect(await readFounderOnly(), 'gate restored').toBe(founderOnlyBefore);
});

test('e. gate open: two members who were never on the allow list ring, answer and both get a pass from the function', async () => {
  expect(appDm, 'test b made the direct chat this test needs').not.toBe('');
  expect(await readFounderOnly(), 'the gate is open').toBe(false);
  const { count } = await supabaseAdmin.from('chat_call_allow').select('user_id', { count: 'exact', head: true }).in('user_id', [B.user.id, C.user.id]);
  expect(count, 'B and C are not on the list').toBe(0);
  // Test d put A on the list; take A off so neither caller is on it.
  const { error: de } = await supabaseAdmin.from('chat_call_allow').delete().eq('user_id', A.user.id);
  expect(de).toBeNull();
  const pass = async (s: SignedIn) => {
    const { data } = await s.client.auth.getSession();
    const r = await fetch(`${SUPABASE_URL}/functions/v1/call-pass`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: process.env.VITE_SUPABASE_ANON_KEY ?? '',
        Authorization: `Bearer ${data.session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ conversationId: appDm }),
    });
    const body = (await r.json()) as { reason?: string; token?: string };
    return { status: r.status, reason: body.reason, hasToken: typeof body.token === 'string' };
  };
  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: appDm, p_video: false });
  expect(rang.error).toBeNull();
  const ring = rang.data as { status?: string; call_id?: string };
  expect(ring.status).toBe('ringing');
  try {
    const accepted = await sb.client.rpc('chat_call_respond', { p_call: ring.call_id, p_action: 'accept' });
    expect(accepted.error).toBeNull();
    expect(await pass(sb)).toEqual({ status: 200, reason: undefined, hasToken: true });
    expect(await pass(sa)).toEqual({ status: 200, reason: undefined, hasToken: true });
  } finally {
    await sa.client.rpc('chat_call_respond', { p_call: ring.call_id, p_action: 'hang_up' });
    await supabaseAdmin.from('chat_call_passes').delete().in('user_id', [A.user.id, B.user.id]);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', appDm);
  }
});

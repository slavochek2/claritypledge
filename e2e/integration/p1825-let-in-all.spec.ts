/**
 * @file p1825-let-in-all.spec.ts
 * @description P1825: "Admit all" is one server batch, public.circle_let_in_all, against the real TEST database. It lets
 * the people in in the order given through circle_let_in's own rules, stops at the first 'full', answers one result per
 * person tried, and refuses anyone who is not the host (rolling the whole batch back). Each refusal sits next to a passing
 * control. No browser page.
 *
 * Run: npx playwright test e2e/integration/p1825-let-in-all.spec.ts
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { signIn, ok, refused, purgeChatFor, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 300_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

interface Person { u: TestUser; id: string }
interface Batch { profile: string; result: string }

const people: Person[] = [];
const made: string[] = [];
let host: Person; let member: Person;
let sHost: SignedIn; let sMember: SignedIn;

async function mk(label: string): Promise<Person> {
  const u = await createTestUser({ name: `${label}${RUN} Tester` });
  const p = { u, id: u.user.id };
  people.push(p);
  return p;
}

/** A meeting made by `who` through the real circle_create. */
async function create(who: SignedIn): Promise<string> {
  const r = await ok<{ conversation_id: string }>(who.client.rpc('circle_create', {}), 'circle_create');
  made.push(r.conversation_id);
  return r.conversation_id;
}

async function addMember(conv: string, uid: string): Promise<void> {
  const { error } = await supabaseAdmin.from('chat_circle_members').insert({ conversation_id: conv, profile_id: uid, way: 'link' });
  if (error) throw new Error(`addMember: ${error.message}`);
}

async function addRequest(conv: string, uid: string): Promise<void> {
  const { error } = await supabaseAdmin.from('chat_circle_requests').insert({ conversation_id: conv, profile_id: uid, status: 'waiting' });
  if (error) throw new Error(`addRequest: ${error.message}`);
}

async function isMember(conv: string, uid: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from('chat_circle_members').select('profile_id')
    .eq('conversation_id', conv).eq('profile_id', uid).is('left_at', null).maybeSingle();
  return data !== null;
}

async function activeCount(conv: string): Promise<number> {
  const { count } = await supabaseAdmin.from('chat_circle_members').select('profile_id', { count: 'exact', head: true })
    .eq('conversation_id', conv).is('left_at', null);
  return count ?? 0;
}

/** The meeting size limit as the server has it now; never hardcoded, another branch changes it. */
async function readCap(): Promise<number> {
  const { data, error } = await supabaseAdmin.rpc('_circle_cap');
  if (error || typeof data !== 'number') throw new Error(`cannot read the cap (select public._circle_cap()): ${error?.message ?? String(data)}`);
  return data;
}

const letInAll = (who: SignedIn, conv: string, profiles: string[]) =>
  who.client.rpc('circle_let_in_all', { p_conversation: conv, p_profiles: profiles });

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1825-let-in-all: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  host = await mk('AllHost'); member = await mk('AllMember');
  sHost = await signIn(host.u); sMember = await signIn(member.u);
});

test.afterAll(async () => {
  test.setTimeout(300_000);
  const ids = people.map((p) => p.id);
  if (made.length) await purgeChatFor([], made);
  if (ids.length) {
    await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
    await supabaseAdmin.from('chat_blocks').delete().in('blocker_id', ids);
    await supabaseAdmin.from('chat_blocks').delete().in('blocked_id', ids);
    await purgeChatFor(ids);
  }
  const gone = await deleteTestUsers(people.map((p) => p.id)); // one batch (metered rule 1)
  if (gone.failed) throw new Error(`p1825 cleanup: ${gone.failed} user(s) not deleted`);
});

test('a. three waiters: three ok in the order given, and all three are members', async () => {
  const conv = await create(sHost);
  const w = [await mk('AllW1'), await mk('AllW2'), await mk('AllW3')];
  for (const p of w) await addRequest(conv, p.id);
  const order = [w[2].id, w[0].id, w[1].id]; // an order that is not the creation order
  const out = await ok<Batch[]>(letInAll(sHost, conv, order), 'circle_let_in_all');
  expect(out).toEqual(order.map((profile) => ({ profile, result: 'ok' })));
  for (const p of w) expect(await isMember(conv, p.id), 'member').toBe(true);
});

test('b. one seat left and two waiters: ok then full, the meeting ends exactly at the cap, the second still waits', async () => {
  const cap = await readCap();
  const conv = await create(sHost);
  for (let i = 0; i < cap - 2; i++) await addMember(conv, (await mk(`AllFill${i}`)).id); // host + fillers = cap - 1
  expect(await activeCount(conv)).toBe(cap - 1);
  const [x, y] = [await mk('AllX'), await mk('AllY')];
  await addRequest(conv, x.id); await addRequest(conv, y.id);
  const out = await ok<Batch[]>(letInAll(sHost, conv, [x.id, y.id]), 'circle_let_in_all');
  expect(out.map((r) => r.result)).toEqual(['ok', 'full']);
  expect(await activeCount(conv)).toBe(cap);
  expect(await isMember(conv, y.id), 'the one after full is not let in').toBe(false);
  const { data } = await supabaseAdmin.from('chat_circle_requests').select('status').eq('conversation_id', conv).eq('profile_id', y.id).single();
  expect((data as { status: string }).status).toBe('waiting');
});

test('c. a waiter blocked with a member is "blocked"; the others in the batch are still processed', async () => {
  const conv = await create(sHost);
  await addMember(conv, member.id);
  const [blocked, fine1, fine2] = [await mk('AllBlk'), await mk('AllOk1'), await mk('AllOk2')];
  for (const p of [blocked, fine1, fine2]) await addRequest(conv, p.id);
  await ok(sMember.client.rpc('block_user', { p_other: blocked.id }), 'member blocks the waiter');
  const out = await ok<Batch[]>(letInAll(sHost, conv, [fine1.id, blocked.id, fine2.id]), 'circle_let_in_all');
  expect(out.map((r) => r.result)).toEqual(['ok', 'blocked', 'ok']);
  expect(await isMember(conv, blocked.id)).toBe(false);
  expect(await isMember(conv, fine1.id)).toBe(true);
  expect(await isMember(conv, fine2.id)).toBe(true);
});

test('d. a member who is not the host is refused (42501) and nobody is admitted; the host passes as control', async () => {
  const conv = await create(sHost);
  await addMember(conv, member.id);
  const [w1, w2] = [await mk('AllD1'), await mk('AllD2')];
  await addRequest(conv, w1.id); await addRequest(conv, w2.id);
  const err = await refused(letInAll(sMember, conv, [w1.id, w2.id]), 'non-host circle_let_in_all');
  expect(err.code).toBe('42501');
  expect(await isMember(conv, w1.id)).toBe(false);
  expect(await isMember(conv, w2.id)).toBe(false);
  const out = await ok<Batch[]>(letInAll(sHost, conv, [w1.id, w2.id]), 'host circle_let_in_all');
  expect(out.map((r) => r.result)).toEqual(['ok', 'ok']);
});

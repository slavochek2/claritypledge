/**
 * @file p1805-call-rate-limits.spec.ts
 * @description P1805: the call limits against TEST, called as the real callers (a signed-in person's ring RPC, the
 * deployed `call-pass` function). The unanswered-ring rule per chat (5 since the chat's last answered call, within
 * 15 minutes), the distinct-calls rate (6 different calls in 5 minutes), and the wait a ring refusal names.
 * Time is moved by shifting this file's own rows back, never by waiting: moving a row back d seconds is the same as
 * the clock moving on d seconds, for every rule that compares it with now().
 *
 * Run: npx playwright test --project=integration e2e/integration/p1805-call-rate-limits.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks (as e2e/p1711-chat-calls.spec.ts).
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from '../helpers/test-organization';
import { signIn, RUN, adminConversation, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

let A: TestUser;
let B: TestUser;
let sa: SignedIn;
let sb: SignedIn;
let org: TestOrganization | undefined;
let dm = '';
let group = '';
/** The wait the first refusal named, carried into the next test. */
let firstWait = 0;

type Ring = { ok: true; id: string } | { ok: false; code: string | undefined; wait: number | null };

/** A ring as the signed-in person, read the way the client reads it: the call id, or the refusal's code and wait. */
async function ring(s: SignedIn): Promise<Ring> {
  const { data, error } = await s.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  if (error) {
    const d = (error as { details?: unknown }).details;
    return { ok: false, code: error.code, wait: typeof d === 'string' && /^\d+$/.test(d) ? Number(d) : null };
  }
  const r = data as { status?: string; call_id?: string };
  expect(r.status, 'a ring that goes through is ringing').toBe('ringing');
  return { ok: true, id: r.call_id as string };
}

async function respond(s: SignedIn, id: string, action: 'cancel' | 'accept' | 'decline' | 'hang_up') {
  const { error } = await s.client.rpc('chat_call_respond', { p_call: id, p_action: action });
  if (error) throw new Error(`respond ${action}: ${error.message}`);
}

const ENDINGS = ['cancelled', 'declined', 'missed'] as const;
type Ending = (typeof ENDINGS)[number];

/** One unanswered ring by `caller` to `callee`, ended the way asked: the caller cancels, the person called declines, or
 *  the person called hangs up while it rings (missed, D17). The row's end reason is checked, so the mix is real. */
async function unanswered(caller: SignedIn, callee: SignedIn, ending: Ending = 'cancelled'): Promise<string> {
  const r = await ring(caller);
  if (!r.ok) throw new Error(`ring refused: ${r.code} wait=${r.wait}`);
  if (ending === 'cancelled') await respond(caller, r.id, 'cancel');
  else await respond(callee, r.id, ending === 'declined' ? 'decline' : 'hang_up');
  const { data } = await supabaseAdmin.from('chat_calls').select('end_reason, answered_at').eq('id', r.id).single();
  expect(data, `ring ended ${ending}`).toMatchObject({ end_reason: ending, answered_at: null });
  return r.id;
}

/** Puts an ended call `ago` ms in the past (answered 5 s after it started when `answered`). */
async function place(id: string, ago: number, answered = false) {
  const start = Date.now() - ago;
  const at = (ms: number) => new Date(start + ms).toISOString();
  const { error } = await supabaseAdmin.from('chat_calls').update({
    started_at: at(0), ends_at: at(3_600_000), ring_until: at(45_000), ended_at: at(answered ? 60_000 : 20_000),
    ...(answered ? { answered_at: at(5_000), rang_at: at(1_000) } : {}),
  }).eq('id', id);
  if (error) throw new Error(`place: ${error.message}`);
}

const shiftable = ['started_at', 'ends_at', 'ring_until', 'rang_at', 'answered_at', 'ended_at'] as const;
/** Moves every call row in these chats `s` seconds into the past, keeping their order and gaps. */
async function shift(conversations: string[], s: number) {
  const { data, error } = await supabaseAdmin.from('chat_calls').select(`id, ${shiftable.join(', ')}`).in('conversation_id', conversations);
  if (error) throw new Error(`shift read: ${error.message}`);
  for (const row of (data ?? []) as unknown as Array<Record<string, string | null>>) {
    const next: Record<string, string> = {};
    for (const k of shiftable) {
      const v = row[k];
      if (v) next[k] = new Date(Date.parse(v) - s * 1000).toISOString();
    }
    const { error: e } = await supabaseAdmin.from('chat_calls').update(next).eq('id', row.id as string);
    if (e) throw new Error(`shift: ${e.message}`);
  }
}

function expectTooMany(r: Ring): number {
  expect(r.ok, 'the ring is refused').toBe(false);
  if (r.ok) return 0;
  expect(r.code).toBe('CC007');
  expect(r.wait, 'the refusal names a wait in whole seconds').not.toBeNull();
  expect(r.wait!).toBeGreaterThanOrEqual(1);
  return r.wait!;
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1805-call-rate-limits: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `RateA ${RUN}` });
  B = await createTestUser({ name: `RateB ${RUN}` });
  // On the founder-only list too, so the run does not depend on the server's founder_only value.
  const { error: allowErr } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (allowErr) throw new Error(`allow: ${allowErr.message}`);
  org = await createTestOrganization({ name: `Rate org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  sa = await signIn(A);
  sb = await signIn(B);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  const { error: e1 } = await sa.client.rpc('get_my_chats');
  if (e1) throw new Error(`get_my_chats: ${e1.message}`);
  group = await adminConversation('group', { org_id: org.id });
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).in('id', [dm, group]);
  if (e2) throw new Error(`switch on: ${e2.message}`);
});

test.afterAll(async () => {
  const failures: string[] = [];
  const step = async (name: string, q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) failures.push(`${name}: ${error.message}`);
  };
  // This file's chats only; deleting a call cascades its passes.
  const chats = [dm, group].filter(Boolean);
  if (chats.length) await step('calls', supabaseAdmin.from('chat_calls').delete().in('conversation_id', chats));
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (ids.length) await step('allow list', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  if (dm) await step('dm chat', supabaseAdmin.from('chat_conversations').delete().eq('id', dm));
  if (org) {
    const id = org.id;
    await step('org chat', supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    await step('org', supabaseAdmin.from('organization').delete().eq('id', id));
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id);
  if (failures.length) throw new Error(`p1805 cleanup failed at: ${failures.join('; ')}`);
});

test('1. four unanswered rings, an answered call, then five more are all let through; the sixth is refused with a wait (AC1, AC2, AC5)', async () => {
  // Each ring is moved 10-12 minutes back once it ends: inside the 15-minute ring window, outside the 5-minute rate
  // window, so only the unanswered-ring rule can refuse here.
  for (let i = 0; i < 4; i++) await place(await unanswered(sa, sb, ENDINGS[i % 3]), 12 * 60_000 - i * 10_000);
  const r = await ring(sa);
  if (!r.ok) throw new Error(`the answered call's ring was refused: ${r.code}`);
  await respond(sb, r.id, 'accept');
  await respond(sa, r.id, 'hang_up');
  await place(r.id, 11 * 60_000, true);
  // Under the old rule (3 per 15 minutes, no reset) the first of these was already refused.
  // Cancelled, declined and missed rings all count (the spec's "any mix").
  for (let i = 0; i < 5; i++) await place(await unanswered(sa, sb, ENDINGS[i % 3]), 10 * 60_000 - i * 10_000);
  firstWait = expectTooMany(await ring(sa));
  // The oldest of the five since the answer started 10 minutes ago and leaves the window 5 minutes from now: 300 s and
  // the server's added second, with a few seconds of test time either side.
  expect(firstWait).toBeGreaterThanOrEqual(290);
  expect(firstWait).toBeLessThanOrEqual(305);
});

test('2. a missed or declined call-back does not let the ring through; waiting the time it names does (AC2, AC5)', async () => {
  await unanswered(sb, sa, 'missed');
  expectTooMany(await ring(sa));
  await unanswered(sb, sa, 'declined');
  expectTooMany(await ring(sa));
  // Control first: 30 seconds short of the named wait, the ring is still refused, and names what is left.
  await shift([dm], firstWait - 30);
  const left = expectTooMany(await ring(sa));
  expect(left).toBeLessThanOrEqual(35);
  // Then exactly the time named: let through.
  await shift([dm], left);
  const ok = await ring(sa);
  expect(ok.ok, 'after the named wait the ring is let through').toBe(true);
  if (ok.ok) await respond(sa, ok.id, 'cancel');
});

test('3. an answered call-back resets the count (AC2)', async () => {
  expectTooMany(await ring(sa)); // precondition: five unanswered again
  const back = await ring(sb);
  if (!back.ok) throw new Error(`the call-back was refused: ${back.code}`);
  await respond(sa, back.id, 'accept');
  await respond(sb, back.id, 'hang_up');
  const ok = await ring(sa);
  expect(ok.ok, 'an answered call in the chat lets the next ring through').toBe(true);
  if (ok.ok) await respond(sa, ok.id, 'cancel');
});

/** Moves this person's passes `s` seconds into the past (the call rows are left alone). */
async function shiftPasses(userId: string, s: number) {
  const { data, error } = await supabaseAdmin.from('chat_call_passes').select('id, issued_at').eq('user_id', userId);
  if (error) throw new Error(`shift passes read: ${error.message}`);
  for (const row of (data ?? []) as Array<{ id: string; issued_at: string }>) {
    const { error: e } = await supabaseAdmin.from('chat_call_passes')
      .update({ issued_at: new Date(Date.parse(row.issued_at) - s * 1000).toISOString() }).eq('id', row.id);
    if (e) throw new Error(`shift passes: ${e.message}`);
  }
}

/** An ended call in the group chat, started by `by` `agoS` seconds ago. */
async function endedGroupCall(by: string, agoS: number): Promise<string> {
  const at = (ms: number) => new Date(Date.now() - agoS * 1000 + ms).toISOString();
  const { data, error } = await supabaseAdmin.from('chat_calls').insert({
    conversation_id: group, started_by: by, started_at: at(0), ends_at: at(3_600_000), ended_at: at(10_000), end_reason: 'empty',
  }).select('id').single();
  if (error || !data) throw new Error(`seed call: ${error?.message}`);
  return (data as { id: string }).id;
}

async function seedPass(callId: string, userId: string, agoS: number) {
  const { error } = await supabaseAdmin.from('chat_call_passes')
    .insert({ call_id: callId, user_id: userId, issued_at: new Date(Date.now() - agoS * 1000).toISOString() });
  if (error) throw new Error(`seed pass: ${error.message}`);
}

/** Moves everything earlier out of every window, so only what a test makes here counts. */
async function clearWindows() {
  await shift([dm, group], 20 * 60);
  for (const u of [A, B]) await shiftPasses(u.user.id, 20 * 60);
}

async function passFor(s: SignedIn, conversationId: string) {
  const { data: session } = await s.client.auth.getSession();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/call-pass`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.session?.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId }),
  });
  return { status: res.status, reason: res.status === 200 ? null : ((await res.json()) as { reason?: string }).reason };
}

test('4. six different calls in 5 minutes refuse a seventh, for a ring and for a pass; waiting the named time lets it through (AC4, AC5)', async () => {
  await clearWindows();
  // Six calls B has a pass for. The first has an older pass too: a call is dated by its LATEST pass, so the oldest
  // call is the one at 110 s, and the wait is 190 s (300 - 110), plus the added second.
  const calls: string[] = [];
  for (let i = 0; i < 6; i++) {
    const id = await endedGroupCall(A.user.id, 30 * 60);
    calls.push(id);
    await seedPass(id, B.user.id, i === 0 ? 20 : 60 + (i - 1) * 10 + (i === 5 ? 10 : 0));
  }
  await seedPass(calls[0]!, B.user.id, 280);
  const wait = expectTooMany(await ring(sb));
  expect(wait).toBeGreaterThanOrEqual(180);
  expect(wait).toBeLessThanOrEqual(195);
  // The deployed pass function refuses a new group call the same way (its reason, not the wait).
  expect(await passFor(sb, group)).toEqual({ status: 403, reason: 'too_many' });
  // Control: exactly the named time later, the ring is let through.
  await shiftPasses(B.user.id, wait);
  const ok = await ring(sb);
  expect(ok.ok, 'after the named wait the seventh call is let through').toBe(true);
  if (ok.ok) await respond(sb, ok.id, 'cancel');
});

test('5. the 12-pass backstop refuses a ring with a wait, and waiting it lets the ring through (AC4, AC5)', async () => {
  await clearWindows();
  // Twelve passes on ONE call: one different call, so only the backstop can refuse. Oldest at 140 s: wait 160 s + 1.
  const id = await endedGroupCall(A.user.id, 30 * 60);
  for (let i = 0; i < 12; i++) await seedPass(id, B.user.id, 30 + i * 10);
  const wait = expectTooMany(await ring(sb));
  expect(wait).toBeGreaterThanOrEqual(150);
  expect(wait).toBeLessThanOrEqual(165);
  await shiftPasses(B.user.id, wait);
  const ok = await ring(sb);
  expect(ok.ok, 'after the named wait the ring is let through').toBe(true);
  if (ok.ok) await respond(sb, ok.id, 'cancel');
});

test('6. calls a person started count against their next ring and a pass that starts a call, never against joining a call they answered (review F1, round 2)', async () => {
  await clearWindows();
  // A started six calls in the last 2 minutes and holds no pass for any of them (rings nobody answered).
  for (let i = 0; i < 6; i++) await endedGroupCall(A.user.id, 60 + i * 10);
  expectTooMany(await ring(sa));
  // A pass that would START a new call (the group has none running) counts them too (S2; round 2 review).
  expect(await passFor(sa, group)).toEqual({ status: 403, reason: 'too_many' });
  // B calls A back and A answers: A's pass for that call is let through. Before the fix the six started calls refused it,
  // after the Accept, a dead end for the person called.
  const back = await ring(sb);
  if (!back.ok) throw new Error(`the call-back was refused: ${back.code}`);
  await respond(sa, back.id, 'accept');
  try {
    expect(await passFor(sa, dm)).toEqual({ status: 200, reason: null });
  } finally {
    await respond(sb, back.id, 'hang_up');
  }
});

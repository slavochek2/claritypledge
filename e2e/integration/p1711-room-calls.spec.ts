/**
 * @file p1711-room-calls.spec.ts
 * @description P1711: the call server end to end against TEST. The deployed `call-pass` function and the database's
 * pass rules (founder-only list, month line, rate, one call per chat, refusal reasons), and the scheduled sweep
 * running by itself through the database scheduler: it records a successful run and ends a call nobody joined.
 * A chat deleted mid-call keeps its call, unlinked, so the call's records survive and the sweep can end it.
 * No browser page. The pass is never printed: assertions touch statuses, reasons, ids and decoded claims only.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1711-room-calls.spec.ts
 */
// e2e-exclusive: writes the month's call counter (one row for the whole server) and waits on the shared sweep.
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from '../helpers/test-organization';
import { signIn, RUN, adminConversation, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const PASS_URL = `${SUPABASE_URL}/functions/v1/call-pass`;

let A: TestUser;
let B: TestUser;
let sa: SignedIn;
let sb: SignedIn;
let org: TestOrganization | undefined;
/** The chat the pass tests call in: the organization's group chat (review round 2, Codex 13: since D18 a pass in a
 *  direct chat never starts a call, so these tests need a chat where one does). */
let conv = '';
/** The direct chat between A and B, for test 12. */
let dm = '';
let callId = '';
// Every call this file started: a deleted chat no longer deletes its calls (P1711 r3), so cleanup deletes them by id.
const calls = new Set<string>();

async function jwtOf(s: SignedIn): Promise<string> {
  const { data } = await s.client.auth.getSession();
  if (!data.session) throw new Error('no session');
  return data.session.access_token;
}

async function callPass(jwt: string | null, body: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...extra };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  const res = await fetch(PASS_URL, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text); } catch { /* leave empty */ }
  return { status: res.status, json };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- decoded claims are read field by field
function decode(token: string): Record<string, any> {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
  } catch {
    throw new Error('the pass is not a decodable token');
  }
}

function expectReason(r: { status: number; json: Record<string, unknown> }, reason: string) {
  expect(r.status).toBe(403);
  expect(r.json.error).toBe('refused');
  expect(r.json.reason).toBe(reason);
  expect('token' in r.json).toBe(false);
}

const month = () => new Date().toISOString().slice(0, 7) + '-01';

async function sweepState() {
  const { data, error } = await supabaseAdmin.from('chat_call_sweep_state').select('last_ok_at, last_run_at').single();
  if (error) throw new Error(`sweep state: ${error.message}`);
  return data as { last_ok_at: string | null; last_run_at: string | null };
}

/** P1750: the server's founder_only value before this file set it to true; null until read. */
let priorFounderOnly: boolean | null = null;
let heldLease: string | null = null;
/** Test 5's month counter, owed back once it is set to the line (review round 20, Codex 4): afterAll puts it back first. */
let meterOwed: { month: string; minutes: number } | null = null;
/** Test 5's write of the line, settled or not (review round 21, Codex 2): afterAll waits for it before putting back. */
let meterWrite: Promise<unknown> | null = null;
/** Rejects once `ms` pass, so one stalled request cannot spend a test's whole time limit. */
const within = <T,>(p: PromiseLike<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  // Review round 21 (Gemini 1): the timer is cleared once either side settles, so no 10-second timer outlives the answer.
  return Promise.race([Promise.resolve(p), late]).finally(() => clearTimeout(timer));
};
const putMeterBack = async (o: { month: string; minutes: number }): Promise<string | null> => {
  try {
    const { error } = await within(supabaseAdmin.from('chat_call_meter').update({ minutes: o.minutes }).eq('month', o.month), 10_000);
    return error ? error.message : null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

/**
 * Takes (or gives back) the sweep's lease, so no sweep run acts on the state a test makes for a few minutes. It waits
 * for a running sweep's lease (55 s) to lapse rather than overwrite it, and gives back only the lease it took (Opus,
 * review round 5: overwriting a live run's lease made that run's next step refuse). The 5 s margin covers this
 * machine's clock running ahead of the database's. The lease lasts 300 s, longer than any test that holds it (8b:
 * 240 s), so it cannot lapse mid-test (Gemini, review round 6). Returns the lease id held.
 */
async function holdSweep(on: boolean): Promise<string> {
  const state = () => supabaseAdmin.from('chat_call_sweep_state');
  if (!on) {
    if (!heldLease) return '';
    const { error } = await state().update({ lease_id: null, lease_until: null }).eq('id', true).eq('lease_id', heldLease);
    if (error) throw new Error(`sweep lease: ${error.message}`);
    heldLease = null;
    return '';
  }
  const id = crypto.randomUUID();
  const deadline = Date.now() + 70_000;
  for (;;) {
    const lapsed = new Date(Date.now() - 5_000).toISOString();
    const { data, error } = await state()
      .update({ lease_id: id, lease_until: new Date(Date.now() + 300_000).toISOString() })
      .eq('id', true).or(`lease_until.is.null,lease_until.lt.${lapsed}`).select('id');
    if (error) throw new Error(`sweep lease: ${error.message}`);
    if (data && data.length) {
      heldLease = id;
      return id;
    }
    if (Date.now() > deadline) throw new Error('sweep lease: a sweep run held it for over 70 s');
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1711-room-calls: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  // P1750: calls are open to everyone on the server (founder_only = false), but test 1 covers the founder-only period.
  // The prior value is read first and put back in afterAll.
  const { data: gate, error: gateErr } = await supabaseAdmin.from('chat_call_settings').select('founder_only').eq('id', true).single();
  if (gateErr || !gate) throw new Error(`read founder_only: ${gateErr?.message}`);
  priorFounderOnly = (gate as { founder_only: boolean }).founder_only;
  const { error: setErr } = await supabaseAdmin.from('chat_call_settings').update({ founder_only: true }).eq('id', true);
  if (setErr) throw new Error(`set founder_only: ${setErr.message}`);
  A = await createTestUser({ name: `RoomCallA ${RUN}` });
  B = await createTestUser({ name: `RoomCallB ${RUN}` });
  // A direct chat needs a shared reason; a shared organisation is one.
  org = await createTestOrganization({ name: `Room call org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  sa = await signIn(A);
  sb = await signIn(B);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  if (!dm) throw new Error('could not resolve conversation id');
  // The organization's group chat is created on a member's first chat-list read.
  const { error: e1 } = await sa.client.rpc('get_my_chats');
  if (e1) throw new Error(`get_my_chats: ${e1.message}`);
  conv = await adminConversation('group', { org_id: org.id });
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).in('id', [conv, dm]);
  if (e2) throw new Error(`switch on: ${e2.message}`);
});

// Review round 14 (GLM 8): a test's own `finally` cleanup that fails is logged at once and fails the run in afterAll, so a
// row left behind on the shared TEST server is never silent.
const tidyFailures: string[] = [];
/** Test 8's stale sweep time, marked BEFORE the write so a lost response or a timeout still restores it (review round 16,
 *  Opus L3). The restore is conditional on the stale value, so it is a no-op when the write never applied or a real
 *  sweep has succeeded since. */
let staleSweep: { from: string | null; to: string } | null = null;
const restoreSweepTime = (s: { from: string | null; to: string }) =>
  supabaseAdmin.from('chat_call_sweep_state').update({ last_ok_at: s.from }).eq('id', true).eq('last_ok_at', s.to);
/** True when the cleanup step worked. */
async function tidy(name: string, q: PromiseLike<{ error: { message: string } | null }>): Promise<boolean> {
  const { error } = await q;
  if (!error) return true;
  tidyFailures.push(name);
  console.error(`p1711 cleanup ${name} failed: ${error.message}`);
  return false;
}

test.afterAll(async () => {
  test.setTimeout(240_000);
  const failures: string[] = [...tidyFailures];
  const stuck = staleSweep;
  if (stuck) {
    const { error } = await restoreSweepTime(stuck).then((r) => r, (e: Error) => ({ error: e }));
    const earlier = failures.indexOf('test 8 sweep time');
    if (error && earlier < 0) failures.push('test 8 sweep time');
    else if (!error && earlier >= 0) failures.splice(earlier, 1); // test 8's own put-back failed; this one worked
  }
  // Test 5 stopped before its put-back finished (review round 20, Codex 4): put the month back before the lease goes, or
  // leave the lease to lapse rather than free the sweep onto a month at its line.
  const owed = meterOwed;
  if (owed) {
    // Review round 21 (Codex 2): a test stopped mid-write can see its write commit after a put-back; wait for it first.
    // A write still unanswered after 30 s may yet land, so the lease is then left to lapse whatever the put-back says.
    const landed = meterWrite === null || await within(meterWrite.then(() => true, () => true), 30_000).catch(() => false);
    const err = await putMeterBack(owed);
    if (err === null && landed) meterOwed = null;
    else {
      failures.push('test 5 month counter');
      console.error(`p1711 afterAll: set chat_call_meter.minutes back to ${owed.minutes} for ${owed.month}: ${err ?? 'its write never answered'}`);
      heldLease = null;
    }
  }
  // A test stopped mid-way (timeout, abort) may still hold the sweep's lease; give back only our own (Gemini, round 6).
  await holdSweep(false).catch(() => undefined);
  const step = async (name: string, fn: () => PromiseLike<{ error: { message: string } | null } | undefined>) => {
    try {
      const r = await fn();
      if (r && r.error) failures.push(name);
    } catch {
      failures.push(name);
    }
  };
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  // The month counter is not touched here: test 5 puts back what it read, and this run's calls credit nothing (no
  // engine connection is made), so overwriting it would discard minutes other runs credited meanwhile (Opus L9).
  // P1711 r3: a deleted chat leaves its calls (unlinked), so delete them first; that cascades passes and seen rows.
  if (calls.size) await step('calls', () => supabaseAdmin.from('chat_calls').delete().in('id', [...calls]));
  if (ids.length) await step('allow list', () => supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  // The sweep deletes any engine room left behind.
  if (dm) await step('dm chat', () => supabaseAdmin.from('chat_conversations').delete().eq('id', dm));
  if (org) {
    const id = org.id;
    await step('org chat', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    // Deleting the org row cascades its memberships (P1193: never delete membership rows first).
    await step('org', () => supabaseAdmin.from('organization').delete().eq('id', id));
  }
  for (const [i, u] of [A, B].entries()) {
    if (u) await step(`user ${i + 1}`, () => deleteTestUser(u.user.id));
  }
  if (priorFounderOnly !== null) {
    await step('founder_only', () => supabaseAdmin.from('chat_call_settings').update({ founder_only: priorFounderOnly }).eq('id', true));
  }
  if (failures.length) throw new Error(`p1711-room-calls cleanup failed at: ${failures.join(', ')}`);
});

test('1. founder-only period: a member not on the list is refused with not_open', async () => {
  expectReason(await callPass(await jwtOf(sa), { conversationId: conv }), 'not_open');
  // P1711 r4 (Gemini F-06, round 3): the client's call control read agrees with the pass function.
  expect((await sa.client.rpc('chat_call_offered', { p_conversation: conv })).data).toBe(false);
  const { count } = await supabaseAdmin.from('chat_calls').select('id', { count: 'exact', head: true }).eq('conversation_id', conv);
  expect(count).toBe(0);
});

test('2. on the list: a pass for a fresh call room, valid until the sooner of 5 minutes and the call end', async () => {
  const { error } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (error) throw new Error(`allow: ${error.message}`);
  const r = await callPass(await jwtOf(sa), { conversationId: conv });
  expect(r.status).toBe(200);
  callId = r.json.callId as string;
  expect(typeof callId).toBe('string');
  calls.add(callId);
  const c = decode(r.json.token as string);
  expect(c.sub === A.user.id).toBe(true);
  expect(c.video.room === `test-call-${callId.toLowerCase()}`).toBe(true);
  expect(c.video.room.includes(conv.toLowerCase())).toBe(false);
  expect(c.exp - c.nbf).toBe(300);
  expect(c.exp <= (r.json.endsAt as number)).toBe(true);
  expect(typeof c.attributes?.session === 'string' && c.attributes.session.length === 36).toBe(true);
  expect(c.video.canUpdateOwnMetadata).toBe(false);

  const { data: call } = await supabaseAdmin.from('chat_calls').select('conversation_id, started_at, ends_at, ended_at').eq('id', callId).single();
  expect(call?.conversation_id === conv).toBe(true);
  expect(call?.ended_at).toBeNull();
  const minutes = (Date.parse(call!.ends_at as string) - Date.parse(call!.started_at as string)) / 60_000;
  expect(minutes).toBe(45); // P1822: the starter's plan caps the call, and these two are on Free (P1787's 180 is the most any call gets). P1892: 45 (was 90)
});

test('3. the other member joins the same call; each member reads it, an outsider cannot', async () => {
  const r = await callPass(await jwtOf(sb), { conversationId: conv });
  expect(r.status).toBe(200);
  expect(r.json.callId === callId).toBe(true);
  const { data: seenByB } = await sb.client.from('chat_calls').select('id').eq('conversation_id', conv);
  expect((seenByB ?? []).length).toBe(1);
  const C = await createTestUser({ name: `RoomCallC ${RUN}` });
  try {
    const sc = await signIn(C);
    // P1711 r4: the call control is offered to a member on the list and not to an outsider.
    expect((await sb.client.rpc('chat_call_offered', { p_conversation: conv })).data).toBe(true);
    const offeredC = await sc.client.rpc('chat_call_offered', { p_conversation: conv });
    expect(offeredC.error).toBeNull();
    expect(offeredC.data).toBe(false);
    const { data: seenByC } = await sc.client.from('chat_calls').select('id').eq('conversation_id', conv);
    expect((seenByC ?? []).length).toBe(0);
    const { error } = await sc.client.from('chat_call_passes').select('id').limit(1);
    expect(error !== null).toBe(true);
  } finally {
    await deleteTestUser(C.user.id);
  }
});

test('4. the sweep refuses a caller without its secret', async () => {
  const r = await callPass(null, { mode: 'sweep' }, { Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'x-cron-secret': 'not-the-secret' });
  expect(r.status).toBe(401);
});

test('5. the month line refuses a new call with month_used, never a rejoin, and lifting it lets the call start', async () => {
  // P1892: the app-wide month refuses only NEW calls: the running call is still joined, and no call ends as 'budget'.
  // P1711 r4 (Opus L9): the sweep is held off so it cannot act between the steps; the counter is put back to the value
  // read just before, not to the run's start.
  await holdSweep(true);
  // Review round 7 (Gemini 4): the counter is put back in `finally`, before the sweep is released, so a failed pass
  // request cannot leave the month used up for other runs on TEST.
  let was: { minutes: number; mb: number } | null = null;
  let restoreError: string | null = null; // thrown after the cleanup, never from inside it (no-unsafe-finally)
  const m0 = month(); // review round 12 (Codex 9): one month for set and restore, even across a month boundary
  try {
    const { data: m, error: e0 } = await supabaseAdmin.from('chat_call_meter').select('minutes, mb').eq('month', m0).maybeSingle();
    // Review round 13 (Codex 7): a failed read is not an absent row; nothing is written without a true snapshot.
    if (e0) throw new Error(`meter snapshot: ${e0.message}`);
    was = (m as { minutes: number; mb: number } | null) ?? { minutes: 0, mb: 0 };
    meterOwed = { month: m0, minutes: was.minutes }; // before the write, so a lost answer or a timeout still puts it back
    // Promise.resolve runs the query once; the same promise is awaited here and, if the test stops, in afterAll.
    const write = Promise.resolve(supabaseAdmin.from('chat_call_meter').upsert({ month: m0, minutes: 4500, mb: was.mb }));
    meterWrite = write;
    const { error } = await write;
    if (error) throw new Error(`meter: ${error.message}`);
    // P1892: the running call is joined as usual.
    const rejoin = await callPass(await jwtOf(sa), { conversationId: conv });
    expect(rejoin.status, 'a running call is never refused for the month').toBe(200);
    expect(rejoin.json.callId).toBe(callId);
    // With no call running in the chat (this one is set aside for a moment), the same request is a new call: refused.
    const pause = await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('id', callId);
    if (pause.error) throw new Error(`pause call: ${pause.error.message}`);
    try {
      expectReason(await callPass(await jwtOf(sa), { conversationId: conv }), 'month_used');
    } finally {
      await tidy('test 5 call reopen', supabaseAdmin.from('chat_calls').update({ ended_at: null, end_reason: null }).eq('id', callId));
    }
  } finally {
    // Review round 19 (Codex 2): released only once the counter is back. A put-back that keeps failing leaves the sweep
    // held off until its 300-second lease lapses.
    // Review round 20 (Codex 4): each try gives up after 10 s (85 s for all six), and a test stopped before they end
    // leaves `meterOwed` for afterAll, which puts it back before it gives the lease back.
    const owed = meterOwed;
    let restored = !owed;
    for (let i = 0; owed && !restored && i < 6; i++) {
      if (i) await new Promise((r) => setTimeout(r, 5_000));
      restoreError = await putMeterBack(owed);
      restored = restoreError === null;
    }
    if (restored) {
      meterOwed = null;
      restoreError = null;
      await holdSweep(false);
    } else {
      // Review round 12 (Codex 9): shown even when the test body already failed and its error is the one thrown.
      console.error(`p1711 test 5: meter restore failed 6 times; set chat_call_meter.minutes back to ${was?.minutes} for ${m0} ` +
        `within 300 s, while the sweep is still held off: ${restoreError}`);
      heldLease = null; // left to lapse: afterAll must not free it early either
    }
  }
  if (restoreError) throw new Error(`meter restore: ${restoreError}`);
  const r = await callPass(await jwtOf(sa), { conversationId: conv });
  expect(r.status).toBe(200);
  // P1711 r3: follow the pass's call. P1892: it is the running one; the line ends no call.
  expect(r.json.callId).toBe(callId);
  callId = r.json.callId as string;
  calls.add(callId);
});

test('6. rejoining one call is not a new call: 12 passes in 5 minutes are let through, the 13th is refused with too_many', async () => {
  // P1805 S2 changed this test: the rate counts DIFFERENT calls (6 in 5 minutes), so rejoining the same call no longer
  // spends it; a backstop of 12 passes in 5 minutes still counts every pass. The old test asserted the 7th pass on one
  // call was refused, which is the rule the founder hit on rejoins. The 7th-different-call refusal is P1805's test 4.
  // P1711 r4 (GLM 3, round 3): B's earlier passes are aged out first, so exactly the passes issued here are in the window.
  const { error: ageErr } = await supabaseAdmin.from('chat_call_passes')
    .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).eq('user_id', B.user.id);
  if (ageErr) throw new Error(`age passes: ${ageErr.message}`);
  const started = Date.now();
  let ok = 0;
  let last = { status: 0, json: {} as Record<string, unknown> };
  const ids = new Set<unknown>();
  // The sweep is held so it cannot end the call between passes and make a rejoin a new call.
  await holdSweep(true);
  try {
    for (let i = 0; i < 13; i++) {
      last = await callPass(await jwtOf(sb), { conversationId: conv });
      if (last.status !== 200) break;
      ids.add(last.json.callId);
      ok++;
    }
  } finally {
    await holdSweep(false);
  }
  expect(ok).toBe(12);
  expect(ids.size, 'every pass was for the one running call').toBe(1);
  expectReason(last, 'too_many');
  // What the backstop counts: B's passes issued in this test (a minute of margin for clock difference).
  const since = new Date(started - 60_000).toISOString();
  const { count } = await supabaseAdmin.from('chat_call_passes').select('id', { count: 'exact', head: true })
    .eq('user_id', B.user.id).gte('issued_at', since);
  expect(count).toBe(12);
});

test('7. the scheduled sweep runs by itself, succeeds, and ends a call nobody joined', async () => {
  // 300 s for the end plus 60 s for the success to move, with room to spare (review round 29, Gemini 5, GLM 6).
  test.setTimeout(390_000);
  const before = await sweepState();
  // Age the call so the empty rule applies on the next runs: started and last pass long ago, empty for 3 minutes.
  const long = new Date(Date.now() - 10 * 60_000).toISOString();
  for (const [table, col, filter] of [
    ['chat_calls', 'started_at', 'id'],
    ['chat_call_passes', 'issued_at', 'call_id'],
  ] as const) {
    const { error } = await supabaseAdmin.from(table).update({ [col]: long }).eq(filter, callId);
    if (error) throw new Error(`age ${table}: ${error.message}`);
  }
  const { error: we } = await supabaseAdmin.from('chat_call_watch')
    .update({ empty_since: new Date(Date.now() - 3 * 60_000).toISOString() }).eq('call_id', callId);
  if (we) throw new Error(`age watch: ${we.message}`);

  let ended: { ended_at: string | null; end_reason: string | null } | null = null;
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10_000));
    const { data } = await supabaseAdmin.from('chat_calls').select('ended_at, end_reason').eq('id', callId).single();
    if (data?.ended_at) { ended = data as typeof ended; break; }
  }
  // The run writes the call's end mid-run and its own success only when the run finishes, after the leftover-room deletes.
  // Review round 29: three leftover rooms put about 5 seconds between the two, and a single read here came too early.
  // So wait for the success to move, no longer than one run can hold the sweep (its 55-second lease).
  let after = await sweepState();
  const okDeadline = Date.now() + 60_000;
  while (ended && after.last_ok_at === before.last_ok_at && Date.now() < okDeadline) {
    await new Promise((r) => setTimeout(r, 2_000));
    after = await sweepState();
  }
  test.info().annotations.push({ type: 'sweep', description: `before ok=${before.last_ok_at} after ok=${after.last_ok_at} run=${after.last_run_at}` });
  expect(ended?.end_reason).toBe('empty');
  expect(after.last_ok_at !== null && after.last_ok_at !== before.last_ok_at).toBe(true);

  // A new pass after the end starts a different call.
  const r = await callPass(await jwtOf(sa), { conversationId: conv });
  expect(r.status).toBe(200);
  expect(r.json.callId === callId).toBe(false);
  callId = r.json.callId as string;
  calls.add(callId);
});

// Review round 6 (Opus L5): stand-in calls end 5 minutes out, longer than either test that makes them runs (4 min cap),
// so a run killed before its finally leaves TEST counting them as busy for minutes, not an hour.
const FAKE_CALL_MS = 5 * 60_000;

// P1892: share_used (CC006) now means the host has no meeting hours left this month (plan_usage.meeting_seconds).
// Above both plans' limits (7.5 and 30 hours).
const HOURS_SPENT_SECONDS = 1_000_000;
const setHours = (uid: string, seconds: number) => supabaseAdmin.from('plan_usage')
  .upsert({ user_id: uid, month: month(), meeting_seconds: seconds }, { onConflict: 'user_id,month' });

test('8. each remaining limit refuses with its own reason: call over, call full, share used, busy, sweep down', async () => {
  // P1711 r4 (Opus M-4, round 2): the deployed function's mapping of every remaining refusal, from a database state
  // made for each. The sweep is held off by taking its lease for the test, so it cannot end, clear or credit the rows
  // made here while a refusal is checked; every change is undone in the finally.
  test.setTimeout(180_000);
  const fake = (n: number, call: string, tag: string) => Array.from({ length: n }, (_, i) => ({
    call_id: call, sid: `PA_${tag}_${i}`, user_id: crypto.randomUUID(),
    joined_at: new Date().toISOString(), last_seen: new Date().toISOString(),
  }));
  const must = async (what: string, q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) throw new Error(`${what}: ${error.message}`);
  };
  const pass = async () => callPass(await jwtOf(sa), { conversationId: conv });
  let other = '';
  // Review round 15 (Codex 5): the success time is read once this test holds the lease (no sweep can change it then),
  // a failed read stops the test, and it is put back only while it is still the stale time this test wrote.
  let lastOk: string | null = null;
  await holdSweep(true);
  try {
    const { data: st0, error: e0 } = await supabaseAdmin.from('chat_call_sweep_state').select('last_ok_at').eq('id', true).single();
    if (e0) throw new Error(`sweep state: ${e0.message}`);
    lastOk = (st0 as { last_ok_at: string | null }).last_ok_at;
    // A's earlier passes out of the rate window, so too_many cannot answer first.
    await must('age A', supabaseAdmin.from('chat_call_passes')
      .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).eq('user_id', A.user.id));

    await must('end the hour', supabaseAdmin.from('chat_calls').update({ ends_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', callId));
    expectReason(await pass(), 'call_over');
    await must('restore hour', supabaseAdmin.from('chat_calls').update({ ends_at: new Date(Date.now() + 50 * 60_000).toISOString() }).eq('id', callId));

    await must('fill call', supabaseAdmin.from('chat_call_seen').insert(fake(14, callId, 'full'))); // P1892: a call holds 14 (was 30)
    expectReason(await pass(), 'call_full');
    await must('empty call', supabaseAdmin.from('chat_call_seen').delete().eq('call_id', callId).like('sid', 'PA_full_%'));

    // P1892: the monthly hours are asked only where a call starts, so the running call is set aside for this check.
    await must('use the hours', setHours(A.user.id, HOURS_SPENT_SECONDS));
    expect((await pass()).status, 'out of hours, the running call is still joined').toBe(200);
    await must('set the call aside', supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('id', callId));
    try {
      expectReason(await pass(), 'share_used');
    } finally {
      await tidy('test 8 call reopen', supabaseAdmin.from('chat_calls').update({ ended_at: null, end_reason: null }).eq('id', callId));
    }
    await must('free the hours', supabaseAdmin.from('plan_usage').delete().eq('user_id', A.user.id));

    const { data: oc, error: oe } = await supabaseAdmin.from('chat_calls')
      .insert({ conversation_id: null, ends_at: new Date(Date.now() + FAKE_CALL_MS).toISOString() }).select('id').single();
    if (oe || !oc) throw new Error(`other call: ${oe?.message}`);
    other = (oc as { id: string }).id;
    calls.add(other);
    await must('fill account', supabaseAdmin.from('chat_call_seen').insert(fake(90, other, 'busy')));
    expectReason(await pass(), 'busy');
    await must('end other', supabaseAdmin.from('chat_calls').delete().eq('id', other));
    other = '';

    const staleAt = new Date(Date.now() - 25 * 60_000).toISOString();
    staleSweep = { from: lastOk, to: staleAt };
    await must('stale sweep', supabaseAdmin.from('chat_call_sweep_state').update({ last_ok_at: staleAt }).eq('id', true));
    expectReason(await pass(), 'sweep_down');

    // Control: with every change undone, the same person gets a pass for the same call.
    await must('restore sweep', restoreSweepTime(staleSweep));
    staleSweep = null;
    const r = await pass();
    expect(r.status).toBe(200);
    expect(r.json.callId).toBe(callId);
  } finally {
    if (other) await tidy('test 8 other call', supabaseAdmin.from('chat_calls').delete().eq('id', other));
    await tidy('test 8 seen rows', supabaseAdmin.from('chat_call_seen').delete().eq('call_id', callId).like('sid', 'PA\\_%\\_%'));
    await tidy('test 8 hours', supabaseAdmin.from('plan_usage').delete().eq('user_id', A.user.id)); // P1892
    const left = staleSweep;
    // Round 17 (Codex 4): the mark is dropped only once the put-back worked, so a failed one is tried again in afterAll.
    if (left && (await tidy('test 8 sweep time', restoreSweepTime(left)))) staleSweep = null;
    await holdSweep(false);
  }
});

test('8b. round-4 database rules, called directly: the account line counts calls per person, the sweep removes nobody for a monthly limit, a failed pass stays counted', async () => {
  // P1711 review round 5 (GLM 4, Opus M3): each part below fails if its round-4 rule is reverted. The account part
  // puts ONE person in 90 other calls, so the old count of distinct people (1) would let the pass through. The sweep
  // control keeps A for one run, which credits a minute to A and to this month's counter on TEST: no engine is used,
  // and that minute is the cost of proving the kept case.
  // P1892: the sweep used to remove a person past their month share; it now keeps them.
  test.setTimeout(240_000);
  const must = async <T,>(what: string, q: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>) => {
    const { data, error } = await q;
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };
  const issue = (uid: string) => supabaseAdmin.rpc('chat_call_issue_pass', {
    p_uid: uid, p_conversation: conv, p_session: crypto.randomUUID(),
  });
  const passRow = async (id: number) => must('pass row', supabaseAdmin.from('chat_call_passes').select('id').eq('id', id));
  const others: string[] = [];
  let paused = false;
  const lease = await holdSweep(true);
  try {
    await must('age passes', supabaseAdmin.from('chat_call_passes')
      .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).in('user_id', [A.user.id, B.user.id]));

    // 1. Account line: one person in 90 other calls.
    const ghost = crypto.randomUUID();
    const ends = new Date(Date.now() + FAKE_CALL_MS).toISOString();
    const made = await must('other calls', supabaseAdmin.from('chat_calls')
      .insert(Array.from({ length: 90 }, () => ({ conversation_id: null, ends_at: ends }))).select('id'));
    for (const row of made as Array<{ id: string }>) {
      others.push(row.id);
      calls.add(row.id);
    }
    await must('one person in each', supabaseAdmin.from('chat_call_seen').insert(others.map((call, i) => ({
      call_id: call, sid: `PA_pair_${i}`, user_id: ghost, joined_at: new Date().toISOString(), last_seen: new Date().toISOString(),
    }))));
    const refused = await issue(B.user.id);
    expect(refused.error?.code).toBe('CC005');
    await must('end other calls', supabaseAdmin.from('chat_calls').delete().in('id', others));
    others.length = 0;
    const ok = await issue(B.user.id);
    expect(ok.error).toBeNull();
    const kept = ok.data as { call_id: string; pass_id: number };
    expect(kept.call_id).toBe(callId);

    // 2. A failed pass in a call others hold passes for: the pass row stays (rate rule) and the call runs on.
    await must('report pass', supabaseAdmin.rpc('chat_call_refund_pass', { p_pass: kept.pass_id, p_uid: B.user.id }));
    expect((await passRow(kept.pass_id)).length).toBe(1);
    const still = await must('call row', supabaseAdmin.from('chat_calls').select('ended_at').eq('id', callId).single());
    expect((still as { ended_at: string | null }).ended_at).toBeNull();

    // 3. A failed pass that made its own call: that call ends at once (empty), and the pass row still stays.
    await must('pause call', supabaseAdmin.from('chat_calls')
      .update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('id', callId));
    paused = true;
    const fresh = await issue(B.user.id);
    expect(fresh.error).toBeNull();
    const own = fresh.data as { call_id: string; pass_id: number };
    calls.add(own.call_id);
    expect(own.call_id).not.toBe(callId);
    // Review round 6 (Opus L6): each guard of the report, shown to hold before the real report ends the call.
    const refund = (uid: string) => supabaseAdmin.rpc('chat_call_refund_pass', { p_pass: own.pass_id, p_uid: uid });
    const ownOpen = async () => ((await must('own call open?', supabaseAdmin.from('chat_calls').select('ended_at')
      .eq('id', own.call_id).single())) as { ended_at: string | null }).ended_at === null;
    await must('report as someone else', refund(A.user.id));
    expect(await ownOpen()).toBe(true);
    await must('age own pass', supabaseAdmin.from('chat_call_passes')
      .update({ issued_at: new Date(Date.now() - 6 * 60_000).toISOString() }).eq('id', own.pass_id));
    await must('report too late', refund(B.user.id));
    expect(await ownOpen()).toBe(true);
    await must('fresh own pass', supabaseAdmin.from('chat_call_passes').update({ issued_at: new Date().toISOString() }).eq('id', own.pass_id));
    await must('someone seen', supabaseAdmin.from('chat_call_seen').insert({
      call_id: own.call_id, sid: 'PA_seen_0', user_id: B.user.id, joined_at: new Date().toISOString(), last_seen: new Date().toISOString(),
    }));
    await must('report with someone seen', refund(B.user.id));
    expect(await ownOpen()).toBe(true);
    await must('unsee', supabaseAdmin.from('chat_call_seen').delete().eq('call_id', own.call_id).eq('sid', 'PA_seen_0'));
    await must('report own pass', refund(B.user.id));
    const ownRow = await must('own call', supabaseAdmin.from('chat_calls').select('ended_at, end_reason').eq('id', own.call_id).single());
    expect((ownRow as { end_reason: string | null }).end_reason).toBe('empty');
    expect((await passRow(own.pass_id)).length).toBe(1);
    await must('resume call', supabaseAdmin.from('chat_calls').update({ ended_at: null, end_reason: null }).eq('id', callId));
    paused = false;

    // 4. P1892: the sweep removes nobody and ends nothing for a monthly limit. Control: the same connection before and after.
    const session = decode(await jwtOf(sa)).session_id as string;
    expect(session).toBeTruthy();
    const me = [{ sid: 'PA_sweep_0', identity: A.user.id, joined_at: Math.floor(Date.now() / 1000), camera: false, session }];
    const sweep = (participants: unknown) => supabaseAdmin.rpc('chat_call_sweep_call', {
      p_lease: lease, p_call: callId, p_room_exists: true, p_participants: participants,
    });
    const control = await must('sweep (within the limits)', sweep(me));
    expect((control as { remove: string[] }).remove).toEqual([]);
    // Review round 19 (Codex 1): the batch the sweep now sends answers per call, and a bad call answers an error for
    // itself only.
    const batch = await must('sweep batch', supabaseAdmin.rpc('chat_call_sweep_calls', {
      p_lease: lease,
      p_calls: [{ call_id: 'not-a-call', room_exists: true, participants: [] }, { call_id: callId, room_exists: true, participants: me }],
    })) as Record<string, { remove?: string[]; error?: string }>;
    expect(batch['not-a-call'].error, 'a bad call answers an error').toBeTruthy();
    expect(batch[callId], 'the good call is still decided').toEqual({ remove: [], end: null, unshare: [] }); // P1780: who must stop sharing
    await must('use share', supabaseAdmin.from('chat_call_seen').insert({
      call_id: callId, sid: 'PA_spent_0', user_id: A.user.id, minutes_credited: 450,
      joined_at: new Date().toISOString(), last_seen: new Date().toISOString(), gone_at: new Date().toISOString(),
    }));
    // P1892: neither the old per-person minutes nor the host's used-up hours takes anyone out of a running call.
    await must('use the hours', setHours(A.user.id, HOURS_SPENT_SECONDS));
    const kept4 = await must('sweep (limits passed)', sweep(me)) as { remove: string[]; end: string | null };
    expect(kept4.remove).toEqual([]);
    expect(kept4.end).toBeNull();
  } finally {
    await tidy('test 8b hours', supabaseAdmin.from('plan_usage').delete().eq('user_id', A.user.id));
    if (paused) await tidy('test 8b call reopen', supabaseAdmin.from('chat_calls').update({ ended_at: null, end_reason: null }).eq('id', callId));
    if (others.length) await tidy('test 8b other calls', supabaseAdmin.from('chat_calls').delete().in('id', others));
    await tidy('test 8b seen rows', supabaseAdmin.from('chat_call_seen').delete().eq('call_id', callId).like('sid', 'PA\\_%\\_%'));
    await holdSweep(false);
  }
});

test('9. a chat deleted mid-call keeps its call, unlinked and still open for the sweep to end', async () => {
  // P1711 r3 (Opus H1): deleting a chat used to delete its running call with it, leaving the room unended and the
  // call's records gone. The link is now cleared instead.
  const { error } = await supabaseAdmin.from('chat_conversations').delete().eq('id', conv);
  if (error) throw new Error(`delete chat: ${error.message}`);
  const deleted = conv;
  conv = '';
  const { data: call } = await supabaseAdmin.from('chat_calls').select('conversation_id, ended_at').eq('id', callId).single();
  expect(call?.conversation_id).toBeNull();
  // Review round 6 (Opus L6): the title promises the call stays open for the sweep; assert it.
  expect(call?.ended_at).toBeNull();
  const { count } = await supabaseAdmin.from('chat_call_passes').select('id', { count: 'exact', head: true }).eq('call_id', callId);
  expect(count).toBeGreaterThan(0);
  // The chat is gone, so a pass for it is refused like any chat the caller cannot reach.
  expectReason(await callPass(await jwtOf(sa), { conversationId: deleted }), 'refused');
});

test('10. a token whose login session has ended gets no pass', async () => {
  // Review round 11 (Codex 1): the claim was that a still-unexpired token from a revoked session can be issued a pass.
  // The function verifies the token with the auth server, which also checks that the token's session still exists.
  // Control first: the same token, before sign-out, passes the sign-in check (an empty body then fails as bad_request).
  const s = await signIn(A);
  const jwt = await jwtOf(s);
  const before = await callPass(jwt, {});
  expect(before.status).toBe(400);
  expect(before.json.error).toBe('bad_request');
  const { error } = await s.client.auth.signOut({ scope: 'local' });
  if (error) throw new Error(`sign out: ${error.message}`);
  const after = await callPass(jwt, {});
  expect(after.status).toBe(401);
  expect(after.json.error).toBe('signed_out');
});

test('11. a sweep that finishes after its lease ran out records no success and prunes nothing; a live lease does (control)', async () => {
  // Review round 12 (Codex 1): the finish step matched the lease id only, so a run that overran its lease (and no later
  // run took it) still recorded success. The spec's fail-closed rule says it must not. Round 13 (Codex 6, Gemini 6, GLM 2
  // and 3): the baseline is read while this test holds the lease (no sweep can record a success without it); a foreign
  // lease and a failed run are checked too; an old ended call proves pruning happens only on the live success; and the
  // success time is put back only if it is still the one this test wrote, so a real sweep's later success is kept.
  const state = () => supabaseAdmin.from('chat_call_sweep_state');
  const read = async () => {
    const { data, error } = await state().select('last_ok_at, lease_id').eq('id', true).single();
    if (error) throw new Error(`sweep state: ${error.message}`);
    return data as { last_ok_at: string | null; lease_id: string | null };
  };
  // Review round 19 (Codex 3, 4): the finish returns the success time it wrote, or null when it recorded none.
  const finish = async (lease: string, ok = true): Promise<string | null> => {
    const { data, error } = await supabaseAdmin.rpc('chat_call_sweep_complete', { p_lease: lease, p_ok: ok });
    if (error) throw new Error(`finish: ${error.message}`);
    return (data as string | null) ?? null;
  };
  const oldCallExists = async (id: string) => {
    const { data, error } = await supabaseAdmin.from('chat_calls').select('id').eq('id', id);
    if (error) throw new Error(`old call: ${error.message}`);
    return (data ?? []).length === 1;
  };
  let oldCall = '';
  let ours: string | null = null; // the success time this test wrote, if any
  let before: string | null = null;
  let restoreError: string | null = null; // thrown after the cleanup, never from inside it (no-unsafe-finally)
  // Round 18 (Codex 2): set from just before the live finish until its success time is read. If that read never happens
  // (the finish worked and the read after it failed), the test's success may still be on TEST, so the run fails loudly.
  let unread = false;
  try {
    const first = await holdSweep(true);
    // An ended call older than the 35-day retention, unlinked from any chat; removed in afterAll if the test stops early.
    // Seeded only once this test holds the lease, so no scheduled sweep can prune it first (review round 14, Codex 3).
    const day = 86_400_000;
    const { data: made, error: e0 } = await supabaseAdmin.from('chat_calls').insert({
      conversation_id: null, started_at: new Date(Date.now() - 41 * day).toISOString(), ends_at: new Date(Date.now() - 41 * day + 3_600_000).toISOString(),
      ended_at: new Date(Date.now() - 40 * day).toISOString(), end_reason: 'hour',
    }).select('id').single();
    if (e0 || !made) throw new Error(`old call: ${e0?.message}`);
    oldCall = (made as { id: string }).id;
    calls.add(oldCall);
    before = (await read()).last_ok_at;
    // A foreign lease: the held lease and the success time stay as they are. The older finish, now a wrapper, too.
    expect(await finish(crypto.randomUUID()), 'a finish with another lease records nothing').toBeNull();
    const { error: eWrap } = await supabaseAdmin.rpc('chat_call_sweep_finish', { p_lease: crypto.randomUUID(), p_ok: true });
    expect(eWrap, 'the older finish still answers').toBeNull();
    expect(await read(), 'a finish with another lease changes nothing').toEqual({ last_ok_at: before, lease_id: first });
    // A failed run with a live lease: the lease is released, no success, nothing pruned.
    expect(await finish(first, false), 'a failed run records nothing').toBeNull();
    heldLease = null;
    expect(await read(), 'a failed run releases the lease and records nothing').toEqual({ last_ok_at: before, lease_id: null });
    expect(await oldCallExists(oldCall), 'a failed run prunes nothing').toBe(true);
    // Expired: the lease is set far in the past (review round 13, Opus M2: this machine's clock may run seconds ahead of
    // the database's, so "one second ago" could still be live there) and finished at once. A scheduled run could take an
    // expired lease, so the gap is kept short; the lease check below fails loudly if one did.
    const expired = await holdSweep(true);
    expect((await read()).last_ok_at, 'no success recorded while this test held the lease').toBe(before);
    const { error: e1 } = await state().update({ lease_until: '2000-01-01T00:00:00Z' }).eq('id', true).eq('lease_id', expired);
    if (e1) throw new Error(`expire lease: ${e1.message}`);
    expect(await finish(expired), 'an overrun records nothing').toBeNull();
    heldLease = null;
    expect(await read(), 'an overrun releases the lease (no scheduled run took it) and records no success').toEqual({ last_ok_at: before, lease_id: null });
    expect(await oldCallExists(oldCall), 'an overrun prunes nothing').toBe(true);
    // Control: the same call with the lease still live records success and prunes the old call.
    const live = await holdSweep(true);
    unread = true;
    const mine = await finish(live);
    heldLease = null;
    // Review round 19 (Codex 3): the success time comes back from the finish itself, so it is this test's own whatever
    // a scheduled run does next. It stays ours while it is unchanged, so a real run that started and FAILED meanwhile
    // (it writes no success) does not leave this test's value in place to hide that failure; a real run's later success
    // is a newer time and is kept. `unread` now covers only a finish whose answer was lost after it committed.
    ours = mine;
    unread = false;
    expect(mine, 'the live finish recorded a success').not.toBeNull();
    const afterFinish = await read();
    expect(afterFinish.lease_id, 'a live finish releases the lease').not.toBe(live);
    // Review round 20 (Opus 8): the finish wrote the time it returned. Read at once, the stored time is that one, or a
    // scheduled run's later success; a finish that returned a time without writing it leaves the earlier value.
    expect(Date.parse(afterFinish.last_ok_at ?? '') >= Date.parse(mine ?? ''), 'the live finish wrote its success time').toBe(true);
    await holdSweep(true);
    const ok = await read();
    if (Date.parse(ok.last_ok_at ?? '') !== Date.parse(mine ?? '')) {
      ours = null;
      test.info().annotations.push({ type: 'sweep', description: 'a scheduled run succeeded after the live finish; its success is kept' });
    }
    expect(ok.last_ok_at !== null && ok.last_ok_at !== before).toBe(true);
    expect(await oldCallExists(oldCall), 'a live success prunes the old ended call').toBe(false);
    calls.delete(oldCall);
  } finally {
    if (ours !== null) {
      // Only this test's own success is undone; a newer one from a real sweep run is left in place.
      const { error } = await state().update({ last_ok_at: before }).eq('id', true).eq('last_ok_at', ours);
      if (error) {
        restoreError = error.message;
        console.error(`p1711 test 11: restore sweep failed: ${error.message}`); // seen even when the body already failed
      }
    }
    if (unread) {
      // Review round 19 (Gemini 6): what to put back, and what is there now, so the run's log says how to repair TEST.
      const now = await read().then((r) => r.last_ok_at, (e: Error) => `unreadable (${e.message})`);
      restoreError ??= `the live finish may have run but its answer was lost; last_ok_at is ${now}, it was ${before} before the test`;
      console.error(`p1711 test 11: ${restoreError}`);
    }
    await holdSweep(false).catch(() => undefined);
  }
  if (restoreError) throw new Error(`restore sweep: ${restoreError}`);
});

test('12. a direct chat: no pass until the call is answered; the person called gets one after Accept (D18)', async () => {
  // Review round 2 (Codex 13): a pass never starts a direct call. Only chat_call_ring does, and the pass waits for Accept.
  // Earlier tests used the pass rate; move those passes out of its window so too_many cannot answer first.
  const aged = await supabaseAdmin.from('chat_call_passes')
    .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).in('user_id', [A.user.id, B.user.id]);
  if (aged.error) throw new Error(`age passes: ${aged.error.message}`);
  expectReason(await callPass(await jwtOf(sa), { conversationId: dm }), 'not_answered');
  const { count: none } = await supabaseAdmin.from('chat_calls').select('id', { count: 'exact', head: true }).eq('conversation_id', dm);
  expect(none).toBe(0);

  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  expect(rang.error).toBeNull();
  const ring = rang.data as { status?: string; call_id?: string };
  expect(ring.status).toBe('ringing');
  const id = ring.call_id as string;
  calls.add(id);
  try {
    // Still ringing: neither side gets a pass.
    expectReason(await callPass(await jwtOf(sa), { conversationId: dm }), 'not_answered');
    expectReason(await callPass(await jwtOf(sb), { conversationId: dm }), 'not_answered');

    const accepted = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'accept' });
    expect(accepted.error).toBeNull();
    expect((accepted.data as { status?: string }).status).toBe('answered');
    const r = await callPass(await jwtOf(sb), { conversationId: dm });
    expect(r.status).toBe(200);
    expect(r.json.callId === id).toBe(true);
    // The caller joins the same call.
    const ra = await callPass(await jwtOf(sa), { conversationId: dm });
    expect(ra.status).toBe(200);
    expect(ra.json.callId === id).toBe(true);
  } finally {
    await tidy('test 12 hang up', sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' }));
  }
});

test('13. the person called hangs up an answered call only from the login that answered it (review round 5g)', async () => {
  // Review round 5g (Codex 1, Opus N2 and N5): an Accept still waiting when its card closes, its page closes or its person
  // signs out is hung up "in case the server took it". When another device of that person answered instead, that hang-up
  // used to end the call on the device that won. Control: the hang-up from the answering login still ends it.
  const aged = await supabaseAdmin.from('chat_call_passes')
    .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).in('user_id', [A.user.id, B.user.id]);
  if (aged.error) throw new Error(`age passes: ${aged.error.message}`);
  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  expect(rang.error).toBeNull();
  const id = (rang.data as { call_id?: string }).call_id as string;
  calls.add(id);
  const other = await signIn(B); // a second login of the person called: another device
  try {
    const accepted = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'accept' });
    expect(accepted.error).toBeNull();
    expect((accepted.data as { status?: string }).status).toBe('answered');

    const lost = await other.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(lost.error?.code, 'a hang-up from the login that did not answer is refused').toBe('CC020');
    const { data: still } = await supabaseAdmin.from('chat_calls').select('answered_at, ended_at').eq('id', id).single();
    expect(still?.answered_at).not.toBeNull();
    expect(still?.ended_at, 'the call keeps running on the device that answered').toBeNull();

    const won = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(won.error).toBeNull();
    expect((won.data as { status?: string }).status).toBe('ended');
    const { data: ended } = await supabaseAdmin.from('chat_calls').select('end_reason').eq('id', id).single();
    expect(ended?.end_reason).toBe('hung_up');
  } finally {
    await tidy('test 13 hang up', sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' }));
    await other.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
});

test('13b. after a takeover (D8), the device now in the call hangs up and the one taken over cannot (review round 5h)', async () => {
  // Review round 5h (Opus F1): round 5g named the answering login alone, so the device that took the call over was refused
  // its own End call, and the device it took over could still end it. The newest pass decides now.
  const aged = await supabaseAdmin.from('chat_call_passes')
    .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).in('user_id', [A.user.id, B.user.id]);
  if (aged.error) throw new Error(`age passes: ${aged.error.message}`);
  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  expect(rang.error).toBeNull();
  const id = (rang.data as { call_id?: string }).call_id as string;
  calls.add(id);
  const other = await signIn(B); // the person called's second device, which takes the call over
  try {
    const accepted = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'accept' });
    expect((accepted.data as { status?: string }).status).toBe('answered');
    const first = await callPass(await jwtOf(sb), { conversationId: dm });
    expect(first.status).toBe(200);
    const taken = await callPass(await jwtOf(other), { conversationId: dm });
    expect(taken.status, 'the second device takes the call over').toBe(200);
    expect(taken.json.callId === id).toBe(true);

    const stale = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(stale.error?.code, 'the device taken over cannot end the call').toBe('CC020');
    const { data: still } = await supabaseAdmin.from('chat_calls').select('ended_at').eq('id', id).single();
    expect(still?.ended_at, 'the call keeps running on the device now in it').toBeNull();

    const now = await other.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(now.error).toBeNull();
    expect((now.data as { status?: string }).status).toBe('ended');
  } finally {
    await tidy('test 13b hang up', sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' }));
    await other.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
});

/** Moves A's ended calls out of the ring rate's five-minute window (six calls), so the rings below are not refused for
 *  the ones earlier tests made. Ended calls only: nothing running is touched.
 *  Review round 5k (Codex 5, Gemini 2): two filtered updates instead of one request per row (metered rule: a TEST request
 *  count that does not grow with the calls earlier tests left). Every aged row gets the same start, ten minutes before the
 *  window, and a ring deadline 45 s after it; a row with no deadline (not a direct ring) keeps none. No assertion reads
 *  these times. */
async function ageRings() {
  const recent = new Date(Date.now() - 6 * 60_000).toISOString();
  const start = Date.now() - 16 * 60_000;
  const mine = () => supabaseAdmin.from('chat_calls');
  const rang = await mine().update({ started_at: new Date(start).toISOString(), ring_until: new Date(start + 45_000).toISOString() })
    .eq('started_by', A.user.id).not('ended_at', 'is', null).gt('started_at', recent).not('ring_until', 'is', null);
  if (rang.error) throw new Error(`age rings: ${rang.error.message}`);
  const rest = await mine().update({ started_at: new Date(start).toISOString() })
    .eq('started_by', A.user.id).not('ended_at', 'is', null).gt('started_at', recent).is('ring_until', null);
  if (rest.error) throw new Error(`age calls: ${rest.error.message}`);
}

test('13c. a ring reply says whether that ring answered the call: equal answered_at and server_now only then (review round 5j)', async () => {
  await ageRings();
  // Review round 5j (Opus N3, Codex 2): the client tells "both pressed Call" (this ring answered the other's, D17: it
  // ends that call if its join fails) from "already answered on another device" (D8: it only leaves) by the reply's
  // answered_at equalling its server_now, which the crossing branch stamps in one transaction. The old rule guessed from
  // the answer's age. Control: a ring to a call already answered carries an earlier answered_at.
  const aged = await supabaseAdmin.from('chat_call_passes')
    .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).in('user_id', [A.user.id, B.user.id]);
  if (aged.error) throw new Error(`age passes: ${aged.error.message}`);
  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  expect(rang.error).toBeNull();
  const id = (rang.data as { call_id?: string }).call_id as string;
  calls.add(id);
  try {
    const crossed = await sb.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
    expect(crossed.error).toBeNull();
    const c = crossed.data as { status?: string; call_id?: string; answered_at?: string; server_now?: string };
    expect(c.status, 'both pressed Call: the other ring is answered').toBe('answered');
    expect(c.call_id === id).toBe(true);
    expect(typeof c.answered_at).toBe('string');
    expect(c.answered_at, 'this request answered it').toBe(c.server_now);

    const again = await sb.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
    expect(again.error).toBeNull();
    const g = again.data as { status?: string; call_id?: string; answered_at?: string; server_now?: string };
    expect(g.status, 'a ring to a call already answered joins it').toBe('answered');
    expect(g.call_id === id).toBe(true);
    expect(g.answered_at, 'the answer is the earlier one').toBe(c.answered_at);
    // Review round 5m coverage (Codex 3): without its own clock sample the inequality below holds anyway, so the
    // control first checks the reply carries one.
    expect(Number.isNaN(Date.parse(g.server_now ?? '')), 'the reply carries the server clock').toBe(false);
    expect(g.answered_at === g.server_now, 'this request did not answer it').toBe(false);
  } finally {
    await tidy('test 13c hang up', sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' }));
  }
});

test('13d. a caller who took the call over hangs up from the device now in it, and the one left cannot (review round 5j)', async () => {
  // Review round 5j (Gemini F5, Opus F1): the caller's hang-up was not limited to a device, so the device a caller left
  // for a takeover (D8) ended the call on the device now in it when its page closed or its account signed out. Now the
  // caller's newest pass decides, as for the person called. Control: a caller with no pass still ends it from any login.
  await ageRings();
  const aged = await supabaseAdmin.from('chat_call_passes')
    .update({ issued_at: new Date(Date.now() - 10 * 60_000).toISOString() }).in('user_id', [A.user.id, B.user.id]);
  if (aged.error) throw new Error(`age passes: ${aged.error.message}`);
  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  expect(rang.error).toBeNull();
  const id = (rang.data as { call_id?: string }).call_id as string;
  calls.add(id);
  const other = await signIn(A); // the caller's second device, which takes the call over
  try {
    const accepted = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'accept' });
    expect((accepted.data as { status?: string }).status).toBe('answered');
    const first = await callPass(await jwtOf(sa), { conversationId: dm });
    expect(first.status).toBe(200);
    const taken = await callPass(await jwtOf(other), { conversationId: dm });
    expect(taken.status, 'the caller\'s second device takes the call over').toBe(200);
    expect(taken.json.callId === id).toBe(true);
    // Review round 5m coverage (Codex 2): the two passes are made one after the other, so the one written last also
    // started last, and an order by start time (issued_at) would pass this test too. The newer pass is dated before
    // the older one here, so only the order they were written in (round 5k: the id) gives the call to the device now
    // in it. The two must hold different logins, or either order would pick the same one.
    const { data: passes, error: passErr } = await supabaseAdmin.from('chat_call_passes')
      .select('id, issued_at, session_id').eq('call_id', id).eq('user_id', A.user.id).order('id', { ascending: true });
    if (passErr || !passes || passes.length < 2) throw new Error(`passes: ${passErr?.message ?? passes?.length}`);
    const [older, newer] = passes.slice(-2);
    expect(newer.session_id && older.session_id && newer.session_id !== older.session_id).toBe(true);
    const backdated = await supabaseAdmin.from('chat_call_passes')
      .update({ issued_at: new Date(Date.parse(older.issued_at) - 60_000).toISOString() }).eq('id', newer.id);
    if (backdated.error) throw new Error(`backdate pass: ${backdated.error.message}`);

    const left = await sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(left.error?.code, 'the device the caller left cannot end the call').toBe('CC020');
    const leftCancel = await sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'cancel' });
    expect(leftCancel.error?.code, 'nor can its cancel, which on an answered call means hang up').toBe('CC020');
    const { data: still } = await supabaseAdmin.from('chat_calls').select('ended_at').eq('id', id).single();
    expect(still?.ended_at, 'the call keeps running on the device now in it').toBeNull();

    const now = await other.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(now.error).toBeNull();
    expect((now.data as { status?: string }).status).toBe('ended');
  } finally {
    await tidy('test 13d hang up', other.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' }));
    await other.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }

  // Control: answered, and the caller has no pass yet (a page closed while its join was starting): a cancel from another
  // login of theirs still ends the call for both (L2).
  await ageRings();
  const rang2 = await sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  expect(rang2.error).toBeNull();
  const id2 = (rang2.data as { call_id?: string }).call_id as string;
  calls.add(id2);
  const other2 = await signIn(A);
  try {
    const accepted = await sb.client.rpc('chat_call_respond', { p_call: id2, p_action: 'accept' });
    expect((accepted.data as { status?: string }).status).toBe('answered');
    const cancel = await other2.client.rpc('chat_call_respond', { p_call: id2, p_action: 'cancel' });
    expect(cancel.error).toBeNull();
    expect((cancel.data as { status?: string }).status).toBe('ended');
  } finally {
    await tidy('test 13d control hang up', sa.client.rpc('chat_call_respond', { p_call: id2, p_action: 'hang_up' }));
    await other2.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
});

test('13e. the person called hanging up a call still ringing ends it as missed, so an Accept after it answers nothing (review rounds 5m, 5n)', async () => {
  // Review round 5m coverage (Codex 1, Gemini 5): a sign-out sends the hang-up for an Accept still out while its login
  // still exists, and reads no reply. If that hang-up reached the server before the Accept, it was refused (the call was
  // still ringing) and the Accept then answered the call for a person who had left. Now it ends the ringing call (as
  // missed since round 5n), and the Accept that follows finds it ended. Control: the caller's hang-up on a ringing call is still refused.
  await ageRings();
  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false });
  expect(rang.error).toBeNull();
  const id = (rang.data as { call_id?: string }).call_id as string;
  calls.add(id);
  try {
    const callerHangUp = await sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(callerHangUp.error?.code, 'the caller takes a ring back with cancel, not hang up').toBe('CC020');
    const hungUp = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'hang_up' });
    expect(hungUp.error).toBeNull();
    expect((hungUp.data as { status?: string }).status).toBe('ended');
    const late = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'accept' });
    expect(late.error).toBeNull();
    expect((late.data as { status?: string }).status, 'the Accept after it answers nothing').toBe('ended');
    const { data: row } = await supabaseAdmin.from('chat_calls').select('answered_at, end_reason').eq('id', id).single();
    expect(row?.answered_at).toBeNull();
    // Review round 5n (Opus 1, 4; migration 20261125234241): this hang-up comes only from an Accept dropped while out (a
    // failed reply, its deadline, a sign-out), never from a refusal, so it ends the call as missed. It was declined in
    // round 5m, which told the caller "Call declined" for a person who had pressed Accept; the 5m function fails here.
    expect(row?.end_reason).toBe('missed');
  } finally {
    await tidy('test 13e cancel', sa.client.rpc('chat_call_respond', { p_call: id, p_action: 'cancel' }));
  }
});

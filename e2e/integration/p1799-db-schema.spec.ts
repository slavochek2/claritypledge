/**
 * @file p1799-db-schema.spec.ts
 * @description P1799: the call-recording database functions on TEST, each called as its real caller (a signed-in
 * participant, a signed-in outsider, or the service role). No browser page.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1799-db-schema.spec.ts
 */
// e2e-exclusive: shares the TEST server's call sweep (a running call is ended by it when nobody is connected).
import { test, expect } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestOrganization, createTestMembership, deleteTestOrganization } from '../helpers/test-organization';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { adminConversation, signIn, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

let A: TestUser | undefined;
let B: TestUser | undefined;
let C: TestUser | undefined;
let sa: SignedIn;
let sb: SignedIn;
let sc: SignedIn;
let conv = '';
let rec = '';
const rand = (n: number) => Math.random().toString(36).slice(2, 2 + n).padEnd(n, 'x');
const devA = 'devA_' + rand(8);
const recordings = new Set<string>();
const calls = new Set<string>();

type Json = Record<string, unknown>;

async function rpc(c: SupabaseClient, fn: string, args: Json): Promise<{ data: unknown; error: { message: string } | null }> {
  const { data, error } = await c.rpc(fn, args);
  return { data, error };
}
async function must(c: SupabaseClient, fn: string, args: Json): Promise<unknown> {
  const { data, error } = await rpc(c, fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data;
}

/** Ends the chat's running call (if any), then starts a fresh one with both A and B holding a pass. */
async function newCall(): Promise<string> {
  const { error: e0 } = await supabaseAdmin
    .from('chat_calls')
    .update({ ended_at: new Date().toISOString(), end_reason: 'empty' })
    .eq('conversation_id', conv)
    .is('ended_at', null);
  if (e0) throw new Error(`end previous call: ${e0.message}`);
  const { data, error } = await supabaseAdmin
    .from('chat_calls')
    .insert({ conversation_id: conv, started_by: sa.userId, ends_at: new Date(Date.now() + 3600_000).toISOString() })
    .select('id')
    .single();
  if (error || !data) throw new Error(`insert call: ${error?.message}`);
  const id = (data as { id: string }).id;
  calls.add(id);
  const { error: e2 } = await supabaseAdmin.from('chat_call_passes').insert([
    { call_id: id, user_id: sa.userId },
    { call_id: id, user_id: sb.userId },
  ]);
  if (e2) throw new Error(`insert passes: ${e2.message}`);
  return id;
}

async function recRow(id: string) {
  const { data, error } = await supabaseAdmin.from('call_recordings').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`read recording: ${error.message}`);
  return data as Record<string, unknown> | null;
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1799-db-schema: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `RecA ${RUN}` });
  B = await createTestUser({ name: `RecB ${RUN}` });
  C = await createTestUser({ name: `RecC ${RUN}` });
  sa = await signIn(A);
  sb = await signIn(B);
  sc = await signIn(C);
  const [lo, hi] = [sa.userId, sb.userId].sort();
  const { data, error } = await supabaseAdmin
    .from('chat_conversations')
    .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi })
    .select('id')
    .single();
  if (error || !data) throw new Error(`insert conversation: ${error?.message}`);
  conv = (data as { id: string }).id;
  // Recording is Premium by the call's host (test 0); A hosts every call here. The row goes with A's profile.
  await newCall();
});

async function exemptA(on: boolean) {
  const { error } = on
    ? await supabaseAdmin.from('plan_exempt').insert({ user_id: sa.userId })
    : await supabaseAdmin.from('plan_exempt').delete().eq('user_id', sa.userId);
  if (error) throw new Error(`plan_exempt: ${error.message}`);
}

test.afterAll(async () => {
  const step = async (what: string, fn: () => PromiseLike<unknown>) => {
    try {
      const r = (await fn()) as { error?: { message: string } | null } | undefined;
      if (r && r.error) console.error(`p1799 cleanup ${what}: ${r.error.message}`);
    } catch (e) {
      console.error(`p1799 cleanup ${what}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  for (const id of recordings) await step(`recording ${id}`, () => supabaseAdmin.from('call_recordings').delete().eq('id', id));
  for (const id of calls) await step(`call ${id}`, () => supabaseAdmin.from('chat_calls').delete().eq('id', id));
  if (conv) await step('conversation', () => supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
  for (const u of [A, B, C]) {
    if (u) await step(`user ${u.email}`, () => deleteTestUser(u.user.id));
  }
});

test('0. a free host: nobody can start a recording; once the host is Premium it starts, and a running one can be joined after', async () => {
  expect(await must(sa.client, 'call_recording_start', { p_conversation: conv })).toEqual({ ok: false, reason: 'plan_host' });
  expect(await must(sb.client, 'call_recording_start', { p_conversation: conv })).toEqual({ ok: false, reason: 'plan_other' });
  const { count, error } = await supabaseAdmin.from('call_recordings').select('id', { count: 'exact', head: true }).eq('conversation_id', conv);
  expect(error).toBeNull();
  expect(count, 'a refusal leaves no recording').toBe(0);
  await exemptA(true);
  const r = (await must(sb.client, 'call_recording_start', { p_conversation: conv })) as Json;
  expect(r.ok).toBe(true);
  recordings.add(r.recording_id as string);
  await exemptA(false);
  expect(await must(sa.client, 'call_recording_start', { p_conversation: conv })).toMatchObject({ ok: true, created: false, recording_id: r.recording_id });
  await must(sa.client, 'call_recording_stop', { p_recording: r.recording_id });
  await exemptA(true);
  await newCall();
});

test('1. start: A creates, B joins the same one, C (not in the call) is refused', async () => {
  const a = (await must(sa.client, 'call_recording_start', { p_conversation: conv })) as Json;
  expect(a.ok).toBe(true);
  expect(a.created).toBe(true);
  expect(typeof a.recording_id).toBe('string');
  rec = a.recording_id as string;
  recordings.add(rec);
  const b = (await must(sb.client, 'call_recording_start', { p_conversation: conv })) as Json;
  expect(b).toMatchObject({ ok: true, created: false, recording_id: rec });
  const c = (await must(sc.client, 'call_recording_start', { p_conversation: conv })) as Json;
  expect(c).toEqual({ ok: false, reason: 'not_in_call' });
});

test('2. join: next span is 0; a 4th distinct device is refused', async () => {
  const j = (await must(sa.client, 'call_recording_join', {
    p_recording: rec, p_device: devA, p_label: 'laptop', p_container: 'webm',
  })) as Json;
  expect(j.ok).toBe(true);
  expect(j.next_av_span).toBe(0);
  for (const n of [1, 2]) {
    const x = (await must(sa.client, 'call_recording_join', {
      p_recording: rec, p_device: `devX${n}_` + rand(8), p_label: 'phone', p_container: 'webm',
    })) as Json;
    expect(x.ok).toBe(true);
  }
  const fourth = (await must(sa.client, 'call_recording_join', {
    p_recording: rec, p_device: 'devX4_' + rand(8), p_label: 'tablet', p_container: 'webm',
  })) as Json;
  expect(fourth).toEqual({ ok: false, reason: 'too_many_devices' });
});

test('3. span start and the upload check', async () => {
  const s = await must(sa.client, 'call_recording_span_start', {
    p_recording: rec, p_device: devA, p_track: 'av', p_span: 0, p_started_server_ms: Date.now(),
  });
  expect(s).toBe(true);
  expect(await must(sa.client, 'call_recording_upload_check', { p_recording: rec, p_device: devA })).toEqual({
    ok: true, container: 'webm',
  });
  expect(await must(sb.client, 'call_recording_upload_check', { p_recording: rec, p_device: devA })).toEqual({
    ok: false, reason: 'no_device',
  });
  expect(await must(sa.client, 'call_recording_upload_check', { p_recording: rec, p_device: 'never_' + rand(8) })).toEqual({
    ok: false, reason: 'no_device',
  });
});

test('4. a signed-in user may not call the service-only functions', async () => {
  const before = await recRow(rec);
  const now = new Date().toISOString();
  const calls4: Array<[string, Json]> = [
    ['call_recordings_due_combine', { p_now: now }],
    ['call_recording_combine_claim', { p_recording: rec, p_now: now }],
    ['call_recording_mark_purged', { p_recording: rec }],
    ['call_recording_purge', { p_recording: rec }],
    ['call_recordings_expired', { p_now: now }],
    ['call_recording_devices_to_verify', { p_now: now, p_limit: 10 }],
  ];
  for (const [fn, args] of calls4) {
    const { error } = await rpc(sa.client, fn, args);
    expect(error, `${fn} as a signed-in user should be refused`).not.toBeNull();
  }
  const after = await recRow(rec);
  expect(after).toEqual(before);
});

test('5. stop: B stops it; a second stop says already', async () => {
  expect(await must(sb.client, 'call_recording_stop', { p_recording: rec })).toEqual({
    ok: true, already: false, discarded: false,
  });
  expect(await must(sb.client, 'call_recording_stop', { p_recording: rec })).toMatchObject({ ok: true, already: true });
});

test('6. report finish: invalid changes nothing, valid is stored, B cannot report for A', async () => {
  const bad = await must(sa.client, 'call_recording_report_finish', {
    p_recording: rec, p_device: devA, p_spans: [{ track: 'xx', span: 0, segments: 1 }],
  });
  expect(bad).toEqual({ ok: false, reason: 'invalid' });
  const { data: d0 } = await supabaseAdmin.from('call_recording_devices').select('reported_at')
    .eq('recording_id', rec).eq('device_id', devA).single();
  expect((d0 as { reported_at: string | null }).reported_at).toBeNull();

  const good = await must(sa.client, 'call_recording_report_finish', {
    p_recording: rec, p_device: devA,
    p_spans: [
      { track: 'av', span: 0, segments: 2, started_server_ms: null },
      { track: 'audio', span: 0, segments: 1, started_server_ms: Date.now() },
    ],
  });
  expect(good).toEqual({ ok: true });
  const other = await must(sb.client, 'call_recording_report_finish', {
    p_recording: rec, p_device: devA, p_spans: [],
  });
  expect(other).toEqual({ ok: false, reason: 'no_device' });
});

test('6b. report finish: a 180-minute recording fits (P1787 calls, founder 2026-12-11); past the bounds is invalid', async () => {
  const report = (spans: Json) => must(sa.client, 'call_recording_report_finish', { p_recording: rec, p_device: devA, p_spans: spans });
  // 180 minutes of 10 s segments in one span, on both tracks.
  expect(await report([
    { track: 'av', span: 0, segments: 1080, started_server_ms: null },
    { track: 'audio', span: 0, segments: 1080, started_server_ms: null },
  ])).toEqual({ ok: true });
  expect(await report([{ track: 'av', span: 0, segments: 1201, started_server_ms: null }])).toEqual({ ok: false, reason: 'invalid' });
  // Two spans of 1200 plus one more segment in a third: over 2400 for the track.
  expect(await report([
    { track: 'av', span: 0, segments: 1200, started_server_ms: null },
    { track: 'av', span: 1, segments: 1200, started_server_ms: null },
    { track: 'av', span: 2, segments: 1, started_server_ms: null },
  ])).toEqual({ ok: false, reason: 'invalid' });
  // Put back test 6's report (the later steps read it); span 1 and 2 above were refused with the report, so none remain.
  expect(await report([
    { track: 'av', span: 0, segments: 2, started_server_ms: null },
    { track: 'audio', span: 0, segments: 1, started_server_ms: Date.now() },
  ])).toEqual({ ok: true });
});

test('7. the signing check: devices_to_verify and device_checked', async () => {
  const now = new Date();
  const list = async (at: Date) => {
    const data = (await must(supabaseAdmin, 'call_recording_devices_to_verify', { p_now: at.toISOString(), p_limit: 200 })) as Array<{
      recording_id: string; user_id: string; device_id: string; reported_at: string; spans: Array<{ track: string; span: number; segments: number }>;
    }>;
    return data.filter((r) => r.recording_id === rec);
  };
  const first = await list(now);
  const mine = first.find((r) => r.device_id === devA);
  expect(mine).toBeTruthy();
  expect(mine!.spans).toEqual(expect.arrayContaining([
    { track: 'av', span: 0, segments: 2 },
    { track: 'audio', span: 0, segments: 1 },
  ]));
  expect(mine!.spans.length).toBe(2);

  const incomplete = await must(supabaseAdmin, 'call_recording_device_checked', {
    p_recording: rec, p_user: sa.userId, p_device: devA, p_reported_at: mine!.reported_at, p_complete: false,
  });
  expect(incomplete).toBe(true);
  const { data: d1 } = await supabaseAdmin.from('call_recording_devices').select('finished_at')
    .eq('recording_id', rec).eq('device_id', devA).single();
  expect((d1 as { finished_at: string | null }).finished_at).toBeNull();
  expect((await list(new Date())).some((r) => r.device_id === devA)).toBe(false);
  expect((await list(new Date(Date.now() + 11 * 60_000))).some((r) => r.device_id === devA)).toBe(true);

  const complete = await must(supabaseAdmin, 'call_recording_device_checked', {
    p_recording: rec, p_user: sa.userId, p_device: devA, p_reported_at: mine!.reported_at, p_complete: true,
  });
  expect(complete).toBe(true);
  const { data: d2 } = await supabaseAdmin.from('call_recording_devices').select('finished_at')
    .eq('recording_id', rec).eq('device_id', devA).single();
  expect((d2 as { finished_at: string | null }).finished_at).not.toBeNull();
});

test('8. get_call_recordings: counts, who may delete, outsiders see nothing', async () => {
  const asA = (await must(sa.client, 'get_call_recordings', { p_conversation: conv })) as Json[];
  expect(asA.length).toBe(1);
  expect(asA[0]).toMatchObject({ recording_id: rec, devices_total: 1, devices_finished: 1, can_delete: true });
  const asB = (await must(sb.client, 'get_call_recordings', { p_conversation: conv })) as Json[];
  expect(asB.length).toBe(1);
  expect(asB[0]!.can_delete).toBe(false);
  const asC = (await must(sc.client, 'get_call_recordings', { p_conversation: conv })) as Json[];
  expect(asC).toEqual([]);
});

test('9. combine: due, claim once, done only for the claimed run', async () => {
  const now = new Date().toISOString();
  const due = (await must(supabaseAdmin, 'call_recordings_due_combine', { p_now: now })) as Array<{ recording_id: string }>;
  expect(due.some((r) => r.recording_id === rec)).toBe(true);

  const m = (await must(supabaseAdmin, 'call_recording_combine_claim', { p_recording: rec, p_now: now })) as {
    run_id: string; devices: Array<{ spans: unknown[] }>; people: unknown[];
  } | null;
  expect(m).not.toBeNull();
  expect(typeof m!.run_id).toBe('string');
  expect(m!.devices.length).toBe(1);
  expect(m!.devices[0]!.spans.length).toBe(2);
  expect(m!.people.length).toBe(2);
  expect(await must(supabaseAdmin, 'call_recording_combine_claim', { p_recording: rec, p_now: now })).toBeNull();

  const outputs = [{ kind: 'combined', object: `${rec}/out/combined.mp4`, bytes: 10 }];
  expect(await must(supabaseAdmin, 'call_recording_combine_done', {
    p_recording: rec, p_run: crypto.randomUUID(), p_ok: true, p_outputs: outputs, p_first_frame_ms: 1765270000123,
  })).toBe(false);
  expect(await must(supabaseAdmin, 'call_recording_combine_done', {
    p_recording: rec, p_run: m!.run_id, p_ok: true, p_outputs: outputs, p_first_frame_ms: 1765270000123,
  })).toBe(true);

  const row = await recRow(rec);
  expect(row!.combine_state).toBe('done');
  expect(row!.combined_first_frame_at).not.toBeNull();

  const asB = (await must(sb.client, 'get_call_recordings', { p_conversation: conv })) as Array<{ outputs: Array<Json> }>;
  expect(asB[0]!.outputs).toEqual([{ kind: 'combined', bytes: 10, index: 0 }]);
  expect('object' in asB[0]!.outputs[0]!).toBe(false);
});

test('10. expiry, purge in two steps, then the row is gone', async () => {
  const now = Date.now();
  const expired = async (ms: number) =>
    ((await must(supabaseAdmin, 'call_recordings_expired', { p_now: new Date(ms).toISOString() })) as Array<{
      recording_id: string; purged_at: string | null;
    }>).find((r) => r.recording_id === rec);
  expect(await expired(now)).toBeUndefined();
  const later = await expired(now + 91 * 86400_000);
  expect(later).toBeTruthy();
  expect(later!.purged_at).toBeNull();

  expect(await must(supabaseAdmin, 'call_recording_mark_purged', { p_recording: rec })).toBe(true);
  const again = await expired(now + 91 * 86400_000);
  expect(again).toBeTruthy();
  expect(again!.purged_at).not.toBeNull();
  expect(await expired(now + 2 * 86400_000)).toBeUndefined();

  expect(await must(sa.client, 'get_call_recordings', { p_conversation: conv })).toEqual([]);
  expect(await must(sa.client, 'call_recording_upload_check', { p_recording: rec, p_device: devA })).toEqual({
    ok: false, reason: 'gone',
  });
  expect(await must(sa.client, 'call_recording_report_finish', { p_recording: rec, p_device: devA, p_spans: [] })).toEqual({
    ok: false, reason: 'gone',
  });

  expect(await must(supabaseAdmin, 'call_recording_purge', { p_recording: rec })).toBe(true);
  expect(await recRow(rec)).toBeNull();
});

test('11. a recording stopped before any span is discarded and not listed', async () => {
  await newCall();
  const s = (await must(sa.client, 'call_recording_start', { p_conversation: conv })) as Json;
  expect(s.ok).toBe(true);
  const id = s.recording_id as string;
  recordings.add(id);
  const stop = (await must(sa.client, 'call_recording_stop', { p_recording: id })) as Json;
  expect(stop).toMatchObject({ ok: true, discarded: true });
  const list = (await must(sa.client, 'get_call_recordings', { p_conversation: conv })) as Array<{ recording_id: string }>;
  expect(list.some((r) => r.recording_id === id)).toBe(false);
});

test('12. delete: only the one who started it', async () => {
  await newCall();
  const s = (await must(sa.client, 'call_recording_start', { p_conversation: conv })) as Json;
  expect(s.ok).toBe(true);
  const id = s.recording_id as string;
  recordings.add(id);
  const dev = 'devD_' + rand(8);
  const j = (await must(sa.client, 'call_recording_join', {
    p_recording: id, p_device: dev, p_label: 'laptop', p_container: 'webm',
  })) as Json;
  expect(j.ok).toBe(true);
  expect(await must(sa.client, 'call_recording_span_start', {
    p_recording: id, p_device: dev, p_track: 'av', p_span: 0, p_started_server_ms: Date.now(),
  })).toBe(true);
  expect(await must(sb.client, 'call_recording_delete', { p_recording: id })).toBe(false);
  expect(await must(sa.client, 'call_recording_delete', { p_recording: id })).toBe(true);
  expect(await must(sa.client, 'call_recording_upload_check', { p_recording: id, p_device: dev })).toEqual({
    ok: false, reason: 'gone',
  });
});

// Last: these delete the accounts the tests above use (founder 2026-12-12: the files go at once, the video is rebuilt).
test('12b. a group call that ended before the minute check saw anyone keeps its line when it was recorded, and only then', async () => {
  const org = await createTestOrganization({ name: `Rec lines ${RUN}` });
  const mine: string[] = [];
  try {
    for (const u of [sa, sb]) await createTestMembership(org.id, u.userId);
    await must(sa.client, 'get_my_chats', {}); // makes the group's chat
    const group = await adminConversation('group', { org_id: org.id });
    expect((await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', group)).error).toBeNull();
    const lines = async () => {
      const { data, error } = await supabaseAdmin.from('chat_messages').select('body').eq('conversation_id', group).in('system_kind', ['call', 'call_unread']);
      expect(error).toBeNull();
      return (data ?? []).map((m) => (JSON.parse((m as { body: string }).body) as { o: string }).o).sort();
    };
    const oneCall = async (record: boolean) => {
      const pass = (await must(supabaseAdmin, 'chat_call_issue_pass', { p_uid: sa.userId, p_conversation: group, p_session: null })) as { call_id: string; pass_id: number };
      mine.push(pass.call_id);
      if (record) {
        const r = (await must(sa.client, 'call_recording_start', { p_conversation: group })) as Json;
        recordings.add(r.recording_id as string);
      }
      expect(await lines()).toContain('started');
      await must(supabaseAdmin, 'chat_call_refund_pass', { p_pass: pass.pass_id, p_uid: sa.userId }); // ends the call: nobody else holds a pass
      const { data } = await supabaseAdmin.from('chat_calls').select('ended_at').eq('id', pass.call_id).single();
      expect((data as { ended_at: string | null }).ended_at).not.toBeNull();
    };
    await oneCall(false);
    expect(await lines()).toEqual([]);
    await oneCall(true);
    expect(await lines()).toEqual(['ended', 'started']);
  } finally {
    await supabaseAdmin.from('chat_calls').delete().in('id', mine);
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await deleteTestOrganization(org.id);
  }
});

test('13. a deleted account: off the list at once, files first, then a rebuild without them', async () => {
  // A second recording: C recorded; A's device joined but its span never reached the server and its report is still owed.
  await newCall();
  const owing = ((await must(sa.client, 'call_recording_start', { p_conversation: conv })) as Json).recording_id as string;
  recordings.add(owing);
  const late = 'devL_' + rand(8);
  const devC = 'devC_' + rand(8);
  expect(await must(sa.client, 'call_recording_present', { p_recording: owing, p_on_phone: false })).toBeTruthy();
  expect(((await must(sa.client, 'call_recording_join', { p_recording: owing, p_device: late, p_label: 'laptop', p_container: 'webm' })) as Json).ok).toBe(true);
  expect((await supabaseAdmin.from('call_recording_people').insert({ recording_id: owing, user_id: sc.userId })).error).toBeNull();
  expect((await supabaseAdmin.from('call_recording_devices').insert({ recording_id: owing, user_id: sc.userId, device_id: devC, container: 'webm' })).error).toBeNull();
  expect((await supabaseAdmin.from('call_recording_spans').insert({ recording_id: owing, user_id: sc.userId, device_id: devC, track: 'av', span: 0, started_server: new Date().toISOString() })).error).toBeNull();
  expect(((await must(sa.client, 'call_recording_stop', { p_recording: owing })) as Json).ok).toBe(true);

  await newCall();
  const s = (await must(sa.client, 'call_recording_start', { p_conversation: conv })) as Json;
  const id = s.recording_id as string;
  recordings.add(id);
  const dev = { a: 'devA_' + rand(8), b: 'devB_' + rand(8) };
  for (const [who, d] of [[sa, dev.a], [sb, dev.b]] as const) {
    expect(await must(who.client, 'call_recording_present', { p_recording: id, p_on_phone: false })).toBeTruthy();
    expect(((await must(who.client, 'call_recording_join', { p_recording: id, p_device: d, p_label: 'laptop', p_container: 'webm' })) as Json).ok).toBe(true);
    expect(await must(who.client, 'call_recording_span_start', { p_recording: id, p_device: d, p_track: 'av', p_span: 0, p_started_server_ms: Date.now() })).toBe(true);
  }
  // C was there without recording (a phone): only a name card.
  expect((await supabaseAdmin.from('call_recording_people').insert({ recording_id: id, user_id: sc.userId, on_phone: true })).error).toBeNull();
  expect(((await must(sa.client, 'call_recording_stop', { p_recording: id })) as Json).ok).toBe(true);
  expect((await supabaseAdmin.from('call_recording_devices').update({ finished_at: new Date().toISOString() }).eq('recording_id', id)).error).toBeNull();

  const at = (ms = 0) => new Date(Date.now() + ms).toISOString();
  const track = (u: string, d: string) => ({ kind: 'track', object: `${id}/out/track-${u}-${d}.mp4`, bytes: 5, user_id: u, device_id: d, label: 'x' });
  const combined = { kind: 'combined', object: `${id}/out/combined.mp4`, bytes: 10 };
  const claim = async () => (await must(supabaseAdmin, 'call_recording_combine_claim', { p_recording: id, p_now: at() })) as {
    run_id: string; devices: Array<{ user_id: string }>; people: Array<{ user_id: string }>;
  } | null;
  const done = (run: string, outputs: unknown[]) => must(supabaseAdmin, 'call_recording_combine_done', { p_recording: id, p_run: run, p_ok: true, p_outputs: outputs, p_first_frame_ms: Date.now() });
  const owed = async (ms = 0) => ((await must(supabaseAdmin, 'call_recording_erasures_due', { p_now: at(ms) })) as Array<{ recording_id: string; user_id: string; first_pass: boolean }>)
    .filter((e) => e.recording_id === id).map((e) => ({ user: e.user_id, first: e.first_pass }));
  const filesGone = (user: string, first: boolean) => must(supabaseAdmin, 'call_recording_erasure_done', { p_recording: id, p_user: user, p_first_pass: first });

  const run1 = await claim();
  expect(run1!.devices.length).toBe(2);
  expect(await done(run1!.run_id, [combined, track(sa.userId, dev.a), track(sb.userId, dev.b)])).toBe(true);

  // B deletes their account after the video was made.
  await must(sb.client, 'erase_my_account', {});
  B = undefined;
  expect(await recRow(id)).toMatchObject({ combine_state: 'waiting', combined_at: null, deleted_at: null });
  const { data: left } = await supabaseAdmin.from('call_recordings').select('outputs').eq('id', id).single();
  expect((left as { outputs: Json[] }).outputs).toEqual([track(sa.userId, dev.a)]);
  expect(await owed()).toEqual([{ user: sb.userId, first: true }]);
  expect(await claim()).toBeNull(); // not before the files are gone
  expect(await filesGone(sb.userId, true)).toBe(true);
  expect(await owed()).toEqual([]);

  const run2 = await claim();
  expect(run2!.devices.map((d) => d.user_id)).toEqual([sa.userId]);
  expect(run2!.people.some((p) => p.user_id === sb.userId)).toBe(false);

  // C deletes theirs while that run is going: its result (with C's name card) is thrown away.
  // It is the last of its four attempts: should it die unreported, the rebuild must still be allowed to run.
  const { error: lastTry } = await supabaseAdmin.from('call_recordings').update({ combine_attempts: 4 }).eq('id', id);
  expect(lastTry).toBeNull();
  await must(sc.client, 'erase_my_account', {});
  C = undefined;
  expect(await recRow(id)).toMatchObject({ combine_state: 'running', combine_rebuild: true, combine_attempts: 0 });
  expect((await recRow(owing))!.deleted_at).toBeNull(); // A's unreported video is not thrown away with C's
  expect(await owed()).toEqual([]); // the files wait for the run to end
  expect(await done(run2!.run_id, [combined, track(sa.userId, dev.a)])).toBe(true);
  const thrown = await recRow(id);
  expect(thrown).toMatchObject({ combine_state: 'waiting', combine_rebuild: false });
  expect((thrown!.outputs as Json[]).some((o) => o.kind === 'combined')).toBe(false);
  expect(await owed()).toEqual([{ user: sc.userId, first: true }]);
  expect(await filesGone(sc.userId, true)).toBe(true);
  const run3 = await claim();
  expect(run3!.people.map((p) => p.user_id)).toEqual([sa.userId]);
  expect(await done(run3!.run_id, [combined, track(sa.userId, dev.a)])).toBe(true);
  expect(await recRow(id)).toMatchObject({ combine_state: 'done' });

  // 8 days later the files are deleted once more (an upload signed before), then the note goes.
  expect((await owed(9 * 86400_000)).sort((x, y) => x.user.localeCompare(y.user)))
    .toEqual([sb.userId, sc.userId].sort().map((user) => ({ user, first: false })));
  expect(await filesGone(sb.userId, false)).toBe(true);
  expect(await filesGone(sc.userId, false)).toBe(true);
  expect(await owed(9 * 86400_000)).toEqual([]);

  // The last one who recorded: the whole recording goes.
  await must(sa.client, 'erase_my_account', {});
  A = undefined;
  const gone = await recRow(id);
  expect(gone!.deleted_at).not.toBeNull();
  expect(gone!.outputs).toBeNull();
});

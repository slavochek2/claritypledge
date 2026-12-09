/**
 * @file p1787-call-limits.spec.ts
 * @description P1787: the server's call limits for online event meetings, against TEST, calling the database rules
 * directly (no call engine, no minutes spent): the meeting opens 45 minutes early, ends at most 180 minutes after its
 * start, tells the browser its latest end; a person alone is ended after 21 minutes unless they pressed Stay; an exempt
 * account skips the per-person share, and nobody else does.
 *
 * Run: npx playwright test e2e/integration/p1787-call-limits.spec.ts
 */
// e2e-exclusive: holds the call sweep's lease and writes the call allow list, which every call run reads.
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { signIn, RUN, type SignedIn } from '../helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const MIN = 60_000;

test.describe.configure({ mode: 'serial', timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let sa: SignedIn;
let sb: SignedIn;
let eventId = '';
let conv = '';
let heldLease: string | null = null;

type Err = { message: string; code?: string } | null;
async function must<T>(what: string, q: PromiseLike<{ data: T; error: Err }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}
const iso = (ms: number) => new Date(ms).toISOString();
const issue = (uid: string) => supabaseAdmin.rpc('chat_call_issue_pass', {
  p_uid: uid, p_conversation: conv, p_session: crypto.randomUUID(),
});
const setEvent = (startMs: number, minutes: number) =>
  must('event time', supabaseAdmin.from('events').update({ datetime: iso(startMs), duration_minutes: minutes }).eq('id', eventId));
/** Ends every call in the meeting's chat and clears the pass history, so each test starts fresh. */
async function freshMeeting() {
  await must('end calls', supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
  await must('passes', supabaseAdmin.from('chat_call_passes').delete().in('user_id', [A.user.id, B.user.id]));
  await must('seen', supabaseAdmin.from('chat_call_seen').delete().in('user_id', [A.user.id, B.user.id]));
}

/** Takes or gives back the sweep's lease (as p1711-room-calls does), so no scheduled run acts meanwhile. */
async function holdSweep(on: boolean): Promise<string> {
  const state = () => supabaseAdmin.from('chat_call_sweep_state');
  if (!on) {
    if (heldLease) await state().update({ lease_id: null, lease_until: null }).eq('id', true).eq('lease_id', heldLease);
    heldLease = null;
    return '';
  }
  const id = crypto.randomUUID();
  const deadline = Date.now() + 70_000;
  for (;;) {
    const { data, error } = await state()
      .update({ lease_id: id, lease_until: iso(Date.now() + 300_000) })
      .eq('id', true).or(`lease_until.is.null,lease_until.lt.${iso(Date.now() - 5_000)}`).select('id');
    if (error) throw new Error(`sweep lease: ${error.message}`);
    if (data && data.length) {
      heldLease = id;
      return id;
    }
    if (Date.now() > deadline) throw new Error('sweep lease: a sweep run held it for over 70 s');
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

async function sessionOf(s: SignedIn): Promise<string> {
  const { data } = await s.client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('no session');
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')).session_id as string;
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1787: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `LimitsA ${RUN}` });
  B = await createTestUser({ name: `LimitsB ${RUN}` });
  const ev = await must('event', supabaseAdmin.from('events').insert({
    slug: `p1787-limits-${RUN}-${Math.random().toString(36).slice(2, 7)}`,
    title: `P1787 limits ${RUN}`,
    description: 'P1787 call limits integration',
    datetime: iso(Date.now()),
    duration_minutes: 90,
    location: 'Online on Clarity Pledge',
    meeting_mode: 'online_cp',
    host_id: A.user.id,
    preparation_enabled: false,
  }).select('id').single());
  eventId = (ev as { id: string }).id;
  await must('rsvp', supabaseAdmin.from('event_rsvps').insert([
    { event_id: eventId, profile_id: A.user.id },
    { event_id: eventId, profile_id: B.user.id },
  ]));
  sa = await signIn(A);
  sb = await signIn(B);
  const chats = await must('get_my_chats', sa.client.rpc('get_my_chats')) as { conversation_id: string; event_id: string | null }[];
  const evChat = chats.find((c) => c.event_id === eventId);
  if (!evChat) throw new Error('event chat not found');
  conv = evChat.conversation_id;
  await must('switch on', supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv));
  await must('allow', supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]));
});

test.afterAll(async () => {
  await holdSweep(false).catch(() => undefined);
  const failures: string[] = [];
  const step = async (name: string, q: PromiseLike<{ error: Err }>) => {
    const { error } = await q;
    if (error) failures.push(`${name}: ${error.message}`);
  };
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (conv) await step('calls', supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
  if (ids.length) {
    await step('exempt', supabaseAdmin.from('chat_call_share_exempt').delete().in('user_id', ids));
    await step('allow', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
    await step('seen', supabaseAdmin.from('chat_call_seen').delete().in('user_id', ids));
  }
  if (conv) await step('chat', supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
  if (eventId) await step('event', supabaseAdmin.from('events').delete().eq('id', eventId));
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id).catch((e) => failures.push(String(e)));
  if (failures.length) throw new Error(`p1787 cleanup failed: ${failures.join('; ')}`);
});

test('1. the meeting opens 45 minutes before its start, not earlier', async () => {
  await freshMeeting();
  await setEvent(Date.now() + 47 * MIN, 90);
  const early = await issue(A.user.id);
  expect(early.error?.code).toBe('CC015');
  await setEvent(Date.now() + 43 * MIN, 90);
  const open = await issue(A.user.id);
  expect(open.error).toBeNull();
});

test('2. a long event ends at start + 180, a short one at its end + 15; the pass names the latest end', async () => {
  await freshMeeting();
  const start = Date.now() - 10 * MIN;
  await setEvent(start, 240);
  const long = await must('long', issue(A.user.id)) as { ends_at: string; meeting_latest_end: string };
  expect(Date.parse(long.ends_at)).toBe(start + 180 * MIN);
  expect(Date.parse(long.meeting_latest_end)).toBe(Date.parse(long.ends_at));

  await freshMeeting();
  await setEvent(start, 120);
  const short = await must('short', issue(A.user.id)) as { ends_at: string; meeting_latest_end: string };
  expect(Date.parse(short.ends_at)).toBe(start + 135 * MIN);
  expect(Date.parse(short.meeting_latest_end)).toBe(start + 180 * MIN);
});

test('3. alone in a meeting: kept at 19 minutes and after a Stay, ended at 21 minutes with no Stay', async () => {
  await freshMeeting();
  await setEvent(Date.now() - 30 * MIN, 120);
  const pass = await must('pass', issue(A.user.id)) as { call_id: string };
  const call = pass.call_id;
  await must('age call', supabaseAdmin.from('chat_calls').update({ started_at: iso(Date.now() - 40 * MIN) }).eq('id', call));
  const session = await sessionOf(sa);
  const me = [{ sid: 'PA_alone_0', identity: A.user.id, joined_at: Math.floor((Date.now() - 40 * MIN) / 1000), camera: false, session }];
  const lease = await holdSweep(true);
  try {
    const sweep = async () => must('sweep', supabaseAdmin.rpc('chat_call_sweep_call', {
      p_lease: lease, p_call: call, p_room_exists: true, p_participants: me,
    })) as { remove: string[]; end: string | null };
    const watch = (alone: number, ack: number | null) => must('watch', supabaseAdmin.from('chat_call_watch')
      .update({ alone_since: iso(Date.now() - alone * MIN), alone_ack_at: ack === null ? null : iso(Date.now() - ack * MIN) })
      .eq('call_id', call));

    await watch(19, null);
    expect((await sweep()).end, '19 minutes alone: still asked, not ended').toBeNull();

    // Stay: only someone holding a pass for the call may say it; a member without one is quietly refused.
    expect(await must('stay (B, no pass)', sb.client.rpc('chat_call_still_here', { p_conversation: conv }))).toBe(false);
    await watch(30, null);
    expect(await must('stay (A)', sa.client.rpc('chat_call_still_here', { p_conversation: conv }))).toBe(true);
    expect((await sweep()).end, '30 minutes alone, Stay just pressed: kept').toBeNull();

    // A pass holder who has left (no live connection, pass older than 3 minutes) cannot keep the meeting alive.
    await must('age pass', supabaseAdmin.from('chat_call_passes').update({ issued_at: iso(Date.now() - 10 * MIN) }).eq('call_id', call));
    await must('A gone', supabaseAdmin.from('chat_call_seen').update({ gone_at: iso(Date.now()) }).eq('call_id', call));
    expect(await must('stay (A, left)', sa.client.rpc('chat_call_still_here', { p_conversation: conv }))).toBe(false);
    await must('A back', supabaseAdmin.from('chat_call_seen').update({ gone_at: null }).eq('call_id', call));
    expect(await must('stay (A, connected)', sa.client.rpc('chat_call_still_here', { p_conversation: conv }))).toBe(true);

    await watch(30, 22);
    expect((await sweep()).end, 'alone 30, Stay 22 minutes ago: ended').toBe('alone');
  } finally {
    await holdSweep(false);
  }
});

test('4. an exempt account skips the per-person share (minutes and data); others are still refused', async () => {
  await freshMeeting();
  await setEvent(Date.now() - 10 * MIN, 120);
  const first = await must('first pass', issue(B.user.id)) as { call_id: string };
  const spent = (uid: string, sid: string, minutes: number, mb: number) => must('spend share', supabaseAdmin.from('chat_call_seen').insert({
    call_id: first.call_id, sid, user_id: uid, minutes_credited: minutes, mb_credited: mb,
    joined_at: iso(Date.now()), last_seen: iso(Date.now()), gone_at: iso(Date.now()),
  }));
  await spent(A.user.id, 'PA_spentmin_0', 450, 0);
  await spent(B.user.id, 'PA_spentmb_0', 0, 4500);
  expect((await issue(A.user.id)).error?.code, 'minutes used, not exempt').toBe('CC006');
  expect((await issue(B.user.id)).error?.code, 'data used, not exempt').toBe('CC006');

  await must('exempt A', supabaseAdmin.from('chat_call_share_exempt').insert({ user_id: A.user.id }));
  await must('A data too', supabaseAdmin.from('chat_call_seen').update({ mb_credited: 4500 }).eq('sid', 'PA_spentmin_0'));
  expect((await issue(A.user.id)).error, 'exempt: minutes and data used, still let in').toBeNull();
  expect((await issue(B.user.id)).error?.code, 'the exemption is per account').toBe('CC006');

  const session = await sessionOf(sa);
  const lease = await holdSweep(true);
  try {
    const kept = await must('sweep', supabaseAdmin.rpc('chat_call_sweep_call', {
      p_lease: lease, p_call: first.call_id, p_room_exists: true,
      p_participants: [{ sid: 'PA_exempt_0', identity: A.user.id, joined_at: Math.floor(Date.now() / 1000), camera: false, session }],
    })) as { remove: string[] };
    expect(kept.remove, 'the sweep keeps an exempt account past its share').toEqual([]);
  } finally {
    await holdSweep(false);
  }
});

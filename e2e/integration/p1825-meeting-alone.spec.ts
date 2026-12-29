/**
 * @file p1825-meeting-alone.spec.ts
 * @description P1825 section 1: the server's alone rule for a MEETING chat (kind 'circle') against TEST, calling the sweep
 * directly (no call engine, no minutes spent). A person alone in a meeting is kept to 21 minutes and ended past 22 (P1965) with no
 * Stay; a Stay inside the last 22 minutes keeps it; a plain group chat still ends past 5 minutes alone.
 *
 * Run: npx playwright test e2e/integration/p1825-meeting-alone.spec.ts
 */
// e2e-exclusive: holds the call sweep's lease and writes the call allow list, which every call run reads.
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from '../helpers/test-organization';
import { signIn, adminConversation, RUN, type SignedIn } from '../helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const MIN = 60_000;

test.describe.configure({ mode: 'serial', timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let sa: SignedIn;
let sb: SignedIn;
let org: TestOrganization | null = null;
let meeting = '';
let group = '';
let heldLease: string | null = null;

type Err = { message: string; code?: string } | null;
async function must<T>(what: string, q: PromiseLike<{ data: T; error: Err }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}
const iso = (ms: number) => new Date(ms).toISOString();

/** Takes or gives back the sweep's lease (as p1787-call-limits does), so no scheduled run acts meanwhile. */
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

/** The first pass of a chat starts its call; returns the call id, aged so only the time alone decides. */
async function startCall(user: TestUser, conversation: string): Promise<string> {
  const pass = await must('pass', supabaseAdmin.rpc('chat_call_issue_pass', {
    p_uid: user.user.id, p_conversation: conversation, p_session: crypto.randomUUID(),
  })) as { call_id: string };
  const call = pass.call_id;
  await must('age call', supabaseAdmin.from('chat_calls').update({ started_at: iso(Date.now() - 40 * MIN), answered_at: iso(Date.now() - 39 * MIN) }).eq('id', call));
  await must('age pass', supabaseAdmin.from('chat_call_passes').update({ issued_at: iso(Date.now() - 10 * MIN) }).eq('call_id', call));
  return call;
}

/** One sweep with `user` as the only person in the room, and a way to backdate the alone clock and the last Stay.
 *  joined_at is now, not backdated: the alone rule reads alone_since only, and the sweep credits whole minutes from
 *  joined_at to TEST's monthly call meter, so a backdated join spent about 39 minutes of TEST's allowance per case
 *  (/finish round 2, Codex). Each case now credits 1 minute. */
function sweeper(call: string, user: TestUser, session: string, lease: string) {
  const me = [{ sid: `PA_p1825_${call.slice(0, 6)}`, identity: user.user.id, joined_at: Math.floor(Date.now() / 1000), camera: false, session }];
  return {
    sweep: async () => must('sweep', supabaseAdmin.rpc('chat_call_sweep_call', {
      p_lease: lease, p_call: call, p_room_exists: true, p_participants: me,
    })) as { remove: string[]; end: string | null },
    watch: (alone: number, ack: number | null) => must('watch', supabaseAdmin.from('chat_call_watch')
      .update({ alone_since: iso(Date.now() - alone * MIN), alone_ack_at: ack === null ? null : iso(Date.now() - ack * MIN) })
      .eq('call_id', call)),
  };
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1825: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `MeetAloneA ${RUN}` });
  B = await createTestUser({ name: `MeetAloneB ${RUN}` });
  sa = await signIn(A);
  sb = await signIn(B);
  // A meeting (kind 'circle') made by A, who is its host and first member (circle_create, P1748).
  const made = await must('circle_create', sa.client.rpc('circle_create', { p_title: `P1825 alone ${RUN}` })) as { conversation_id: string };
  meeting = made.conversation_id;
  // A plain group chat: the organization's, created on a member's first chat-list read (as p1711-room-calls does).
  org = await createTestOrganization({ name: `P1825 alone org ${RUN}` });
  await createTestMembership(org.id, B.user.id);
  await must('get_my_chats', sb.client.rpc('get_my_chats'));
  group = await adminConversation('group', { org_id: org.id });
  await must('switch on', supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).in('id', [meeting, group]));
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
  const chats = [meeting, group].filter(Boolean);
  // A deleted chat leaves its calls (unlinked), so delete them first; that cascades passes and seen rows.
  if (chats.length) await step('calls', supabaseAdmin.from('chat_calls').delete().in('conversation_id', chats));
  if (ids.length) {
    await step('seen', supabaseAdmin.from('chat_call_seen').delete().in('user_id', ids));
    await step('allow', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  }
  if (meeting) await step('meeting', supabaseAdmin.from('chat_conversations').delete().eq('id', meeting));
  if (org) {
    await step('org chat', supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id));
    // Deleting the org row cascades its memberships (P1193: never delete membership rows first).
    await step('org', supabaseAdmin.from('organization').delete().eq('id', org.id));
  }
  const userIds = [A, B].flatMap((u) => (u ? [u.user.id] : []));
  const gone = await deleteTestUsers(userIds).catch((e) => (failures.push(String(e)), null)); // one batch (metered rule 1)
  if (gone?.failed) failures.push(`${gone.failed} user(s) not deleted`);
  if (failures.length) throw new Error(`p1825 cleanup failed: ${failures.join('; ')}`);
});

test('1. alone in a meeting chat: kept at 6 and 21.5 minutes, ended past 22 with no Stay', async () => {
  const call = await startCall(A, meeting);
  const lease = await holdSweep(true);
  try {
    const { sweep, watch } = sweeper(call, A, await sessionOf(sa), lease);
    await watch(6, null);
    expect((await sweep()).end, '6 minutes alone (a group would end at 5): kept').toBeNull();
    await watch(21.5, null);
    expect((await sweep()).end, '21.5 minutes alone: kept (asked in the browser, half a minute left)').toBeNull();
    const { data: still } = await supabaseAdmin.from('chat_calls').select('ended_at').eq('id', call).single();
    expect(still?.ended_at, 'the meeting is still running').toBeNull();
    await watch(22.5, null);
    expect((await sweep()).end, 'past 22 minutes alone, no Stay: ended').toBe('alone');
  } finally {
    await holdSweep(false);
  }
});

test('2. a Stay inside the last 22 minutes keeps a meeting; an old one does not', async () => {
  const call = await startCall(A, meeting); // the first call ended above: a new pass starts a fresh one
  const lease = await holdSweep(true);
  try {
    const { sweep, watch } = sweeper(call, A, await sessionOf(sa), lease);
    await watch(22.5, 2);
    expect((await sweep()).end, 'alone 22.5 minutes, Stay 2 minutes ago: kept').toBeNull();
    await watch(22.5, 22.5);
    expect((await sweep()).end, 'alone 22.5 minutes, Stay 22.5 minutes ago: ended').toBe('alone');
  } finally {
    await holdSweep(false);
  }
});

test('3. a plain group chat alone 5.5 minutes is still ended (unchanged)', async () => {
  const call = await startCall(B, group);
  const lease = await holdSweep(true);
  try {
    const { sweep, watch } = sweeper(call, B, await sessionOf(sb), lease);
    await watch(5.5, null);
    expect((await sweep()).end, 'a group ends past 5 minutes alone').toBe('alone');
  } finally {
    await holdSweep(false);
  }
});

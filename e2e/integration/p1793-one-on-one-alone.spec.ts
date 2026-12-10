/**
 * @file p1793-one-on-one-alone.spec.ts
 * @description P1793: the server's alone rule for an answered one-on-one call, against TEST, calling the sweep directly
 * (no call engine, no minutes spent). One person alone is kept at 4 minutes (the old rule ended it after 60 seconds), and
 * ended after 5 minutes with the end reason a one-on-one always had, hung_up (founder, 2026-12-10: a Wi-Fi switch outlasts
 * a minute, and the person who left or dropped needs the time to Rejoin).
 *
 * Run: npx playwright test e2e/integration/p1793-one-on-one-alone.spec.ts
 */
// e2e-exclusive: holds the call sweep's lease and writes the call allow list, which every call run reads.
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from '../helpers/test-organization';
import { signIn, RUN, type SignedIn } from '../helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const MIN = 60_000;

test.describe.configure({ mode: 'serial', timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let sa: SignedIn;
let sb: SignedIn;
let org: TestOrganization | null = null;
let dm = '';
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

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1793: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `AloneA ${RUN}` });
  B = await createTestUser({ name: `AloneB ${RUN}` });
  // A direct chat needs a shared reason; a shared organisation is one.
  org = await createTestOrganization({ name: `P1793 alone org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  sa = await signIn(A);
  sb = await signIn(B);
  const data = await must('start_dm', sa.client.rpc('start_dm', { p_other: B.user.id }));
  const row = data as string | { id?: string; conversation_id?: string };
  dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  if (!dm) throw new Error('could not resolve conversation id');
  await must('switch on', supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', dm));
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
  // A deleted chat leaves its calls (unlinked), so delete them first; that cascades passes and seen rows.
  if (dm) await step('calls', supabaseAdmin.from('chat_calls').delete().eq('conversation_id', dm));
  if (ids.length) await step('allow', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  if (dm) await step('dm chat', supabaseAdmin.from('chat_conversations').delete().eq('id', dm));
  if (org) {
    await step('org chat', supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id));
    // Deleting the org row cascades its memberships (P1193: never delete membership rows first).
    await step('org', supabaseAdmin.from('organization').delete().eq('id', org.id));
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id).catch((e) => failures.push(String(e)));
  if (failures.length) throw new Error(`p1793 cleanup failed: ${failures.join('; ')}`);
});

test('alone in an answered one-on-one: kept at 4 minutes, ended after 5 as hung_up', async () => {
  const rang = await must('ring', sa.client.rpc('chat_call_ring', { p_conversation: dm, p_video: false })) as { status?: string; call_id?: string };
  expect(rang.status).toBe('ringing');
  const call = rang.call_id as string;
  const accepted = await must('accept', sb.client.rpc('chat_call_respond', { p_call: call, p_action: 'accept' })) as { status?: string };
  expect(accepted.status).toBe('answered');
  await must('pass A', supabaseAdmin.rpc('chat_call_issue_pass', { p_uid: A.user.id, p_conversation: dm, p_session: crypto.randomUUID() }));
  // Answered long ago, and no fresh pass that would hold the alone end off: only the time alone decides.
  await must('age call', supabaseAdmin.from('chat_calls').update({ started_at: iso(Date.now() - 20 * MIN), answered_at: iso(Date.now() - 19 * MIN) }).eq('id', call));
  await must('age passes', supabaseAdmin.from('chat_call_passes').update({ issued_at: iso(Date.now() - 10 * MIN) }).eq('call_id', call));

  // A is still in the room; B left or dropped (the engine no longer lists them).
  const me = [{ sid: 'PA_p1793_0', identity: A.user.id, joined_at: Math.floor((Date.now() - 19 * MIN) / 1000), camera: false, session: await sessionOf(sa) }];
  const lease = await holdSweep(true);
  try {
    const sweep = async () => must('sweep', supabaseAdmin.rpc('chat_call_sweep_call', {
      p_lease: lease, p_call: call, p_room_exists: true, p_participants: me,
    })) as { remove: string[]; end: string | null };
    const aloneFor = (minutes: number) => must('watch', supabaseAdmin.from('chat_call_watch')
      .update({ alone_since: iso(Date.now() - minutes * MIN) }).eq('call_id', call));

    expect((await sweep()).end, 'first sweep: one person seen, the alone clock starts').toBeNull();
    const { data: w } = await supabaseAdmin.from('chat_call_watch').select('alone_since').eq('call_id', call).single();
    expect(w?.alone_since, 'one person present starts the alone clock').not.toBeNull();

    await aloneFor(4);
    expect((await sweep()).end, '4 minutes alone (the old rule ended at 60 seconds): kept').toBeNull();
    const { data: still } = await supabaseAdmin.from('chat_calls').select('ended_at').eq('id', call).single();
    expect(still?.ended_at, 'the call is still running for the person who stayed').toBeNull();

    await aloneFor(5.5);
    expect((await sweep()).end, 'past 5 minutes alone: ended').toBe('hung_up');
    const { data: ended } = await supabaseAdmin.from('chat_calls').select('ended_at, end_reason').eq('id', call).single();
    expect(ended?.ended_at).not.toBeNull();
    expect(ended?.end_reason, "a one-on-one's end reason stays hung_up").toBe('hung_up');
  } finally {
    await holdSweep(false);
  }
});

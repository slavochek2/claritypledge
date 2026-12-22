/**
 * @file p1809-held-accounts.spec.ts
 * @description P1809: a guest is a held (anonymous) account, denied by default. Against the real TEST server, through the
 * anon key like the app: the door, the waiting list, what a guest may and may not reach, whose call a guest's call is, and
 * the claim (an email added to the held account keeps its id, its meeting and its messages). Each refusal sits next to a
 * passing control. No browser page.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1809-held-accounts.spec.ts
 */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, generateTestEmail, type TestUser } from '../helpers/test-user';
import { anonClient, collect, closeAll, fireUntil, ok, refused, purgeChatFor, signIn, type SignedIn } from '../helpers/test-chat';
import { testDbSql } from '../helpers/test-db-sql';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

const supabaseUrl = process.env.VITE_SUPABASE_URL ?? '';
const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const TERMS = 'v2.1';
const GUEST_HINT = 'p1809_guest';

interface Meeting { conversation_id: string; code: string }

const users: TestUser[] = [];
const guests: string[] = [];
const chats: string[] = [];
let host: SignedIn;
let other: SignedIn;
let guest: SignedIn;
let meeting: Meeting;
let otherMeeting: Meeting;

async function newGuest(name: string): Promise<SignedIn> {
  const client = anonClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user || !data.session) throw new Error(`anonymous sign-in: ${error?.message}`);
  guests.push(data.user.id);
  client.realtime.setAuth(data.session.access_token);
  await ok(client.rpc('guest_enter', { p_name: name, p_terms_version: TERMS }), 'guest_enter');
  return { client, userId: data.user.id };
}

async function newMeeting(who: SignedIn): Promise<Meeting> {
  const m = await ok<Meeting>(who.client.rpc('circle_create', {}), 'circle_create');
  chats.push(m.conversation_id);
  return m;
}

async function guestRefused(p: PromiseLike<{ data: unknown; error: { message: string; code?: string; hint?: string } | null }>, what: string) {
  const e = (await refused(p, what)) as { code?: string; hint?: string };
  expect(e.code, what).toBe('42501');
  expect(e.hint, what).toBe(GUEST_HINT);
}

const state = (c: SupabaseClient, code: string) =>
  ok<{ state: string; conversation_id: string | null }>(c.rpc('circle_peek', { p_code: code }), 'circle_peek');

test.beforeAll(async () => {
  const [h, o] = [await createTestUser({ name: 'E2E Host P1809' }), await createTestUser({ name: 'E2E Other P1809' })];
  users.push(h, o);
  host = await signIn(h);
  other = await signIn(o);
  meeting = await newMeeting(host);
  otherMeeting = await newMeeting(other);
});

test.afterAll(async () => {
  await purgeChatFor([...users.map((u) => u.user.id), ...guests], chats);
  for (const id of guests) await supabaseAdmin.auth.admin.deleteUser(id);
  await deleteTestUsers(users.map((u) => u.user.id));
});

test('the door: a name and the accepted terms make a profile with no email', async () => {
  guest = await newGuest('  Anna   Guest ');
  const { data } = await supabaseAdmin.from('profiles')
    .select('name,email,has_pledged,is_verified,accepted_terms_version').eq('id', guest.userId).single();
  expect(data).toEqual({ name: 'Anna Guest', email: null, has_pledged: false, is_verified: false, accepted_terms_version: TERMS });
  const { data: terms } = await supabaseAdmin.from('terms_acceptances')
    .select('terms_version,acceptance_mode,accepted_at').eq('user_id', guest.userId);
  expect(terms).toHaveLength(1);
  expect(terms![0]).toMatchObject({ terms_version: TERMS, acceptance_mode: 'notice' });
  expect(terms![0].accepted_at).toBeTruthy();

  // Twice is the same account and one record; a bad name and a bad version are refused; a registered person is refused.
  await ok(guest.client.rpc('guest_enter', { p_name: 'Anna Guest', p_terms_version: TERMS }), 'again');
  expect((await refused(guest.client.rpc('guest_enter', { p_name: '  ', p_terms_version: TERMS }), 'blank name')).code).toBe('22023');
  expect((await refused(guest.client.rpc('guest_enter', { p_name: 'x'.repeat(61), p_terms_version: TERMS }), 'long name')).code).toBe('22023');
  expect((await refused(guest.client.rpc('guest_enter', { p_name: 'Anna', p_terms_version: '' }), 'no terms')).code).toBe('22023');
  expect((await refused(host.client.rpc('guest_enter', { p_name: 'Host', p_terms_version: TERMS }), 'registered')).code).toBe('42501');
});

test('only a held account may have no email', async () => {
  const { error } = await supabaseAdmin.from('profiles').update({ email: null }).eq('id', host.userId);
  expect(error?.code).toBe('23502');
});

test('a link alone seats nobody; the host sees the wait marked guest and lets them in', async () => {
  expect((await state(guest.client, meeting.code)).state).toBe('can_ask');
  // Not a member yet: the chat is closed to them.
  await refused(guest.client.rpc('circle_info', { p_conversation: meeting.conversation_id }), 'info before admission');
  await refused(guest.client.rpc('send_chat_message', { p_conversation: meeting.conversation_id, p_body: 'early' }), 'message before admission');

  expect((await ok<{ state: string }>(guest.client.rpc('circle_ask', { p_code: meeting.code }), 'ask')).state).toBe('waiting');
  // A registered person waits beside them, unmarked.
  await ok(other.client.rpc('circle_ask', { p_code: meeting.code }), 'other asks');
  const waiting = await ok<Array<{ profile_id: string; name: string; is_guest: boolean }>>(
    host.client.rpc('circle_waiting', { p_conversation: meeting.conversation_id }), 'waiting');
  expect(waiting.map((w) => [w.profile_id, w.name, w.is_guest])).toEqual([
    [guest.userId, 'Anna Guest', true],
    [other.userId, 'E2E Other P1809', false],
  ]);
  await ok(host.client.rpc('circle_decline', { p_conversation: meeting.conversation_id, p_profile: other.userId }), 'decline other');

  expect(await ok(host.client.rpc('circle_let_in', { p_conversation: meeting.conversation_id, p_profile: guest.userId }), 'let in')).toBe('ok');
  expect(await state(guest.client, meeting.code)).toMatchObject({ state: 'member', conversation_id: meeting.conversation_id });
  expect(await ok(host.client.rpc('circle_guests', { p_conversation: meeting.conversation_id }), 'guests')).toEqual([guest.userId]);
  // Nobody outside the meeting learns who its guests are.
  expect(await ok(other.client.rpc('circle_guests', { p_conversation: meeting.conversation_id }), 'guests, outsider')).toEqual([]);
});

test('inside the meeting a guest sends and reads messages, live too', async () => {
  await ok(host.client.rpc('send_chat_message', { p_conversation: meeting.conversation_id, p_body: 'welcome' }), 'host sends');
  await ok(guest.client.rpc('send_chat_message', { p_conversation: meeting.conversation_id, p_body: 'hello from a guest' }), 'guest sends');
  const rows = await ok<Array<{ body: string }>>(
    guest.client.from('chat_messages').select('body').eq('conversation_id', meeting.conversation_id), 'guest reads');
  expect(rows.map((r) => r.body)).toEqual(expect.arrayContaining(['welcome', 'hello from a guest']));

  const live = await collect(guest.client, 'guest');
  try {
    let n = 0;
    const got = await fireUntil(
      () => Promise.resolve(host.client.rpc('send_chat_message', { p_conversation: meeting.conversation_id, p_body: `live ${n++}` })),
      () => live.messages.some((m) => String(m.new.body).startsWith('live')));
    expect(got, 'the guest receives live messages').toBe(true);
  } finally {
    await closeAll(live);
  }
});

test('another chat is refused: reading, writing and live', async () => {
  await ok(other.client.rpc('send_chat_message', { p_conversation: otherMeeting.conversation_id, p_body: 'secret' }), 'control');
  const read = await ok<unknown[]>(
    guest.client.from('chat_messages').select('id').eq('conversation_id', otherMeeting.conversation_id), 'read other');
  expect(read).toEqual([]);
  expect((await refused(guest.client.rpc('send_chat_message', { p_conversation: otherMeeting.conversation_id, p_body: 'x' }), 'write other')).code).toBe('42501');
  await refused(guest.client.rpc('circle_info', { p_conversation: otherMeeting.conversation_id }), 'info other');
  expect(await ok(guest.client.rpc('circle_members', { p_conversation: otherMeeting.conversation_id }), 'members other')).toEqual([]);
  expect((await state(guest.client, otherMeeting.code)).conversation_id).toBeNull();
});

test('everything outside the meeting is refused by the server', async () => {
  const c = guest.client;
  // Functions a registered person may call.
  await guestRefused(c.rpc('circle_create', {}), 'start a meeting');
  await guestRefused(c.rpc('start_dm', { p_other: host.userId }), 'start a direct chat');
  await guestRefused(c.rpc('search_profiles', { p_query: 'e2e' }), 'search people');
  await guestRefused(c.rpc('circle_add_person', { p_conversation: meeting.conversation_id, p_profile: other.userId }), 'add a person');
  await guestRefused(c.rpc('circle_new_link', { p_conversation: meeting.conversation_id }), 'make a link');
  await guestRefused(c.rpc('upsert_my_profile', { p_data: { name: 'x', slug: 'x' } }), 'write a profile');
  // GraphQL is a second way to the same tables. TEST serves no GraphQL address (404), so the gate itself is asked, with the path the
  // hosted gateway gives it; the live check on prod is in the spec's Pre-deploy Checklist.
  const gate = (path: string, anonymous: boolean) => testDbSql(`SELECT set_config('request.jwt.claims', '{"is_anonymous": ${anonymous}}', true),
    set_config('request.path', '${path}', true), set_config('request.method', 'POST', true); SELECT public._held_gate()`)
    .then(() => 'open', (e: Error) => (/sign up to continue/.test(e.message) ? 'refused' : e.message));
  expect(await gate('/rpc/graphql', true)).toBe('refused');
  expect(await gate('/rpc/graphql', false)).toBe('open');
  expect(await gate('/rpc/circle_ask', true)).toBe('open');
  // Tables.
  await guestRefused(c.from('events').select('id').limit(1), 'read events');
  await guestRefused(c.from('organization').select('id').limit(1), 'read groups');
  await guestRefused(c.from('profiles').update({ name: 'x' }).eq('id', guest.userId).select('id'), 'edit a profile');
  await guestRefused(c.from('points').insert({ statement: 'x', first_validator_id: guest.userId }).select('id'), 'create a point');
  // Profiles: only people of the meeting.
  const seen = await ok<Array<{ id: string }>>(c.from('profiles').select('id').in('id', [guest.userId, host.userId, other.userId]), 'profiles');
  expect(seen.map((p) => p.id).sort()).toEqual([guest.userId, host.userId].sort());
  expect(await ok(c.rpc('get_profile_by_id', { p_id: other.userId }), 'outsider profile')).toBeNull();
  expect(await ok(c.rpc('get_profile_by_id', { p_id: host.userId }), 'host profile')).toMatchObject({ id: host.userId, email: null });
  // Control: the same calls by a registered person are not caught by the guest rules.
  await ok(other.client.from('events').select('id').limit(1), 'registered reads events');
  expect((await ok<Array<{ id: string }>>(other.client.from('profiles').select('id').in('id', [host.userId, other.userId]), 'registered reads profiles')).length).toBe(2);
});

test('a closed table cannot be read through an open one, nor through storage', async () => {
  // profiles is open to a guest, event_rsvps is not: the embedded rows must be empty whatever exists.
  const { data, error } = await guest.client.from('profiles').select('id, event_rsvps(*)').eq('id', host.userId);
  if (error) expect(['42501', 'PGRST200', 'PGRST201']).toContain(error.code);
  else expect((data as unknown as Array<{ event_rsvps: unknown[] }>)[0].event_rsvps).toEqual([]);
  const { data: files } = await guest.client.storage.from('avatars').list('');
  expect(files ?? []).toEqual([]);
  const up = await guest.client.storage.from('avatars').upload(`${guest.userId}/${randomUUID()}.png`, new Blob(['x'], { type: 'image/png' }));
  expect(up.error).toBeTruthy();
});

test('the rules cover every table and function there is (derived from the live catalog)', async () => {
  const rows = (await testDbSql(`
    SELECT c.relname AS t, c.relname = ANY (public._held_tables()) AS listed,
           EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname
                    AND p.policyname = 'p1809_no_held_accounts' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL') AS closed
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m','f')
       AND (has_any_column_privilege('authenticated', c.oid, 'select') OR has_any_column_privilege('authenticated', c.oid, 'insert')
            OR has_any_column_privilege('authenticated', c.oid, 'update') OR has_table_privilege('authenticated', c.oid, 'delete'))`)) as
    Array<{ t: string; listed: boolean; closed: boolean }>;
  expect(rows.find((r) => r.t === 'events')).toMatchObject({ closed: true, listed: false });
  expect(rows.find((r) => r.t === 'chat_messages')).toMatchObject({ closed: false, listed: true });
  expect(rows.filter((r) => r.listed === r.closed).map((r) => r.t), 'a new table must get the p1809_no_held_accounts policy or a place in _held_tables()').toEqual([]);

  const gone = (await testDbSql(`SELECT f FROM unnest(public._held_functions()) f
    WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = f)`)) as Array<{ f: string }>;
  expect(gone, 'a listed function that does not exist').toEqual([]);
});

test('a guest is never found or messaged from outside', async () => {
  const { data } = await supabaseAdmin.from('profiles').select('slug').eq('id', guest.userId).single();
  const slug = (data as { slug: string }).slug;
  expect(await ok(other.client.rpc('find_profile_by_handle', { p_handle: slug }), 'by handle')).toEqual([]);
  expect(await ok(other.client.rpc('can_message_by_handle', { p_handle: slug, p_expected: guest.userId }), 'can message')).toBe(false);
  expect(await ok(host.client.rpc('can_message_profile', { p_other: guest.userId }), 'host can message')).toBe(false);
});

test('a guest never becomes the host, and a call they open is the host\'s call', async () => {
  const h2 = await newMeeting(host);
  const g2 = await newGuest('Second Guest');
  await ok(g2.client.rpc('circle_ask', { p_code: h2.code }), 'ask');
  await ok(host.client.rpc('circle_let_in', { p_conversation: h2.conversation_id, p_profile: g2.userId }), 'let in');
  const { error } = await supabaseAdmin.rpc('chat_call_issue_pass', { p_uid: g2.userId, p_conversation: h2.conversation_id, p_session: randomUUID() });
  // The site-wide call meter or sweep may refuse on TEST; that is not what this test is about.
  test.info().annotations.push({ type: 'pass', description: error ? `${error.code} ${error.message}` : 'issued' });
  expect(error, error?.message).toBeNull();
  const { data: call } = await supabaseAdmin.from('chat_calls').select('id,started_by').eq('conversation_id', h2.conversation_id).single();
  expect((call as { started_by: string }).started_by).toBe(host.userId);
  await supabaseAdmin.from('chat_calls').delete().eq('id', (call as { id: string }).id);

  await ok(host.client.rpc('circle_leave', { p_conversation: h2.conversation_id }), 'host leaves');
  expect(await ok(g2.client.rpc('circle_info', { p_conversation: h2.conversation_id }), 'info')).toMatchObject({ is_host: false, members: 1 });
  const alone = await supabaseAdmin.rpc('chat_call_issue_pass', { p_uid: g2.userId, p_conversation: h2.conversation_id, p_session: randomUUID() });
  expect(alone.error?.code, 'no host left: no new call').toBe('CC008');
  // The link of a meeting with no host seats nobody.
  expect((await state(other.client, h2.code)).state).toBe('gone');
});

test('signing up keeps the account: same id, meeting and messages, and the guest rules lift', async () => {
  const email = generateTestEmail();
  // As the app does it: the same PKCE client asks for the mail, the mailed link is opened, and the code it returns is exchanged.
  const held = await guest.client.auth.getSession();
  const kept = new Map<string, string>();
  const browser = createClient(supabaseUrl, anonKey, { auth: { flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false, persistSession: true,
    storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) } } });
  await browser.auth.setSession({ access_token: held.data.session?.access_token ?? '', refresh_token: held.data.session?.refresh_token ?? '' });
  const { error } = await browser.auth.updateUser({ email });
  expect(error).toBeNull();
  const [{ t }] = (await testDbSql(`SELECT email_change_token_new AS t FROM auth.users WHERE id = '${guest.userId}'`)) as Array<{ t: string }>;
  const opened = await fetch(`${supabaseUrl}/auth/v1/verify?type=email_change&token=${t}`, { redirect: 'manual', headers: { apikey: anonKey } });
  const code = new URL(opened.headers.get('location') ?? 'http://none').searchParams.get('code');
  expect(code, 'the mailed link returns a code').toBeTruthy();
  const { data: rec } = await supabaseAdmin.auth.admin.getUserById(guest.userId);
  test.info().annotations.push({ type: 'is_anonymous after claim', description: String(rec.user?.is_anonymous) });
  expect(rec.user?.is_anonymous).toBe(false);
  // Browsers signed in before the link was opened are signed out (someone else may have typed this address into their guest account).
  const old = await guest.client.auth.refreshSession();
  expect(old.error, 'the old session must not survive the claim').not.toBeNull();
  // The link's code opens a new session in the browser that asked, on the same account.
  const { data: back, error: be } = await browser.auth.exchangeCodeForSession(code ?? '');
  expect(be).toBeNull();
  guest = { client: browser, userId: guest.userId };
  expect(back.user?.id).toBe(guest.userId);

  // The database fills the email in by itself: the mailed link may be opened in a browser our return page has no session in.
  const { data: filled } = await supabaseAdmin.from('profiles').select('email,is_verified').eq('id', guest.userId).single();
  expect(filled).toEqual({ email, is_verified: true });
  await ok(guest.client.rpc('upsert_my_profile', { p_data: { name: 'Anna Guest', slug: `e2e-p1809-${guest.userId.slice(0, 8)}`, accepted_terms_version: TERMS } }), 'profile');
  const { data: p } = await supabaseAdmin.from('profiles').select('email').eq('id', guest.userId).single();
  expect((p as { email: string }).email).toBe(email);
  const mine = await ok<Array<{ body: string }>>(
    guest.client.from('chat_messages').select('body').eq('conversation_id', meeting.conversation_id).eq('author_id', guest.userId), 'messages kept');
  expect(mine.map((m) => m.body)).toContain('hello from a guest');
  await ok(guest.client.from('events').select('id').limit(1), 'reads events now');
  const own = await ok<Meeting>(guest.client.rpc('circle_create', {}), 'starts a meeting now');
  chats.push(own.conversation_id);
  expect(await ok(host.client.rpc('circle_guests', { p_conversation: meeting.conversation_id }), 'guests')).toEqual([]);
});

// Founder, 2026-12-16 (D13): they had left, signed up, and found an account without the meeting.
test('signing up after leaving puts them back in the meeting; a removed, refused, closed or blocked one stays out', async () => {
  const h = host.userId;
  const seated = async (g: SignedIn, m: Meeting) => {
    const { data, error } = await supabaseAdmin.from('chat_circle_members').select('left_at').eq('conversation_id', m.conversation_id).eq('profile_id', g.userId).single();
    if (error) throw new Error(error.message);
    return data.left_at === null;
  };
  const letIn = async (g: SignedIn, m: Meeting) => {
    await ok(g.client.rpc('circle_ask', { p_code: m.code }), 'ask');
    expect(await ok(host.client.rpc('circle_let_in', { p_conversation: m.conversation_id, p_profile: g.userId }), 'let in')).toBe('ok');
  };
  const leave = (g: SignedIn, m: Meeting) => ok(g.client.rpc('circle_leave', { p_conversation: m.conversation_id }), 'leave');
  // The database's own moment of signing up, the same for an email and for Google: the login is there and the account is no guest.
  const signUp = (g: SignedIn) => testDbSql(`UPDATE auth.users SET email = '${generateTestEmail()}', email_confirmed_at = now(), is_anonymous = false WHERE id = '${g.userId}'`);

  const m = await newMeeting(host);
  const left = await newGuest('Lea Left');
  await letIn(left, m);
  await ok(left.client.rpc('send_chat_message', { p_conversation: m.conversation_id, p_body: 'before I left' }), 'message');
  await leave(left, m);
  expect(await seated(left, m), 'control: leaving takes them out').toBe(false);
  await signUp(left);
  expect(await seated(left, m)).toBe(true);
  const members = await ok<string[]>(host.client.rpc('circle_members', { p_conversation: m.conversation_id }), 'members');
  expect(members).toContain(left.userId);
  expect(await ok(host.client.rpc('circle_guests', { p_conversation: m.conversation_id }), 'no longer a guest')).toEqual([]);
  expect(await testDbSql(`SELECT public._circle_host('${m.conversation_id}') AS id`), 'the host is unchanged').toEqual([{ id: h }]);

  // The call's end takes its guests out too, and they come back the same way.
  const ended = await newGuest('Eva Ended');
  await letIn(ended, m);
  await testDbSql(`UPDATE public.chat_circle_members SET left_at = now() WHERE conversation_id = '${m.conversation_id}' AND profile_id = '${ended.userId}'`); // what _held_call_ended writes
  await signUp(ended);
  expect(await seated(ended, m)).toBe(true);

  const removed = await newGuest('Rhea Removed');
  await letIn(removed, m);
  expect(await ok(host.client.rpc('circle_remove', { p_conversation: m.conversation_id, p_profile: removed.userId }), 'remove')).toBe('ok');
  await signUp(removed);
  expect(await seated(removed, m), 'the host removed them').toBe(false);

  // Removed once, let in again, and then left by themselves: the removal is over.
  const again = await newGuest('Ada Again');
  await letIn(again, m);
  await ok(host.client.rpc('circle_remove', { p_conversation: m.conversation_id, p_profile: again.userId }), 'remove');
  await letIn(again, m);
  await leave(again, m);
  await signUp(again);
  expect(await seated(again, m)).toBe(true);

  const refusedLater = await newGuest('Dora Declined');
  await letIn(refusedLater, m);
  await leave(refusedLater, m);
  await testDbSql(`INSERT INTO public.chat_circle_requests (conversation_id, profile_id, status, decided_at) VALUES ('${m.conversation_id}', '${refusedLater.userId}', 'declined', now())`);
  await signUp(refusedLater);
  expect(await seated(refusedLater, m), 'the host refused them after they left').toBe(false);

  const blocked = await newGuest('Bea Blocked');
  await letIn(blocked, m);
  await leave(blocked, m);
  await testDbSql(`INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES ('${h}', '${blocked.userId}')`);
  await signUp(blocked);
  expect(await seated(blocked, m), 'blocked by a member').toBe(false);

  // The refusal outlives the link it was made on: a new link deletes the request (D14).
  const relinked = await newMeeting(host);
  const refusedThenNewLink = await newGuest('Nia Newlink');
  await letIn(refusedThenNewLink, relinked);
  await leave(refusedThenNewLink, relinked);
  await ok(refusedThenNewLink.client.rpc('circle_ask', { p_code: relinked.code }), 'ask again');
  await ok(host.client.rpc('circle_decline', { p_conversation: relinked.conversation_id, p_profile: refusedThenNewLink.userId }), 'decline');
  await ok(host.client.rpc('circle_new_link', { p_conversation: relinked.conversation_id }), 'new link');
  await signUp(refusedThenNewLink);
  expect(await seated(refusedThenNewLink, relinked), 'refused, then a new link').toBe(false);

  // The host left for good while the guest was in: nobody comes back to become its host (D14).
  const hostless = await newMeeting(host);
  const lastGuest = await newGuest('Hal Hostless');
  await letIn(lastGuest, hostless);
  await ok(host.client.rpc('circle_leave', { p_conversation: hostless.conversation_id }), 'the host leaves');
  await testDbSql(`UPDATE public.chat_circle_members SET left_at = now() WHERE conversation_id = '${hostless.conversation_id}' AND profile_id = '${lastGuest.userId}'`); // what _held_call_ended writes
  await signUp(lastGuest);
  expect(await seated(lastGuest, hostless), 'no host is left').toBe(false);

  const shut = await newMeeting(host);
  const late = await newGuest('Cleo Closed');
  await letIn(late, shut);
  await leave(late, shut);
  await ok(host.client.rpc('circle_leave', { p_conversation: shut.conversation_id }), 'the last one out closes it');
  await signUp(late);
  expect(await seated(late, shut), 'the meeting is closed').toBe(false);

  // P1892: a group has no size limit (a full meeting used to keep them out): with 31 members the seat is restored.
  const big = await newMeeting(host);
  const extra = await newGuest('Fia Thirtyone');
  await letIn(extra, big);
  await leave(extra, big);
  // The 30 other seats exist only inside this one statement, with profiles that exist; nobody else ever sees them seated.
  await testDbSql(`DO $do$
    DECLARE v_ids uuid[];
    BEGIN
      SELECT array_agg(x.id) INTO v_ids FROM (SELECT p.id FROM public.profiles p WHERE p.email IS NOT NULL AND p.id <> '${h}'
        LIMIT 30) x;
      INSERT INTO public.chat_circle_members (conversation_id, profile_id, way) SELECT '${big.conversation_id}', unnest(v_ids), 'link';
      IF public._circle_count('${big.conversation_id}') <> 31 THEN RAISE EXCEPTION 'the meeting does not have 31 members'; END IF;
      UPDATE auth.users SET email = '${generateTestEmail()}', email_confirmed_at = now(), is_anonymous = false WHERE id = '${extra.userId}';
      DELETE FROM public.chat_circle_members WHERE conversation_id = '${big.conversation_id}' AND profile_id = ANY(v_ids);
    END $do$`);
  expect(await seated(extra, big), 'no size limit: put back').toBe(true);
});

test('an ordinary account confirming its email is not put back into a meeting it left', async () => {
  const m = await newMeeting(host);
  await ok(other.client.rpc('circle_ask', { p_code: m.code }), 'ask');
  await ok(host.client.rpc('circle_let_in', { p_conversation: m.conversation_id, p_profile: other.userId }), 'let in');
  await ok(other.client.rpc('circle_leave', { p_conversation: m.conversation_id }), 'leave');
  await testDbSql(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = '${other.userId}'`);
  await testDbSql(`UPDATE auth.users SET email_confirmed_at = now() WHERE id = '${other.userId}'`);
  const { data } = await supabaseAdmin.from('chat_circle_members').select('left_at').eq('conversation_id', m.conversation_id).eq('profile_id', other.userId).single();
  expect(data?.left_at).not.toBeNull();
});

test('an ordinary account confirming its email keeps its sessions', async () => {
  await testDbSql(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = '${other.userId}'`);
  const { error } = await supabaseAdmin.auth.admin.updateUserById(other.userId, { email_confirm: true });
  expect(error).toBeNull();
  const { data, error: re } = await other.client.auth.refreshSession();
  expect(re).toBeNull();
  expect(data.user?.id).toBe(other.userId);
});

test('a guest is told of a recording and may stop it, but their device joins none (D14)', async () => {
  const m = await newMeeting(host);
  const g = await newGuest('Rina Recorded');
  await ok(g.client.rpc('circle_ask', { p_code: m.code }), 'ask');
  expect(await ok(host.client.rpc('circle_let_in', { p_conversation: m.conversation_id, p_profile: g.userId }), 'let in')).toBe('ok');
  const call = await testDbSql<{ id: string }>(`INSERT INTO public.chat_calls (conversation_id, started_by, ends_at) VALUES ('${m.conversation_id}', '${host.userId}', now() + interval '1 hour') RETURNING id`);
  const rec = await testDbSql<{ id: string }>(`INSERT INTO public.call_recordings (conversation_id, call_id, started_by) VALUES ('${m.conversation_id}', '${call[0].id}', '${host.userId}') RETURNING id`);
  try {
    const live = await ok<Array<{ recording_id: string }>>(g.client.rpc('get_call_recording_live', { p_conversation: m.conversation_id }), 'live');
    expect(live.map((r) => r.recording_id)).toEqual([rec[0].id]);
    const present = () => ok(g.client.rpc('call_recording_present', { p_recording: rec[0].id, p_on_phone: false }), 'present');
    expect(await present(), 'control: let in, but not in the call yet').toBe(false);
    await testDbSql(`INSERT INTO public.chat_call_passes (call_id, user_id) VALUES ('${call[0].id}', '${g.userId}')`); // joining the call
    expect(await present(), 'in the call').toBe(true);
    expect((await g.client.rpc('call_recording_join', { p_recording: rec[0].id, p_device: 'd', p_label: 'computer', p_container: 'webm' })).error?.code).toBe('42501');
    // Another meeting's recording is not theirs to see.
    const other = await newGuest('Otto Outside');
    expect(await ok(other.client.rpc('get_call_recording_live', { p_conversation: m.conversation_id }), 'outsider')).toEqual([]);
    expect(await ok(g.client.rpc('call_recording_stop', { p_recording: rec[0].id }), 'stop')).toMatchObject({ ok: true, already: false });
    expect(await ok(host.client.rpc('get_call_recording_live', { p_conversation: m.conversation_id }), 'stopped for the host too')).toEqual([]);
  } finally {
    await testDbSql(`UPDATE public.chat_calls SET ended_at = now(), end_reason = 'empty' WHERE id = '${call[0].id}' AND ended_at IS NULL`);
  }
});

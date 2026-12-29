/**
 * @file p1961-guest-words-posted.spec.ts
 * @description P1961: words are posted by the speaker's place in the meeting when they were SPOKEN, not when the job runs. A guest's
 * seat ends with the call, minutes before the posting. Against the real TEST server: the worker's call is made with the service role,
 * the way the worker makes it; every read and refusal runs as the real signed-in person.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1961-guest-words-posted.spec.ts
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { anonClient, ok, refused, purgeChatFor, signIn, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'default', timeout: 180_000 }); // each test has its own meeting: one failure hides no other

const MIN = 60_000;
const users: TestUser[] = [];
const guests: string[] = [];
const chats: string[] = [];
const rooms: string[] = [];
const sessions: string[] = [];
let host: SignedIn;
let member: SignedIn;
let stranger: SignedIn;

interface Line { author_id: string; body: string; thread_root_id: string }

async function newGuest(name: string): Promise<SignedIn> {
  const client = anonClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) throw new Error(`anonymous sign-in: ${error?.message}`);
  guests.push(data.user.id);
  await ok(client.rpc('guest_enter', { p_name: name, p_terms_version: 'v2.1' }), 'guest_enter');
  return { client, userId: data.user.id };
}

async function meetingWith(...people: SignedIn[]): Promise<string> {
  const m = await ok<{ conversation_id: string; code: string }>(host.client.rpc('circle_create', {}), 'circle_create');
  chats.push(m.conversation_id);
  for (const p of people) {
    await ok(p.client.rpc('circle_ask', { p_code: m.code }), 'ask');
    expect(await ok(host.client.rpc('circle_let_in', { p_conversation: m.conversation_id, p_profile: p.userId }), 'let in')).toBe('ok');
  }
  return m.conversation_id;
}

/** A finished 10-minute session that ended just now. Seats are made while everyone is still in the meeting, as in a real call. */
async function session(chat: string, people: SignedIn[], noConsent: SignedIn[] = [], stillRecording: SignedIn[] = []) {
  const start = Date.now() - 10 * MIN;
  const at = new Date(start).toISOString();
  const end = new Date().toISOString();
  const code = `W${Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, 'K').padEnd(5, 'K')}`;
  const { data: r, error } = await supabaseAdmin.from('transcribe_rooms')
    .insert({ code, conversation_id: chat, created_at: at, ended_at: end }).select('id').single();
  expect(error, `room: ${error?.message}`).toBeNull();
  rooms.push(r!.id);
  const seat = new Map<string, string>();
  for (const p of people) {
    const { data: s, error: e1 } = await supabaseAdmin.from('clarity_sessions')
      .insert({ code: `P1961${code}${seat.size}`.slice(0, 20), creator_name: 'P1961', creator_profile_id: p.userId }).select('id').single();
    expect(e1, `session: ${e1?.message}`).toBeNull();
    sessions.push(s!.id);
    const { data: m, error: e2 } = await supabaseAdmin.from('transcribe_room_members').insert({
      room_id: r!.id, profile_id: p.userId, display_name: 'P1961', session_id: s!.id, joined_at: at, last_seen_at: end,
      consent_given_at: noConsent.includes(p) ? null : at, capture_ended_at: stillRecording.includes(p) ? null : end,
    }).select('id').single();
    expect(e2, `seat: ${e2?.message}`).toBeNull();
    seat.set(p.userId, m!.id);
  }
  const { data: j, error: e3 } = await supabaseAdmin.from('transcribe_round_clean_jobs').insert({
    kind: 'room', place: 'session', conversation_id: chat, room_id: r!.id, window_start: at, window_end: end, segments: [],
    seats: [...seat.values()].map((id) => ({ member_id: id, room_id: r!.id })), status: 'processing', attempts: 1, not_before: end,
  }).select('id').single();
  expect(e3, `job: ${e3?.message}`).toBeNull();
  const line = (p: SignedIn, minute: number, text: string) => ({ member_id: seat.get(p.userId)!, chunk_ms: start + minute * MIN, text });
  const post = (items: unknown[]) => supabaseAdmin.rpc('post_clean_round', { p_job_id: j!.id, p_attempt: 1, p_items: items });
  const recordingEnded = async (p: SignedIn) =>
    (await ok<{ capture_ended_at: string | null }>(supabaseAdmin.from('transcribe_room_members').select('capture_ended_at').eq('id', seat.get(p.userId)!).single(), 'seat')).capture_ended_at;
  const recordingRanOn = (p: SignedIn) => ok(supabaseAdmin.from('transcribe_room_members')
    .update({ capture_ended_at: new Date(Date.now() + 5 * MIN).toISOString() }).eq('id', seat.get(p.userId)!).select('id'), 'ran on');
  return { line, post, recordingEnded, recordingRanOn };
}

/** The transcript as this person reads it, in the order it was posted. */
const transcript = (who: SignedIn, chat: string) =>
  ok<Line[]>(who.client.from('chat_messages').select('author_id,body,thread_root_id').eq('conversation_id', chat)
    .eq('is_transcription', true).order('created_at'), 'transcript');
const said = (rows: Line[]) => rows.map((r) => [r.author_id, r.body]);

test.beforeAll(async () => {
  for (const name of ['E2E Host P1961', 'E2E Member P1961', 'E2E Stranger P1961']) users.push(await createTestUser({ name }));
  [host, member, stranger] = await Promise.all(users.map((u) => signIn(u)));
});

test.afterAll(async () => {
  await supabaseAdmin.from('transcribe_rooms').delete().in('id', rooms);
  await supabaseAdmin.from('clarity_sessions').delete().in('id', sessions);
  await purgeChatFor([...users.map((u) => u.user.id), ...guests], chats);
  for (const id of guests) await supabaseAdmin.auth.admin.deleteUser(id);
  await deleteTestUsers(users.map((u) => u.user.id));
});

test('a guest who pressed Leave: their words and the host\'s, in spoken order, in one thread', async () => {
  const guest = await newGuest('Gina');
  const chat = await meetingWith(guest);
  const s = await session(chat, [host, guest]);
  await ok(guest.client.rpc('circle_leave', { p_conversation: chat }), 'guest leaves');

  const { data, error } = await s.post([s.line(host, 1, 'host one'), s.line(guest, 2, 'guest two'), s.line(host, 3, 'host three'), s.line(guest, 4, 'guest four')]);
  expect(error, error?.message).toBeNull();
  expect(data).toBe(4);
  const rows = await transcript(host, chat);
  expect(said(rows)).toEqual([[host.userId, 'host one'], [guest.userId, 'guest two'], [host.userId, 'host three'], [guest.userId, 'guest four']]);
  expect(new Set(rows.map((r) => r.thread_root_id)).size).toBe(1);

  // Posting their words lets them back into nothing.
  expect(await transcript(guest, chat)).toEqual([]);
  await refused(guest.client.rpc('send_chat_message', { p_conversation: chat, p_body: 'after leaving' }), 'guest writes after leaving');
});

test('the call ends with the guest still in it: their words are posted, and the host\'s chat is not archived by it', async () => {
  const guest = await newGuest('Gus');
  const chat = await meetingWith(guest);
  await ok(host.client.rpc('set_chat_state', { p_conversation: chat, p_archived: false }), 'host state');
  const { data: call, error: e } = await supabaseAdmin.from('chat_calls')
    .insert({ conversation_id: chat, started_by: host.userId, ends_at: new Date(Date.now() + 60 * MIN).toISOString() }).select('id').single();
  expect(e, `call: ${e?.message}`).toBeNull();
  const s = await session(chat, [host, guest]);
  const { error: e2 } = await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('id', call!.id);
  expect(e2, `end: ${e2?.message}`).toBeNull();
  expect(await ok(host.client.rpc('circle_members', { p_conversation: chat }), 'members')).toEqual([host.userId]); // control: the seat did end

  const { error } = await s.post([s.line(host, 1, 'host'), s.line(guest, 2, 'guest')]);
  expect(error, error?.message).toBeNull();
  expect(said(await transcript(host, chat))).toEqual([[host.userId, 'host'], [guest.userId, 'guest']]);
  const { data: st } = await supabaseAdmin.from('chat_member_state').select('archived').eq('conversation_id', chat).eq('profile_id', host.userId).single();
  expect(st!.archived).toBe(false);
});

test('a member who left and a guest the host removed: posted up to when they left, not after', async () => {
  const guest = await newGuest('Rita');
  const chat = await meetingWith(guest, member);
  const s = await session(chat, [host, guest, member]);
  await ok(member.client.rpc('circle_leave', { p_conversation: chat }), 'member leaves');
  expect(await ok(host.client.rpc('circle_remove', { p_conversation: chat, p_profile: guest.userId }), 'host removes')).toBe('ok');

  const { error } = await s.post([s.line(member, 1, 'member before'), s.line(guest, 2, 'guest before'),
    s.line(member, 15, 'member after'), s.line(guest, 15, 'guest after'), s.line(host, 16, 'host still here')]);
  expect(error, error?.message).toBeNull();
  expect(said(await transcript(host, chat))).toEqual([[member.userId, 'member before'], [guest.userId, 'guest before'], [host.userId, 'host still here']]);
  expect(await transcript(member, chat)).toEqual([]);
});

test('still not posted: someone never in the chat, and someone who left without consent; the host\'s line is', async () => {
  const guest = await newGuest('Nora');
  const chat = await meetingWith(guest);
  const s = await session(chat, [host, guest, stranger], [guest]);
  await ok(guest.client.rpc('circle_leave', { p_conversation: chat }), 'guest leaves');
  const { error } = await s.post([s.line(stranger, 1, 'never here'), s.line(guest, 2, 'no consent'), s.line(host, 3, 'host')]);
  expect(error, error?.message).toBeNull();
  expect(said(await transcript(host, chat))).toEqual([[host.userId, 'host']]);
});

test('a guest in no meeting still writes nothing, not even a line marked as transcript', async () => {
  const guest = await newGuest('Olga');
  const chat = await meetingWith(guest);
  await ok(guest.client.rpc('send_chat_message', { p_conversation: chat, p_body: 'inside' }), 'control: inside');
  await ok(guest.client.rpc('circle_leave', { p_conversation: chat }), 'guest leaves');
  const row = { conversation_id: chat, author_id: guest.userId, kind: 'message' };
  await refused(guest.client.from('chat_messages').insert({ ...row, body: 'direct', is_transcription: true }), 'own session, direct');
  // The server too: only a transcript line passes the guest rule.
  const { error } = await supabaseAdmin.from('chat_messages').insert({ ...row, body: 'server, ordinary' });
  expect(error?.hint).toBe('p1809_guest');
});

test('a registered person who leaves, or is removed, stops recording into the meeting at once, as a guest does', async () => {
  const guest = await newGuest('Lou');
  const chat = await meetingWith(guest, member, stranger);
  const all = [host, guest, member, stranger];
  const s = await session(chat, all, [], all);
  await ok(guest.client.rpc('circle_leave', { p_conversation: chat }), 'guest leaves');
  await ok(member.client.rpc('circle_leave', { p_conversation: chat }), 'member leaves');
  expect(await ok(host.client.rpc('circle_remove', { p_conversation: chat, p_profile: stranger.userId }), 'host removes')).toBe('ok');
  for (const p of [guest, member, stranger]) expect(await s.recordingEnded(p)).not.toBeNull();
  expect(await s.recordingEnded(host), 'control: who stays keeps recording').toBeNull();
});

test('someone who leaves mid-minute: their last words are posted, but never a line from a recording that ran on', async () => {
  const guest = await newGuest('Lena');
  const chat = await meetingWith(guest, member);
  const s = await session(chat, [host, guest, member]);
  await ok(guest.client.rpc('circle_leave', { p_conversation: chat }), 'guest leaves');
  await ok(member.client.rpc('circle_leave', { p_conversation: chat }), 'member leaves');
  await s.recordingRanOn(member);
  // Minute 10 began just before both left and holds up to a minute of speech.
  const { error } = await s.post([s.line(member, 5, 'member, a whole minute before'), s.line(guest, 10, 'guest, last words'), s.line(member, 10, 'member, runs past leaving')]);
  expect(error, error?.message).toBeNull();
  expect(said(await transcript(host, chat))).toEqual([[member.userId, 'member, a whole minute before'], [guest.userId, 'guest, last words']]);
});

test('someone who left and came back before the words are posted: all of them are', async () => {
  const chat = await meetingWith(member);
  const s = await session(chat, [host, member]);
  await ok(member.client.rpc('circle_leave', { p_conversation: chat }), 'member leaves');
  const { code } = await ok<{ code: string }>(supabaseAdmin.from('chat_circle_links').select('code').eq('conversation_id', chat).single(), 'code');
  await ok(member.client.rpc('circle_ask', { p_code: code }), 'ask again');
  await ok(host.client.rpc('circle_let_in', { p_conversation: chat, p_profile: member.userId }), 'let in again');
  const { error } = await s.post([s.line(host, 1, 'host'), s.line(member, 2, 'before leaving')]);
  expect(error, error?.message).toBeNull();
  expect(said(await transcript(host, chat))).toEqual([[host.userId, 'host'], [member.userId, 'before leaving']]);
});

test('an open meeting with nobody left in it: nothing is posted, for nobody could read or delete it', async () => {
  const guest = await newGuest('Ida');
  const chat = await meetingWith(guest);
  const s = await session(chat, [host, guest]);
  const { data: call, error: e } = await supabaseAdmin.from('chat_calls')
    .insert({ conversation_id: chat, started_by: host.userId, ends_at: new Date(Date.now() + 60 * MIN).toISOString() }).select('id').single();
  expect(e, `call: ${e?.message}`).toBeNull();
  await ok(host.client.rpc('circle_leave', { p_conversation: chat }), 'host leaves first');
  await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('id', call!.id);
  const { data: c } = await supabaseAdmin.from('chat_conversations').select('closed_at').eq('id', chat).single();
  expect(c!.closed_at, 'control: it is not closed').toBeNull();
  const { data, error } = await s.post([s.line(host, 1, 'host'), s.line(guest, 2, 'guest')]);
  expect(error, error?.message).toBeNull();
  expect(data).toBe(0);
});

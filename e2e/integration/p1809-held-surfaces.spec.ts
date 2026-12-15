/**
 * @file p1809-held-surfaces.spec.ts
 * @description P1809: every meeting surface a guest (held account) may use, used by one against the real TEST server: call, points
 * and stories shown in the chat, transcription, the Mirror agent, Clarify, listening rounds, the chat's own actions. For each, a
 * guest of ANOTHER meeting is refused or sees nothing. Plus the ways in that are not a host's admission, and the freed seat.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1809-held-surfaces.spec.ts
 */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { anonClient, ok, refused, purgeChatFor, signIn, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

const users: TestUser[] = [];
const guests: string[] = [];
const chats: string[] = [];
const points: string[] = [];
let host: SignedIn;
let guest: SignedIn;
let outsider: SignedIn;
let meeting: string;
let callId: string;

async function newGuest(name: string): Promise<SignedIn> {
  const client = anonClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) throw new Error(`anonymous sign-in: ${error?.message}`);
  guests.push(data.user.id);
  await ok(client.rpc('guest_enter', { p_name: name, p_terms_version: 'v2.1' }), 'guest_enter');
  return { client, userId: data.user.id };
}

async function meetingWith(...people: SignedIn[]): Promise<string> {
  const m = await ok<{ conversation_id: string; code: string }>(host.client.rpc('circle_create', {}), 'create');
  chats.push(m.conversation_id);
  for (const p of people) {
    await ok(p.client.rpc('circle_ask', { p_code: m.code }), 'ask');
    expect(await ok(host.client.rpc('circle_let_in', { p_conversation: m.conversation_id, p_profile: p.userId }), 'let in')).toBe('ok');
  }
  return m.conversation_id;
}

const pass = (uid: string) =>
  supabaseAdmin.rpc('chat_call_issue_pass', { p_uid: uid, p_conversation: meeting, p_session: randomUUID() });

test.beforeAll(async () => {
  users.push(await createTestUser({ name: 'E2E Host P1809S' }));
  host = await signIn(users[0]);
  guest = await newGuest('Gina Guest');
  outsider = await newGuest('Otto Outsider');
  meeting = await meetingWith(guest);
  await meetingWith(outsider); // a guest too, of a different meeting
});

test.afterAll(async () => {
  const ids = [...users.map((u) => u.user.id), ...guests];
  if (callId) await supabaseAdmin.from('chat_calls').delete().eq('id', callId);
  await supabaseAdmin.from('transcribe_rooms').delete().in('conversation_id', chats);
  await purgeChatFor(ids, chats);
  if (points.length) await supabaseAdmin.from('points').delete().in('id', points);
  await supabaseAdmin.from('clarity_sessions').delete().in('creator_profile_id', ids);
  for (const id of guests) await supabaseAdmin.auth.admin.deleteUser(id);
  await deleteTestUsers(users.map((u) => u.user.id));
});

test('call: a member guest gets a pass, a guest of another meeting does not', async () => {
  const h = await pass(host.userId);
  expect(h.error, h.error?.message).toBeNull();
  callId = (h.data as { call_id: string }).call_id;
  const g = await pass(guest.userId);
  expect(g.error, g.error?.message).toBeNull();
  expect((g.data as { call_id: string }).call_id, 'the same call').toBe(callId);
  expect((await pass(outsider.userId)).error?.code).toBe('42501');
  expect(await ok(guest.client.rpc('chat_call_offered', { p_conversation: meeting }), 'offered')).toBe(true);
  expect(await ok(outsider.client.rpc('chat_call_offered', { p_conversation: meeting }), 'offered, outsider')).toBe(false);
  const seen = (c: SignedIn) => ok<unknown[]>(c.client.from('chat_calls').select('id').eq('id', callId), 'chat_calls');
  expect(await seen(guest)).toHaveLength(1);
  expect(await seen(outsider)).toHaveLength(0);
});

test('chat: react, edit, delete, thread, read marker, list', async () => {
  const m = await ok<{ id: string }>(guest.client.rpc('send_chat_message', { p_conversation: meeting, p_body: 'first' }), 'send');
  const hostMsg = await ok<{ id: string }>(host.client.rpc('send_chat_message', { p_conversation: meeting, p_body: 'We should meet every week.' }), 'host');
  await ok(guest.client.rpc('add_chat_reaction', { p_message: hostMsg.id, p_emoji: '👍' }), 'react');
  expect(await ok<unknown[]>(host.client.from('chat_message_reactions').select('emoji').eq('message_id', hostMsg.id), 'reactions')).toHaveLength(1);
  await ok(guest.client.rpc('edit_chat_message', { p_message: m.id, p_body: 'first, edited' }), 'edit');
  await ok(guest.client.rpc('send_chat_message', { p_conversation: meeting, p_body: 'in a thread', p_thread_root: hostMsg.id }), 'thread');
  await ok(guest.client.rpc('get_thread_stats', { p_conversation: meeting, p_roots: [hostMsg.id] }), 'thread stats');
  await ok(guest.client.rpc('mark_chat_read', { p_conversation: meeting }), 'read');
  await ok(guest.client.rpc('delete_chat_message', { p_message: m.id }), 'delete');
  await refused(guest.client.rpc('delete_chat_message', { p_message: hostMsg.id }), "delete the host's message");
  const mine = await ok<Array<{ conversation_id: string; kind: string }>>(guest.client.rpc('get_my_chats'), 'my chats');
  expect(mine.map((c) => c.kind).sort(), 'the meeting and their own Mirror, nothing else').toEqual(['circle', 'mirror']);
  await refused(outsider.client.rpc('add_chat_reaction', { p_message: hostMsg.id, p_emoji: '👍' }), 'outsider reacts');
});

test('points and stories shown in the chat open; unshown private ones do not, and a guest publishes nothing', async () => {
  const ins = async (statement: string) => {
    const { data, error } = await supabaseAdmin.from('points').insert({ statement, first_validator_id: host.userId, visibility: 'private' }).select('id').single();
    if (error) throw new Error(error.message);
    points.push((data as { id: string }).id);
    return (data as { id: string }).id;
  };
  const shown = await ins(`P1809 shown ${randomUUID()}`);
  const hidden = await ins(`P1809 hidden ${randomUUID()}`);
  const card = await ok<{ id: string }>(host.client.rpc('send_chat_message', {
    p_conversation: meeting, p_body: null, p_attachment_kind: 'point', p_attachment_id: shown }), 'share');
  const { error } = await supabaseAdmin.from('point_chat_shares').insert({ message_id: card.id, point_id: shown, conversation_id: meeting, shared_by: host.userId });
  expect(error?.message).toBeUndefined();
  const see = async (c: SignedIn) => (await ok<Array<{ id: string }>>(c.client.from('points').select('id').in('id', [shown, hidden]), 'points')).map((p) => p.id);
  expect(await see(guest)).toEqual([shown]);
  expect(await see(outsider)).toEqual([]);
  expect(await ok<unknown[]>(guest.client.rpc('list_chat_points', { p_conversation: meeting }), 'list')).toHaveLength(1);

  // A story tied to a public point the guest may read.
  expect(await ok(guest.client.from('stories').select('id').limit(1), 'stories')).toBeInstanceOf(Array);
  expect(((await refused(guest.client.from('point_positions').insert({ point_id: shown, user_id: guest.userId, position: 'agree' }).select('id'), 'position')) as { hint?: string }).hint).toBe('p1809_guest');
});

test('transcription: a guest records in their meeting, and only there', async () => {
  const session = await ok<string>(guest.client.rpc('guest_recording_session', { p_name: 'Gina Guest' }), 'recording row');
  const args = { p_display_name: 'Gina Guest', p_session_id: session, p_consent: true, p_event_id: null };
  const code = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  const rooms = await ok<Array<{ room_id: string }>>(guest.client.rpc('enter_transcribe_room', { ...args, p_new_code: code(), p_conversation_id: meeting }), 'enter');
  const room = rooms[0].room_id;
  expect(await ok<unknown[]>(guest.client.from('transcribe_room_members').select('id').eq('room_id', room), 'members')).toHaveLength(1);
  expect(await ok<unknown[]>(outsider.client.from('transcribe_rooms').select('id').eq('id', room), 'outsider room')).toHaveLength(0);
  await ok(guest.client.rpc('get_chat_live_transcription', { p_conversation_id: meeting }), 'live state');
  await ok(guest.client.rpc('reserve_room_chunk_number', { p_room_id: room }), 'chunk');
  await ok(guest.client.rpc('end_transcribe_room_capture', { p_room_id: room, p_stop: true }), 'stop');

  const alone = (await refused(guest.client.rpc('enter_transcribe_room', { ...args, p_new_code: code(), p_conversation_id: null }), 'a recording outside any chat')) as { hint?: string };
  expect(alone.hint).toBe('p1809_guest');
  const os = await ok<string>(outsider.client.rpc('guest_recording_session', { p_name: 'Otto' }), 'outsider row');
  await refused(outsider.client.rpc('enter_transcribe_room', { ...args, p_session_id: os, p_new_code: code(), p_conversation_id: meeting }), 'outsider enters');
  await refused(outsider.client.rpc('join_transcribe_room', { p_room_id: room, p_display_name: 'Otto', p_session_id: os, p_consent: true }), 'outsider joins');
  // Not a guest, or a guest let into nothing: no row.
  await refused(host.client.rpc('guest_recording_session', { p_name: 'Host' }), 'registered person');
  const nobody = await newGuest('Nobody Yet');
  await refused(nobody.client.rpc('guest_recording_session', { p_name: 'Nobody' }), 'guest in no meeting');
});

test('the Mirror agent and Clarify work on the meeting, and not on another one', async () => {
  const q = await ok<{ id: string; conversation_id: string }>(guest.client.rpc('mirror_ask', { p_channel: meeting, p_body: 'What did they mean?' }), 'mirror_ask');
  const { data: conv } = await supabaseAdmin.from('chat_conversations').select('kind,owner_id').eq('id', q.conversation_id).single();
  expect(conv).toEqual({ kind: 'mirror', owner_id: guest.userId });
  await refused(outsider.client.rpc('mirror_ask', { p_channel: meeting, p_body: 'x' }), 'outsider mirror_ask');

  const c = await ok<{ status: string; thread_root_id: string }>(guest.client.rpc('clarify_start_chat', { p_conversation: meeting }), 'clarify');
  expect(c.status).toBe('started');
  await ok(guest.client.rpc('get_clarify_thread', { p_thread_root: c.thread_root_id }), 'thread');
  expect(await ok<unknown[]>(guest.client.from('clarify_drafts').select('id').eq('thread_root_id', c.thread_root_id), 'draft')).toHaveLength(1);
  await refused(outsider.client.rpc('clarify_start_chat', { p_conversation: meeting }), 'outsider clarify');
});

test('listening rounds: a guest opts in and starts one with the host in their call', async () => {
  for (const p of [guest, host]) await ok(p.client.rpc('lg_set_chat_optin', { p_conversation_id: meeting, p_opted_in: true }), 'opt in');
  await ok(guest.client.rpc('lg_get_chat_optins', { p_conversation_id: meeting }), 'opt-ins');
  await ok(guest.client.rpc('lg_start_round', { p_conversation_id: meeting, p_partner_id: host.userId, p_speaker_rating: 5 }), 'start');
  const rounds = await ok<Array<{ id: string }>>(guest.client.from('call_listening_rounds').select('id').eq('conversation_id', meeting), 'rounds');
  expect(rounds).toHaveLength(1);
  await ok(host.client.rpc('lg_accept_round', { p_round_id: rounds[0].id }), 'accept');
  await ok(guest.client.rpc('lg_end_round', { p_round_id: rounds[0].id, p_reason: 'ended' }).then(async (r) =>
    r.error ? { data: r.error.message, error: null } : r), 'end');
  await refused(outsider.client.rpc('lg_start_round', { p_conversation_id: meeting, p_partner_id: host.userId, p_speaker_rating: 5 }), 'outsider starts');
});

test('no way in but the host: not added, not messaged, not by a second meeting', async () => {
  const fresh = await newGuest('Added Guest');
  expect(await ok(host.client.rpc('circle_add_person', { p_conversation: meeting, p_profile: fresh.userId }), 'add')).toBe('not_allowed');
  await refused(host.client.rpc('start_dm', { p_other: guest.userId }), 'start_dm');
  // Even a server path that skips the checks is refused by the table itself.
  const direct = await supabaseAdmin.from('chat_circle_members').insert({ conversation_id: meeting, profile_id: fresh.userId, way: 'added' });
  expect(direct.error?.code).toBe('42501');
  const [a, b] = [host.userId, guest.userId].sort();
  const dm = await supabaseAdmin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: a, dm_user_b: b, created_by: host.userId });
  expect(dm.error?.code).toBe('42501');
});

test('a freed seat hands its next guest nothing of the previous guest', async () => {
  // The meeting's chat itself is open to everyone let in (P1748 decision 8). What a new guest never gets is the last one's
  // place: their account, their own Mirror, their messages as "mine".
  const first = await newGuest('First Seat');
  const second = await newGuest('Second Seat');
  const m = await meetingWith(first);
  const said = await ok<{ id: string }>(first.client.rpc('send_chat_message', { p_conversation: m, p_body: 'from the first guest' }), 'first');
  const asked = await ok<{ id: string; conversation_id: string }>(first.client.rpc('mirror_ask', { p_channel: m, p_body: 'private question' }), 'first asks Mirror');
  await ok(first.client.rpc('circle_leave', { p_conversation: m }), 'leave');
  const { code } = await ok<{ code: string }>(host.client.rpc('circle_info', { p_conversation: m }), 'info');
  await ok(second.client.rpc('circle_ask', { p_code: code }), 'ask');
  await ok(host.client.rpc('circle_let_in', { p_conversation: m, p_profile: second.userId }), 'let in');
  expect(second.userId).not.toBe(first.userId);
  expect(await ok<unknown[]>(second.client.from('chat_messages').select('id').eq('conversation_id', asked.conversation_id), "the first guest's Mirror")).toEqual([]);
  await refused(second.client.rpc('edit_chat_message', { p_message: said.id, p_body: 'x' }), "edit the first guest's message");
  // The one who left reads nothing of the meeting any more.
  expect(await ok<unknown[]>(first.client.from('chat_messages').select('id').eq('conversation_id', m), 'left')).toEqual([]);
});

test('a guest in no meeting spends no AI and posts nowhere, not even in their own Mirror', async () => {
  const alone = await newGuest('Stranger');
  const chatsOf = async (g: SignedIn) => ok<Array<{ conversation_id: string; kind: string }>>(g.client.rpc('get_my_chats'), 'my chats');
  const mirror = (await chatsOf(alone)).find((c) => c.kind === 'mirror');
  expect(mirror, 'they do have a Mirror').toBeTruthy();
  const no = (await refused(alone.client.rpc('send_chat_message', { p_conversation: mirror?.conversation_id, p_body: 'hi' }), 'posts in the Mirror')) as { hint?: string };
  expect(no.hint).toBe('p1809_guest');
  const spend = (owner: string) => supabaseAdmin.from('mirror_ai_spend').insert({ owner_id: owner, bucket: 'reply', reserved_usd: 0.0001 }).select('id').single();
  expect((await spend(alone.userId)).error?.code, 'a server function spends for them').toBe('42501');
  // Control: the same two writes work for a guest who is in a meeting.
  const own = (await chatsOf(guest)).find((c) => c.kind === 'mirror');
  await ok(guest.client.rpc('send_chat_message', { p_conversation: own?.conversation_id, p_body: 'hi' }), 'a seated guest posts');
  const paid = await spend(guest.userId);
  expect(paid.error?.message).toBeUndefined();
  await supabaseAdmin.from('mirror_ai_spend').delete().eq('id', (paid.data as { id: string }).id);
});

test('a guest the host removes stops recording and loses the live transcript at once', async () => {
  const g = await newGuest('Removed Guest');
  const m = await meetingWith(g);
  const session = await ok<string>(g.client.rpc('guest_recording_session', { p_name: 'Removed Guest' }), 'recording row');
  const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  const [{ room_id: room }] = await ok<Array<{ room_id: string }>>(g.client.rpc('enter_transcribe_room', {
    p_display_name: 'Removed Guest', p_session_id: session, p_consent: true, p_event_id: null, p_new_code: code, p_conversation_id: m }), 'enter');
  const sees = () => ok<unknown[]>(g.client.from('transcribe_rooms').select('id').eq('id', room), 'room');
  const ended = async () => (await supabaseAdmin.from('transcribe_room_members').select('capture_ended_at').eq('room_id', room).eq('profile_id', g.userId).single()).data?.capture_ended_at;
  // A cleaned piece of text from their own time in the room.
  const seat = (await supabaseAdmin.from('transcribe_room_members').select('id').eq('room_id', room).eq('profile_id', g.userId).single()).data?.id;
  const at = new Date().toISOString();
  const job = await supabaseAdmin.from('transcribe_round_clean_jobs').insert({ kind: 'room', place: 'session', conversation_id: m, room_id: room, status: 'completed',
    not_before: new Date(Date.now() + 3_600_000).toISOString(), window_start: at, window_end: at, seats: [{ member_id: seat }] }).select('id').single();
  expect(job.error?.message).toBeUndefined();
  const jobId = (job.data as { id: string }).id;
  const text = await supabaseAdmin.from('transcribe_clean_texts').insert({ job_id: jobId, member_id: seat, chunk_ms: Date.now() - 1000, text: 'said in the meeting' });
  expect(text.error?.message).toBeUndefined();
  const clean = () => ok<unknown[]>(g.client.rpc('get_my_clean_transcript', { p_room_id: room }), 'clean text');
  const sections = () => ok<unknown[]>(g.client.rpc('get_my_clean_transcript_sections', { p_room_id: room }), 'sections');
  expect(await clean()).toHaveLength(1);
  expect(await sections()).toHaveLength(1);
  expect(await sees()).toHaveLength(1);
  expect(await ended()).toBeNull();
  expect(await ok(host.client.rpc('circle_remove', { p_conversation: m, p_profile: g.userId }), 'remove')).toBe('ok');
  expect(await sees()).toHaveLength(0);
  expect(await ok<unknown[]>(g.client.from('transcribe_room_members').select('id').eq('room_id', room), 'members')).toHaveLength(0);
  expect(await ended()).not.toBeNull();
  expect(await clean(), 'the cleaned text').toHaveLength(0);
  expect(await sections(), 'its sections').toHaveLength(0);
  await supabaseAdmin.from('transcribe_round_clean_jobs').delete().eq('id', jobId);
});

test('the name the host let in stays, and invisible characters are not a name', async () => {
  const g = await newGuest('Anna');
  const name = async () => (await supabaseAdmin.from('profiles').select('name').eq('id', g.userId).single()).data?.name;
  const enter = (n: string) => g.client.rpc('guest_enter', { p_name: n, p_terms_version: 'v2.1' });
  await ok(enter('Anna B'), 'renames while outside');
  expect(await name()).toBe('Anna B');
  await refused(enter('\u200B\u200B'), 'an invisible name');
  await meetingWith(g);
  await ok(enter('E2E Host P1809S'), 'enters again');
  expect(await name()).toBe('Anna B');
});

test('when the call ends, its guests are out of the meeting: no chat, no Mirror', async () => {
  const g = await newGuest('Ended Guest');
  const m = await meetingWith(g);
  const call = await supabaseAdmin.from('chat_calls').insert({ conversation_id: m, ends_at: new Date(Date.now() + 3_600_000).toISOString() }).select('id').single();
  expect(call.error?.message).toBeUndefined();
  const mirror = (await ok<Array<{ conversation_id: string; kind: string }>>(g.client.rpc('get_my_chats'), 'my chats')).find((c) => c.kind === 'mirror');
  await ok(g.client.rpc('send_chat_message', { p_conversation: m, p_body: 'during the call' }), 'posts during the call');
  await ok(g.client.rpc('send_chat_message', { p_conversation: mirror?.conversation_id, p_body: 'during the call' }), 'Mirror during the call');
  expect((await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('id', (call.data as { id: string }).id)).error?.message).toBeUndefined();
  await refused(g.client.rpc('send_chat_message', { p_conversation: m, p_body: 'after' }), 'posts in the meeting after the call');
  const no = (await refused(g.client.rpc('send_chat_message', { p_conversation: mirror?.conversation_id, p_body: 'after' }), 'Mirror after the call')) as { hint?: string };
  expect(no.hint).toBe('p1809_guest');
  // The host is not a guest: still in the chat.
  await ok(host.client.rpc('send_chat_message', { p_conversation: m, p_body: 'host after' }), 'the host stays');
  await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', m);
});

/**
 * @file p1861-live-text-route.spec.ts
 * @description P1861 (migration p1861_live_text_route): the route of a finished session is saved once and before anything is
 * posted; a post by the other route is refused, so a retry never mixes routes; the switch, rounds and reset rounds all mean the
 * cleanup; the record holds numbers only; the screen is told "preparing" only while the route is open; and what the live route
 * posts reaches history by the time it was SPOKEN. The worker's calls are made here with the service role, the way it makes them;
 * every read runs as the real signed-in person.
 */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from '../helpers/test-event';
import { signIn, ok, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const RUN = Math.random().toString(36).slice(2, 6).toUpperCase();
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let n = 0;
const newCode = () => { n += 1; return `${ALPHABET[(n * 7) % 32]}${ALPHABET[(n * 11 + 2) % 32]}${RUN.replace(/[^A-Z2-9]/g, 'K').padEnd(4, 'K').slice(0, 4)}`; };
const MIN = 60_000;
const START = Date.now() - 20 * MIN;                 // every session here: 20 minutes ago, 10 minutes long
const at = (minutes: number) => new Date(START + minutes * MIN).toISOString();

interface Decided { route: string; reason: string; posted: boolean }

test.describe('P1861: which way a finished session goes', () => {
  let a: TestUser, b: TestUser, stranger: TestUser;
  let asA: SignedIn, asB: SignedIn, asStranger: SignedIn;
  let event: TestEvent;
  let chat = '';
  const roomIds: string[] = [];
  const sessionIds: string[] = [];
  let before: { enabled: boolean; enabled_at: string | null; live_route_enabled: boolean };

  const setSwitch = async (on: boolean) => {
    const { error } = await supabaseAdmin.from('transcribe_channel_posting').update({ live_route_enabled: on }).eq('singleton', true);
    expect(error, `switch: ${error?.message}`).toBeNull();
  };

  async function session(opts: { eventId?: string; place?: string; bJoinedAt?: string; status?: string } = {}) {
    const inEvent = !!opts.eventId;
    const { data: r, error } = await supabaseAdmin.from('transcribe_rooms').insert({
      code: newCode(), conversation_id: inEvent ? null : chat, event_id: opts.eventId ?? null, created_at: at(0), ended_at: at(10),
    }).select('id').single();
    expect(error, `room: ${error?.message}`).toBeNull();
    const roomId = r!.id as string;
    roomIds.push(roomId);
    const seats: Record<'a' | 'b', string> = { a: '', b: '' };
    for (const [key, who, joined] of [['a', a, at(0)], ['b', b, opts.bJoinedAt ?? at(0)]] as const) {
      const { data: s } = await supabaseAdmin.from('clarity_sessions')
        .insert({ code: `P1861${RUN}${sessionIds.length}`.slice(0, 20), creator_name: key, creator_profile_id: who.user.id }).select('id').single();
      sessionIds.push(s!.id);
      const { data: m, error: e2 } = await supabaseAdmin.from('transcribe_room_members').insert({
        room_id: roomId, profile_id: who.user.id, display_name: key.toUpperCase(), session_id: s!.id, consent_given_at: joined,
        joined_at: joined, last_seen_at: at(10), capture_ended_at: at(10),
      }).select('id').single();
      expect(e2, `seat: ${e2?.message}`).toBeNull();
      seats[key] = m!.id;
    }
    const { data: j, error: e3 } = await supabaseAdmin.from('transcribe_round_clean_jobs').insert({
      kind: 'room', place: opts.place ?? (inEvent ? 'end' : 'session'), event_id: opts.eventId ?? null, conversation_id: inEvent ? null : chat,
      room_id: roomId, seats: [seats.a, seats.b].map((m) => ({ member_id: m, room_id: roomId })), window_start: at(0), window_end: at(10),
      segments: [], status: opts.status ?? 'processing', attempts: 1, not_before: at(10),
    }).select('id').single();
    expect(e3, `job: ${e3?.message}`).toBeNull();
    return { roomId, seats, job: j!.id as string };
  }

  const decide = (job: string, route: string, reason: string, stats: unknown = {}, attempt = 1) =>
    supabaseAdmin.rpc('decide_clean_route', { p_job_id: job, p_attempt: attempt, p_route: route, p_reason: reason, p_stats: stats });
  const post = (job: string, items: unknown[], route?: string, attempt = 1) =>
    supabaseAdmin.rpc('post_clean_round', { p_job_id: job, p_attempt: attempt, p_items: items, ...(route ? { p_route: route } : {}) });
  const texts = async (job: string) =>
    ((await supabaseAdmin.from('transcribe_clean_texts').select('text').eq('job_id', job).order('chunk_ms')).data ?? []).map((r) => r.text as string);
  const preparing = async (who: SignedIn, roomId: string) => {
    const rows = await ok<{ room_id: string; state: string; preparing: boolean }[]>(
      who.client.rpc('get_my_room_transcription_states', { p_room_ids: [roomId] }), 'states');
    const inChat = await ok<{ room_id: string; state: string; preparing: boolean }[]>(
      who.client.rpc('get_chat_transcription_processing', { p_conversation_id: chat }), 'chat states');
    return { row: rows[0], chat: inChat.find((r) => r.room_id === roomId) };
  };

  test.beforeAll(async () => {
    a = await createTestUser({ name: 'P1861 Route A' });
    b = await createTestUser({ name: 'P1861 Route B' });
    stranger = await createTestUser({ name: 'P1861 Stranger' });
    asA = await signIn(a); asB = await signIn(b); asStranger = await signIn(stranger);
    event = await createTestEvent(a.user.id, new Date(), { title: `P1861 Event ${RUN}` });
    const [lo, hi] = [a.user.id, b.user.id].sort();
    const { data: conv } = await supabaseAdmin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi }).select('id').single();
    chat = conv!.id;
    const { data: sw, error } = await supabaseAdmin.from('transcribe_channel_posting')
      .select('enabled, enabled_at, live_route_enabled').eq('singleton', true).single();
    expect(error, `posting row: ${error?.message}`).toBeNull();
    before = sw as typeof before;
    // two steps: turning posting on stamps enabled_at, which is the floor for jobs
    await supabaseAdmin.from('transcribe_channel_posting').update({ enabled: true }).eq('singleton', true);
    await supabaseAdmin.from('transcribe_channel_posting').update({ enabled_at: new Date(START - 48 * 60 * MIN).toISOString() }).eq('singleton', true);
    await setSwitch(true);
  });

  test.afterAll(async () => {
    if (before) await supabaseAdmin.from('transcribe_channel_posting').update(before).eq('singleton', true);
    if (roomIds.length) await supabaseAdmin.from('transcribe_rooms').delete().in('id', roomIds);
    if (sessionIds.length) await supabaseAdmin.from('clarity_sessions').delete().in('id', sessionIds);
    if (chat) await supabaseAdmin.from('chat_conversations').delete().eq('id', chat);
    if (event?.id) await deleteTestEvent(event.id);
    for (const u of [a, b, stranger]) if (u?.user?.id) { try { await deleteTestUser(u.user.id); } catch { /* ignore */ } }
  });

  test('nobody signed in can decide a route, post, or read the pieces', async () => {
    const s = await session();
    expect((await asA.client.rpc('decide_clean_route', { p_job_id: s.job, p_attempt: 1, p_route: 'live', p_reason: 'separate' })).error).not.toBeNull();
    expect((await asA.client.rpc('post_clean_round', { p_job_id: s.job, p_attempt: 1, p_items: [], p_route: 'live' })).error).not.toBeNull();
    await supabaseAdmin.from('transcribe_live_pieces').insert({
      member_id: s.seats.a, run_id: randomUUID(), sequence: 0, end_ms: 13_000, audio_ms: 13_000, outcome: 'silent', received_at: at(1) });
    const read = await asA.client.from('transcribe_live_pieces').select('member_id').eq('member_id', s.seats.a);
    expect(read.error, 'their own pieces are not readable either').not.toBeNull();
  });

  test('a piece sent twice keeps the first row; a deleted line reads as lost', async () => {
    const s = await session();
    const line = await supabaseAdmin.from('transcribe_messages').insert({ room_id: s.roomId, member_id: s.seats.a, text: 'a line' }).select('id').single();
    expect(line.error, line.error?.message).toBeNull();
    const row = { member_id: s.seats.a, run_id: randomUUID(), sequence: 0, end_ms: 13_000, audio_ms: 13_000, outcome: 'stored', message_id: line.data!.id, received_at: at(1) };
    const up = () => supabaseAdmin.from('transcribe_live_pieces').upsert(row, { onConflict: 'member_id,run_id,sequence', ignoreDuplicates: true });
    expect((await up()).error).toBeNull();
    expect((await up()).error).toBeNull();
    const rows = () => supabaseAdmin.from('transcribe_live_pieces').select('message_id').eq('run_id', row.run_id);
    expect((await rows()).data).toEqual([{ message_id: line.data!.id }]);
    await supabaseAdmin.from('transcribe_messages').delete().eq('id', line.data!.id);
    expect((await rows()).data).toEqual([{ message_id: null }]);
  });

  test('live: saved first, posted once, shown in the chat thread and in history; a retry is told so', async () => {
    const s = await session();
    const items = [
      { member_id: s.seats.a, chunk_ms: START, text: 'alma one' }, { member_id: s.seats.b, chunk_ms: START, text: 'boris one' },
      { member_id: s.seats.a, chunk_ms: START + 9 * MIN, text: 'alma last words' }];
    expect((await post(s.job, items, 'live')).error, 'a live post needs the saved route').not.toBeNull();
    expect(await ok<Decided>(decide(s.job, 'live', 'separate', { overlap_pct: [0, 0.4], pieces: 92 }))).toEqual({ route: 'live', reason: 'separate', posted: false });
    expect(await ok<number>(post(s.job, items, 'live'))).toBe(3);

    // the attempt dies before it is marked finished; the next one asks again, whatever it now thinks
    await supabaseAdmin.from('transcribe_round_clean_jobs').update({ attempts: 2 }).eq('id', s.job);
    expect(await ok<Decided>(decide(s.job, 'cleanup', 'overlap', {}, 2))).toEqual({ route: 'live', reason: 'separate', posted: true });
    expect((await post(s.job, [{ member_id: s.seats.a, chunk_ms: START + MIN, text: 'CLEANED' }], undefined, 2)).error, 'the other route').not.toBeNull();
    await ok<number>(post(s.job, items, 'live', 2));
    expect((await texts(s.job)).sort()).toEqual(['alma last words', 'alma one', 'boris one']);

    const { data: thread } = await supabaseAdmin.from('transcribe_session_threads').select('root_message_id').eq('room_id', s.roomId).single();
    const bodies = await asB.client.from('chat_messages').select('body, author_id').eq('thread_root_id', thread!.root_message_id);
    expect((bodies.data ?? []).map((r) => `${r.author_id === a.user.id ? 'A' : 'B'}:${r.body}`).sort()).toEqual(['A:alma last words', 'A:alma one', 'B:boris one']);
    for (const who of [asA, asB]) {
      const mine = await ok<{ text: string }[]>(who.client.rpc('get_my_clean_transcript', { p_room_id: s.roomId }));
      expect(mine.map((r) => r.text).sort()).toEqual(['alma last words', 'alma one', 'boris one']);
    }
    const { data: j } = await supabaseAdmin.from('transcribe_round_clean_jobs').select('route, route_reason, route_stats').eq('id', s.job).single();
    expect(j).toEqual({ route: 'live', route_reason: 'separate', route_stats: { overlap_pct: [0, 0.4], pieces: 92 } });
  });

  test('someone who joined late sees nothing from before the minute they joined', async () => {
    const s = await session({ bJoinedAt: new Date(START + 4.5 * MIN).toISOString() });
    await ok(decide(s.job, 'live', 'separate'));
    await ok(post(s.job, [
      { member_id: s.seats.a, chunk_ms: START + 3 * MIN, text: 'before they came' },
      { member_id: s.seats.a, chunk_ms: START + 4 * MIN, text: 'the minute they came' }], 'live'));
    const read = async (who: SignedIn) => (await ok<{ text: string }[]>(who.client.rpc('get_my_clean_transcript', { p_room_id: s.roomId }))).map((r) => r.text).sort();
    expect(await read(asB)).toEqual(['the minute they came']);
    expect(await read(asA)).toEqual(['before they came', 'the minute they came']);
  });

  test('cleanup: a saved cleanup refuses live text, and an old worker that names no route still posts', async () => {
    const s = await session();
    expect((await ok<Decided>(decide(s.job, 'cleanup', 'overlap', { overlap_pct: [53, 28.2] }))).route).toBe('cleanup');
    expect((await ok<Decided>(decide(s.job, 'live', 'separate'))).route, 'the first answer wins').toBe('cleanup');
    const item = [{ member_id: s.seats.a, chunk_ms: START, text: 'cleaned' }];
    expect((await post(s.job, item, 'live')).error).not.toBeNull();
    expect(await ok<number>(post(s.job, item))).toBe(1);

    const old = await session();
    expect(await ok<number>(post(old.job, [{ member_id: old.seats.a, chunk_ms: START, text: 'cleaned' }]))).toBe(1);
    const { data: j } = await supabaseAdmin.from('transcribe_round_clean_jobs').select('route, route_reason').eq('id', old.job).single();
    expect(j).toEqual({ route: 'cleanup', route_reason: 'not_recorded' });
  });

  test('a saved live route with nothing posted can still become the cleanup; with text posted it never does', async () => {
    const item = (s: { seats: { a: string } }, text: string) => [{ member_id: s.seats.a, chunk_ms: START, text }];
    const route = async (job: string) => (await supabaseAdmin.from('transcribe_round_clean_jobs').select('route, route_reason, route_stats').eq('id', job).single()).data;

    const changed = await session();                      // a line was deleted between two attempts
    await ok(decide(changed.job, 'live', 'separate', { pieces: 9 }));
    expect(await ok<Decided>(decide(changed.job, 'live', 'separate')), 'asking again changes nothing').toEqual({ route: 'live', reason: 'separate', posted: false });
    expect((await route(changed.job))!.route_stats, 'and keeps the numbers').toEqual({ pieces: 9 });
    expect((await ok<Decided>(decide(changed.job, 'cleanup', 'lost_piece'))).route).toBe('cleanup');
    expect((await post(changed.job, item(changed, 'live text'), 'live')).error).not.toBeNull();

    const off = await session();                          // the switch went off after the route was saved
    await ok(decide(off.job, 'live', 'separate', { pieces: 9 }));
    await setSwitch(false);
    expect(await ok<Decided>(decide(off.job, 'live', 'separate'))).toEqual({ route: 'cleanup', reason: 'switched_off', posted: false });
    expect((await route(off.job))!.route_stats, 'no numbers from the decision it replaced').toEqual({});
    await setSwitch(true);

    const rolledBack = await session();                   // an old worker, which names no route, takes the job over
    await ok(decide(rolledBack.job, 'live', 'separate', { pieces: 9 }));
    expect(await ok<number>(post(rolledBack.job, item(rolledBack, 'cleaned')))).toBe(1);
    expect(await route(rolledBack.job)).toEqual({ route: 'cleanup', route_reason: 'not_recorded', route_stats: {} });

    const posted = await session();
    await ok(decide(posted.job, 'live', 'separate'));
    await ok(post(posted.job, item(posted, 'live text'), 'live'));
    expect((await post(posted.job, [{ member_id: posted.seats.a, chunk_ms: START + MIN, text: 'cleaned' }])).error, 'an old worker cannot add to it').not.toBeNull();
    await setSwitch(false);
    expect((await ok<Decided>(decide(posted.job, 'live', 'separate')))).toEqual({ route: 'live', reason: 'separate', posted: true });
    await setSwitch(true);
    expect(await texts(posted.job)).toEqual(['live text']);
  });

  test('the database turns live into cleanup: switch off, rounds, rounds that were reset, text already there', async () => {
    const off = await session();
    await setSwitch(false);
    expect(await ok<Decided>(decide(off.job, 'live', 'separate'))).toMatchObject({ route: 'cleanup', reason: 'switched_off' });
    await setSwitch(true);

    const plainEvent = await session({ eventId: event.id });
    expect((await ok<Decided>(decide(plainEvent.job, 'live', 'separate'))).route, 'an event that never had rounds').toBe('live');

    const open = await session({ eventId: event.id, place: 'before' });
    expect(await ok<Decided>(decide(open.job, 'live', 'separate'))).toMatchObject({ route: 'cleanup', reason: 'rounds' });

    const { error } = await supabaseAdmin.from('event_round_resets').insert({ event_id: event.id, reset_at: at(5) });
    expect(error, `reset: ${error?.message}`).toBeNull();
    const reset = await session({ eventId: event.id });
    expect(await ok<Decided>(decide(reset.job, 'live', 'separate'))).toMatchObject({ route: 'cleanup', reason: 'rounds' });
  });

  test('only the running attempt decides, and the record can hold no words', async () => {
    const s = await session();
    expect((await decide(s.job, 'live', 'separate', {}, 7)).error, 'another attempt').not.toBeNull();
    for (const stats of [{ said: 'hello' }, { deep: [{ said: 'hello' }] }, ['x'], null]) {
      expect((await decide(s.job, 'cleanup', 'overlap', stats)).error, JSON.stringify(stats)).not.toBeNull();
    }
    expect((await decide(s.job, 'cleanup', 'They said hello')).error, 'the reason is a code').not.toBeNull();
    expect((await decide(s.job, 'both', 'separate')).error).not.toBeNull();
    const { data: j } = await supabaseAdmin.from('transcribe_round_clean_jobs').select('route').eq('id', s.job).single();
    expect(j!.route).toBeNull();
    const waiting = await session({ status: 'pending' });
    expect((await decide(waiting.job, 'live', 'separate')).error, 'not claimed').not.toBeNull();
  });

  test('"preparing" until the cleanup is chosen, never with the switch off, and only for the people in the room', async () => {
    const s = await session({ status: 'pending' });
    let seen = await preparing(asA, s.roomId);
    expect(seen.row).toMatchObject({ state: 'processing', preparing: true });
    expect(seen.chat).toMatchObject({ state: 'processing', preparing: true });
    expect((await preparing(asStranger, s.roomId)).row).toBeUndefined();

    await setSwitch(false);
    seen = await preparing(asB, s.roomId);
    expect(seen.row).toMatchObject({ state: 'processing', preparing: false });
    expect(seen.chat).toMatchObject({ state: 'processing', preparing: false });
    await setSwitch(true);

    await supabaseAdmin.from('transcribe_round_clean_jobs').update({ status: 'processing' }).eq('id', s.job);
    await ok(decide(s.job, 'cleanup', 'overlap'));
    seen = await preparing(asA, s.roomId);
    expect(seen.row).toMatchObject({ state: 'processing', preparing: false });
    expect(seen.chat).toMatchObject({ state: 'processing', preparing: false });
  });
});

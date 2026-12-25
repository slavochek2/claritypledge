/**
 * @file p1927-waiting-list.spec.ts
 * @description P1927 database proof: every event with a limit has a waiting list, the first in line gets a freed place.
 * Real test users and their own signed-in clients (PostgREST, one transaction per call), the service role for ground truth
 * and for set-up a client cannot write. Races are real concurrent requests; the event row lock serializes them.
 *
 * Covers the spec's database criteria: full on every path with the host not counted; the race for the last place on each
 * path; promotion on cancel (answers carried, outbox row), two cancellations at once, no promotion at or above the limit,
 * skips with a stored reason, the failure boundary, limit raised / lowered / removed, past and cancelled (and reinstated),
 * no limit, removal, refusal precedence, who sees what, the host's Add, the old six-argument join, and the races between
 * self-registration, leave, removal and the host's Add.
 *
 * Two tests need a held transaction or DDL on the database itself (psql over the lane's tooling) and run only with
 * P1592_INTERLEAVING=1, like the P1592 interleaving spec.
 *
 * TEST only: refuses the production project. Run against this worktree's lane:
 *   npx playwright test --project=integration e2e/integration/p1927-waiting-list.spec.ts --workers=1
 */
import { test, expect } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, TEST_PASSWORD, type TestUser } from '../helpers/test-user';
import { createTestEvent, deleteTestEvent } from '../helpers/test-event';
import { HELD_LOCK_ENABLED, HELD_LOCK_SKIP_REASON, dropHeld, psql, runSql } from '../helpers/test-psql';
import { loadWaitingRecipients, processPromotions } from '../../supabase/functions/_shared/waitlist-emails.ts';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY!;
const PROD_REF = 'besjtuodziykmjidubzw';
const HOUR = 3_600_000;

test.describe.configure({ mode: 'serial', timeout: 300_000, retries: 0 });

interface P { u: TestUser; id: string; c: SupabaseClient }
const users: TestUser[] = [];
const events: string[] = [];
let host: P;
const people: P[] = [];
let anon: SupabaseClient;

const client = () => createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
async function person(name: string): Promise<P> {
  const u = await createTestUser({ name });
  users.push(u);
  const { data, error } = await client().auth.signInWithPassword({ email: u.email, password: TEST_PASSWORD });
  expect(error).toBeNull();
  const c = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${data!.session!.access_token}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return { u, id: u.user.id, c };
}

type Kind = 'one_tap' | 'hidden' | 'hidden_meeting' | 'meeting' | 'hike' | 'mastermind';
const KINDS: Kind[] = ['one_tap', 'hidden', 'hidden_meeting', 'meeting', 'hike', 'mastermind'];
interface Ev { id: string; slug: string; kind: Kind }

async function mkEvent(kind: Kind, o: { max?: number | null; startsInMs?: number } = {}): Promise<Ev> {
  const hidden = kind === 'hidden' || kind === 'hidden_meeting';
  const ev = await createTestEvent(host.id, new Date(Date.now() + (o.startsInMs ?? 7 * 24 * HOUR)), { title: `P1927 ${kind}`, isHidden: hidden });
  events.push(ev.id);
  const patch: Record<string, unknown> = { max_attendees: o.max === undefined ? 2 : o.max };
  if (kind === 'meeting' || kind === 'hidden_meeting') patch.asks_meeting_questions = true;
  if (kind === 'hike') { patch.series_slug = 'social-hike'; patch.hike_registration = 'when'; }
  if (kind === 'mastermind') { patch.series_slug = 'sales-mastermind'; patch.preparation_enabled = true; patch.canvas_timing = 'before'; }
  const { error } = await supabaseAdmin.from('events').update(patch).eq('id', ev.id);
  expect(error, `event patch ${kind}`).toBeNull();
  return { id: ev.id, slug: ev.slug, kind };
}

const meetingAnswers = (p: P) => ({ linkedin: `https://www.linkedin.com/in/p1927-${p.id.slice(0, 8)}`, frequency: 'hs_weekly', kinds: ['kickoff'], own_meetings: [] as string[] });
const hikeAnswers = { when: 'event', transport: null, free_seats: null, help: null, help_other: null };
const mastermindAnswers = { participation: 'canvas_before', observer_prep: null, phone: 'usbc', hope: null, recording_accepted: true };
function answersFor(kind: Kind, p: P): Record<string, unknown> {
  if (kind === 'meeting' || kind === 'hidden_meeting') return meetingAnswers(p);
  if (kind === 'hike') return hikeAnswers;
  if (kind === 'mastermind') return mastermindAnswers;
  return {};
}

/** One registration on the kind's own path, as the app makes it. 'ok' | 'already' | 'full' | 'closed' | other text. */
async function register(ev: Ev, p: P): Promise<string> {
  let r: { data: unknown; error: { code?: string; message?: string; hint?: string } | null };
  if (ev.kind === 'one_tap') r = await p.c.from('event_rsvps').insert({ event_id: ev.id, profile_id: p.id });
  else if (ev.kind === 'hidden') r = await p.c.rpc('rsvp_to_event_by_slug', { p_slug: ev.slug });
  else if (ev.kind === 'meeting' || ev.kind === 'hidden_meeting') {
    const a = meetingAnswers(p);
    r = await p.c.rpc('register_with_meeting_answers', { p_slug: ev.slug, p_linkedin: a.linkedin, p_frequency: a.frequency, p_kinds: a.kinds, p_own_meetings: a.own_meetings });
  } else if (ev.kind === 'hike') r = await p.c.rpc('register_for_hike', { p_slug: ev.slug, p_when: 'event', p_transport: null, p_free_seats: null, p_help: null, p_help_other: null });
  else r = await p.c.rpc('register_for_event', { p_slug: ev.slug, p_participation: 'canvas_before', p_phone: 'usbc', p_hope: null, p_recording_accepted: true, p_observer_prep: null });
  if (r.error) {
    if (r.error.code === '23505') return 'already';
    if (r.error.hint === 'full' || (r.error.message ?? '').includes('this event is full')) return 'full';
    if ((r.error.message ?? '').includes('registration is closed for you')) return 'closed';
    return `error:${r.error.code}:${r.error.message}`;
  }
  return ev.kind === 'one_tap' ? 'ok' : String(r.data);
}
const join = async (ev: Ev, p: P, answers?: Record<string, unknown>) => {
  const r = await p.c.rpc('join_waiting_list', { p_slug: ev.slug, p_answers: answers ?? answersFor(ev.kind, p) });
  if (r.error) return (r.error.message ?? '').includes('registration is closed for you') ? 'closed' : `error:${r.error.code}:${r.error.message}:${r.error.hint}`;
  return String(r.data);
};
const cancel = (ev: Ev, p: P) => p.c.from('event_rsvps').delete().eq('event_id', ev.id).eq('profile_id', p.id).select('id');

async function registeredIds(ev: Ev): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from('event_rsvps').select('profile_id').eq('event_id', ev.id);
  expect(error).toBeNull();
  return (data ?? []).map((r) => r.profile_id as string);
}
async function listed(ev: Ev): Promise<Array<{ profile_id: string; skip_reason: string | null }>> {
  const { data, error } = await supabaseAdmin.from('event_waitlist').select('profile_id, skip_reason, joined_at, id').eq('event_id', ev.id).order('joined_at').order('id');
  expect(error).toBeNull();
  return (data ?? []) as Array<{ profile_id: string; skip_reason: string | null }>;
}
async function owed(ev: Ev): Promise<Array<{ profile_id: string; status: string }>> {
  const { data, error } = await supabaseAdmin.from('event_promotion_emails').select('profile_id, status').eq('event_id', ev.id);
  expect(error).toBeNull();
  return (data ?? []) as Array<{ profile_id: string; status: string }>;
}
// The host registers on the kind's own path (a mastermind asks its host the questions too, P1529; unchanged here).
const seatHost = async (ev: Ev) => expect(await register(ev, host), `${ev.kind}: the host registers`).toBe('ok');
/** Fills the event's places in order (expects every registration to succeed). */
async function fill(ev: Ev, ps: P[]) { for (const p of ps) expect(await register(ev, p), `${ev.kind} fill`).toBe('ok'); }
/** Joins in order, a little apart, so the line order is the call order. */
async function line(ev: Ev, ps: P[]) { for (const p of ps) { expect(await join(ev, p), `${ev.kind} join`).toBe('ok'); await new Promise((r) => setTimeout(r, 15)); } }

test.beforeAll(async () => {
  test.setTimeout(600_000);
  if (SUPABASE_URL.includes(PROD_REF)) throw new Error('[P1927] refused: this spec writes test data and must never run against production.');
  anon = client();
  host = await person('Hosta Pwlist');
  for (const n of ['Ana', 'Ben', 'Cy', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal']) people.push(await person(`${n} Pwlist`));
});

test.afterAll(async () => {
  test.setTimeout(600_000);
  if (events.length) await supabaseAdmin.from('email_send_log').delete().in('event_id', events);
  for (const id of events) await deleteTestEvent(id);
  for (const u of users) { try { await deleteTestUser(u.user.id); } catch { /* reported by the run */ } }
});

test('migration objects: client roles cannot call the internal ones', async () => {
  const [A] = people;
  const nobody = '00000000-0000-4000-8000-000000000000';
  // Real argument names (PostgREST resolves a function by them: wrong names read as "no such function", PGRST202, for anyone),
  // with an id that matches nothing. A permission refusal (42501) proves the function exists AND that clients cannot call it.
  const calls: Array<[string, Record<string, unknown>]> = [
    ['_waitlist_seat', { p_event: nobody, p_user: nobody, p_host_add: false }],
    ['_event_promote', { p_event: nobody }],
    ['claim_promotion_emails', { p_event: nobody, p_limit: 1 }],
    ['finish_promotion_email', { p_id: -1, p_outcome: 'void' }],
    ['send_promotion_emails_tick', {}],
  ];
  for (const [fn, args] of calls) {
    const r = await A.c.rpc(fn, args as never);
    expect(r.error?.code, `${fn}: ${r.error?.message}`).toBe('42501');
  }
  const owedRead = await A.c.from('event_promotion_emails').select('id').limit(1);
  expect(owedRead.data ?? [], 'the owed-email table is not readable by clients').toEqual([]);
});

test('full on every path: the host is not counted, the next person gets full, joining gives no place', async () => {
  const [A, B] = people;
  for (const kind of KINDS) {
    const ev = await mkEvent(kind, { max: 1 });
    await seatHost(ev);
    expect(await register(ev, A), `${kind}: the host does not take the only place`).toBe('ok');
    expect(await register(ev, B), `${kind}: full`).toBe('full');
    expect((await anon.rpc('get_event_places_left', { p_slug: ev.slug })).data, `${kind}: places left by link`).toBe(0);
    expect(await join(ev, B), `${kind}: join`).toBe('ok');
    expect(await join(ev, B), `${kind}: join again keeps the place`).toBe('already');
    expect(await registeredIds(ev), `${kind}: the list is not a place`).not.toContain(B.id);
    expect(await register(ev, A), `${kind}: already registered is 'already', not full`).toBe('already');
  }
});

test('race for the last place, every path: exactly one registration commits, the other is full', async () => {
  const [A, B, C] = people;
  for (const kind of KINDS) {
    for (let i = 0; i < 2; i++) {
      const ev = await mkEvent(kind, { max: 2 });
      await fill(ev, [C]);
      const [ra, rb] = await Promise.all([register(ev, A), register(ev, B)]);
      expect([ra, rb].sort(), `${kind} race ${i}`).toEqual(['full', 'ok']);
      expect((await registeredIds(ev)).length, `${kind} race ${i}: never past the limit`).toBe(2);
    }
  }
});

test('a cancellation gives the place to the first in line, with their stored answers, and owes them an email', async () => {
  const [A, B, W1, W2, W3, S] = people;
  const ev = await mkEvent('meeting', { max: 2 });
  await fill(ev, [A, B]);
  await line(ev, [W1, W2, W3]);
  const { data: gone } = await cancel(ev, B);
  expect(gone?.length, 'B cancelled').toBe(1);
  const regs = await registeredIds(ev);
  expect(regs).toContain(W1.id);
  expect(regs).not.toContain(W2.id);
  expect((await listed(ev)).map((r) => r.profile_id), 'W2 is now first').toEqual([W2.id, W3.id]);
  const { data: ans } = await supabaseAdmin.from('event_meeting_answers').select('hosting_frequency, meeting_kinds').eq('event_id', ev.id).eq('profile_id', W1.id).maybeSingle();
  expect(ans, 'the answers given on joining became the registration answers').toMatchObject({ hosting_frequency: 'hs_weekly', meeting_kinds: ['kickoff'] });
  const o = await owed(ev);
  expect(o.filter((r) => r.profile_id === W1.id).length, 'one owed email').toBe(1);
  expect(['pending', 'sending', 'sent']).toContain(o[0].status);
  expect(await register(ev, S), 'a stranger right after still finds it full').toBe('full');
});

test('two cancellations at once promote two different people', async () => {
  const [A, B, W1, W2, W3] = people;
  for (let i = 0; i < 2; i++) {
    const ev = await mkEvent('one_tap', { max: 2 });
    await fill(ev, [A, B]);
    await line(ev, [W1, W2, W3]);
    const [ra, rb] = await Promise.all([cancel(ev, A), cancel(ev, B)]);
    expect(ra.error ?? rb.error).toBeNull();
    const regs = await registeredIds(ev);
    expect(regs.sort(), `round ${i}`).toEqual([W1.id, W2.id].sort());
    expect((await listed(ev)).map((r) => r.profile_id)).toEqual([W3.id]);
    const o = await owed(ev);
    expect(o.map((r) => r.profile_id).sort(), 'one owed email each, nobody twice').toEqual([W1.id, W2.id].sort());
  }
});

test('at or above the limit (the host added past it), a cancellation promotes nobody', async () => {
  const [A, W1, W2] = people;
  const ev = await mkEvent('one_tap', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1, W2]);
  expect((await host.c.rpc('host_add_from_waitlist', { p_event: ev.id, p_user: W1.id })).data, 'the host adds past the limit').toBe('ok');
  expect((await registeredIds(ev)).length).toBe(2);
  await cancel(ev, A);
  expect(await registeredIds(ev)).toEqual([W1.id]);
  expect((await listed(ev)).map((r) => r.profile_id), 'W2 still waits').toEqual([W2.id]);
});

test('a first in line whose answers no longer pass is skipped with its reason; the next is promoted; the cancel commits', async () => {
  const [A, W1, W2] = people;
  const ev = await mkEvent('meeting', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1, W2]);
  const { data: entry } = await supabaseAdmin.from('event_waitlist').select('answers').eq('event_id', ev.id).eq('profile_id', W1.id).single();
  const broken = { ...(entry!.answers as Record<string, unknown>), frequency: 'not_a_frequency' };
  expect((await supabaseAdmin.from('event_waitlist').update({ answers: broken }).eq('event_id', ev.id).eq('profile_id', W1.id)).error).toBeNull();
  const { data: gone, error } = await cancel(ev, A);
  expect(error).toBeNull();
  expect(gone?.length, 'the cancellation committed').toBe(1);
  expect(await registeredIds(ev)).toEqual([W2.id]);
  const l = await listed(ev);
  expect(l).toEqual([expect.objectContaining({ profile_id: W1.id, skip_reason: 'frequency' })]);
  // The host sees the reason; nobody else does.
  const hostView = await host.c.rpc('get_event_waitlist_answers', { p_event: ev.id });
  expect((hostView.data as Array<{ skip_reason: string }>)[0].skip_reason).toBe('frequency');
  expect((await W2.c.rpc('get_event_waitlist_answers', { p_event: ev.id })).error, 'a registered attendee cannot read answers').not.toBeNull();
  // Updating the answers keeps the place in line and clears the reason; with a place free, the join says register.
  expect(await join(ev, W1)).toBe('already');
  expect((await listed(ev))[0].skip_reason).toBeNull();
  await cancel(ev, W2); // frees the place: W1's answers pass now, so W1 is promoted
  expect(await registeredIds(ev)).toEqual([W1.id]);
});

test('updated answers: after a refused Add the host\'s next Add succeeds; a skipped person with a place free registers at once', async () => {
  const [A, W1, W2] = people;
  const ev = await mkEvent('meeting', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1, W2]);
  const breakAnswers = async (p: P) => {
    const { data: entry } = await supabaseAdmin.from('event_waitlist').select('answers').eq('event_id', ev.id).eq('profile_id', p.id).single();
    expect((await supabaseAdmin.from('event_waitlist').update({ answers: { ...(entry!.answers as Record<string, unknown>), frequency: 'not_a_frequency' } }).eq('event_id', ev.id).eq('profile_id', p.id)).error).toBeNull();
  };
  // The host's Add is refused for answers that no longer pass, and names the reason.
  await breakAnswers(W1);
  const refused = await host.c.rpc('host_add_from_waitlist', { p_event: ev.id, p_user: W1.id });
  expect(refused.error?.hint, 'the refusal names its reason').toBe('frequency');
  expect(await registeredIds(ev)).toEqual([A.id]);
  // The person changes their answers (the event is full: their place in line is kept), and the next Add succeeds.
  expect(await join(ev, W1)).toBe('already');
  expect((await listed(ev)).map((r) => r.profile_id), 'the update keeps their place in line').toEqual([W1.id, W2.id]);
  expect((await host.c.rpc('host_add_from_waitlist', { p_event: ev.id, p_user: W1.id })).data).toBe('ok');
  expect((await registeredIds(ev)).sort()).toEqual([A.id, W1.id].sort());
  // A skipped first in line stays listed while a place is free; updating the answers registers them at once.
  await breakAnswers(W2);
  expect((await host.c.from('events').update({ max_attendees: 3 }).eq('id', ev.id)).error).toBeNull();
  expect(await listed(ev)).toEqual([expect.objectContaining({ profile_id: W2.id, skip_reason: 'frequency' })]);
  expect(await join(ev, W2), 'with a place free the join says register').toBe('not_full');
  expect(await register(ev, W2)).toBe('ok');
  expect(await listed(ev), 'registering takes them off the list').toEqual([]);
  expect((await registeredIds(ev)).sort()).toEqual([A.id, W1.id, W2.id].sort());
});

test('limit raised promotes in order, lowered changes nothing, removed promotes everyone eligible', async () => {
  const [A, B, W1, W2, W3, W4] = people;
  const ev = await mkEvent('one_tap', { max: 2 });
  await fill(ev, [A, B]);
  await line(ev, [W1, W2, W3, W4]);
  expect((await host.c.from('events').update({ max_attendees: 4 }).eq('id', ev.id)).error).toBeNull();
  expect((await registeredIds(ev)).sort()).toEqual([A.id, B.id, W1.id, W2.id].sort());
  expect((await listed(ev)).map((r) => r.profile_id)).toEqual([W3.id, W4.id]);
  expect((await host.c.from('events').update({ max_attendees: 3 }).eq('id', ev.id)).error).toBeNull();
  expect((await registeredIds(ev)).length, 'lowering removes nobody').toBe(4);
  expect((await listed(ev)).length, 'and promotes nobody').toBe(2);
  expect((await host.c.from('events').update({ max_attendees: null }).eq('id', ev.id)).error).toBeNull();
  expect((await registeredIds(ev)).length).toBe(6);
  expect(await listed(ev)).toEqual([]);
  expect((await owed(ev)).map((r) => r.profile_id).sort()).toEqual([W1.id, W2.id, W3.id, W4.id].sort());
});

test('past and cancelled: joins refused, the host Add refused, no promotion; reinstating promotes', async () => {
  const [A, W1, W2] = people;
  // An event that started more than the grace period ago.
  const past = await mkEvent('one_tap', { max: 1, startsInMs: -13 * HOUR });
  expect((await supabaseAdmin.from('event_rsvps').insert({ event_id: past.id, profile_id: A.id })).error).toBeNull();
  expect((await supabaseAdmin.from('event_waitlist').insert({ event_id: past.id, profile_id: W1.id })).error).toBeNull();
  for (const kind of ['one_tap', 'mastermind', 'meeting'] as Kind[]) {
    const ev = kind === 'one_tap' ? past : await mkEvent(kind, { max: 1, startsInMs: -13 * HOUR });
    expect(await join(ev, W2), `${kind}: past`).toBe('past');
  }
  const addPast = await host.c.rpc('host_add_from_waitlist', { p_event: past.id, p_user: W1.id });
  expect(addPast.error?.hint, 'the host Add refuses a past event').toBe('past');
  await cancel(past, A);
  expect(await registeredIds(past), 'no promotion after the cutoff').toEqual([]);
  expect((await listed(past)).map((r) => r.profile_id)).toEqual([W1.id]);

  // Hike "later" inside the reminder window.
  const soonHike = await mkEvent('hike', { max: 5, startsInMs: 10 * HOUR });
  await fill(soonHike, people.slice(3, 8));
  expect(await join(soonHike, W2, { ...hikeAnswers, when: 'later' })).toBe('now_only');

  // Cancelled, then reinstated with a place free.
  const ev = await mkEvent('one_tap', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1]);
  expect((await host.c.from('events').update({ status: 'cancelled' }).eq('id', ev.id)).error).toBeNull();
  expect(await join(ev, W2)).toBe('cancelled');
  expect((await host.c.rpc('host_add_from_waitlist', { p_event: ev.id, p_user: W1.id })).error?.hint).toBe('cancelled');
  await cancel(ev, A);
  expect(await registeredIds(ev), 'no promotion on a cancelled event').toEqual([]);
  expect((await host.c.from('events').update({ status: 'upcoming' }).eq('id', ev.id)).error).toBeNull();
  expect(await registeredIds(ev), 'reinstating promotes the first in line').toEqual([W1.id]);
});

test('no limit: no list (join says register), and registrations still succeed at the same time', async () => {
  const ev = await mkEvent('one_tap', { max: null });
  expect(await join(ev, people[0])).toBe('not_full');
  const results = await Promise.all(people.map((p) => register(ev, p)));
  expect(results.every((r) => r === 'ok'), results.join(',')).toBe(true);
  expect((await anon.rpc('get_event_places_left', { p_slug: ev.slug })).data, 'no limit: null').toBeNull();
});

test('removal: promotes the first in line, deletes a listed person\'s entry, and is told before full', async () => {
  const [A, B, W1, W2] = people;
  const ev = await mkEvent('one_tap', { max: 2 });
  await fill(ev, [A, B]);
  await line(ev, [W1, W2]);
  expect((await host.c.rpc('remove_event_attendee', { p_event: ev.id, p_user: A.id })).error).toBeNull();
  expect((await registeredIds(ev)).sort()).toEqual([B.id, W1.id].sort());
  expect((await host.c.rpc('remove_event_attendee', { p_event: ev.id, p_user: W2.id })).error).toBeNull();
  expect(await listed(ev), 'a removed listed person has no entry').toEqual([]);
  expect(await join(ev, W2), 'joining is refused').toBe('closed');
  expect(await register(ev, A), 'a removed person on a full event is told removed, not full').toBe('closed');
});

test('who sees what: names for the host and registered; raw answers for the owner and the host only', async () => {
  const [A, W1, S] = people;
  const ev = await mkEvent('meeting', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1]);
  const pub = async (c: SupabaseClient) => (await c.rpc('get_event_waitlist_public', { p_event: ev.id }));
  expect(((await pub(host.c)).data as unknown[]).length, 'host').toBe(1);
  expect(((await pub(A.c)).data as unknown[]).length, 'registered attendee').toBe(1);
  for (const [who, c] of [['stranger', S.c], ['anon', anon]] as const) {
    const r = await pub(c);
    expect(r.error !== null || ((r.data as unknown[] | null) ?? []).length === 0, `${who} sees no names`).toBe(true);
  }
  const rows = async (c: SupabaseClient) => ((await c.from('event_waitlist').select('profile_id, answers').eq('event_id', ev.id)).data ?? []);
  expect((await rows(W1.c)).length, 'the owner reads their own row').toBe(1);
  for (const [who, c] of [['attendee', A.c], ['stranger', S.c], ['anon', anon]] as const) expect((await rows(c)).length, `${who} reads no rows`).toBe(0);
  expect((await host.c.rpc('get_event_waitlist_answers', { p_event: ev.id })).error, 'the host reads the answers').toBeNull();
  for (const [who, c] of [['attendee', A.c], ['owner', W1.c], ['stranger', S.c]] as const) {
    expect((await c.rpc('get_event_waitlist_answers', { p_event: ev.id })).error, `${who} cannot use the host read`).not.toBeNull();
  }
});

test('the host Add registers with the stored meeting answers; again is already; the old six-argument join still works', async () => {
  const [A, W1, W2] = people;
  const ev = await mkEvent('meeting', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1]);
  expect((await host.c.rpc('host_add_from_waitlist', { p_event: ev.id, p_user: W1.id })).data).toBe('ok');
  expect(await registeredIds(ev)).toContain(W1.id);
  const { data: ans } = await supabaseAdmin.from('event_meeting_answers').select('profile_id').eq('event_id', ev.id).eq('profile_id', W1.id);
  expect(ans?.length, 'never asked again: the answers are there').toBe(1);
  expect((await host.c.rpc('host_add_from_waitlist', { p_event: ev.id, p_user: W1.id })).data).toBe('already');

  const mm = await mkEvent('mastermind', { max: 1 });
  await fill(mm, [A]);
  const old = await W2.c.rpc('join_event_waitlist', { p_slug: mm.slug, p_participation: 'canvas_before', p_observer_prep: null, p_phone: 'usbc', p_hope: null, p_recording_accepted: true });
  expect(old.error, 'a page opened before the deploy still joins a mastermind list').toBeNull();
  expect((await listed(mm)).map((r) => r.profile_id)).toEqual([W2.id]);
});

test('races: self-registration vs the host Add, leave vs Add, removal vs join', async () => {
  const [A, W1, W2, W3] = people;
  // Self-registration racing the host's Add (a place is free, both target W1): exactly one registration.
  const ev1 = await mkEvent('one_tap', { max: 2 });
  await fill(ev1, [A]);
  expect((await supabaseAdmin.from('event_waitlist').insert({ event_id: ev1.id, profile_id: W1.id })).error).toBeNull();
  await Promise.all([register(ev1, W1), host.c.rpc('host_add_from_waitlist', { p_event: ev1.id, p_user: W1.id })]);
  expect((await registeredIds(ev1)).filter((id) => id === W1.id).length).toBe(1);
  expect(await listed(ev1)).toEqual([]);
  // Leave racing Add: a registration or no entry, never both, never neither-with-an-entry.
  const ev2 = await mkEvent('one_tap', { max: 1 });
  await fill(ev2, [A]);
  await line(ev2, [W2]);
  await Promise.all([W2.c.rpc('leave_event_waitlist', { p_slug: ev2.slug }), host.c.rpc('host_add_from_waitlist', { p_event: ev2.id, p_user: W2.id })]);
  const reg2 = (await registeredIds(ev2)).includes(W2.id);
  const list2 = (await listed(ev2)).some((r) => r.profile_id === W2.id);
  expect(reg2 && list2, 'never both').toBe(false);
  expect(list2, 'the entry is gone either way').toBe(false);
  // Removal racing a join: no entry left.
  const ev3 = await mkEvent('one_tap', { max: 1 });
  await fill(ev3, [A]);
  await Promise.all([join(ev3, W3), host.c.rpc('remove_event_attendee', { p_event: ev3.id, p_user: W3.id })]);
  expect(await listed(ev3), 'a removal racing a join leaves no entry').toEqual([]);
});

test('a cancellation racing the host removing the same person: the person is gone, one promotion', async () => {
  const [A, B, W1, W2] = people;
  for (let i = 0; i < 3; i++) {
    const ev = await mkEvent('one_tap', { max: 2 });
    await fill(ev, [A, B]);
    await line(ev, [W1, W2]);
    const [c, r] = await Promise.all([cancel(ev, A), host.c.rpc('remove_event_attendee', { p_event: ev.id, p_user: A.id })]);
    for (const e of [c.error, r.error]) if (e) expect(e.code, `only a deadlock may surface (the page retries it): ${e.message}`).toBe('40P01');
    const regs = await registeredIds(ev);
    expect(regs).not.toContain(A.id);
    expect(regs.sort(), `round ${i}`).toEqual([B.id, W1.id].sort());
    expect((await owed(ev)).length, 'one owed email').toBe(1);
  }
});

test('owed emails: the sender sends each promotion once, voids one for someone no longer registered, retries a failed send', async () => {
  // The edge function's own sender, against this lane, with the send replaced (nothing is mailed), scoped to this event.
  const [A, B, W1, W2, W3] = people;
  const ev = await mkEvent('one_tap', { max: 2 });
  await fill(ev, [A, B]);
  await line(ev, [W1, W2, W3]);
  await cancel(ev, A); // promotes W1
  await cancel(ev, B); // promotes W2
  await cancel(ev, W2); // W2 leaves again before any email: owed, but no longer registered; promotes W3
  const db = supabaseAdmin as unknown as Parameters<typeof processPromotions>[0];
  const calls: string[] = [];
  let failW3 = true;
  const send = async (_e: string, user: string) => {
    calls.push(user);
    if (user === W3.id && failW3) { failW3 = false; return null; } // the provider failed once
    return 'msg-id';
  };
  const first = await processPromotions(db, ev.id, send);
  expect(calls.sort(), 'W2 (gone) is never sent; W1 and W3 are tried').toEqual([W1.id, W3.id].sort());
  expect(first).toEqual({ sent: 1, failed: 1, void: 0 }); // W2 is voided at the claim, before the loop
  const rows = async () => Object.fromEntries((await owed(ev)).map((r) => [r.profile_id, r.status]));
  expect(await rows()).toEqual({ [W1.id]: 'sent', [W2.id]: 'void', [W3.id]: 'pending' });
  const second = await processPromotions(db, ev.id, send);
  expect(second).toEqual({ sent: 1, failed: 0, void: 0 });
  expect(await rows()).toEqual({ [W1.id]: 'sent', [W2.id]: 'void', [W3.id]: 'sent' });
  calls.length = 0;
  expect(await processPromotions(db, ev.id, send), 'nothing is sent twice').toEqual({ sent: 0, failed: 0, void: 0 });
  expect(calls).toEqual([]);
});

test('the deployed function: a page poke delivers the owed email through the confirmation path, which schedules the reminder', async () => {
  // Test users have made-up addresses (P1850): the send is refused before the provider and returns SENT_NO_ID, which is final.
  const [A, W1] = people;
  const ev = await mkEvent('one_tap', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1]);
  await cancel(ev, A);
  expect(await registeredIds(ev)).toEqual([W1.id]);
  const { data: answer, error } = await A.c.functions.invoke('send-event-emails', { body: { action: 'promotions', eventId: ev.id } });
  expect(error, 'the poke is accepted from any signed-in page').toBeNull();
  expect(answer, 'a page learns nothing about the event\'s promotions').toEqual({ ok: true });
  const all = await A.c.functions.invoke('send-event-emails', { body: { action: 'promotions' } });
  expect((all.error as { context?: Response } | null)?.context?.status, 'every event at once is the tick\'s, never a page\'s').toBe(400);
  await expect.poll(async () => (await owed(ev)).map((r) => r.status), { timeout: 20_000 }).toEqual(['sent']);
  const { data: row } = await supabaseAdmin.from('event_rsvps').select('reminder_scheduled_at').eq('event_id', ev.id).eq('profile_id', W1.id).single();
  expect(row?.reminder_scheduled_at, 'the reminder is scheduled, as for any registration').not.toBeNull();
  const { data: log } = await supabaseAdmin.from('email_send_log').select('email_type').eq('event_id', ev.id).eq('profile_id', W1.id);
  expect((log ?? []).map((l) => l.email_type)).toEqual(['confirmation']);
});

test('event-wide emails reach the listed too: one each, never a registered or removed person', async () => {
  const [A, W1, W2, W3] = people;
  const ev = await mkEvent('one_tap', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1, W2, W3]);
  expect((await host.c.rpc('remove_event_attendee', { p_event: ev.id, p_user: W3.id })).error).toBeNull();
  const db = supabaseAdmin as unknown as Parameters<typeof loadWaitingRecipients>[0];
  const ids = (await loadWaitingRecipients(db, ev.id)).map((r) => r.profile_id).sort();
  expect(ids, 'the listed, minus the removed; the registered get theirs from the attendee mailing').toEqual([W1.id, W2.id].sort());
});

test('failure boundary: an unexpected error inside the promotion aborts the cancellation', async () => {
  test.skip(!HELD_LOCK_ENABLED, HELD_LOCK_SKIP_REASON);
  const [A, W1] = people;
  const ev = await mkEvent('one_tap', { max: 1 });
  await fill(ev, [A]);
  await line(ev, [W1]);
  const fn = `p1927_boom_${Date.now()}`;
  const made = await runSql(`CREATE FUNCTION public.${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.profile_id = '${W1.id}'::uuid THEN RAISE EXCEPTION 'p1927 injected' USING ERRCODE = 'XX000'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER ${fn} BEFORE INSERT ON public.event_rsvps FOR EACH ROW EXECUTE FUNCTION public.${fn}();
    SELECT 'P1927_INJECTED';`);
  expect(made, 'the injected trigger exists (else this test would pass on nothing)').toContain('P1927_INJECTED');
  try {
    const { error } = await cancel(ev, A);
    expect(error, 'the cancellation fails visibly').not.toBeNull();
    expect(await registeredIds(ev), 'nothing committed').toEqual([A.id]);
    expect((await listed(ev)).map((r) => r.profile_id)).toEqual([W1.id]);
  } finally {
    const gone = await runSql(`DROP TRIGGER IF EXISTS ${fn} ON public.event_rsvps; DROP FUNCTION IF EXISTS public.${fn}(); SELECT 'P1927_DROPPED';`);
    expect(gone, 'the injected trigger is removed').toContain('P1927_DROPPED');
  }
});

test('limit set while a one-tap registration waits on the lock: the registration sees the new limit', async () => {
  test.skip(!HELD_LOCK_ENABLED, HELD_LOCK_SKIP_REASON);
  const [A, B] = people;
  const ev = await mkEvent('one_tap', { max: null });
  await fill(ev, [A]);
  const app = `p1927_${Date.now()}`;
  // Session 1 sets the limit and holds the event row; B's insert must wait on it and then see max 1.
  const s = psql(`SET application_name = '${app}'; BEGIN; UPDATE public.events SET max_attendees = 1 WHERE id = '${ev.id}'; SELECT 'P1927_HELD'; SELECT pg_sleep(8); COMMIT;`);
  try {
    await s.seen('P1927_HELD');
    expect(await register(ev, B), 'the waiting insert saw the committed limit').toBe('full');
    await s.done;
  } finally {
    await dropHeld(app);
  }
  expect(await registeredIds(ev)).toEqual([A.id]);
});

// ---- /finish review round 1 fixes (migration 20261225191138) ----

test('a join in flight when a place frees: the cancellation waits for it and promotes the joiner', async () => {
  test.skip(!HELD_LOCK_ENABLED, HELD_LOCK_SKIP_REASON);
  const [A, W1] = people;
  const ev = await mkEvent('one_tap', { max: 1 });
  await fill(ev, [A]);
  const app = `p1927_join_${Date.now()}`;
  // W1's join as W1 (the way PostgREST runs it), held open after its full count and its insert.
  const s = psql(`SET application_name = '${app}'; BEGIN; SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims', '{"sub":"${W1.id}","role":"authenticated"}', true);
    SELECT 'P1927_JOINED:' || public.join_waiting_list('${ev.slug}', '{}'::jsonb); SELECT pg_sleep(8); COMMIT;`);
  try {
    await s.seen('P1927_JOINED:ok');
    const { error } = await cancel(ev, A); // its promotion waits on the event lock until the join commits
    expect(error).toBeNull();
    await s.done;
  } finally {
    await dropHeld(app);
  }
  expect(await registeredIds(ev), 'the place went to the person who was joining, not to the next stranger').toEqual([W1.id]);
  expect((await owed(ev)).map((r) => r.profile_id)).toEqual([W1.id]);
});

test('a restricted canceller: the first in line\'s written answers are copied and the cancellation commits', async () => {
  const [A, W1] = people;
  const ev = await mkEvent('mastermind', { max: 1 });
  await fill(ev, [A]);
  expect(await join(ev, W1, { ...mastermindAnswers, hope: 'p1927 a hope in words' })).toBe('ok');
  expect((await supabaseAdmin.from('account_restrictions').insert({ profile_id: A.id })).error).toBeNull();
  try {
    const { error } = await cancel(ev, A);
    expect(error, 'a restricted person can still cancel their own place').toBeNull();
  } finally {
    expect((await supabaseAdmin.from('account_restrictions').delete().eq('profile_id', A.id)).error).toBeNull();
  }
  expect(await registeredIds(ev)).toEqual([W1.id]);
  const { data } = await supabaseAdmin.from('event_registration_answers').select('hope').eq('event_id', ev.id).eq('profile_id', W1.id).single();
  expect(data?.hope, 'the promoted person\'s own words are kept').toBe('p1927 a hope in words');
});

test('register_for_event: the host is never refused as full; someone registered on a cancelled event hears already', async () => {
  const [A] = people;
  const mm = await mkEvent('mastermind', { max: 1 });
  await fill(mm, [A]);
  expect(await register(mm, host), 'the host registers on their own full mastermind').toBe('ok');
  expect((await supabaseAdmin.from('events').update({ status: 'cancelled' }).eq('id', mm.id)).error).toBeNull();
  expect(await register(mm, A), 'already registered comes before cancelled').toBe('already');
});

test('the old six-argument join follows the one order: removed before cancelled, and the past cutoff', async () => {
  const [A, W1] = people;
  const oldJoin = (p: P, ev: Ev) => p.c.rpc('join_event_waitlist', { p_slug: ev.slug, p_participation: 'canvas_before', p_observer_prep: null, p_phone: 'usbc', p_hope: null, p_recording_accepted: true });
  const mm = await mkEvent('mastermind', { max: 1 });
  await fill(mm, [A]);
  expect((await host.c.rpc('remove_event_attendee', { p_event: mm.id, p_user: W1.id })).error).toBeNull();
  expect((await supabaseAdmin.from('events').update({ status: 'cancelled' }).eq('id', mm.id)).error).toBeNull();
  const removed = await oldJoin(W1, mm);
  expect(removed.error?.code, 'a removed person is told so, also on a cancelled event').toBe('42501');
  const over = await mkEvent('mastermind', { max: 1, startsInMs: -13 * HOUR });
  await fill(over, [A]);
  const late = await oldJoin(W1, over);
  expect(late.error?.hint, 'no joining once the event is over').toBe('past');
  expect(await listed(over)).toEqual([]);
});

test('owed emails: none once the event started (void, not sent); a claim stuck over an hour closes as sent; a throw counts as sent', async () => {
  const [A, B, C, W1, W2, W3] = people;
  const promoted = async (from: P, to: P) => {
    const ev = await mkEvent('one_tap', { max: 1 });
    await fill(ev, [from]);
    await line(ev, [to]);
    await cancel(ev, from);
    expect(await registeredIds(ev)).toEqual([to.id]);
    return ev;
  };
  const db = supabaseAdmin as unknown as Parameters<typeof processPromotions>[0];
  const calls: string[] = [];
  const row = async (ev: Ev) => (await supabaseAdmin.from('event_promotion_emails').select('status, last_error').eq('event_id', ev.id).single()).data;

  // Promoted inside the grace hours: the start has passed by the time the sender runs.
  const started = await promoted(A, W1);
  expect((await supabaseAdmin.from('events').update({ datetime: new Date(Date.now() - HOUR).toISOString() }).eq('id', started.id)).error).toBeNull();
  expect(await processPromotions(db, started.id, async (_e, u) => { calls.push(u); return 'msg-id'; })).toEqual({ sent: 0, failed: 0, void: 0 });
  expect(await row(started)).toEqual({ status: 'void', last_error: 'event already started' });

  // A sender that died mid-send left the row claimed: after an hour it is closed, never sent again.
  const stuck = await promoted(B, W2);
  expect((await supabaseAdmin.from('event_promotion_emails').update({ status: 'sending', claimed_at: new Date(Date.now() - 2 * HOUR).toISOString() }).eq('event_id', stuck.id)).error).toBeNull();
  expect(await processPromotions(db, stuck.id, async (_e, u) => { calls.push(u); return 'msg-id'; })).toEqual({ sent: 0, failed: 0, void: 0 });
  expect(await row(stuck)).toEqual({ status: 'sent', last_error: 'result unknown (claim expired)' });

  // A send that throws may have reached the provider: counted as sent, not retried.
  const threw = await promoted(C, W3);
  expect(await processPromotions(db, threw.id, async (_e, u) => { calls.push(u); throw new Error('connection reset'); })).toEqual({ sent: 1, failed: 0, void: 0 });
  expect(await row(threw)).toEqual({ status: 'sent', last_error: 'result unknown: connection reset' });
  expect(calls, 'only the throwing send was attempted').toEqual([W3.id]);
  expect(await processPromotions(db, threw.id, async (_e, u) => { calls.push(u); return 'msg-id'; })).toEqual({ sent: 0, failed: 0, void: 0 });
  expect(calls).toEqual([W3.id]);
});

test('a claim for one owed email claims exactly one, however many are owed (migration 20261225193107)', async () => {
  // Found by the full run of this file: `WHERE id IN (SELECT ... LIMIT 1 FOR UPDATE SKIP LOCKED)` set two rows to
  // 'sending' when the planner re-ran the subquery. Every row claimed must be a row the caller was handed.
  const ps = people.slice(0, 5);
  const ev = await mkEvent('one_tap', { max: ps.length });
  await fill(ev, ps);
  expect((await supabaseAdmin.from('event_promotion_emails').insert(ps.map((p) => ({ event_id: ev.id, profile_id: p.id })))).error).toBeNull();
  let after = 0;
  for (let i = 0; i < ps.length; i++) {
    const { data, error } = await supabaseAdmin.rpc('claim_promotion_emails', { p_event: ev.id, p_limit: 1, p_after: after });
    expect(error).toBeNull();
    const claimed = (data ?? []) as Array<{ id: number }>;
    expect(claimed, `claim ${i + 1} returns one row`).toHaveLength(1);
    const sending = (await owed(ev)).filter((r) => r.status === 'sending');
    expect(sending, `claim ${i + 1}: only the returned row is sending`).toHaveLength(i + 1);
    after = claimed[0].id;
  }
});

// /finish freshness round: a failed "still registered?" read is a failed attempt (retried), never "no longer registered".
/** A recording send for the sender-only tests. */
function sendSpy(result: unknown) {
  const calls: Array<[string, string]> = [];
  const fn = async (e: string, u: string) => { calls.push([e, u]); return result; };
  return Object.assign(fn, { calls });
}

const ROW = { id: 7, event_id: 'event-id-1234', profile_id: 'user-id-1234', attempts: 1 };

/** A fake client: one owed row is claimed, then none; the registration read answers `read`. */
function fakeDb(read: { data: unknown; error: { message: string } | null }) {
  const finished: Array<{ p_id: number; p_outcome: string; p_error: string | null }> = [];
  let claimed = false;
  const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve(read) };
  const db = {
    from: () => chain,
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'claim_promotion_emails') {
        const data = claimed ? [] : [ROW];
        claimed = true;
        return { data, error: null };
      }
      finished.push(args as never);
      return { data: null, error: null };
    },
  };
  return { db: db as unknown as Parameters<typeof processPromotions>[0], finished };
}

test.describe('owed emails: the registration read before a send (sender only, no database)', () => {
  test('a failed read is a failed attempt, retried later; nothing is sent', async () => {
    const { db, finished } = fakeDb({ data: null, error: { message: 'upstream 503' } });
    const send = sendSpy('msg-id');
    expect(await processPromotions(db, 'event-id-1234', send)).toEqual({ sent: 0, failed: 1, void: 0 });
    expect(send.calls).toEqual([]);
    expect(finished).toEqual([{ p_id: 7, p_outcome: 'failed', p_error: 'registration read failed: upstream 503' }]);
  });

  test('no registration (and no error) is void: the person is no longer registered', async () => {
    const { db, finished } = fakeDb({ data: null, error: null });
    const send = sendSpy(undefined);
    expect(await processPromotions(db, 'event-id-1234', send)).toEqual({ sent: 0, failed: 0, void: 1 });
    expect(send.calls).toEqual([]);
    expect(finished[0].p_outcome).toBe('void');
  });

  test('still registered: sent', async () => {
    const { db, finished } = fakeDb({ data: { id: 'rsvp-id-1234' }, error: null });
    const send = sendSpy('msg-id');
    expect(await processPromotions(db, 'event-id-1234', send)).toEqual({ sent: 1, failed: 0, void: 0 });
    expect(send.calls).toEqual([['event-id-1234', 'user-id-1234']]);
    expect(finished[0].p_outcome).toBe('sent');
  });
});

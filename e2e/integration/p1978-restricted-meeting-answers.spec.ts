/**
 * @file p1978-restricted-meeting-answers.spec.ts
 * @description P1978 on the real TEST database: a restricted account's own words are refused in an event's meeting answers,
 * registering with the listed choices still works, and a promotion still copies another person's words when it is a
 * restricted person who frees the place. TEST only.
 */
import { test, expect } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestEvent, deleteTestEvent } from '../helpers/test-event';
import { signIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const WORDS = 'P1978 my own meeting';
interface P { id: string; c: SupabaseClient }
const users: TestUser[] = [];
const events: string[] = [];
let host: P, a: P, b: P;

const person = async (name: string): Promise<P> => {
  const u = await createTestUser({ name });
  users.push(u);
  return { id: u.user.id, c: (await signIn(u)).client };
};
const mkEvent = async (max: number) => {
  const ev = await createTestEvent(host.id, new Date(Date.now() + 7 * 86_400_000), { title: 'P1978 night' });
  events.push(ev.id);
  expect((await supabaseAdmin.from('events').update({ asks_meeting_questions: true, max_attendees: max }).eq('id', ev.id)).error).toBeNull();
  return ev;
};
const linkedin = (p: P) => `https://www.linkedin.com/in/p1978-${p.id.slice(0, 8)}`;
const register = (p: P, slug: string, own: string[]) =>
  p.c.rpc('register_with_meeting_answers', { p_slug: slug, p_linkedin: linkedin(p), p_frequency: 'hs_weekly', p_kinds: ['kickoff'], p_own_meetings: own });
const stored = async (eventId: string, p: P) => {
  const { data, error } = await supabaseAdmin.from('event_meeting_answers').select('own_meetings').eq('event_id', eventId).eq('profile_id', p.id).maybeSingle();
  expect(error).toBeNull();
  return (data?.own_meetings as string[] | undefined) ?? null;
};
const registered = async (eventId: string) => {
  const { data, error } = await supabaseAdmin.from('event_rsvps').select('profile_id').eq('event_id', eventId);
  expect(error).toBeNull();
  return data!.map((r) => r.profile_id as string);
};
const restrict = async (p: P) => expect((await supabaseAdmin.from('account_restrictions').insert({ profile_id: p.id })).error).toBeNull();
const unrestrict = async (p: P) => expect((await supabaseAdmin.from('account_restrictions').delete().eq('profile_id', p.id)).error).toBeNull();

test.beforeAll(async () => {
  if (process.env.VITE_SUPABASE_URL!.includes('besjtuodziykmjidubzw')) throw new Error('[P1978] refused: never against production.');
  host = await person('Hosta Meetwords');
  a = await person('Ana Meetwords');
  b = await person('Ben Meetwords');
  // On file already, so what is refused below is the words and not a missing profile link.
  for (const p of [a, b]) expect((await supabaseAdmin.from('profiles').update({ linkedin_url: linkedin(p) }).eq('id', p.id)).error).toBeNull();
});
test.afterAll(async () => {
  for (const id of events) await deleteTestEvent(id);
  for (const u of users) await deleteTestUser(u.user.id);
});

test('a restricted person cannot send their own words, and is not half registered', async () => {
  const ev = await mkEvent(5);
  await restrict(a);
  try {
    const { error } = await register(a, ev.slug, [WORDS]);
    expect(error).toMatchObject({ code: '42501', hint: 'p1763_restricted' });
    expect(await stored(ev.id, a)).toBeNull();
    expect(await registered(ev.id)).toEqual([]);
  } finally {
    await unrestrict(a);
  }
});

test('a restricted person can still register with the listed meetings', async () => {
  const ev = await mkEvent(5);
  await restrict(a);
  try {
    const { data, error } = await register(a, ev.slug, []);
    expect(error).toBeNull();
    expect(data).toBe('ok');
    expect(await stored(ev.id, a)).toEqual([]);
  } finally {
    await unrestrict(a);
  }
});

test('words saved before the restriction stay, and that person can still cancel; their next words are refused', async () => {
  const ev = await mkEvent(5);
  expect((await register(a, ev.slug, [WORDS])).data).toBe('ok');
  await restrict(a);
  try {
    expect(await stored(ev.id, a)).toEqual([WORDS]);
    expect((await a.c.from('event_rsvps').delete().eq('event_id', ev.id).eq('profile_id', a.id)).error).toBeNull();
    expect(await registered(ev.id)).toEqual([]);
    expect((await register(a, ev.slug, ['P1978 other words'])).error).toMatchObject({ code: '42501', hint: 'p1763_restricted' });
  } finally {
    await unrestrict(a);
  }
});

test('a client cannot write the table past the registration', async () => {
  const ev = await mkEvent(5);
  expect((await register(a, ev.slug, [])).data).toBe('ok');
  expect((await a.c.from('event_meeting_answers').update({ own_meetings: [WORDS] }).eq('event_id', ev.id).eq('profile_id', a.id)).error?.code).toBe('42501');
  expect(await stored(ev.id, a)).toEqual([]);
});

test('anyone else\'s words are saved', async () => {
  const ev = await mkEvent(5);
  expect((await register(b, ev.slug, [WORDS])).data).toBe('ok');
  expect(await stored(ev.id, b)).toEqual([WORDS]);
});

test('a restricted person gives up a place: the next person\'s words are copied and the cancellation holds', async () => {
  const ev = await mkEvent(1);
  expect((await register(a, ev.slug, [])).data).toBe('ok');
  const joined = await b.c.rpc('join_waiting_list', { p_slug: ev.slug, p_answers: { linkedin: linkedin(b), frequency: 'hs_weekly', kinds: ['kickoff'], own_meetings: [WORDS] } });
  expect(joined.data, joined.error?.message).toBe('ok');
  await restrict(a);
  try {
    expect((await a.c.from('event_rsvps').delete().eq('event_id', ev.id).eq('profile_id', a.id)).error).toBeNull();
  } finally {
    await unrestrict(a);
  }
  expect(await registered(ev.id)).toEqual([b.id]);
  expect(await stored(ev.id, b)).toEqual([WORDS]);
});

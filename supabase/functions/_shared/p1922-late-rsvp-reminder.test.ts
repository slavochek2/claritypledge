// Deno test, pure (no database, no network):
//   deno test --config supabase/functions/deno.json supabase/functions/_shared/p1922-late-rsvp-reminder.test.ts
//
// P1922: a person who registered at 01:57:14 for an event starting the next day at 02:00 was
// told "We'll remind you by email" (P1675 R14) and never got the reminder. Registration stored
// reminder_scheduled_at = 02:00:00 and left sending to the cron (*/30). The 01:30 tick ran before
// the row existed; every tick from 02:00:04 on saw a time in the past and skipped it.
//
// These tests walk the timeline: registration stores the reminder time (only when it is still
// ahead, as send-event-emails does), then every cron tick follows. The question is whether any
// tick sends it, and how late.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import type { SupabaseClient } from './email-helpers.ts';
import { DISPATCH_WINDOW_MS, dueKinds, lateReminderTooLate, REMINDER_LATE_GRACE_MS, reminderCandidates } from './event-dispatch.ts';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

// The cron fires at :00 and :30; the 2026-12-25 tick ran 4 s after the minute.
function ticksAfter(t: Date, count: number): Date[] {
  const out: Date[] = [];
  const first = new Date(t);
  first.setUTCMinutes(first.getUTCMinutes() < 30 ? 30 : 60, 4, 0);
  if (first.getTime() - 30 * MIN >= t.getTime()) first.setTime(first.getTime() - 30 * MIN); // a tick still ahead this half hour
  for (let i = 0; i < count; i++) out.push(new Date(first.getTime() + i * 30 * MIN));
  return out;
}

/** The first tick that sends the reminder of a row registered at `registeredAt`, or null. */
function sendingTick(reminderAt: Date, registeredAt: Date): Date | null {
  if (!(reminderAt > registeredAt)) return null; // send-event-emails stores no time that has passed
  const row = { reminder_scheduled_at: reminderAt.toISOString(), reminder_attempted_at: null, mailgun_message_ids: null };
  for (const tick of ticksAfter(registeredAt, 48)) {
    if (dueKinds(row, tick).reminder) return tick;
  }
  return null;
}

const REMINDER = new Date('2026-12-25T02:00:00Z'); // start 2026-12-26 02:00 minus 24 h

Deno.test('P1922: registered 2 min 46 s before the reminder time (the 2026-12-25 case) → the next tick sends it', () => {
  assertEquals(sendingTick(REMINDER, new Date('2026-12-25T01:57:14Z'))?.toISOString(), '2026-12-25T02:00:04.000Z');
});

Deno.test('P1922: registered 29 min before the reminder time, just after a tick → sent', () => {
  assert(sendingTick(REMINDER, new Date('2026-12-25T01:31:00Z')));
});

Deno.test('P1922: any registration in the hour before the reminder time → sent, at most 30 min late', () => {
  for (let s = 10; s <= 60 * 60; s += 10) {
    const registeredAt = new Date(REMINDER.getTime() - s * 1000);
    const tick = sendingTick(REMINDER, registeredAt);
    assert(tick, `registered ${s}s before the reminder time: no tick sends it`);
    assert(tick.getTime() - REMINDER.getTime() <= 30 * MIN + 4000, `registered ${s}s before: sent ${tick.toISOString()}`);
  }
});

Deno.test('P1922 guard: registered 2 h before the reminder time → a tick before the reminder time sends it (on time)', () => {
  const tick = sendingTick(REMINDER, new Date('2026-12-25T00:00:00Z'));
  assert(tick && tick < REMINDER);
});

Deno.test('P1922 guard: registered after the reminder time → no reminder (nothing is stored)', () => {
  assertEquals(sendingTick(REMINDER, new Date('2026-12-25T02:00:01Z')), null);
});

Deno.test('P1922 guard: a reminder time 2 h or more past is never sent', () => {
  const row = { reminder_scheduled_at: REMINDER.toISOString(), reminder_attempted_at: null, mailgun_message_ids: null };
  assert(dueKinds(row, new Date(REMINDER.getTime() + 2 * HOUR - 1000)).reminder);
  assert(!dueKinds(row, new Date(REMINDER.getTime() + 2 * HOUR)).reminder);
});

Deno.test('P1922: a late reminder is sent only while it is still the day before the event where it happens', () => {
  // 23:30 Bangkok event (16:30 UTC); its reminder time is 23:30 Bangkok the day before.
  const start = '2026-12-26T16:30:00Z';
  const reminder = '2026-12-25T16:30:00Z';
  assert(!lateReminderTooLate(reminder, start, 'Asia/Bangkok', new Date('2026-12-25T16:50:00Z')), '23:50 the day before: "tomorrow" is right');
  assert(lateReminderTooLate(reminder, start, 'Asia/Bangkok', new Date('2026-12-25T17:10:00Z')), '00:10 on the event day: "tomorrow" would be wrong');
  assert(!lateReminderTooLate(reminder, start, 'Asia/Bangkok', new Date('2026-12-25T16:00:00Z')), 'not late at all');
  // The 2026-12-25 case: 09:00 Bangkok hike, sent minutes late.
  assert(!lateReminderTooLate('2026-12-25T02:00:00Z', '2026-12-26T02:00:00Z', 'Asia/Bangkok', new Date('2026-12-25T02:00:04Z')));
  assert(lateReminderTooLate(reminder, start, 'Not/AZone', new Date('2026-12-26T00:10:00Z')), 'an unknown zone reads as UTC');
});

/** A client that records the query the cron builds, so its bounds are checked without a database. */
function recordingClient(): { client: SupabaseClient; calls: Array<[string, unknown[]]> } {
  const calls: Array<[string, unknown[]]> = [];
  const builder: unknown = new Proxy({}, {
    get: (_t, prop) => (...args: unknown[]) => { calls.push([String(prop), args]); return builder; },
  });
  return { client: { from: (t: string) => { calls.push(['from', [t]]); return builder; } } as unknown as SupabaseClient, calls };
}

Deno.test('P1922: the cron query itself takes a reminder time up to 2 h past (both the unsent and the stuck branch), never cancelled events', () => {
  const now = new Date('2026-12-25T02:00:04Z');
  const { client, calls } = recordingClient();
  reminderCandidates(client, now);
  assertEquals(calls[0], ['from', ['event_rsvps']]);
  assert(calls.some(([m, a]) => m === 'neq' && a[0] === 'events.status' && a[1] === 'cancelled'), 'cancelled events excluded');
  const or = calls.filter(([m]) => m === 'or');
  assertEquals(or.length, 1);
  const filter = String(or[0][1][0]);
  const floor = new Date(now.getTime() - REMINDER_LATE_GRACE_MS).toISOString();
  const end = new Date(now.getTime() + DISPATCH_WINDOW_MS).toISOString();
  assertEquals(filter.split(`reminder_scheduled_at.gt.${floor}`).length - 1, 2, `late floor in both branches: ${filter}`);
  assertEquals(filter.split(`reminder_scheduled_at.lte.${end}`).length - 1, 2, `window end in both branches: ${filter}`);
  assert(!filter.includes(`reminder_scheduled_at.gt.${now.toISOString()}`), 'the old > now bound would never take the 02:00 reminder at 02:00:04');
});

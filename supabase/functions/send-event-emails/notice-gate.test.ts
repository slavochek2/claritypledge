// Deno test: run with
//   deno test --config supabase/functions/deno.json --allow-env supabase/functions/send-event-emails/notice-gate.test.ts
//
// P1966. Rule under test: an event-wide email is sent only when the event is in the state the email announces, and each
// kind goes out a limited number of times an hour. A refused notice never stops the schedule work that comes with it.
//
// Every request goes through the function's real index.ts; the database, auth server and mail provider are in memory
// (_shared/http-backend.test-util.ts). No deploy, no network.
import { assertEquals, assertMatch } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe } from '../_shared/serve-capture.test-util.ts';
import { HttpBackend } from '../_shared/http-backend.test-util.ts';
import { FakeSupabase } from '../_shared/fake-supabase.test-util.ts';

Deno.env.set('SUPABASE_URL', 'http://kong:8000');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');
Deno.env.set('SUPABASE_ANON_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_API_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_DOMAIN', 'mail.p1966.test');
Deno.env.set('APP_URL', 'https://app.p1966.test');
Deno.env.set('IP_HASH_SECRET', 'p1966-test-salt');

const server = captureStdServe();
await import('./index.ts');

const opts = { sanitizeOps: false, sanitizeResources: false };
const HOST = '11111111-1111-4111-8111-111111111111';
const GUEST = '22222222-2222-4222-8222-222222222222';
const EVENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RSVP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GUEST_ADDRESS = 'guest@fixture.claritypledge.com';
const WAITING = '33333333-3333-4333-8333-333333333333';
const WAITING_ADDRESS = 'waiting@fixture.claritypledge.com';

type Rpc = (args: Record<string, unknown>) => unknown;

/** Counts reservations per key and refuses past the limit, as reserve_mail_rate_slot does, and holds the caller to that
 *  function's own rules (P1225 migration): an argument it would refuse fails the test, never a silent "limiter is down". */
function countingLimiter(): Rpc {
  const seen = new Map<string, number>();
  return (args) => {
    assertMatch(String(args.p_function_name), /^[a-z0-9-]{1,64}$/);
    assertMatch(String(args.p_key_hash), /^[0-9a-f]{64}$/);
    assertEquals([args.p_bucket, args.p_window_seconds], ['target', 3600]);
    const key = `${args.p_function_name}|${args.p_bucket}|${args.p_key_hash}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n <= Number(args.p_limit) ? 0 : args.p_window_seconds;
  };
}

function setup(status: string, limiter: Rpc = countingLimiter(), setIds: Rpc = () => true, rpc: Record<string, Rpc> = {}) {
  const db = new FakeSupabase({
    rpc: { reserve_mail_rate_slot: limiter, set_rsvp_message_ids: setIds, ...rpc },
    tokens: { 'host-token': HOST, 'guest-token': GUEST },
    tables: {
      profiles: [
        { id: HOST, name: 'Hana Host', email: 'host@fixture.claritypledge.com' },
        { id: GUEST, name: 'Gus Guest', email: GUEST_ADDRESS },
      ],
      events: [{
        id: EVENT, title: 'Clarity Night', datetime: '2099-01-10T12:00:00.000Z', duration_minutes: 60, timezone: 'UTC',
        location: 'Library', description: '', slug: 'clarity-night', host_id: HOST, status, series_slug: null, flow: null,
        preparation_enabled: false,
      }],
      event_rsvps: [{
        id: RSVP, event_id: EVENT, profile_id: GUEST, reminder_scheduled_at: null,
        mailgun_message_ids: { reminder: 'SENT_NO_ID' }, profiles: { email: GUEST_ADDRESS, name: 'Gus Guest' },
      }],
    },
  });
  const backend = new HttpBackend(db);
  const call = async (action: string, token = 'host-token', eventId = EVENT): Promise<number> => {
    const res = await backend.during(() =>
      server.dispatch(new Request('https://fn.p1966.test/send-event-emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, eventId }),
      }))
    );
    await res.body?.cancel();
    return res.status;
  };
  const sentTo = (address: string) => backend.mail.filter((m) => m.to.includes(address));
  return {
    db, call, sentTo, event: () => db.rows('events')[0], rsvp: () => db.rows('event_rsvps')[0],
    toGuest: () => sentTo(GUEST_ADDRESS).length,
    /** Scheduled emails the function asked the mail provider to withdraw. */
    withdrawn: () => [...new Set(backend.seen.filter((r) => r.startsWith('DELETE ')).map((r) => r.split('/').pop()))].sort(),
    wait: () => { db.tables.event_waitlist = [{ event_id: EVENT, profile_id: WAITING, profiles: { email: WAITING_ADDRESS, name: 'Wim Waiting' } }]; },
  };
}

const times = async (n: number, run: () => Promise<number>) => {
  for (let i = 0; i < n; i++) assertEquals(await run(), 200);
};

Deno.test('a cancelled event mails its cancellation', opts, async () => {
  const t = setup('cancelled');
  assertEquals(await t.call('cancel'), 200);
  assertEquals(t.toGuest(), 1);
});

Deno.test('an event that is still on never mails a cancellation, and its scheduled emails are not withdrawn', opts, async () => {
  const on = setup('upcoming');
  on.rsvp().mailgun_message_ids = { reminder: 'r1@example.com' };
  assertEquals(await on.call('cancel'), 200);
  assertEquals([on.toGuest(), on.withdrawn().length], [0, 0]);
  const off = setup('cancelled'); // control: a real cancellation does withdraw it
  off.rsvp().mailgun_message_ids = { reminder: 'r1@example.com' };
  assertEquals(await off.call('cancel'), 200);
  assertEquals([off.toGuest(), off.withdrawn().length], [1, 1]);
});

Deno.test('a reinstated event mails that it is back on; one still cancelled does not', opts, async () => {
  const on = setup('upcoming');
  assertEquals(await on.call('uncancel'), 200);
  assertEquals(on.toGuest(), 1);
  const off = setup('cancelled');
  assertEquals(await off.call('uncancel'), 200);
  assertEquals(off.toGuest(), 0);
});

Deno.test('repeated cancellations stop at the hourly limit', opts, async () => {
  const t = setup('cancelled');
  await times(8, () => t.call('cancel'));
  assertEquals(t.toGuest(), 4);
});

Deno.test('repeated updates stop at their own limit, and an update past it still moves the reminder', opts, async () => {
  const t = setup('upcoming');
  await times(12, () => t.call('update'));
  assertEquals(t.toGuest(), 6);
  t.db.rows('events')[0].datetime = '2099-02-20T12:00:00.000Z';
  assertEquals(await t.call('update'), 200);
  assertEquals(t.toGuest(), 6);
  assertEquals(t.db.rows('event_rsvps')[0].reminder_scheduled_at, '2099-02-19T12:00:00.000Z');
});

Deno.test('one kind reaching its limit leaves the others alone', opts, async () => {
  const t = setup('upcoming');
  await times(8, () => t.call('update'));
  const before = t.toGuest();
  assertEquals(await t.call('uncancel'), 200);
  assertEquals(t.toGuest(), before + 1);
});

Deno.test('a repeated registration call re-sends the confirmation only up to the limit, and still sets the reminder', opts, async () => {
  const t = setup('upcoming');
  await times(8, () => t.call('rsvp', 'guest-token'));
  assertEquals(t.toGuest(), 3);
  t.db.rows('event_rsvps')[0].reminder_scheduled_at = null; // left and registered again
  assertEquals(await t.call('rsvp', 'guest-token'), 200);
  assertEquals(t.db.rows('event_rsvps')[0].reminder_scheduled_at, '2099-01-09T12:00:00.000Z');
});

Deno.test('when the limiter cannot answer, a true notice is still sent', opts, async () => {
  const t = setup('cancelled', () => 'not a number');
  assertEquals(await t.call('cancel'), 200);
  assertEquals(t.toGuest(), 1);
});

Deno.test('someone who is not the host is refused as before', opts, async () => {
  const t = setup('cancelled');
  assertEquals(await t.call('cancel', 'guest-token'), 403);
  assertEquals(t.toGuest(), 0);
});

Deno.test('an event cancelled and reinstated over and over still ends on a true "cancelled"', opts, async () => {
  const t = setup('upcoming');
  for (let round = 0; round < 6; round++) {
    t.event().status = 'cancelled';
    assertEquals(await t.call('cancel'), 200);
    assertMatch(t.sentTo(GUEST_ADDRESS).at(-1)!.subject, /cancelled/i);
    t.event().status = 'upcoming';
    assertEquals(await t.call('uncancel'), 200);
  }
  assertEquals(t.toGuest(), 7);
});

Deno.test('a cancelled event mails no update and no confirmation, and uses up neither', opts, async () => {
  const t = setup('cancelled');
  await times(8, () => t.call('update'));
  await times(8, () => t.call('rsvp', 'guest-token'));
  assertEquals(t.toGuest(), 0);
  t.event().status = 'upcoming';
  assertEquals(await t.call('update'), 200);
  assertEquals(await t.call('rsvp', 'guest-token'), 200);
  assertEquals(t.toGuest(), 2);
});

Deno.test('an edit made while the event is cancelled still moves the reminder, which "back on" does not recompute', opts, async () => {
  const t = setup('cancelled');
  t.rsvp().reminder_scheduled_at = '2020-01-01T00:00:00.000Z';
  assertEquals(await t.call('update'), 200);
  const moved = new Date(new Date(String(t.event().datetime)).getTime() - 24 * 3600_000).toISOString();
  assertEquals([t.toGuest(), t.rsvp().reminder_scheduled_at], [0, moved]);
  t.event().status = 'upcoming';
  assertEquals(await t.call('uncancel'), 200);
  assertEquals([t.toGuest(), t.rsvp().reminder_scheduled_at], [1, moved]);
});

Deno.test('edits made while nobody is registered use nothing up', opts, async () => {
  const t = setup('upcoming');
  const rows = t.db.tables.event_rsvps;
  t.db.tables.event_rsvps = [];
  await times(12, () => t.call('update'));
  t.db.tables.event_rsvps = rows;
  assertEquals(await t.call('update'), 200);
  assertEquals(t.toGuest(), 1);
});

Deno.test('the waiting list gets each notice once, counted with the registered people, and stops with them', opts, async () => {
  for (const [action, status, limit] of [['cancel', 'cancelled', 4], ['uncancel', 'upcoming', 3], ['update', 'upcoming', 6]] as const) {
    const t = setup(status);
    t.wait();
    await times(8, () => t.call(action));
    assertEquals([action, t.toGuest(), t.sentTo(WAITING_ADDRESS).length], [action, limit, limit]);
  }
});

Deno.test("another event, and another person, has its own allowance", opts, async () => {
  const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const t = setup('upcoming');
  t.db.tables.events.push({ ...t.event(), id: other });
  t.db.tables.event_rsvps.push({ ...t.rsvp(), id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', event_id: other });
  t.db.tables.event_rsvps.push({ ...t.rsvp(), id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', profile_id: HOST, profiles: null });
  await times(8, () => t.call('update'));
  await times(8, () => t.call('rsvp', 'guest-token'));
  const before = t.toGuest();
  assertEquals(await t.call('update', 'host-token', other), 200);
  assertEquals(t.toGuest(), before + 1);
  assertEquals(await t.call('rsvp', 'host-token'), 200);
  assertEquals(t.sentTo('host@fixture.claritypledge.com').length, 1);
});

Deno.test('a "back on" past its limit still frees the reminders the cancellation withdrew', opts, async () => {
  const cleared: unknown[] = [];
  const t = setup('upcoming', countingLimiter(), (args) => { cleared.push(args.p_key); return true; });
  await times(3, () => t.call('uncancel'));
  t.rsvp().mailgun_message_ids = { reminder: 'r2@example.com' };
  cleared.length = 0;
  assertEquals(await t.call('uncancel'), 200);
  assertEquals([t.toGuest(), cleared], [3, ['reminder']]);
});

Deno.test('a place given by the waiting list is confirmed even when the person has used up their own', opts, async () => {
  const owed = [{ id: 1, event_id: EVENT, profile_id: GUEST, attempts: 1 }];
  const finished: unknown[] = [];
  const t = setup('upcoming', countingLimiter(), () => true, {
    claim_promotion_emails: () => owed.splice(0, 1),
    finish_promotion_email: (args) => { finished.push(args.p_outcome); return true; },
  });
  await times(5, () => t.call('rsvp', 'guest-token'));
  assertEquals(t.toGuest(), 3);
  assertEquals(await t.call('promotions'), 200);
  assertEquals([t.toGuest(), finished], [4, ['sent']]);
  assertMatch(t.sentTo(GUEST_ADDRESS).at(-1)!.subject, /^A place opened/);
  // Cancelled before the next run of the queue: settled, with no email about a place in an event that is off.
  t.event().status = 'cancelled';
  owed.push({ id: 2, event_id: EVENT, profile_id: GUEST, attempts: 1 });
  assertEquals(await t.call('promotions'), 200);
  assertEquals([t.toGuest(), finished], [4, ['sent', 'sent']]);
});

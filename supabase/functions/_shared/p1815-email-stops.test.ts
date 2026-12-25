// Deno test, no network: run with
//   deno test --config supabase/functions/deno.json -A supabase/functions/_shared/p1815-*.test.ts
//
// P1815. The shared sender needs a registered kind; a notification email is never sent to a person who
// stopped it; a stop withdraws queued mail and leaves STOPPED (never an empty key); turning the kind
// back on clears STOPPED for events not yet started; the dispatcher skips a stopped person before it
// claims, and cancels what it queued if the stop arrived after the provider accepted it.
import { assert, assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { FakeSupabase, type Row } from './fake-supabase.test-util.ts';
import { dispatchReminder, type RsvpRow } from './event-dispatch.ts';
import { dispatchStartingSoon, type StartingSoonRsvp } from './starting-soon.ts';
import { applyStops, clearStops } from './email-stop-apply.ts';
import { EMAIL_KINDS, kindsForPreference, NOTIFICATION_PREFERENCES } from './email-kinds.ts';
import { EMAIL_STOP_UNKNOWN, EMAIL_STOPPED, sendEmail, type SupabaseClient } from './email-helpers.ts';
import { hashTicket } from './event-links.ts';

Deno.env.set('MAILGUN_API_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_DOMAIN', 'mg.p1815.example.com');
Deno.env.set('APP_URL', 'https://app.p1815.example.com');
Deno.env.delete('MAILGUN_DOMAIN_NOTIFY');

const opts = { sanitizeOps: false, sanitizeResources: false };
const PERSON = '11111111-1111-4111-8111-111111111111';
const HOUR = 60 * 60 * 1000;

interface ProviderCall { method: string; url: string; form: FormData | null }

/** Stands in for the mail provider. Records every call; nothing leaves the process. */
async function withProvider<T>(run: (calls: ProviderCall[]) => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const calls: ProviderCall[] = [];
  let n = 0;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ method: init?.method ?? 'GET', url, form: (init?.body as FormData | undefined) ?? null });
    return Promise.resolve(new Response(JSON.stringify({ id: `<sent${++n}@mg.p1815.example.com>` }), { status: 200 }));
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = real;
  }
}

/** The database function set_rsvp_message_ids, in memory: per-key compare-and-set. */
function casRpc(db: () => FakeSupabase) {
  return (a: Record<string, unknown>) => {
    const row = db().rows('event_rsvps').find((r) => r.id === a.p_rsvp_id);
    if (!row) return false;
    const ids = (row.mailgun_message_ids ?? {}) as Record<string, string>;
    const key = String(a.p_key);
    if ((ids[key] ?? null) !== (a.p_expected ?? null)) return false;
    const attemptedCol = `${key}_attempted_at`;
    if (a.p_match_attempted && (row[attemptedCol] ?? null) !== (a.p_attempted_was ?? null)) return false;
    const patch = a.p_patch as Record<string, string | null>;
    const merged = Object.entries({ ...ids, ...patch }).filter(([, v]) => v !== null);
    row.mailgun_message_ids = Object.fromEntries(merged);
    if (a.p_set_attempted) row[attemptedCol] = a.p_attempted_at ?? null;
    return true;
  };
}

function setup(rsvps: Row[], events: Row[], extra: Record<string, Row[]> = {}) {
  const db: FakeSupabase = new FakeSupabase({
    tables: { event_rsvps: rsvps, events, ...extra },
    rpc: { set_rsvp_message_ids: casRpc(() => db) },
  });
  return db;
}

const future = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const eventRow = (id: string, hours: number, over: Row = {}): Row => ({
  id, title: 'Doi Suthep hike', datetime: future(hours), duration_minutes: 120, timezone: 'Asia/Bangkok',
  location: 'Chiang Mai', description: null, slug: `slug-${id}`, host_id: null, status: 'active', preparation_enabled: false, ...over,
});
const db_ = (db: FakeSupabase) => db as unknown as SupabaseClient;
const idsOf = (db: FakeSupabase, rsvp: string) => (db.rows('event_rsvps').find((r) => r.id === rsvp)?.mailgun_message_ids ?? {}) as Record<string, string>;
const posts = (calls: ProviderCall[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/messages'));

const mail = { to: 'a@fixture.claritypledge.com', subject: 'Hi', html: '<html><body><p>x</p></body></html>', text: 'x' };

Deno.test({ name: 'registry: an unregistered kind throws before any network call', ...opts, fn: async () => {
  await withProvider(async (calls) => {
    // deno-lint-ignore no-explicit-any
    await assertRejects(() => sendEmail({ ...mail, kind: 'not_registered' } as any), Error, 'Unregistered email kind: not_registered');
    // deno-lint-ignore no-explicit-any
    await assertRejects(() => sendEmail({ ...mail, kind: 'newsletter' } as any), Error, 'not sent by our code');
    assertEquals(calls.length, 0);
  });
} });

Deno.test({ name: 'registry: only notification kinds carry a preference; service kinds are in no preference', ...opts, fn: () => {
  for (const p of NOTIFICATION_PREFERENCES) {
    for (const k of kindsForPreference(p)) assertEquals(EMAIL_KINDS[k].tier, 'notification');
  }
  const stoppable = new Set(NOTIFICATION_PREFERENCES.flatMap((p) => kindsForPreference(p)));
  for (const [k, spec] of Object.entries(EMAIL_KINDS)) if (spec.tier === 'service') assert(!stoppable.has(k as never), k);
  assertEquals(kindsForPreference('event_reminders').sort(), ['event_reminder', 'event_starting_soon']);
} });

Deno.test({ name: 'sendEmail: a notification for a stopped person returns EMAIL_STOPPED and calls no provider', ...opts, fn: async () => {
  const db = setup([], [], { email_kind_stops: [{ profile_id: PERSON, preference: 'event_reminders' }] });
  await withProvider(async (calls) => {
    const r = await sendEmail({ ...mail, kind: 'event_reminder', stopCheck: { supabase: db_(db), profileId: PERSON } });
    assertEquals(r, EMAIL_STOPPED);
    assertEquals(calls.length, 0);
    assertEquals(db.rows('email_stop_tickets').length, 0, 'no ticket minted for a send that does not happen');
  });
} });

Deno.test({ name: 'sendEmail: an unreadable stop sends nothing (EMAIL_STOP_UNKNOWN)', ...opts, fn: async () => {
  const db = setup([], []);
  db.failures['select:email_kind_stops'] = 'db hiccup';
  await withProvider(async (calls) => {
    assertEquals(await sendEmail({ ...mail, kind: 'event_reminder', stopCheck: { supabase: db_(db), profileId: PERSON } }), EMAIL_STOP_UNKNOWN);
    assertEquals(calls.length, 0);
  });
} });

Deno.test({ name: 'sendEmail: a notification carries the stop link, List-Unsubscribe and its tag; a service email carries none', ...opts, fn: async () => {
  const db = setup([], []);
  await withProvider(async (calls) => {
    const id = await sendEmail({ ...mail, kind: 'event_reminder', stopCheck: { supabase: db_(db), profileId: PERSON } });
    assert(typeof id === 'string' && id.startsWith('<sent'));
    const form = posts(calls)[0].form!;
    assertEquals(form.get('o:tag'), 'event_reminder');
    const html = String(form.get('html'));
    const m = /<a href="(https:\/\/app\.p1815\.example\.com\/emails\/stop\?ticket=([A-Za-z0-9_-]+))">Unsubscribe or choose emails<\/a>/.exec(html);
    assert(m, html);
    assert(html.indexOf('Unsubscribe or choose emails') < html.indexOf('</body>'), 'footer goes before </body>');
    assertEquals(form.get('h:List-Unsubscribe'), `<${m[1]}>`);
    assert(String(form.get('text')).includes(`Unsubscribe or choose emails: ${m[1]}`));
    assert(String(form.get('from')).startsWith('Clarity Pledge Events <events@mg.p1815.example.com>'));
    const ticket = db.rows('email_stop_tickets')[0];
    assertEquals(ticket.token_hash, await hashTicket(m[2]), 'only the hash is stored');
    assertEquals(ticket.profile_id, PERSON);

    await sendEmail({ ...mail, kind: 'event_update', accountFooter: true });
    const svc = posts(calls)[1].form!;
    assert(String(svc.get('html')).includes('/settings#emails">Choose which emails you get</a>'));
    assertEquals(svc.get('h:List-Unsubscribe'), null);
    assertEquals(db.rows('email_stop_tickets').length, 1, 'service mail mints no stop ticket');

    await sendEmail({ ...mail, kind: 'demo_login' });
    assert(!String(posts(calls)[2].form!.get('html')).includes('settings#emails'), 'no footer unless asked');
  });
  // A notification kind without stopCheck is refused at run time as well as by the types.
  // deno-lint-ignore no-explicit-any
  await assertRejects(() => sendEmail({ ...mail, kind: 'event_reminder' } as any), Error, 'needs stopCheck');
} });

Deno.test({ name: 'applyStops: stops both preferences, never a service kind, refuses anything else', ...opts, fn: async () => {
  const db = setup([], []);
  const r = await applyStops(db_(db), PERSON, ['messages', 'event_reminders']);
  assertEquals(r.stopped.sort(), ['event_reminders', 'messages']);
  assertEquals(db.rows('email_kind_stops').map((s) => s.preference).sort(), ['event_reminders', 'messages']);
  for (const bad of ['sign_in_link', 'event_confirmation', 'service', '']) {
    await assertRejects(() => applyStops(db_(db), PERSON, [bad]), Error, 'Not a stoppable preference');
  }
  await assertRejects(() => clearStops(db_(db), PERSON, 'event_update'), Error, 'Not a stoppable preference');
  assertEquals(db.rows('email_kind_stops').length, 2, 'a refused request changed nothing');
} });

Deno.test({ name: 'a stop cancels a queued reminder, leaves STOPPED, and turning back on clears it for a future event only', ...opts, fn: async () => {
  const db = setup(
    [
      { id: 'r-future', event_id: 'e-future', profile_id: PERSON, reminder_scheduled_at: future(30), mailgun_message_ids: { reminder: '<queued1@mg.p1815.example.com>', starting_soon: 'SENT_NO_ID' } },
      { id: 'r-absent', event_id: 'e-future', profile_id: PERSON, reminder_scheduled_at: future(30), mailgun_message_ids: {} },
      { id: 'r-unscheduled', event_id: 'e-future', profile_id: PERSON, reminder_scheduled_at: null, mailgun_message_ids: {} },
      { id: 'r-past', event_id: 'e-past', profile_id: PERSON, reminder_scheduled_at: future(-30), mailgun_message_ids: { reminder: '<old@mg.p1815.example.com>' } },
      { id: 'r-other', event_id: 'e-future', profile_id: 'someone-else', reminder_scheduled_at: future(30), mailgun_message_ids: { reminder: '<theirs@mg.p1815.example.com>' } },
    ],
    [eventRow('e-future', 40), eventRow('e-past', -2)],
  );
  await withProvider(async (calls) => {
    const r = await applyStops(db_(db), PERSON, ['event_reminders']);
    assertEquals(r.cancelled, 1);
    const deletes = calls.filter((c) => c.method === 'DELETE');
    assertEquals(deletes.length, 1);
    assert(deletes[0].url.endsWith('/mg.p1815.example.com/messages/queued1%40mg.p1815.example.com'), deletes[0].url);
  });
  assertEquals(idsOf(db, 'r-future').reminder, 'STOPPED');
  assertEquals(idsOf(db, 'r-future').starting_soon, 'SENT_NO_ID', 'a sent email is left as it is');
  assertEquals(idsOf(db, 'r-absent').reminder, 'STOPPED', 'a reminder the cron would send later is marked, not left empty');
  assertEquals(idsOf(db, 'r-unscheduled').reminder, undefined, 'nothing scheduled, nothing to mark');
  assertEquals(idsOf(db, 'r-past').reminder, '<old@mg.p1815.example.com>', 'a started event is untouched');
  assertEquals(idsOf(db, 'r-other').reminder, '<theirs@mg.p1815.example.com>', 'another person is untouched');

  await clearStops(db_(db), PERSON, 'event_reminders');
  assertEquals(db.rows('email_kind_stops').length, 0);
  assertEquals(idsOf(db, 'r-future').reminder, undefined, 'back on: the cron dispatches it again');
  assertEquals(idsOf(db, 'r-absent').reminder, undefined);
  assertEquals(idsOf(db, 'r-past').reminder, '<old@mg.p1815.example.com>');
} });

Deno.test({ name: 'P1922: turning reminders back on after the reminder time leaves STOPPED (the cron sends late reminders, so clearing it could send a delivered one again)', ...opts, fn: async () => {
  const db = setup(
    [
      // Delivered at its reminder time 30 min ago (inside the late-send grace); the stop's cancel found it gone and left STOPPED.
      { id: 'r-passed', event_id: 'e-tomorrow', profile_id: PERSON, reminder_scheduled_at: future(-0.5), mailgun_message_ids: { reminder: 'STOPPED' } },
      { id: 'r-ahead', event_id: 'e-later', profile_id: PERSON, reminder_scheduled_at: future(10), mailgun_message_ids: { reminder: 'STOPPED' } },
    ],
    [eventRow('e-tomorrow', 22), eventRow('e-later', 34)],
    { email_kind_stops: [{ profile_id: PERSON, preference: 'event_reminders' }] },
  );
  await clearStops(db_(db), PERSON, 'event_reminders');
  assertEquals(idsOf(db, 'r-passed').reminder, 'STOPPED', 'reminder time passed: left as it is');
  assertEquals(idsOf(db, 'r-ahead').reminder, undefined, 'reminder still ahead: back on, the cron sends it');
} });

Deno.test({ name: 'a stop whose provider cancel fails keeps the real id and fails the stop, so it can be retried', ...opts, fn: async () => {
  const db = setup(
    [{ id: 'r-future', event_id: 'e-future', profile_id: PERSON, reminder_scheduled_at: future(30), mailgun_message_ids: { reminder: '<queued1@mg.p1815.example.com>' } }],
    [eventRow('e-future', 40)],
  );
  await assertRejects(() => applyStops(db_(db), PERSON, ['event_reminders'], [], async () => 'failed'), Error, 'could not withdraw');
  assertEquals(idsOf(db, 'r-future').reminder, '<queued1@mg.p1815.example.com>', 'the id survives, so a retry can still cancel it');
  assertEquals(db.rows('email_kind_stops').length, 1, 'the stop itself holds');
  // A provider that says the message is gone (4xx) is final: the stop completes.
  const r = await applyStops(db_(db), PERSON, ['event_reminders'], [], async () => 'gone');
  assertEquals(idsOf(db, 'r-future').reminder, 'STOPPED');
  assertEquals(r.cancelled, 1);
} });

function reminderRow(db: FakeSupabase): RsvpRow {
  const event = db.rows('events').find((e) => e.id === 'e1')!;
  return {
    id: 'r1', event_id: 'e1', profile_id: PERSON,
    reminder_scheduled_at: new Date(new Date(event.datetime as string).getTime() - 24 * HOUR).toISOString(),
    reminder_attempted_at: null, mailgun_message_ids: null,
    profiles: { email: 'a@fixture.claritypledge.com', name: 'Ann' },
    events: event as unknown as RsvpRow['events'],
  };
}
const dispatchFixture = () => setup(
  [{ id: 'r1', event_id: 'e1', profile_id: PERSON, mailgun_message_ids: {} }],
  [eventRow('e1', 40)],
);

Deno.test({ name: 'dispatcher: a stopped person is skipped before any claim, key left STOPPED', ...opts, fn: async () => {
  const db = dispatchFixture();
  db.rows('email_kind_stops').push({ profile_id: PERSON, preference: 'event_reminders' });
  await withProvider(async (calls) => {
    assertEquals(await dispatchReminder(db_(db), reminderRow(db), new Date()), 'skipped:stopped');
    assertEquals(calls.length, 0);
  });
  assertEquals(idsOf(db, 'r1').reminder, 'STOPPED');
  const claimed = db.rpcCalls.some((c) => JSON.stringify(c.args.p_patch).includes('PENDING'));
  assert(!claimed, 'nothing was claimed');
  assertEquals(db.rows('email_send_log').length, 0, 'nothing logged as failed');
} });

Deno.test({ name: 'dispatcher: an unreadable stop claims nothing and writes nothing', ...opts, fn: async () => {
  const db = dispatchFixture();
  db.failures['select:email_kind_stops'] = 'db hiccup';
  await withProvider(async (calls) => {
    assertEquals(await dispatchReminder(db_(db), reminderRow(db), new Date()), 'error:db');
    assertEquals(calls.length, 0);
  });
  assertEquals(idsOf(db, 'r1').reminder, undefined);
  assertEquals(db.rpcCalls.length, 0);
} });

Deno.test({ name: 'dispatcher: a person who is not stopped still gets the reminder (control)', ...opts, fn: async () => {
  const db = dispatchFixture();
  await withProvider(async (calls) => {
    assertEquals(await dispatchReminder(db_(db), reminderRow(db), new Date()), 'sent');
    assertEquals(posts(calls).length, 1);
    assertEquals(posts(calls)[0].form!.get('o:tag'), 'event_reminder');
  });
  assert(idsOf(db, 'r1').reminder.startsWith('<sent'));
} });

Deno.test({ name: 'dispatcher: a stop that arrives after the provider accepted the email cancels it', ...opts, fn: async () => {
  const db = dispatchFixture();
  // Reads of the stop: 1 pre-claim, 2 inside sendEmail, 3 the re-check after the id is stored.
  db.beforeQuery['select:email_kind_stops'] = (nth) => {
    if (nth === 3) db.rows('email_kind_stops').push({ profile_id: PERSON, preference: 'event_reminders' });
  };
  await withProvider(async (calls) => {
    assertEquals(await dispatchReminder(db_(db), reminderRow(db), new Date()), 'skipped:stopped');
    assertEquals(posts(calls).length, 1, 'it was handed over before the stop');
    assertEquals(calls.filter((c) => c.method === 'DELETE').length, 1, 'and then withdrawn');
  });
  assertEquals(idsOf(db, 'r1').reminder, 'STOPPED');
} });

Deno.test({ name: 'dispatcher: starting soon skips a stopped person before claiming', ...opts, fn: async () => {
  const db = setup(
    [{ id: 'r1', event_id: 'e1', profile_id: PERSON, mailgun_message_ids: {} }],
    [eventRow('e1', 0.5, { preparation_enabled: true })],
  );
  db.rows('email_kind_stops').push({ profile_id: PERSON, preference: 'event_reminders' });
  const rsvp: StartingSoonRsvp = {
    id: 'r1', event_id: 'e1', profile_id: PERSON, starting_soon_attempted_at: null, mailgun_message_ids: null,
    profiles: { email: 'a@fixture.claritypledge.com', name: 'Ann' }, events: db.rows('events')[0] as unknown as StartingSoonRsvp['events'],
  };
  await withProvider(async (calls) => {
    assertEquals(await dispatchStartingSoon(db_(db), rsvp, new Date()), 'skipped:stopped');
    assertEquals(calls.length, 0);
  });
  assertEquals(idsOf(db, 'r1').starting_soon, 'STOPPED');
} });

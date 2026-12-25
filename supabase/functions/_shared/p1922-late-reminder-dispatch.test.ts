// Deno test, LIVE against the TEST project's database (Mailgun is stubbed — nothing is sent):
//   set -a; . ./.env.test.local; set +a
//   SUPABASE_URL=$VITE_SUPABASE_URL MAILGUN_API_KEY=stub \
//     deno test --config supabase/functions/deno.json --allow-env --allow-net supabase/functions/_shared/p1922-late-reminder-dispatch.test.ts
// Skips when SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are absent.
//
// P1922: the cron now takes a reminder time up to 2 h in the past and sends it at once. These tests
// run the cron's per-row dispatch against the real claim RPC and count what reached "Mailgun".
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from './email-helpers.ts';
import { dispatchRsvp, reminderCandidates, type RsvpRow } from './event-dispatch.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const LIVE = !!URL_ && !!SERVICE && Deno.env.get('MAILGUN_API_KEY') === 'stub';

// The founder's profile: exists on TEST, so the fixtures can host and register as it (as P1425's test does).
const HOST_ID = 'a99042ef-e740-446a-8734-389c8589cc17';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/** A fixed-offset zone where it is now `hour` o'clock, so the "still the day before" guard is deterministic. */
function zoneAtLocalHour(hour: number): string {
  let off = (hour - new Date().getUTCHours() + 48) % 24; // hours east of UTC
  if (off > 14) off -= 24;
  return off === 0 ? 'Etc/GMT' : off > 0 ? `Etc/GMT-${off}` : `Etc/GMT+${-off}`; // Etc/ signs are inverted
}

type Sent = { to: string; deliverAt: string | null };

function stubMailgun(failFirst = 0): { sent: Sent[]; restore: () => void } {
  const real = globalThis.fetch;
  const state = { sent: [] as Sent[], restore: () => { globalThis.fetch = real; } };
  let n = 0;
  let failures = failFirst;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('mailgun.net')) return real(input, init);
    if (failures > 0) { failures--; return new Response('provider down', { status: 500 }); }
    const body = init?.body as FormData;
    state.sent.push({ to: String(body.get('to')), deliverAt: (body?.get('o:deliverytime') as string | null) ?? null });
    return new Response(JSON.stringify({ id: `<p1922-${++n}@stub>` }), { status: 200 });
  }) as typeof fetch;
  return state;
}

/** An event whose reminder time (start − 24 h) is `reminderMinutesFromNow` away (negative = past). */
async function withEvent(
  reminderMinutesFromNow: number,
  opts: { status?: string; ids?: Record<string, string>; attemptedAgoMin?: number; timezone?: string },
  fn: (sb: SupabaseClient, rsvpId: string) => Promise<void>,
) {
  const sb = createClient<any>(URL_, SERVICE, { auth: { persistSession: false } });
  const reminderAt = new Date(Date.now() + reminderMinutesFromNow * MIN);
  const start = new Date(reminderAt.getTime() + 24 * HOUR);
  const { data: ev, error: evErr } = await sb.from('events').insert({
    slug: `p1922-test-${crypto.randomUUID()}`,
    title: 'P1922 late reminder test (safe to delete)',
    description: 'P1922 test fixture',
    datetime: start.toISOString(),
    duration_minutes: 120,
    timezone: opts.timezone ?? zoneAtLocalHour(12),
    location: 'Test venue, Chiang Mai',
    host_id: HOST_ID,
    preparation_enabled: false,
    ...(opts.status ? { status: opts.status } : {}),
  }).select('id').single();
  if (evErr) throw evErr;
  try {
    const { data: rsvp, error: rErr } = await sb.from('event_rsvps').insert({
      event_id: ev.id,
      profile_id: HOST_ID,
      reminder_scheduled_at: reminderAt.toISOString(),
      ...(opts.ids ? { mailgun_message_ids: opts.ids } : {}),
      ...(opts.attemptedAgoMin != null ? { reminder_attempted_at: new Date(Date.now() - opts.attemptedAgoMin * MIN).toISOString() } : {}),
    }).select('id').single();
    if (rErr) throw rErr;
    await fn(sb, rsvp.id);
  } finally {
    await sb.from('email_send_log').delete().eq('event_id', ev.id);
    await sb.from('events').delete().eq('id', ev.id); // cascades the rsvp
  }
}

/** One cron tick for this row: the cron's own query (reminderCandidates), then its per-row dispatch. */
async function tick(sb: SupabaseClient, rsvpId: string) {
  const now = new Date();
  const { data, error } = await reminderCandidates(sb, now).eq('id', rsvpId);
  if (error) throw error;
  if (!data || data.length === 0) return []; // the query did not select it
  return dispatchRsvp(sb, data[0] as unknown as RsvpRow, now);
}

async function reminderAt(sb: SupabaseClient, rsvpId: string): Promise<number> {
  const { data } = await sb.from('event_rsvps').select('reminder_scheduled_at').eq('id', rsvpId).single();
  return new Date(data!.reminder_scheduled_at).getTime();
}

async function storedReminder(sb: SupabaseClient, rsvpId: string): Promise<string | undefined> {
  const { data } = await sb.from('event_rsvps').select('mailgun_message_ids').eq('id', rsvpId).single();
  return ((data?.mailgun_message_ids ?? {}) as Record<string, string>).reminder;
}

const live = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, ignore: !LIVE, sanitizeOps: false, sanitizeResources: false, fn });

live('live P1922: reminder time 3 min past, unsent → the next tick sends it once, now (no delivery time)', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-3, {}, async (sb, rsvpId) => {
      assertEquals(await tick(sb, rsvpId), ['sent']);
      assertEquals(mg.sent.length, 1);
      assertEquals(mg.sent[0].deliverAt, null, 'a late reminder must not carry a past delivery time');
      assertEquals(await storedReminder(sb, rsvpId), '<p1922-1@stub>');
      await tick(sb, rsvpId);
      await tick(sb, rsvpId);
      assertEquals(mg.sent.length, 1, `extra sends: ${JSON.stringify(mg.sent.slice(1))}`);
    });
  } finally { mg.restore(); }
});

live('live P1922: two ticks at the same moment on a late row → exactly one reminder', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-3, {}, async (sb, rsvpId) => {
      const outcomes = await Promise.all([tick(sb, rsvpId), tick(sb, rsvpId)]);
      assertEquals(mg.sent.length, 1, `outcomes: ${JSON.stringify(outcomes)}, sends: ${JSON.stringify(mg.sent)}`);
      assert(await storedReminder(sb, rsvpId));
    });
  } finally { mg.restore(); }
});

live('live P1922: reminder time 10 min ahead → still handed to Mailgun for delivery at that time', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(10, {}, async (sb, rsvpId) => {
      assertEquals(await tick(sb, rsvpId), ['sent']);
      assertEquals(mg.sent.length, 1);
      const at = await reminderAt(sb, rsvpId);
      assert(mg.sent[0].deliverAt !== null && Math.abs(new Date(mg.sent[0].deliverAt).getTime() - at) < 1000,
        `delivery at the reminder time ${new Date(at).toISOString()}, got ${mg.sent[0].deliverAt}`);
    });
  } finally { mg.restore(); }
});

live('live P1922: reminder time 3 h past → not sent (past the grace)', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-3 * 60, {}, async (sb, rsvpId) => {
      assertEquals(await tick(sb, rsvpId), []);
      assertEquals(mg.sent.length, 0);
    });
  } finally { mg.restore(); }
});

live('live P1922: cancelled event, reminder 3 min past → not selected by the cron query, nothing sent', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-3, { status: 'cancelled' }, async (sb, rsvpId) => {
      await tick(sb, rsvpId);
      assertEquals(mg.sent.length, 0);
    });
  } finally { mg.restore(); }
});

live('live P1922: a claim stuck PENDING 25 min, reminder time 5 min past → taken over and sent once', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-5, { ids: { reminder: 'PENDING' }, attemptedAgoMin: 25 }, async (sb, rsvpId) => {
      await tick(sb, rsvpId);
      assertEquals(mg.sent.length, 1, `sends: ${JSON.stringify(mg.sent)}`);
      assertEquals(await storedReminder(sb, rsvpId), '<p1922-1@stub>');
    });
  } finally { mg.restore(); }
});

live('live P1922: reminder time 100 min past and it is already the event day there → not sent, schedule cleared (no permanent alarm)', async () => {
  const mg = stubMailgun();
  try {
    // 00:xx local now; the event starts about 22 h 20 min later, the same local day.
    await withEvent(-100, { timezone: zoneAtLocalHour(0) }, async (sb, rsvpId) => {
      assertEquals(await tick(sb, rsvpId), ['skipped:too-late']);
      assertEquals(mg.sent.length, 0);
      const { data } = await sb.from('event_rsvps').select('reminder_scheduled_at').eq('id', rsvpId).single();
      assertEquals(data?.reminder_scheduled_at, null);
    });
  } finally { mg.restore(); }
});

/** A reminder Mailgun accepted earlier for this person and event (optionally under a given claim). */
async function logSent(sb: SupabaseClient, rsvpId: string, id: string, claimToken?: string, createdAt?: string) {
  const { data: r } = await sb.from('event_rsvps').select('event_id, profile_id').eq('id', rsvpId).single();
  const { error } = await sb.from('email_send_log').insert({
    event_id: r!.event_id, profile_id: r!.profile_id, email_type: 'reminder', status: 'sent', mailgun_message_id: id,
    ...(claimToken ? { claim_token: claimToken } : {}),
    ...(createdAt ? { created_at: createdAt } : {}),
  });
  if (error) throw error;
}

live('live P1922: a reminder time 10 min ahead whose earlier queued reminder was withdrawn (logged) → still queued on time; the late guard does not apply', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(10, {}, async (sb, rsvpId) => {
      await logSent(sb, rsvpId, '<withdrawn-earlier@stub>');
      assertEquals(await tick(sb, rsvpId), ['sent']);
      assertEquals(mg.sent.length, 1);
      const at = await reminderAt(sb, rsvpId);
      assert(mg.sent[0].deliverAt !== null && Math.abs(new Date(mg.sent[0].deliverAt).getTime() - at) < 1000,
        `queued for the reminder time ${new Date(at).toISOString()}, got ${mg.sent[0].deliverAt}`);
    });
  } finally { mg.restore(); }
});

live('live P1922: reminder already delivered, then a writer cleared its id (edit, uncancel, reminders back on) with the time 3 min past → not sent again, the logged id restored', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-3, {}, async (sb, rsvpId) => {
      await logSent(sb, rsvpId, '<delivered-earlier@stub>');
      assertEquals(await tick(sb, rsvpId), ['skipped:already-sent']);
      assertEquals(mg.sent.length, 0, `re-sent: ${JSON.stringify(mg.sent)}`);
      assertEquals(await storedReminder(sb, rsvpId), '<delivered-earlier@stub>');
      assertEquals(await tick(sb, rsvpId), [], 'restored id: the cron no longer selects the row');
    });
  } finally { mg.restore(); }
});

live('live P1922: a reminder logged 73 h before this reminder time (a schedule moved since) does not block the late send', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-3, {}, async (sb, rsvpId) => {
      await logSent(sb, rsvpId, '<old-schedule@stub>', undefined, new Date((await reminderAt(sb, rsvpId)) - 73 * HOUR).toISOString());
      assertEquals(await tick(sb, rsvpId), ['sent']);
      assertEquals(mg.sent.length, 1);
    });
  } finally { mg.restore(); }
});

live('live P1922: a reminder logged 72 h 10 min before this reminder time (inside the clock-skew slack) still blocks the late send', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-3, {}, async (sb, rsvpId) => {
      await logSent(sb, rsvpId, '<edge-of-window@stub>', undefined, new Date((await reminderAt(sb, rsvpId)) - 72 * HOUR - 10 * MIN).toISOString());
      assertEquals(await tick(sb, rsvpId), ['skipped:already-sent']);
      assertEquals(mg.sent.length, 0);
      assertEquals(await storedReminder(sb, rsvpId), '<edge-of-window@stub>');
    });
  } finally { mg.restore(); }
});

live('live P1922: reminder time 4 s ahead with a reminder already logged → treated as late: not sent again, id restored', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(0, {}, async (sb, rsvpId) => {
      await logSent(sb, rsvpId, '<delivered-earlier@stub>');
      const ahead = Date.now() + 60_000;
      const { error } = await sb.from('event_rsvps').update({ reminder_scheduled_at: new Date(ahead).toISOString() }).eq('id', rsvpId);
      if (error) throw error;
      // The guard reads Date.now(): pin it to exactly 4 s before the reminder time for the tick, so the
      // margin is tested whatever the database latency (a real clock let a slow run see a passed time).
      const realNow = Date.now;
      Date.now = () => ahead - 4000;
      let outcome: string[];
      try { outcome = await tick(sb, rsvpId); } finally { Date.now = realNow; }
      assertEquals(outcome, ['skipped:already-sent']);
      assertEquals(mg.sent.length, 0);
      assertEquals(await storedReminder(sb, rsvpId), '<delivered-earlier@stub>');
    });
  } finally { mg.restore(); }
});

live('live P1922: reminder time 6 s ahead with a reminder already logged → outside the late margin: queued on time, log not consulted', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(0, {}, async (sb, rsvpId) => {
      await logSent(sb, rsvpId, '<withdrawn-earlier@stub>');
      const ahead = Date.now() + 60_000;
      const { error } = await sb.from('event_rsvps').update({ reminder_scheduled_at: new Date(ahead).toISOString() }).eq('id', rsvpId);
      if (error) throw error;
      const realNow = Date.now;
      Date.now = () => ahead - 6000; // the guard sees 6 s ahead: just past LATE_CHECK_MARGIN_MS
      let outcome: string[];
      try { outcome = await tick(sb, rsvpId); } finally { Date.now = realNow; }
      assertEquals(outcome, ['sent']);
      assertEquals(mg.sent.length, 1);
      assert(mg.sent[0].deliverAt !== null && Math.abs(new Date(mg.sent[0].deliverAt).getTime() - ahead) < 1000,
        `queued for the reminder time, got ${mg.sent[0].deliverAt}`);
    });
  } finally { mg.restore(); }
});

live('live P1922: a claim stuck PENDING on the event day whose send WAS logged → repaired from the log, not left PENDING', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-100, { ids: { reminder: 'PENDING' }, attemptedAgoMin: 25, timezone: zoneAtLocalHour(0) }, async (sb, rsvpId) => {
      const { data: r } = await sb.from('event_rsvps').select('reminder_attempted_at').eq('id', rsvpId).single();
      await logSent(sb, rsvpId, '<stuck-but-sent@stub>', r!.reminder_attempted_at);
      assertEquals(await tick(sb, rsvpId), ['skipped:already-sent']);
      assertEquals(mg.sent.length, 0);
      assertEquals(await storedReminder(sb, rsvpId), '<stuck-but-sent@stub>');
    });
  } finally { mg.restore(); }
});

live('live P1922: a claim stuck PENDING on the event day, send never logged → taken over, not sent, schedule cleared and claim released', async () => {
  const mg = stubMailgun();
  try {
    await withEvent(-100, { ids: { reminder: 'PENDING' }, attemptedAgoMin: 25, timezone: zoneAtLocalHour(0) }, async (sb, rsvpId) => {
      assertEquals(await tick(sb, rsvpId), ['skipped:too-late']);
      assertEquals(mg.sent.length, 0);
      const { data } = await sb.from('event_rsvps').select('reminder_scheduled_at, mailgun_message_ids').eq('id', rsvpId).single();
      assertEquals(data?.reminder_scheduled_at, null);
      assertEquals((data?.mailgun_message_ids as Record<string, string> | null)?.reminder ?? null, null);
    });
  } finally { mg.restore(); }
});

live('live P1922: the send at the reminder time fails → the next tick, after the reminder time, sends it once', async () => {
  const mg = stubMailgun(1); // the first post fails (sendEmail does not retry)
  try {
    await withEvent(-1, {}, async (sb, rsvpId) => {
      assertEquals(await tick(sb, rsvpId), ['failed:mailgun']);
      assertEquals(mg.sent.length, 0);
      assertEquals(await storedReminder(sb, rsvpId), undefined, 'claim released for the next tick');
      assertEquals(await tick(sb, rsvpId), ['sent']);
      assertEquals(mg.sent.length, 1);
    });
  } finally { mg.restore(); }
});

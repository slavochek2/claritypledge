/**
 * Cron dispatcher for reminder and starting-soon emails.
 *
 * Scheduled every 6h via supabase.toml. Queries event_rsvps for rows whose
 * *_scheduled_at is within the next 72h (Mailgun EU limit) and dispatches them
 * with atomic claims to prevent double-send from concurrent invocations.
 *
 * Auth: CRON_SECRET bearer token — no user JWT.
 */
import { createClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { type SupabaseClient } from '../_shared/email-helpers.ts';
import { secretMatches } from '../_shared/secret-matches.ts';
import {
  DISPATCH_WINDOW_MS,
  dispatchRsvp,
  isErrorOutcome,
  STUCK_PENDING_THRESHOLD_MS,
  type RsvpRow,
} from '../_shared/event-dispatch.ts';
import {
  dispatchStartingSoon,
  STARTING_SOON_SELECT,
  STARTING_SOON_STUCK_MS,
  STARTING_SOON_WINDOW_MS,
  type StartingSoonRsvp,
} from '../_shared/starting-soon.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';

async function runDispatch(supabase: SupabaseClient): Promise<{ dispatched: number; errors: number }> {
  const now = new Date();
  const windowEnd = new Date(now.getTime() + DISPATCH_WINDOW_MS);
  const stuckThreshold = new Date(now.getTime() - STUCK_PENDING_THRESHOLD_MS);

  // Query rows eligible for reminder dispatch
  // Includes stuck PENDING rows (attempted_at older than threshold)
  const { data: rows, error } = await supabase
    .from('event_rsvps')
    .select(`
      id, event_id, profile_id,
      reminder_scheduled_at, reminder_attempted_at,
      mailgun_message_ids,
      profiles(email, name),
      events!inner(id, title, datetime, duration_minutes, timezone, location, description, slug, host_id, status, preparation_enabled, series_slug, flow, canvas_timing)
    `)
    .neq('events.status', 'cancelled')
    .or(
      `and(reminder_scheduled_at.lte.${windowEnd.toISOString()},reminder_scheduled_at.gt.${now.toISOString()},mailgun_message_ids->>reminder.is.null),` +
      `and(reminder_scheduled_at.lte.${windowEnd.toISOString()},reminder_scheduled_at.gt.${now.toISOString()},mailgun_message_ids->>reminder.eq.PENDING,reminder_attempted_at.lt.${stuckThreshold.toISOString()})`
    );

  if (error) {
    console.error('dispatch query error:', error.message);
    return { dispatched: 0, errors: 1 };
  }

  if (!rows || rows.length === 0) {
    console.log('dispatch: no eligible rows');
    return { dispatched: 0, errors: 0 };
  }

  console.log(`dispatch: ${rows.length} eligible rows`);

  let dispatched = 0;
  let errors = 0;

  await Promise.all((rows as unknown as RsvpRow[]).map(async (rsvp) => {
    try {
      // P1425: the query returns a row when ANY kind is due; dispatchRsvp sends only the kinds
      // whose own time is inside [now, windowEnd]. Counts emails Mailgun accepted.
      for (const outcome of await dispatchRsvp(supabase, rsvp, now, windowEnd)) {
        if (outcome === 'sent') dispatched++;
        else if (isErrorOutcome(outcome)) errors++;
      }
    } catch (err) {
      console.error(`dispatch error for rsvp ${rsvp.id}:`, err);
      errors++;
    }
  }));

  return { dispatched, errors };
}

/**
 * P1380: the starting-soon pass. Run by the handler BESIDE runDispatch, never from inside it:
 * runDispatch returns early when no reminder row is due, which is the normal state
 * 45 minutes before an event (its reminder went out a day earlier) — nesting this pass inside
 * it meant the email almost never went (code review, 2026-10-01). Its own query, not a branch
 * of the one above: that query
 * selects on *_scheduled_at columns, and this email is keyed on the event's start instead —
 * nothing needs storing at RSVP time, so an event moved by the host is followed automatically.
 */
async function runStartingSoon(
  supabase: SupabaseClient,
  now: Date,
): Promise<{ dispatched: number; errors: number }> {
  const windowEnd = new Date(now.getTime() + STARTING_SOON_WINDOW_MS);
  const stuckBefore = new Date(now.getTime() - STARTING_SOON_STUCK_MS);
  const { data: rows, error } = await supabase
    .from('event_rsvps')
    .select(STARTING_SOON_SELECT)
    .eq('events.preparation_enabled', true)
    .neq('events.status', 'cancelled')
    .gt('events.datetime', now.toISOString())
    .lte('events.datetime', windowEnd.toISOString())
    .or(
      `mailgun_message_ids->>starting_soon.is.null,` +
      `and(mailgun_message_ids->>starting_soon.eq.PENDING,starting_soon_attempted_at.lt.${stuckBefore.toISOString()})`,
    );

  if (error) {
    console.error('starting-soon query error:', error.message);
    return { dispatched: 0, errors: 1 };
  }
  let dispatched = 0;
  let errors = 0;
  for (const rsvp of (rows ?? []) as unknown as StartingSoonRsvp[]) {
    try {
      const outcome = await dispatchStartingSoon(supabase, rsvp, now);
      if (outcome === 'sent') dispatched++;
      else if (outcome === 'failed:mailgun' || outcome === 'error:db' || outcome === 'error:writeback') errors++;
      console.log(`starting-soon rsvp ${rsvp.id}: ${outcome}`);
    } catch (err) {
      console.error(`starting-soon error for rsvp ${rsvp.id}:`, err);
      errors++;
    }
  }
  return { dispatched, errors };
}

// ── Entry point ───────────────────────────────────────────────────────────────

serve(async (req: Request) => {
  // CRON_SECRET authorization — no USER jwt, but see the header note below.
  //
  // P1256: the secret may arrive in EITHER of two headers, and the second one is not a
  // convenience — it is the only one that can work from pg_cron.
  //
  // This function is deployed WITH gateway JWT verification (deploy-functions.sh gives
  // --no-verify-jwt to create-and-sign alone). So Supabase's gateway parses
  // `Authorization` and rejects anything that is not a well-formed JWT *before* this
  // handler ever runs. CRON_SECRET is a 64-char hex string, not a JWT — so the original
  // design, `Authorization: Bearer <CRON_SECRET>`, could never have reached this code
  // from anywhere. It answers 401 UNAUTHORIZED_INVALID_JWT_FORMAT at the gateway.
  //
  // That is a SECOND defect behind the quoting bug that broke the cron job for three
  // months: fixing the quotes alone would have turned 328 Postgres errors into 328
  // gateway 401s, and the emails still would not have sent. Measured, not reasoned —
  // the first repaired tick returned exactly that.
  //
  // So the caller now sends the anon key (a real JWT, public by design) in
  // `Authorization` to satisfy the gateway, and the actual secret in `x-cron-secret`.
  // The `Authorization` form is still accepted so the existing authz regression test and
  // any manual `curl` keep working unchanged.
  // Compared in equal time; an unset CRON_SECRET matches nothing (_shared/secret-matches.ts).
  const authHeader = req.headers.get('Authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : null;
  if (!secretMatches(req.headers.get('x-cron-secret'), CRON_SECRET) && !secretMatches(bearer, CRON_SECRET)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(JSON.stringify({ error: 'Service temporarily unavailable' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // P1771: the feedback backfill is gone. Refuse its request outright, so an old command can
  // never fall through to a normal run. A body that is absent or not JSON is the cron's shape.
  let body: unknown = null;
  try {
    body = JSON.parse(await req.text());
  } catch {
    // Not JSON — the cron's empty body.
  }
  if (typeof body === 'object' && body !== null && 'backfill_event_id' in body) {
    return new Response(JSON.stringify({ error: 'backfill_event_id is no longer supported' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    // Two independent passes: a failure or an empty result in one never skips the other.
    const main = await runDispatch(supabase);
    const soon = await runStartingSoon(supabase, new Date());
    const result = { dispatched: main.dispatched + soon.dispatched, errors: main.errors + soon.errors };
    console.log(`dispatch complete: ${result.dispatched} dispatched, ${result.errors} errors (starting-soon: ${soon.dispatched}/${soon.errors})`);
    return new Response(JSON.stringify({ ok: true, mode: 'cron', ...result }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('dispatch-event-emails fatal error:', err);
    return new Response(JSON.stringify({ error: 'Dispatch failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});

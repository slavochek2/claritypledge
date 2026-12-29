import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders, stdServe as serve } from '../_shared/members-only-serve.ts'; // P1809: refuses a guest
import {
  buildConfirmation,
  buildUpdate,
  cancelScheduledEmail,
  logEmailSend,
  sendEmail,
  type SupabaseClient,
} from '../_shared/email-helpers.ts';
import { hikeWhenOf, loadHikeWhenByProfile, withHikeArrival } from '../_shared/hike-arrival-email.ts';
import { choseToObserve, isHike, loadGroupChatUrl, loadHikeAnswers, withHikeBlock, withPreparationOffered, withSeriesBlock } from '../_shared/series-email-block.ts';
import { mintEmailLink } from '../_shared/event-links.ts';
import { linkBaseFor } from '../_shared/link-base.ts';
import {
  dispatchStartingSoon,
  STARTING_SOON_SELECT,
  startingSoonEligible,
  type StartingSoonRsvp,
} from '../_shared/starting-soon.ts';
import { clearMessageIds } from '../_shared/rsvp-message-ids.ts';
import { callerHasRsvp } from '../_shared/rsvp-guard.ts';
import { hostAddRecipient } from '../_shared/host-add-recipient.ts';
import { withPromotedIntro } from '../_shared/waitlist-emails.ts';
import { cancelIfReal, handleCancel, handleUncancel, isCancellableId } from './cancellation.ts';
import { confirmationAllowed, hostMayRun, noticeGate } from './notice-gate.ts';
import { configuredServiceKey, type ConfirmPromoted, type EmailRequest, isPromotionsTick, mailWaiting, promotionsResponse, selfAnsweringAction } from './routing.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

// ── Action handlers ───────────────────────────────────────────────────────────

// P1603: the confirmation carries the event's title and link. Only someone holding an RSVP row gets it; anyone else
// gets the same plain success and nothing is sent (an event id must not reveal a hidden event).
async function handleRsvpIfRegistered(supabase: SupabaseClient, eventId: string, userId: string, req: Request) {
  if (await callerHasRsvp(supabase, eventId, userId)) await handleRsvp(supabase, eventId, userId, req);
}

/** P1529 D24: the confirmation goes to the caller, or to the person the event's host just added from the waiting list. */
async function handleRsvpFor(supabase: SupabaseClient, eventId: string, caller: string, req: Request, target?: string) {
  const recipient = target && target !== caller ? await hostAddRecipient(supabase, eventId, caller, target) : caller;
  if (recipient) await handleRsvpIfRegistered(supabase, eventId, recipient, req);
}

/** The confirmation email itself, logged; returns what the send returned. */
async function sendConfirmation(supabase: SupabaseClient, eventId: string, profileId: string, to: string, content: ReturnType<typeof buildConfirmation>) {
  const messageId = await sendEmail({ to, kind: 'event_confirmation', accountFooter: true, ...content });
  await logEmailSend(supabase, {
    eventId,
    profileId,
    emailType: 'confirmation',
    messageId,
    errorMessage: messageId ? undefined : 'Mailgun returned null message ID',
  });
  return messageId;
}

/** Sends the confirmation (P1927: with the promotion intro when the waiting list gave the place) and returns what the
 *  send returned, or undefined when nothing was sent (no address, event already started). */
async function handleRsvp(supabase: SupabaseClient, eventId: string, userId: string, req: Request, opts: { promoted?: boolean } = {}): Promise<unknown> {
  const { data: event } = await supabase
    .from('events')
    .select('id, title, datetime, duration_minutes, timezone, location, description, slug, host_id, status, preparation_enabled, series_slug, flow, canvas_timing, hike_registration')
    .eq('id', eventId)
    .single();

  if (!event) throw new Error('Event not found');

  const { data: profile } = await supabase
    .from('profiles')
    .select('email, name')
    .eq('id', userId)
    .single();

  // P1809: a person with no email (a guest) has nobody to mail: skipped, never an exception.
  if (!profile?.email?.trim()) return undefined;

  const email = profile.email;
  const profileName = profile.name as string | null;
  const eventDatetime = new Date(event.datetime);
  const now = new Date();
  const eventInPast = eventDatetime <= now;

  if (!eventInPast) {
    // 1. Confirmation — immediate (only for future events). P1380: a Preparation-on event's
    // confirmation carries **Prepare now**, a ticket redeemed at click (signed in, opens the
    // preparation). No ticket (RSVP row unreadable, insert failed) → no button, still sent.
    const mail = await confirmationAllowed(supabase, event, userId, opts.promoted); // P1966: when refused, the schedule below still runs
    let prepareUrl: string | null = null;
    let rsvpId: string | null = null;
    // P1675 3c: a hike offers preparation without the stored flag (a copy; the flag is never written).
    const offered = withPreparationOffered(event);
    if (offered.preparation_enabled) {
      const { data: rsvpRow } = await supabase
        .from('event_rsvps')
        .select('id')
        .eq('event_id', eventId)
        .eq('profile_id', userId)
        .maybeSingle();
      rsvpId = (rsvpRow?.id as string | undefined) ?? null;
      if (rsvpId && mail) prepareUrl = await mintEmailLink(supabase, rsvpId, 'prepare', event, req);
    }
    // P1529: the series block; an observer gets no laptop line. Other series: byte-identical.
    // P1675: a hike adds its answer-driven lines (WhatsApp free seats, the chosen role); never help_other.
    const hikeAnswers = isHike(event) ? await loadHikeAnswers(supabase, eventId, userId) : null;
    const confirmation = withHikeArrival(withHikeBlock(
      withSeriesBlock(buildConfirmation(offered, profileName, prepareUrl, linkBaseFor(req)), event, { observer: await choseToObserve(supabase, eventId, userId) }),
      event,
      hikeAnswers,
      // P1675 R7: the group chat link, only after this person's active registration row is read (whatever the preparation flag).
      isHike(event) ? await loadGroupChatUrl(supabase, eventId, userId) : null,
    ), event, hikeAnswers);
    const sent = opts.promoted ? withPromotedIntro(confirmation, event.title) : confirmation; // P1927: "you got a place"
    const confirmationId = mail ? await sendConfirmation(supabase, eventId, userId, email, sent) : undefined;

    // 2. Reminder — store scheduled time; cron dispatches within 72h window
    const reminderScheduledAt = new Date(eventDatetime.getTime() - 24 * 60 * 60 * 1000);
    if (reminderScheduledAt > now) {
      await supabase
        .from('event_rsvps')
        .update({ reminder_scheduled_at: reminderScheduledAt.toISOString() })
        .eq('event_id', eventId)
        .eq('profile_id', userId);
    }

    // P1380: registered less than 45 min before start — the next cron tick may be after the
    // start, so this RSVP's starting-soon email is dispatched now (same claim, same builder).
    if (rsvpId && startingSoonEligible(event, now)) {
      const { data: row } = await supabase
        .from('event_rsvps')
        .select(STARTING_SOON_SELECT)
        .eq('id', rsvpId)
        .maybeSingle();
      if (row) {
        const outcome = await dispatchStartingSoon(supabase, row as unknown as StartingSoonRsvp, now);
        console.log(`starting-soon on rsvp ${rsvpId}: ${outcome}`);
      }
    }
    return confirmationId;
  }
}

/** An ISO time to store for a scheduled send, or null when that moment has already passed. */
function isoIfFuture(at: Date, now: Date): string | null {
  return at > now ? at.toISOString() : null;
}

/** The "event updated" email to one registered person. P1675 R19: a hiker who comes to the meeting point gets the new arrival time with it. */
async function sendUpdateNotice(
  supabase: SupabaseClient, event: Parameters<typeof buildUpdate>[0] & { id: string }, profileId: string | null,
  to: string, profileName: string | null, hikeWhen: Awaited<ReturnType<typeof loadHikeWhenByProfile>> | null, req: Request,
) {
  const updateEmail = withHikeArrival(buildUpdate(event, profileName, linkBaseFor(req)), event, hikeWhenOf(hikeWhen, profileId), 'update');
  const updateId = await sendEmail({ to, kind: 'event_update', accountFooter: true, ...updateEmail });
  await logEmailSend(supabase, {
    eventId: event.id,
    profileId: profileId ?? null,
    emailType: 'update',
    messageId: updateId,
    errorMessage: updateId ? undefined : 'Mailgun returned null message ID',
  });
}

async function handleUpdate(supabase: SupabaseClient, eventId: string, req: Request) {
  const { data: event } = await supabase
    .from('events')
    .select('id, title, datetime, duration_minutes, timezone, location, description, slug, host_id, status, series_slug, flow')
    .eq('id', eventId)
    .single();

  if (!event) throw new Error('Event not found');

  const { data: rsvps } = await supabase
    .from('event_rsvps')
    .select('id, profile_id, mailgun_message_ids, profiles(email, name)')
    .eq('event_id', eventId);

  if (!rsvps) return;
  const allowed = noticeGate(supabase, 'update', event); // P1966: only the email; the new schedule below is always written

  const eventDatetime = new Date(event.datetime);
  const now = new Date();

  // Recompute scheduled times for the new event datetime
  const reminderScheduledAt = new Date(eventDatetime.getTime() - 24 * 60 * 60 * 1000);
  const hikeEvent = isHike(event);

  // P1675 R19: one read of the event's hike answers, not one per recipient (a failed read leaves every update email unchanged).
  // null (not a hike, or a failed read) gives every recipient the unchanged email through hikeWhenOf.
  const hikeWhen = hikeEvent ? await loadHikeWhenByProfile(supabase, eventId) : null;

  await Promise.all(rsvps.map(async (rsvp) => {
    const ids = rsvp.mailgun_message_ids as Record<string, string> | null;

    // Only cancel real Mailgun IDs — not PENDING (no Mailgun ID to cancel yet), and
    // not SENT_NO_ID (P1256: sent, but Mailgun returned nothing to cancel it by).
    // Bound to locals so the type guard narrows without a non-null assertion.
    const reminderId = ids?.reminder;
    const feedbackId = ids?.feedback;
    // P1380: a starting-soon email scheduled for THIS start survives an edit that left the
    // start alone (a typo fix must not send "starting in 15 minutes" twice). Only a moved start
    // withdraws it and lets the cron schedule a new one.
    const startingSoonId = ids?.starting_soon;
    const keepStartingSoon = !!startingSoonId && ids?.starting_soon_for === event.datetime;
    if (isCancellableId(reminderId)) await cancelScheduledEmail(reminderId);
    if (isCancellableId(feedbackId)) await cancelScheduledEmail(feedbackId);
    if (!keepStartingSoon && isCancellableId(startingSoonId)) await cancelScheduledEmail(startingSoonId);

    const profileData = rsvp.profiles as unknown as { email: string; name: string | null } | null;
    const email = profileData?.email;
    if (!email) return;

    if (await allowed()) await sendUpdateNotice(supabase, event, rsvp.profile_id, email, profileData.name, hikeWhen, req);

    if (eventDatetime <= now) return;

    // New schedule first, ids second: while the old ids are still stored the cron cannot claim
    // under the old times, and once they are cleared it schedules the new ones.
    const updatePayload: Record<string, unknown> = {};

    updatePayload.reminder_scheduled_at = isoIfFuture(reminderScheduledAt, now);
    // P1771: no event sends a feedback email; a time stored before that change is cleared.
    updatePayload.feedback_scheduled_at = null;

    // P1425: the schedule write is checked. Resetting the ids after a FAILED schedule write would
    // leave the new event time beside the old *_scheduled_at, which the dispatcher's drift check
    // then skips forever. On failure the ids are left as they are (the same end state as the old
    // single combined write failing) and the failure is logged loudly.
    // P1425 (Codex round 6): a second edit's handler may already have written the schedule for a
    // newer start. Re-read the event just before writing; if the start or duration moved since this
    // handler's read, the newer handler owns the schedule and this one stops. (The newer handler
    // reaches its own write only after seconds of cancels and update emails, so this ms-wide
    // read→write gap cannot let it be overtaken.)
    // A FAILED read is not a detected edit (Codex round 7): retry once, and if it still fails fall
    // back to writing, which is what main always did — aborting would leave the cancelled ids stored
    // and block every replacement.
    const readEvent = () => supabase.from('events').select('datetime, duration_minutes').eq('id', eventId).maybeSingle();
    let reread = await readEvent();
    if (reread.error) reread = await readEvent();
    const current = reread.data;
    if (reread.error) {
      console.warn(`update: could not re-read event ${eventId} (${reread.error.message}) — writing the schedule anyway`);
    } else if (
      !current ||
      new Date(current.datetime).getTime() !== eventDatetime.getTime() ||
      (current.duration_minutes ?? 60) !== (event.duration_minutes ?? 60)
    ) {
      console.warn(`update: event ${eventId} changed again since this handler read it — leaving rsvp ${rsvp.id} to the newer update`);
      return;
    }
    let schedErr = (await supabase.from('event_rsvps').update(updatePayload).eq('id', rsvp.id)).error;
    if (schedErr) schedErr = (await supabase.from('event_rsvps').update(updatePayload).eq('id', rsvp.id)).error;
    if (schedErr) {
      console.error(`update: schedule write failed for rsvp ${rsvp.id} (${schedErr.message}) — emails NOT rescheduled`);
      return;
    }
    // Claims made from here on were checked against the new schedule; the reset leaves them alone.
    const scheduleChangedAt = new Date();

    // P1425: clear per key against a FRESH read. The old reset wrote a whole object built from the
    // read above — seconds old by now (cancels, the update email) — so a starting-soon id the cron
    // stored in between was erased and the email went out twice. An id that appeared since the
    // read is cancelled here; a starting-soon email for this exact start is kept.
    const cleared = await clearMessageIds(supabase, rsvp.id, ['reminder', 'feedback', 'starting_soon'], cancelIfReal, {
      keepStartingSoonFor: event.datetime,
      since: scheduleChangedAt,
      alreadyCancelled: new Set([reminderId, feedbackId, keepStartingSoon ? null : startingSoonId]
        .filter((x): x is string => isCancellableId(x))),
    });
    if (cleared !== 'ok') {
      // The cancelled ids are still stored, so the cron will NOT schedule replacements. Loud on purpose.
      console.error(`update: could not clear message ids for rsvp ${rsvp.id} (${cleared}) — rescheduled emails will not go out`);
    }
  }));
  await mailWaiting(supabase, eventId, 'update', (to, name) =>
    sendEmail({ to, kind: 'event_update', accountFooter: true, ...buildUpdate(event, name, linkBaseFor(req)) }), allowed);
}

// ── Entry point ───────────────────────────────────────────────────────────────


serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const serviceRoleKey = configuredServiceKey();
    if (!serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Service temporarily unavailable' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
      );
    }

    const body = await req.json().catch(() => ({})) as EmailRequest;

    const confirm: ConfirmPromoted = (db, e, u) => handleRsvp(db, e, u, req, { promoted: true });
    if (isPromotionsTick(body, req)) return await promotionsResponse(createClient(SUPABASE_URL, serviceRoleKey), null, confirm, corsHeaders);

    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
      );
    }

    const token = authHeader.replace('Bearer ', '');
    const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    const { data: { user }, error: authError } = await anonClient.auth.getUser(token);

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
      );
    }

    const authenticatedUserId = user.id;
    const supabaseClient = createClient(SUPABASE_URL, serviceRoleKey);

    const { action, eventId, userId: targetUserId } = body;

    if (!action || !eventId) {
      return new Response(
        JSON.stringify({ error: 'Missing action or eventId' }),
        { status: 400, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
      );
    }

    const own = await selfAnsweringAction(supabaseClient, body, authenticatedUserId, confirm, corsHeaders);
    if (own) return own;

    if (!(await hostMayRun(supabaseClient, action, eventId, authenticatedUserId))) {
      return new Response(
        JSON.stringify({ error: 'Forbidden' }),
        { status: 403, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
      );
    }

    switch (action) {
      case 'rsvp':
        await handleRsvpFor(supabaseClient, eventId, authenticatedUserId, req, targetUserId);
        break;
      case 'cancel':
        await handleCancel(supabaseClient, eventId, req);
        break;
      case 'uncancel':
        await handleUncancel(supabaseClient, eventId, req);
        break;
      case 'update':
        await handleUpdate(supabaseClient, eventId, req);
        break;
      default:
        return new Response(
          JSON.stringify({ error: 'Unknown action' }),
          { status: 400, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
        );
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
  } catch (err) {
    console.error('send-event-emails error:', err);
    return new Response(
      JSON.stringify({ error: 'Something went wrong. Please try again.' }),
      { status: 500, headers: { 'Content-Type': 'application/json', ...corsHeaders } },
    );
  }
});

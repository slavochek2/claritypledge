---
status: in-progress
type: bug
rank: 454
severity: low
workstream: events
date_reported: 2026-12-25
created_date: 2026-12-25
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [event-emails, reminder, cron, dispatch]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: supabase/functions/_shared/p1922-late-rsvp-reminder.test.ts
  root_cause: "send-event-emails stores reminder_scheduled_at less than one */30 tick away and leaves sending to the cron, whose query and dueKinds take only times > now; RSVP, event move and uncancel all hit it"
  confidence: high
  surfaces_in_scope: [send-event-emails handleRsvp (incl. host add from waiting list), handleUpdate, handleUncancel]
  surfaces_deferred: []
  reproduced_at: 2026-12-25
---

# P1922: An RSVP made in the last half hour before the reminder time never gets its reminder

## Summary

A person who registers for an event less than one cron interval (30 minutes) before the event's start minus 24 hours is told "We'll remind you by email" (P1675 R14) but never gets the reminder, and the row then stays in the daily check's overdue-and-unsent alarm forever.

## Root Cause

Two halves that each look right on their own:

- `supabase/functions/send-event-emails/index.ts` `handleRsvp` (~line 129) stores `reminder_scheduled_at = start − 24 h` whenever that time is still in the future, and leaves sending to the cron. `handleUpdate` (~line 313, `isoIfFuture`) does the same after an event is moved.
- `supabase/functions/dispatch-event-emails/index.ts` (line 51–52) selects only rows with `reminder_scheduled_at > now`, and runs every 30 minutes (`*/30`, migration `20260907140000_p1256_dispatch_event_emails_cron.sql` line 115). `dueKinds` in `_shared/event-dispatch.ts` applies the same `ms > now` bound.

An RSVP whose reminder time falls before the next tick is therefore never selected: the tick before it ran before the row existed, and every tick after it sees a time in the past.

Prod evidence (read-only, 2026-12-25): one registrant's RSVP for a hike starting 2026-12-26 02:00 UTC. `rsvped_at` 01:57:14Z, `reminder_scheduled_at` 02:00:00Z, no Mailgun ids. The 02:00:04Z tick no longer saw it. The confirmation email went out at 01:57:17Z (`email_send_log` status `sent`), so the person has the event's details; what they lost is the reminder the confirmation page promised.

Rate: 1 such row in the last 120 days. The 8 other overdue-and-unsent rows in that window are the 2026-09-05 outage fixed by P1256, below the daily check's floor.

## Invariants

- A registrant who is told "We'll remind you by email" (P1675 R14: before start − 24 h) gets the reminder. Dropping the reminder for late registrants instead would break that line on the confirmation page.
- One reminder per RSVP: whatever sends early must use the existing atomic claim (`claimMessage` via `dispatchReminder`), so a cron tick that races it cannot send a second copy.
- The reminder still arrives at start − 24 h, not at registration time (Mailgun `deliverAt`, as the cron path already does).

## Reproduction Steps

1. TEST stack with the `dispatch-event-emails` cron (or invoke the function by hand on a fixed clock).
2. Create an event whose start is 24 h + 10 min from now.
3. Register for it as a verified user (the confirmation page says "We'll remind you by email.").
4. Wait for (or simulate) the next dispatcher tick after start − 24 h has passed.
5. Observe: `event_rsvps.mailgun_message_ids->>'reminder'` stays null; no reminder is sent.

**Reproduction rate:** 100% when the registration and the reminder time fall between the same two ticks.

**Reproduced 2026-12-25** (pure Deno canary, `supabase/functions/_shared/p1922-late-rsvp-reminder.test.ts`, walks every cron tick after the write): registered 2 min 46 s before, 29 min before, and every 10 s step across the last 35 min before the reminder time, the reminder is sent by nobody (`AssertionError: registered 10s before the reminder time: nobody sends it`). Guards pass: 2 h before, the cron sends it; after the reminder time, nobody does.

## Expected Behavior

The reminder is delivered at start − 24 h, as it is for every earlier registrant, and the row carries a reminder message id.

## Actual Behavior

No reminder, no error anywhere. The row's past `reminder_scheduled_at` with no message id is counted by `/day`'s `overdue_unsent_reminder` query (day-cp, which has a floor but no upper bound), so the alarm stays raised permanently for one row.

## Affected Files

- `supabase/functions/send-event-emails/index.ts` — `handleRsvp` reminder scheduling (~line 126–134; the host adding someone from the waiting list goes through it too); `handleUpdate` (~line 313); `handleUncancel` (~line 196: clears the reminder id and leaves the resend to the cron, so an uncancel inside the band hits the same gap)
- `supabase/functions/dispatch-event-emails/index.ts` — reminder query, lines 50–53
- `supabase/functions/_shared/event-dispatch.ts` — `dueKinds`, `dispatchReminder`, `DISPATCH_WINDOW_MS`

## Severity

**Low** — rare (1 in 120 days) and the confirmation still carries every detail, but it breaks a promise shown on the page and keeps a daily alarm permanently raised.

## Fix Approach

Follow the precedent `handleRsvp` already has for the starting-soon email (P1380, ~line 135: "registered less than 45 min before start — the next cron tick may be after the start, so this RSVP's starting-soon email is dispatched now"):

1. Add one exported constant next to `DISPATCH_WINDOW_MS`: the dispatcher's tick interval plus margin (35 min).
2. In `handleRsvp`, after the reminder time is stored, when it is closer than that constant, read the row with the dispatcher's select and call `dispatchReminder` now. It claims atomically and hands Mailgun `deliverAt = reminder_scheduled_at`, so delivery is still at start − 24 h and a racing tick is refused by the claim.
3. Apply the same to `handleUpdate` when a moved event's new reminder time is that close, and to `handleUncancel` after it clears the reminder id.

Rejected: shrinking the promise (store no reminder inside the band) contradicts P1675 R14's page copy. Widening the dispatcher's lower bound into the past would also send reminders for rows a tick legitimately missed during an outage, which the daily check's comments call worse than silence.

Not in scope: the one existing prod row (identified in the 2026-12-25 `/day` report). Clearing its `reminder_scheduled_at` is a prod write and waits for the founder.

## Acceptance Criteria

- [ ] A registration made 10 minutes before start − 24 h gets a reminder scheduled for start − 24 h (row carries a reminder message id right after registration).
- [ ] A registration made 2 hours before start − 24 h is unchanged: nothing is sent at registration, the cron sends it.
- [ ] A registration after start − 24 h is unchanged: no reminder.
- [ ] A cron tick running at the same moment as the early dispatch does not send a second reminder (claim refuses it).
- [ ] An event moved so its new reminder time is 10 minutes away gets the reminder at the new time.
- [ ] An event uncancelled 10 minutes before its reminder time sends the reminder at that time.
- [ ] Deno tests for the cases above pass, and the existing event-email Deno tests still pass.

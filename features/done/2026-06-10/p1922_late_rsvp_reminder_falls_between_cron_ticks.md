---
status: all-done
type: bug
rank: 454
severity: low
workstream: events
date_reported: 2026-12-25
date_resolved: 2026-12-25
resolution: "the dispatcher takes a reminder time up to 2 h past and sends it at once while it is still the day before the event locally, unless the send log shows that reminder was already accepted"
created_date: 2026-12-25
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [event-emails, reminder, cron, dispatch]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: supabase/functions/_shared/p1922-late-rsvp-reminder.test.ts
  root_cause: "the */30 dispatcher's query and dueKinds take only reminder times > now, so a time stored less than one tick away (late RSVP, edit or uncancel in the band) or a send that failed or stuck in the last half hour is never sent and never retried"
  confidence: high
  surfaces_in_scope: [dispatch-event-emails reminder query (reminderCandidates), event-dispatch dueKinds and dispatchReminder; the writers (send-event-emails handlers, email-stop-apply clearStops) are where the band arises and are unchanged]
  surfaces_deferred: []
  reproduced_at: 2026-12-25
spec_review_hash: 2a79dc2d0d8901d831b26c27f6ddba6d880c206be512d7d72d9433ead85bc67b
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-25
---

# P1922: An RSVP made in the last half hour before the reminder time never gets its reminder

## Summary

A person who registers for an event less than one cron interval (30 minutes) before the event's start minus 24 hours is told "We'll remind you by email" (P1675 R14) but never gets the reminder, and the row then stays in the daily check's overdue-and-unsent alarm forever.

## Root Cause

Two halves that each look right on their own:

- `supabase/functions/send-event-emails/index.ts` `handleRsvp` (~line 129) stores `reminder_scheduled_at = start − 24 h` whenever that time is still in the future, and leaves sending to the cron. `handleUpdate` (~line 313, `isoIfFuture`) does the same after an event is moved.
- `supabase/functions/dispatch-event-emails/index.ts` (line 51–52) selects only rows with `reminder_scheduled_at > now`, and runs every 30 minutes (`*/30`, migration `20260907140000_p1256_dispatch_event_emails_cron.sql` line 115). `dueKinds` in `_shared/event-dispatch.ts` applies the same `ms > now` bound.

An RSVP whose reminder time falls before the next tick is therefore never selected: the tick before it ran before the row existed, and every tick after it sees a time in the past.

The spec review (2026-12-25) found the same cause behind other writers, all ending in an unsent reminder and a permanently raised alarm:

- `handleUpdate` cancels and clears the reminder on **any** edit, not only a move (the client sends `update` for a title, place or link change), and rewrites the same time. An edit inside the last half hour drops every attendee's reminder.
- `handleUncancel` clears the reminder id and leaves the time as it was, so an uncancel inside the band, or after the reminder time, is never re-sent.
- A failed send (Mailgun failure, unknown stop state, database error) releases the claim "so the next tick retries", and a claim stuck as PENDING is taken over only while the time is still ahead. Inside the last half hour there is no next tick.

Prod evidence (read-only, 2026-12-25): one registrant's RSVP for a hike starting 2026-12-26 02:00 UTC. `rsvped_at` 01:57:14Z, `reminder_scheduled_at` 02:00:00Z, no Mailgun ids. The 02:00:04Z tick no longer saw it. The confirmation email went out at 01:57:17Z (`email_send_log` status `sent`), so the person has the event's details; what they lost is the reminder the confirmation page promised.

Rate: 1 such row in the last 120 days. The 8 other overdue-and-unsent rows in that window are the 2026-09-05 outage fixed by P1256, below the daily check's floor.

## Invariants

- A registrant who is told "We'll remind you by email" (P1675 R14: before start − 24 h) gets the reminder. Dropping the reminder for late registrants instead would break that line on the confirmation page.
  - Scope note (review M4): that line appears only on a hike's preparation room, for someone who chose neither "now" nor the meeting point. The fix covers every event anyway: every other registrant before start − 24 h gets a reminder, except when the first tick after the reminder time already falls on the event's own local day (an event starting within 30 minutes after local midnight), where a reminder saying "tomorrow" would be wrong; that row's schedule is cleared, so the daily check does not alarm on it.
- One reminder per RSVP: whatever sends early must use the existing atomic claim (`claimMessage` via `dispatchReminder`), so a cron tick that races it cannot send a second copy.
- The reminder still arrives at start − 24 h, not at registration time (Mailgun `deliverAt`, as the cron path already does).
  - Amended 2026-12-25 (P1922 fix): when the reminder time is reached by no tick ahead of it, the first tick after it sends at once, so it can arrive up to 30 minutes late, and less than 2 hours late after failed sends, and only while it is still the day before the event in the event's time zone (the reminder says "tomorrow"). It is never sent before start − 24 h.
- One reminder per RSVP also holds for a late send: once a reminder's time has passed, no writer clears its id or marker (an uncancel, turning reminders back on) and no edit re-stores that time, because the id may belong to a reminder already delivered.
  - Amended 2026-12-25 (code review, all four reviewers): writer-side clock checks cannot hold this, because each reads the clock and then awaits a Mailgun cancel, and delivery can land in between. The invariant is enforced at the one place that sends: a late reminder is never sent when the send log already holds a reminder Mailgun accepted for that person and event, and that id is restored to the row. Writers keep main's behaviour.

## Reproduction Steps

1. TEST stack with the `dispatch-event-emails` cron (or invoke the function by hand on a fixed clock).
2. Create an event whose start is 24 h + 10 min from now.
3. Register for it as a verified user.
4. Wait for (or simulate) the next dispatcher tick after start − 24 h has passed.
5. Observe: `event_rsvps.mailgun_message_ids->>'reminder'` stays null; no reminder is sent.

**Reproduction rate:** 100% when the registration and the reminder time fall between the same two ticks.

**Reproduced 2026-12-25** (pure Deno canary, `supabase/functions/_shared/p1922-late-rsvp-reminder.test.ts`, walks every cron tick after the write): registered 2 min 46 s before, 29 min before, and every 10 s step across the last hour before the reminder time, no tick sends the reminder (`AssertionError: registered 10s before the reminder time: no tick sends it`). The canary was first written against an early-dispatch fix and rewritten for the fix below; against the old `> now` bound (the grace set to 0) it fails 4 of 6, the 4th being the grace guard.

## Expected Behavior

The reminder is delivered at start − 24 h, as it is for every earlier registrant, or, when no tick reaches the reminder time ahead of it, by the first tick after it. The row then carries a reminder message id and the daily check's alarm stays clear.

## Actual Behavior

No reminder, no error anywhere. The row's past `reminder_scheduled_at` with no message id is counted by `/day`'s `overdue_unsent_reminder` query (day-cp, which has a floor but no upper bound), so the alarm stays raised permanently for one row.

## Affected Files

- `supabase/functions/send-event-emails/index.ts` (where the band arises; unchanged by the fix) — `handleRsvp` reminder scheduling (~line 126–134; the host adding someone from the waiting list goes through it too); `handleUpdate` (~line 313); `handleUncancel` (~line 196: clears the reminder id and leaves the resend to the cron, so an uncancel inside the band hits the same gap)
- `supabase/functions/dispatch-event-emails/index.ts` — reminder query, lines 50–53
- `supabase/functions/_shared/event-dispatch.ts` — `dueKinds`, `dispatchReminder`, `DISPATCH_WINDOW_MS`
- `src/tests/p1675-r1-migration.test.ts` — the P1771 source contract reads the cron query where it now lives

## Severity

**Low** — rare (1 in 120 days) and the confirmation still carries every detail, but it breaks a promise shown on the page and keeps a daily alarm permanently raised.

## Fix Approach

The dispatcher takes a reminder time less than 2 hours in the past (`REMINDER_LATE_GRACE_MS`, next to `DISPATCH_WINDOW_MS`) and sends a late one at once, unless the send log shows this person was already reminded.

1. `reminderCandidates` (in `_shared/event-dispatch.ts`, used by `dispatch-event-emails`) is the cron's query, moved beside `dueKinds` so a test runs it. The lower bound of both reminder clauses (unsent, and stuck PENDING) moves from `now` to `now − REMINDER_LATE_GRACE_MS`. `dueKinds` uses the same bound; it applies to the reminder only.
2. `dispatchReminder`: a late reminder is sent only while it is still the day before the event in the event's time zone (`lateReminderTooLate`); otherwise it is skipped and its schedule cleared, so the daily check does not count it forever. Mailgun gets `deliverAt = reminder_scheduled_at` only when that time is still ahead when the send is prepared (just before `sendEmail`, whose own footer read follows); otherwise the email goes out now.
3. `lateSendBlocked`, the last step before a late send (a reminder time passed, or less than 5 seconds ahead, since the deliverAt decision reads the clock a moment later; kept to seconds so a withdrawn reminder's log entry cannot suppress an on-time replacement), under the claim. It reads the send log: a reminder Mailgun accepted for this person and event, logged no earlier than 72 h (plus 30 min for clock skew between the function and the database) before this reminder time (the cron never claims one earlier, so an older entry belongs to a schedule moved since), means they were reminded; that id goes back on the row and nothing is sent. Then it repeats the event-day check on the wall clock, after the log read and just before the send. This is what makes a late send safe whatever a writer did: an edit, uncancel or re-enable that cleared a delivered reminder's id, a cancel that failed, or a writer whose clock check raced the delivery. An unreadable log, and any release that fails, sends nothing and counts as an error; if the release itself fails, the claim stays PENDING until the stuck-claim takeover.
   - Every reminder send is now logged before its id is written back, so the log never trails the row: a writer clearing the row while the log is written finds the claim, the write-back lands nowhere, and the next late tick finds the log.
4. The event-day skip before the claim applies only to an unsent row. A claim stuck PENDING goes through `claimMessage` first, whose send-log repair restores a send that went out; a takeover on the event day is then released at step 3 and its schedule cleared.
5. Writers are unchanged (`send-event-emails`, `clearStops`). A first version guarded each writer with its own clock check; the code review showed each check reads the clock and then awaits a Mailgun cancel, so delivery can land in between, and the wiring had no behavioural test. Step 3 replaced it.

What this covers: the late RSVP, a failed send, a stuck claim, and an edit or uncancel inside the last half hour before the reminder time for someone who had no reminder queued yet. Someone whose queued reminder that edit or uncancel withdrew gets no reminder when no tick runs before the reminder time, as before this fix: the log shows the withdrawn send. What it deliberately does not: a person reminded once is not reminded again by a late send, even when an earlier queued reminder was withdrawn by a cancel (the log records what Mailgun accepted, not what it delivered); the update or uncancel email carries the details. The existing atomic claim still refuses a second concurrent send and a cancelled event.

Why 2 hours: the longest legitimate delay is three failed-send retries, or a stuck-claim takeover (20 min) plus one tick. A longer miss is an outage. It stays unsent and shows in the daily overdue check, as P1256 intends ("a reminder for an event that already happened is worse than silence").

Known limits (pre-existing P1425 races): a dispatcher that dies after Mailgun accepted a send and before the send log is written can be taken over and send again, now also for a reminder time up to 2 hours past (before this fix such a claim stayed stuck once its time passed); a cancel or a host removal landing after the claim and before the send does not stop it; a writer that resets the row between the claim and the write-back lets the accepted send fire and the next tick queue again (P947 decision 5), a window logging first lengthens by one insert.

Known limits of the late send (P1922, accepted): a send-log insert that fails (it is logged and swallowed) leaves no record, so a writer that later clears that reminder's id inside the grace lets it go out twice. The event-day check runs before `sendEmail`'s own footer read, so a send within one database read of local midnight can still say "tomorrow" on the event day. A reschedule of up to 72 h 30 min that withdrew a queued reminder, followed by a late or failed send at the new time, sends no reminder for the new time; the update email carried the new time. An edit whose Mailgun withdrawal fails leaves the old reminder queued, and a replacement queued on time can arrive beside it: pre-existing, and the late guard covers only a time already passed or under 5 seconds away. A reminder time reached exactly on a DST fall-back night predates this fix and is not covered. Logging before the write-back keeps the row PENDING for one more database insert, which lengthens by that insert the window P1815 already documents (a stop whose sweep runs while the key is PENDING skips it; the dispatcher's own re-check after the write-back still withdraws unless Mailgun delivered first).

Rejected:
- Early dispatch at write time for a reminder time less than 35 min ahead (the first version of this spec, built and then dropped after the review). It covered only the writers it was added to, needed a separate guard in each, and left failed sends and stuck claims inside the band with no retry. Unmoved edits, uncancel after the reminder time and turning reminders back on were all still lost. Four reviewers found these gaps independently.
- Shrinking the promise (storing no reminder inside the band) contradicts P1675 R14's page copy.

Not in scope: the one existing prod row (identified in the 2026-12-25 `/day` report). Clearing its `reminder_scheduled_at` is a prod write and waits for the founder.

## Acceptance Criteria

- [x] A registration made 10 minutes before start − 24 h gets its reminder from the first tick after start − 24 h, at most 30 minutes late (Deno canary, every 10 s offset in the last hour).
- [x] A registration made 2 hours before start − 24 h is unchanged: a tick before the reminder time hands it to Mailgun for delivery at start − 24 h.
- [x] A registration after start − 24 h is unchanged: no reminder.
- [x] Late reminder, live on TEST through the cron's own query with Mailgun stubbed: sent once with no delivery time, the id is stored, and two more ticks send nothing.
- [x] Two ticks at the same moment on a late row send exactly one reminder (live on TEST).
- [x] A reminder time 3 hours past is not selected; a cancelled event's late reminder is not sent; a claim stuck PENDING 25 min past a reminder time 5 min gone is taken over and sent once (live on TEST).
- [x] A send that fails at the reminder time is retried by the next tick after it and sent once (live on TEST, Mailgun failing once).
- [x] A late reminder that would arrive on the event's own local day is not sent and its schedule is cleared (pure, 23:30 Bangkok event; live on TEST).
- [x] A late reminder whose person already has a reminder logged as sent for the event (delivered, then an edit, uncancel or re-enable cleared its id) is not sent again; the logged id is restored and the row is no longer selected (live on TEST).
- [x] A claim stuck PENDING on the event day is repaired from the send log when its send was logged, and otherwise taken over, not sent, released, with its schedule cleared; it is not left PENDING unless the release itself fails, which counts as an error (live on TEST).
- [x] The cron query's 2 h floor and window end, in both branches, are checked without a database (a recording stub), so they hold even where the live lanes skip.
- [x] A send logged 73 h before this reminder time (a schedule moved since) does not block the late send, while one logged 72 h 10 min before (inside the clock-skew slack) does; with the guard's clock pinned, a reminder time 4 s ahead with a reminder already logged is treated as late and not sent again, and one 6 s ahead is queued on time; a reminder time 10 min ahead with an earlier withdrawn reminder logged is still queued for exactly that time (live on TEST).
- [x] Known-bad controls fail: the query's old `> now` bound, the send-log check removed, the event-day skip applied to stuck claims, the event-day re-check at the send removed, the 72 h log window removed, its 30 min slack removed, a zero, 3 s, 7 s, 65 s and 15-minute late margin, and a delivery time an hour early.
- [x] The existing event-email Deno tests pass (P1425 dispatch, P1815 stops, P1380 emails) and the P1771 source contract passes with a mutation per check, with live lanes counted as run, not skipped; the function that imports the dispatcher (`dispatch-event-emails`) and `send-event-emails` type-check.

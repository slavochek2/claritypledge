---
status: all-done
type: task
rank: 376
workstream: infrastructure
created_date: '2026-12-03'
tags: [events, email, removal]
disclosure: public
pipeline_ran: [create-spec, dev, finish, kdd, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: anomaly
spec_review_hash: 8816d30edbbed4abe47aa4f9d9271db90fa8f0d920a320559b4dde87ba7efd73
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-03
---

# P1771: Remove the after-event feedback email

## Problem

About two hours after an event, registered people get "How was …?" with a link to an old Tally form. P1675 stopped it for hikes only. Every other event hosted by the founder's profile still sends it, including a one-on-one on 2026-12-03.

> "first we don't use this tally form anymore and second we have, you know, for events we have different in-house basically feedback"

The founder approved removing it for all events on 2026-12-03: "ok stop it". Promoted from the task inbox, 2026-12-03.

## Appetite

Blast radius: medium. The same functions send reminders and other event emails. Reversibility: git revert and redeploy. Decision density: one left, the daily-check skill edit.

## Invariants

- Confirmation, reminder, starting-soon, update, cancellation and removal emails keep working (P1425, P1380).
- Canceling, un-canceling or editing an event, or removing a person, still withdraws a feedback email already handed to Mailgun.
- A stored `feedback_scheduled_at` never causes a send, including through the P1256 backfill.

## Solution

- Registration stops storing `feedback_scheduled_at`. When an event edit reaches its schedule write, it sets the field to null, hikes included. This replaces the P1675 rule that left hike rows untouched. Early returns stay as they are.
- The dispatcher no longer selects, schedules or sends feedback emails. The P1256 backfill mode is removed. A JSON request with a `backfill_event_id` key, whatever its value, gets HTTP 400 and never reaches the normal run.
- Remove the email builder, its sender helper, the Tally link, `FEEDBACK_HOST_ID` and every use of it, and `scripts/resend-feedback.sh`.
- Update `p1675-r1-migration.test.ts`, `p1675-hike-email.test.ts` and `p1425-dispatch.test.ts`. Keep every check on reminders and starting-soon emails.
- The privacy page says event emails no longer link to Tally. It keeps the Tally row for past answers.
- The daily check stops counting overdue and stuck feedback emails and stops naming the backfill. The stuck check moves to reminders, the only stuck check there is. This is a skill edit, made on main only after founder approval.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A signup before the deploy stores a time that is never sent, and the daily check calls it overdue | MITIGATE | Update the daily check. At deploy, count these rows again. Read-only prod check on 2026-12-03 found no future rows |
| A message handed to Mailgun before the deploy still goes out | MITIGATE | None on 2026-12-03. Re-check at deploy and ask the founder before canceling any |
| People who skip in-app feedback get no prompt | ACCEPT | Founder chose removal |

**Non-Goals**
- Do NOT drop database columns, change migrations, or delete `email_send_log` history.
- Do NOT change in-app feedback or build a replacement email.
- Do NOT remove the code that withdraws already scheduled messages.

## Done-When

- [x] Registering for a non-hike founder-hosted event stores no feedback time (source test, with a mutation that fails)
- [x] A row with a due feedback time sends nothing, while a due reminder on the same row still sends
- [x] A backfill request, string or not, gets HTTP 400 and sends nothing (source test; no live request sent)
- [x] Withdrawal of already scheduled feedback messages is still covered by a test (source test for cancel and edit, behavior tests for clearing and removal)
- [x] No Tally link or feedback email builder is left in `supabase/functions` or `scripts`
- [x] `privacy.md` no longer says event emails link to Tally, and still lists Tally for past answers
- [x] The daily check has no feedback-email counter and does check stuck reminders

## Related

P1675 (hikes), P1256 (backfill), P1425 (claims), P947 (dispatcher). Rulings: decisions.md 2026-03-24 (host gate) and 2026-06-16 (plain sender), both superseded for this email by the founder call above.

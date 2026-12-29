---
status: all-done
type: bug
rank: 472
severity: medium
workstream: C1
date_reported: '2026-12-03'
created_date: '2026-12-29'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [events, analytics]
disclosure: public
pipeline_ran: [create-bug, fix]
completed_at: 2026-12-29
---

# P1969: Sign-ups are not counted for events that ask questions first

## Summary

`event_rsvp_completed` is the count of finished event sign-ups. No hike sign-up has been counted since hikes launched: 27 to 30 November had 6 saved and 0 counted. Filed as INBOX-452, which also reports one uncounted sales mastermind sign-up of unknown cause.

## Root Cause

The event page records a sign-up only in its direct register path (`EventDetail.tsx`). Events that ask questions first register through two other steps: `use-registration-step.ts` (hikes and sales masterminds) and `use-meeting-registration.ts` (events with meeting questions). Neither records it. This explains the hikes, and it covers the path the sales mastermind sign-up took.

## Fix Approach

Each step records the sign-up when the server answers with a new place, with the same event name and shape as the direct path.

## Invariants

- A count that fails never turns a saved sign-up into an error.
- Only a new place counts. A person who already had one, a refusal, a failure and a waiting-list entry do not.

## Known limitations

- Sign-ups from before the fix stay uncounted.
- If the server saves a sign-up and its answer is lost on the way, the retry is answered "already registered" and is not counted.

## Acceptance Criteria

- [x] A new hike, sales mastermind and meeting-questions sign-up each record one `event_rsvp_completed` with the event's type.
- [x] "Already registered", full, cancelled, failed and waiting-list answers record none.
- [x] A tracker that throws does not show an error to someone who got a place.

## Evidence

`src/tests/p1969-signups-with-questions-counted.test.tsx`: 31 of 31 pass. On the old steps 6 of the then 28 fail; on the old helper the 3 "count that fails" cases fail. Counts in production can only be seen after the push.

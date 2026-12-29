---
status: all-done
type: bug
rank: 473
severity: low
workstream: C1
date_reported: '2026-12-25'
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [events, moderation, database]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-29
---

# P1978: A restricted account can still write its own words when registering for an event

## Summary

An admin can restrict an account (P1763): it reads everything but its new words are refused. Registering for a Clarity Night was missed. Somebody restricted could still type meetings of their own there, and the host read them.

## Root Cause and Fix

P1763 put its guard on a list of tables. The meeting answers table came later (P1819) and got its free-text field in P1858; nobody added it to the list. P1927 noticed and guarded the waiting list's copy of the same field.

One trigger on `event_meeting_answers` (migration `20261230054500`), with the same guard function as every other table. It runs only when the person typed something. The field is never empty in the database's sense (an empty list), so without that condition a restricted person could not register at all.

## Expected vs Actual

- **Expected:** a restricted person's own meeting names are refused; registering with the listed meetings works.
- **Actual:** their words were saved and shown to the host.

## Affected Files

- `supabase/migrations/20261230054500_p1978_restrict_meeting_answers.sql`
- `e2e/integration/p1978-restricted-meeting-answers.spec.ts`

## Invariants

- When a restricted person gives up a place, the next person's words are still copied and the cancellation holds (P1927).

## Risks / Non-Goals

- ACCEPT: the LinkedIn link in the same row. Its form is fixed (`linkedin.com/in/<handle>`), and the profile's own link is used when it has that form. Somebody restricted whose profile holds a LinkedIn link of another form can still send a different one, here and on the waiting list.
- A restricted person with no LinkedIn link on their profile cannot register for these events, before and after this change: registering would write the link to the profile, and that is refused (P1763).
- Every table and text column added since P1763 was read. ACCEPT, two left as they are: the 40-letter name of a recording device (the app fills it in; seen by the people recorded), and messages to support (read only by the team, which a restricted person must be able to reach).
- ACCEPT: the registration form shows its general "not saved" message, as for every other refused write.

## Acceptance Criteria

- [x] A restricted person's own meeting names are refused, and they are not left half registered.
- [x] A restricted person whose profile has their LinkedIn link can register with the listed meetings.
- [x] Words saved before the restriction stay, and that person can still cancel; new words are refused.
- [x] Anybody else's own meeting names are saved.
- [x] A restricted person's cancellation still gives the place, with their words, to the next person.

## Evidence

- Before the migration the first test fails (the words are saved); after it 6 of 6 pass on TEST. The other five guard against refusing too much.
- P1927's waiting-list suite: 27 passed, 3 skipped (they need a lane of their own).

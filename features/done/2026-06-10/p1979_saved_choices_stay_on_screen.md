---
status: all-done
type: bug
rank: 474
severity: low
workstream: C1
date_reported: '2026-12-29'
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [topics, events, ui]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-29
---

# P1979: On the topic votes, two saved choices could be replaced by older ones

## Summary

1. Ticking "Hide my photo on my votes" just after the page opened could untick itself: the page was still reading the old choice, and that answer arrived later.
2. In the evening close, stars tapped before signing in replaced the rating the account already had. The topics page already protected it.

## Root Cause and Fix

1. The box was a copy that every read wrote to. It is now worked out: what the person pressed, until the server has answered; then the stored choice; then what their votes say. Presses are saved one after another, so the last press is also the last one the server hears. A failed save shows what the server has.
2. The protection was an option that only the topics page switched on. It is now how the list works, and the option is gone. It also looked too early when somebody signed in with the page open (in another tab): the list still on screen had been read signed out, so nothing looked rated. It now waits for the list read as that person.

The rule is P1950's: what a person set stays on screen until the server has it.

## Expected vs Actual

- **Expected:** the box stays as pressed; an existing rating is never replaced by a star tapped while signed out.
- **Actual:** see the summary.

## Affected Files

- `src/app/components/topics/use-topic-votes.ts`
- `src/app/pages/topics-page.tsx`

## Invariants

- The stored photo choice wins over the votes (P1429).
- Stars tapped while signed out may be somebody else's, so they never replace a rating the account has (P1414).

## Risks / Non-Goals

- A star tapped while the photo choice is being saved carries the choice on screen. The server already gives a stored choice precedence over the one a vote carries (P1429), so nothing is matched up here.
- A star tapped while signed out on a topic the account already rated is dropped without a word, as on the topics page.

## Acceptance Criteria

- [x] A first read that answers during the save does not undo the press.
- [x] A failed save puts back what the server has.
- [x] Two quick presses are saved in order, and the last one stays.
- [x] A press still waiting when the person signs out is not saved, and does not come back with them.
- [x] In the evening close, stars tapped while signed out leave an existing rating alone and save the rest.
- [x] The same when the person signs in with the page open, there and on `/topics`.

## Evidence

- `src/tests/p1979-saved-choices-stay.test.tsx`: 14 of 14 on the fixed code (seven cases, on `/topics` and in the close). On the old hook the first-read and two-presses cases fail in both places, the stars case in the close, and the page-open case in both; the others pin behaviour that must not get worse.
- `e2e/p1429-follow-up.spec.ts` (the photo box in a real browser): 6 of 6.

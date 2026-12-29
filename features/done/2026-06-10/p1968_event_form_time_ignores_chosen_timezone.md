---
status: all-done
type: bug
rank: 471
severity: high
workstream: C1
date_reported: '2026-11-24'
created_date: '2026-12-29'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [events, timezone]
disclosure: public
pipeline_ran: [create-bug, fix]
completed_at: 2026-12-29
---

# P1968: An event is saved at the wrong time when its timezone is not the host's own

## Summary

The host picks a date, a time and a timezone. The form ignores the timezone and reads the time in the browser's own. Someone in Bangkok who enters 15:00 Paris gets an event at 9:00 Paris. The edit form converts back the same way, so it shows 15:00 again and hides the mistake. Filed as INBOX-399.

## Steps to Reproduce

1. With the browser in Asia/Bangkok, open the create event form.
2. Enter 15:00 and choose Europe/Paris. Publish.
3. The event page shows 9:00 in Paris. The edit form shows 15:00.

## Root Cause

`CreateEvent.tsx` and `EditEvent.tsx` build the start with `new Date(`${date}T${time}:00`)`, which JavaScript reads in the browser's timezone. Loading an event into the edit form, and duplicating one, read the clock the same way.

Second defect in the same field: the default is the browser's timezone, but the list holds about 24 zones. A host in an unlisted one (Europe/Berlin) sees the first option, "Midway Island, Samoa", while another value is saved.

## Fix Approach

One pair of helpers turns a date and time in a named timezone into a moment, and back. Create, edit and duplicate use them, and so do the "in the future" checks and the earliest date allowed. The timezone list adds the current value when it is not in it.

## Invariants

- An edit that does not touch date, time or timezone saves the same moment (P1757: fixing a link during an event must always work).
- A time that happens twice when clocks go back is the first of the two, in every timezone. One that is skipped moves forward.
- Events already stored are not changed. One saved at the wrong moment now shows its true time in the edit form, the same as on its page.

## Acceptance Criteria

- [x] Created with the browser in another timezone, 15:00 Europe/Paris is stored as 15:00 in Paris, in winter and in summer.
- [x] The edit form shows the time in the event's timezone.
- [x] Saving an edit with date, time and timezone untouched keeps the stored start.
- [x] Changing only the timezone keeps the clock time and moves the start.
- [x] A duplicated event keeps the original's clock time.
- [x] A timezone missing from the list is shown and selected, not replaced by the first option.
- [x] A date that is no date is refused with a message, and the form stays usable.

## Known limitations

- A timezone known under two names (Kolkata and Calcutta) can appear twice in the list. Both are the same time.
- A start that daylight saving skips is moved forward without a message.

## Evidence

- `src/tests/p1968-event-form-timezone.test.tsx`: 31 of 31 pass. On the old forms 10 of the then 24 fail.
- `e2e/p1968-event-form-timezone.spec.ts`, Chromium set to Bangkok, on TEST at 375, 320 and 1280 px: 15:00 in Paris is stored as 14:00 UTC, shown as 15:00 and offered for editing as 15:00; an unlisted timezone is shown as itself.

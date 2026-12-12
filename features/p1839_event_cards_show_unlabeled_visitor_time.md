---
status: week
type: bug
rank: 411
severity: medium
workstream: events
date_reported: '2026-12-12'
created_date: '2026-12-12'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [events, timezone]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1839: Event cards show the visitor's time without saying so, even for in-person events

## Summary

Cards on `/events` and in the home side rail print the start time in the visitor's browser timezone with no label. An in-person event therefore shows a wrong local time to anyone in another timezone, and disagrees with its own event page.

## Root Cause

`EventCard.tsx` line 95 prints `formatDateShort(eventDate)` and `formatTime(eventDate)`. Both helpers in `src/app/prototypes/events/utils.ts` format with no `timeZone`, so they use the browser's, and the card never reads `event.timezone`. P1833 fixed the event page and `EventRowCompact`, but no page renders `EventRowCompact`.

## Reproduction Steps

1. Set the computer's timezone to Europe/Berlin and restart the browser.
2. Open `/events` and find an in-person event hosted in Asia/Bangkok at 09:00.
3. Open that event's page and compare the two times.

Status: the online half was observed on TEST 2026-12-12 (Berlin host at 10:00, Bangkok visitor: card read `Thu, Dec 17 at 16:00`, no label). The in-person half is read from the code, not yet reproduced.

## Expected Behavior

- In-person card: the event's local date and time.
- Online card: the visitor's time, and the host's time when the offsets differ, as on the event page.

## Actual Behavior

Every card shows the visitor's time, unlabeled. The hike above would read 03:00.

## Affected Files

- `src/app/prototypes/events/components/EventCard.tsx` line 95 (rendered by `EventsList.tsx` and `home-side-rail.tsx`)
- `src/app/prototypes/events/utils.ts`: `formatDateShort` ("Today"/"Tomorrow" are also computed in browser time) and `formatTime`
- `src/app/components/shared/EventRowCompact.tsx`: unused; delete it or render it

## Fix Approach

Use `getEventTimeDisplay` (`event-time-display.ts`, P1833) with `eventLocationState().isOnlineEvent`. Compute "Today"/"Tomorrow" in the displayed timezone. Check other callers of the two helpers before changing them.

[FOUNDER DECISION: card wording and clock style. The card uses 24-hour time, the event page AM/PM.]

## Acceptance Criteria

- [ ] In-person event hosted in Bangkok at 09:00, visitor in Berlin: the card shows 09:00 and the Bangkok date
- [ ] Online event with a different host offset: the card shows the visitor's time and the host's time
- [ ] Same offset: one time
- [ ] "Today"/"Tomorrow" match the timezone of the displayed time
- [ ] Card and event page agree for the same event
- [ ] Browser check of `/events` at 320px, 375px and desktop with a non-host timezone

## Related

- [P1833](done/2026-06-10/p1833_online_event_dual_timezone_display.md)

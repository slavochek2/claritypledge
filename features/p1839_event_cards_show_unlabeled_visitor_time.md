---
status: qa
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
delivery_stage: fix
pipeline_ran: [create-bug, reproduce, fix]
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

Status: the online half was observed on TEST 2026-12-12 (Berlin host at 10:00, Bangkok visitor: card read `Thu, Dec 17 at 16:00`, no label). The in-person half was reproduced on 2026-12-30 by `src/tests/p1839-event-card-time.test.tsx`: 5 of 7 failed on the old card (09:00 in Bangkok read 03:00 for a visitor in Berlin, and "Today" read "Tomorrow").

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

The card takes its zone, time, label and host time from `getEventTimeDisplay` with `eventLocationState().isOnlineEvent`, the event page's rule (P1833). `formatDateShort` and `formatTime` take an optional timezone, so "Today" and "Tomorrow" are counted in the zone of the time shown; callers that pass none behave as before.

- **Words:** the ones approved in P1833 ("your time", then the host's time in brackets). An in-person card adds the event page's "(UTC+7 Bangkok)", also only for a visitor whose clock reads another time: without it "Today at 09:00" would be taken for their own nine o'clock. When the clocks agree the card keeps its one time without a label, as today.
- **Clock:** the card keeps 24 hours, the founder's rule of 2026-10-02 (commit `903cb363f`, "always 24h"). The event page has shown AM/PM since P1833. [FOUNDER DECISION: should the event page go back to 24 hours too?] Nothing here depends on the answer.

**Not changed:** `EventRowCompact` (no page renders it; its tests stay). `PrepPieces`, `RsvpConfirm`, `RoomWayOn` and the meeting room texts also print the visitor's time without saying so; they are shown to people already registered and are a separate question.

**Also in this branch:** `p1757-same-day-and-duplicate.test.tsx` failed in the minutes after midnight (INBOX-457, 503, 516, 586, 649). Its clock is now fixed at noon.

## Acceptance Criteria

- [x] In-person event hosted in Bangkok at 09:00, visitor in Berlin: the card shows 09:00 and the Bangkok date
- [x] Online event with a different host offset: the card shows the visitor's time and the host's time
- [x] Same offset: one time
- [x] "Today"/"Tomorrow" match the timezone of the displayed time
- [x] Card and event page agree for the same event
- [x] Browser check of `/events` at 320px, 375px and desktop with a non-host timezone

## Evidence

- `src/tests/p1839-event-card-time.test.tsx`: 5 failed of 7 on the old card, 10 of 10 now, with three added in review. Every test that touches the card or the shared time functions: 268 of 268.
- `e2e/p1839-event-card-time.spec.ts` on the shared TEST server, visitor in Berlin, host in Bangkok, 375, 320 and 1280 px: 3 of 3. The walk's card reads "at 09:00 (UTC+7 Bangkok)" and its page "9:00 AM"; the call's card reads "at 03:00 your time (09:00 Bangkok, host time)", on two lines, inside the card.
- Midnight test: 2 of 11 fail with the clock at 00:05, 11 of 11 at noon. With both past-start checks in the forms broken, the same 2 fail at noon.

## Related

- [P1833](done/2026-06-10/p1833_online_event_dual_timezone_display.md)

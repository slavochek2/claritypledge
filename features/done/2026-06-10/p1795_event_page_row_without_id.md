---
status: all-done
type: bug
rank: 391
severity: medium
workstream: events
date_reported: 2026-12-07
created_date: 2026-12-07
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [events, sentry, hidden-events, resilience]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: src/tests/p1795-reproduce.test.ts
  root_cause: "event reads accept any truthy row; an id-less row reaches getEventAttendees and classifyLocation. Why the row lacked id is unknown (not reproducible live 2026-12-07, replay expired)"
  confidence: medium
  surfaces_in_scope: [event-slug-read, event-rpc-read, classify-location]
  surfaces_deferred: []
  reproduced_at: 2026-12-07
date_resolved: 2026-12-07
resolution: "event reads return null (not found) for a row without a string id and report its key names to Sentry; classifyLocation accepts a missing location"
completed_at: 2026-12-07
---

# P1795: Event page breaks when the event read returns a row without id

## Summary

A logged-out visitor to a hidden event's page got an event row with no `id` and no `location`, so the attendee query ran with id "undefined" and the page crashed on `location.trim()` (Sentry JAVASCRIPT-REACT-48 and -49).

## Root Cause

Under investigation. What is known:

- Both errors share one trace: 3 events, 2026-12-04 to 12-06, one logged-out visitor (Singapore, Chrome 152, Windows), release `1613a3fb`, page `/events/clarity-hike-wat-pha-lat-2026-11-28-e6df6c` (a hidden event).
- -48: `getEventBySlug` (`events-service-real.ts:352`) called `getEventAttendees(event.id)` with `event.id` undefined, so Postgres returned 22P02.
- -49: `classifyLocation(event.location)` (`location-utils.ts:47`, via `EventLocationRow.tsx:42` and `EventDetail.tsx:807`) read `.trim()` of undefined.
- So `selectEventRowBySlugWith` returned a truthy value that lacked `id` and `location`.
- Ruled out on 2026-12-07: a logged-out direct read returns `[]` (expected for a hidden event). The `get_event_by_slug` RPC with the app's exact select (`*, host:profiles!events_host_id_fkey(...)`) returns a full row. No code in the read path changed after `1613a3fb`. The Sentry replay had expired (404).
- Hypotheses not yet tested: a proxy or translation layer altering the response; the offline read cache serving an old-shaped bundle; an RPC answer shaped differently under some client state.

## Reproduction Steps

1. Open `/events/clarity-hike-wat-pha-lat-2026-11-28-e6df6c` logged out.
2. Not reproduced on 2026-12-07: the page loads.

**Reproduction rate:** rare (3 events, one visitor)

## Expected Behavior

A malformed or empty row reads as "event not found" (or a retryable error), never as a crash, and the malformed answer is reported with enough detail to find the cause.

## Actual Behavior

The attendee query fails with `invalid input syntax for type uuid: "undefined"`, and the page throws `TypeError: Cannot read properties of undefined (reading 'trim')` inside the error boundary.

## Affected Files

- `src/app/data/event-slug-and-group-reads.ts`: `selectEventRowBySlugWith` / `readEventBySlugViaRpc` accept any truthy row
- `src/app/data/events-service-real.ts:352`: attendee fetch with no id guard
- `src/app/prototypes/events/location-utils.ts:47`: `classifyLocation` assumes a string

## Severity

**Medium.** One visitor hit it 3 times. The page is unusable when it happens, and the cause is unknown.

## Fix Approach

Founder-approved 2026-12-07:
1. Treat a row without a string `id` as not found in `selectEventRowBySlugWith` / `readEventBySlugViaRpc`, and report to Sentry which keys the row carried (key names only, no values), so a recurrence explains itself.
2. Make `classifyLocation` tolerate a missing location (empty classification). Keep the href-sanitizing contract (decisions.md, the `classifyLocation`/`RsvpConfirm` href entry).

## Acceptance Criteria

- [x] A row without `id` from either read path shows the not-found state, not a crash (unit test on `selectEventRowBySlugWith` with an id-less row)
- [x] An event with no location renders without error (unit test on `classifyLocation(undefined)`)
- [x] A Sentry event naming the row's keys is sent when an id-less row arrives (`rowWithId` in event-slug-and-group-reads.ts; key names only)
- [x] The hidden event page still loads logged out: the by-slug read tests for P1603 pass unchanged (23/23 with the canary) [post-deploy] open /events/clarity-hike-wat-pha-lat-2026-11-28-e6df6c logged out on prod

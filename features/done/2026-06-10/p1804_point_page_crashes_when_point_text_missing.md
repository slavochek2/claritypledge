---
status: all-done
type: bug
rank: 395
severity: medium
date_reported: '2026-12-08'
created_date: '2026-12-08'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [points, hashtags, crash, sentry]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: src/tests/p1804-reproduce.test.ts
  root_cause: "getPoint accepts a truthy row without a string statement; the embed passes undefined text to stripHashtags, whose maskLinks calls .replace on it. Why the row lacked statement is unknown: the prod row has 752 chars and a live anonymous read returns all 11 fields"
  confidence: medium
  surfaces_in_scope: [point-read-getPoint, hashtag-helpers]
  surfaces_deferred: []
  reproduced_at: 2026-12-08
date_resolved: 2026-12-08
root_cause: "getPoint accepted a truthy row without statement; the embed passed undefined text into the hashtag helpers. Why that visitor got a partial row is unknown (same pattern as P1795)."
resolution: "getPoint treats a row without a string statement as not found and reports its key names to Sentry; stripHashtags/extractHashtags accept missing text."
completed_at: 2026-12-08
---

# P1804: Point page crashes when the point has no text

## Summary

Opening a point page whose point arrives without `text` shows the error screen: `stripHashtags(point.text, tags)` passes `undefined` into `maskLinks`, which calls `.replace` on it (Sentry JAVASCRIPT-REACT-4A).

## Root Cause

Confirmed (canary `src/tests/p1804-reproduce.test.ts`, both cases fail on current code):

- The crash was in the **embed** view (`point-detail-page.tsx`, `isEmbed` branch, `text: point.statement`), for a logged-out visitor, so the read was `getPointWithCounts` → `getPoint` (`points-service-real.ts`), which maps any truthy row.
- A row without `statement` gives `text: undefined`; `stripHashtags` → `maskLinks` calls `.replace` on it (the exact Sentry error).

Ruled out on 2026-12-08: the prod row has its statement (752 chars); an anonymous REST read with the app's exact select returns all 11 fields, including `statement`. So why that visitor got a partial row is unknown. It matches P1795 (event row without `id`): also a logged-out visitor in Singapore on Chrome/Windows, also not reproducible live, so a proxy or translation layer is the leading untested guess.

## Reproduction Steps

1. Anonymous visitor, Chrome 125 on Windows (as in Sentry; browser likely irrelevant).
2. Open `https://claritypledge.com/point/ba8d7e91-cbca-4501-930f-cb456891c848`.
3. Observe: the error boundary replaces the point card; Sentry logs `TypeError: Cannot read properties of undefined (reading 'replace')`.

**Reproduction rate:** 1 event on 2026-12-07 16:33 UTC; not yet reproduced locally.

## Expected Behavior

The point page renders. A point without text shows the rest of the card (author, positions, links) and no crash; whether an empty point should display a placeholder is [FOUNDER DECISION: placeholder wording, or render nothing for the text].

## Actual Behavior

The page's point card crashes into the error boundary; the visitor sees no point.

## Affected Files

- `src/app/components/social/point-card-with-links.tsx:154` — `stripHashtags(point.text, tags)` with no guard
- `src/lib/utils.ts:197-245` — `maskLinks` / `tagsInText` / `stripHashtags` assume a string
- Suspected: the `/point/:id` data fetch and its mapping in `src/app/pages/point-detail-page.tsx`

## Severity

**Medium** — one page fully breaks for an affected point, but only one event so far and other points render.

## Fix Approach

1. Mirror P1795: `getPoint` treats a row without a string `statement` as not found, and reports its key names (never values) to Sentry so a recurrence explains itself.
2. Make the hashtag helpers total: treat a non-string `content` as `''` in `stripHashtags` / `extractHashtags` (one guard at the entry points), so any other caller with a missing text cannot crash a page. Check other `stripHashtags(` call sites for the same pattern.

No entry in `docs/decisions.md` rejects a guard here (grep `stripHashtags`, `maskLinks`: only P1660's tag-rule decisions, unrelated).

## Acceptance Criteria

- [x] `/point/ba8d7e91-cbca-4501-930f-cb456891c848` (or a local point with null text) renders without the error screen — a row without statement now reads as not found (unit test); the embed's not-found state renders "Point not found" locally (localhost:6110, w10) [post-deploy: open the prod embed of that point]
- [x] A point row without `statement` reads as not found and reports only its key names to Sentry — `src/tests/p1804-reproduce.test.ts`, 4/4 pass
- [x] A unit test: `stripHashtags(undefined)` and `extractHashtags(undefined)` return without throwing — same file
- [x] No console errors on the point page — local embed: no script errors; only the database's normal 406 for a missing row (same on main)

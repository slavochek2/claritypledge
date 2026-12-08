---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1804: Point page crashes when the point has no text

## Summary

Opening a point page whose point arrives without `text` shows the error screen: `stripHashtags(point.text, tags)` passes `undefined` into `maskLinks`, which calls `.replace` on it (Sentry JAVASCRIPT-REACT-4A).

## Root Cause

Crash mechanism (confirmed from the Sentry stack trace, release `a642fa62`): `PointCardWithLinks` (`src/app/components/social/point-card-with-links.tsx:154`) calls `stripHashtags(point.text, tags)`. With `tags` empty, `stripHashtags` → `extractHashtags` → `tagsInText` → `maskLinks(content)`, and `content.replace(LINK_SPAN, …)` (`src/lib/utils.ts:202`) throws on `undefined`.

Why `point.text` is undefined is **under investigation**: either the point row really has no text (data gap), or the fetch/mapping for `/point/:id` drops the field for some shape of point. UNVERIFIED either way; `/reproduce` should read the prod row for the point below (read-only) and the mapping code.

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

1. Find why `text` is missing (data vs mapping) and fix that at the source if it is a mapping bug.
2. Make the hashtag helpers total: treat a non-string `content` as `''` in `stripHashtags` / `extractHashtags` (one guard at the entry points), so any other caller with a missing text cannot crash a page. Check other `stripHashtags(` call sites for the same pattern.

No entry in `docs/decisions.md` rejects a guard here (grep `stripHashtags`, `maskLinks`: only P1660's tag-rule decisions, unrelated).

## Acceptance Criteria

- [ ] `/point/ba8d7e91-cbca-4501-930f-cb456891c848` (or a local point with null text) renders without the error screen
- [ ] The cause of the missing text is named in this spec (data gap or mapping), with evidence
- [ ] A unit test: `stripHashtags(undefined)` and `extractHashtags(undefined)` return without throwing
- [ ] No console errors on the point page

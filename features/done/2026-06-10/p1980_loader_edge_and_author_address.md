---
status: all-done
type: bug
rank: 475
severity: low
workstream: C1
date_reported: '2026-12-16'
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [ui, loading, seo]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-29
---

# P1980: A white strip beside the dark loading screen, and an author's address search engines cannot follow

## Summary

1. On a computer whose scrollbars always show, the dark loading screen left a white strip, 15 px wide, at the right edge. It showed in dark mode, and on the way into a meeting in every mode.
2. A story page's search data gave its author's page as `/p/name`. A search engine needs the full address.

## Root Cause and Fix

1. The page keeps space for a scrollbar at all times (`scrollbar-gutter` in `src/index.css`). That space is outside the loading screen, and the page behind it is white. While the loading screen is up, the page now has its colour. It fades with the loading screen. It is a rule in `index.html`, so no code has to take it away again.
2. The address was written as given. It now follows the rule P1973 made for pictures: a path on this site gets the site's address in front.

## Expected vs Actual

- **Expected:** one colour from edge to edge; a full address.
- **Actual:** see the summary.

## Affected Files

- `index.html`
- `src/app/components/seo-values.ts`, `src/lib/site-image-url.ts` (its description only)

## Invariants

- Once the app has drawn, the page's colour is as before.

## Risks / Non-Goals

- A browser without `:has()` keeps the strip and is otherwise as before.
- On phones scrollbars take no space, so nothing changes there.

## Acceptance Criteria

- [x] In dark mode, and on the way into a meeting in both modes, the right edge has the loading screen's colour.
- [x] In light mode it stays white, and once the app has drawn the page's own colour is back.
- [x] A story's search data gives the author's full address; an address on another site stays as it is; no address stays no address.

## Evidence

- `e2e/p1980-loading-screen-edge.spec.ts` reads the painted pixels with scrollbars showing: 4 of 4. On the old page three fail, and light mode passes.
- `src/tests/p1973-reproduce.test.ts`: one test added; it fails on the old code.

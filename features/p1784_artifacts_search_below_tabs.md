---
status: qa
type: change-request
disclosure: public
drafted_by: opus
exec_model: opus
exec_effort: medium
rank: 1000109
changes: p1782
chain_root: p1545
tags:
  - redesign
  - p1782
  - artifacts
created_date: 2026-12-04
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
---

# P1784: Artifacts search opens below the tabs, not over them

> **Redesign of:** [P1782: Artifacts opens with its two tabs, and search covers everything](done/2026-06-10/p1782_artifacts_tabs_first_search_all.md)
> **What was wrong:** opening search replaced the whole first row with the field. The Canvases/Letters tabs and the New button disappeared until search closed.

## Operating Mode

An incremental correction to P1782. P1782 is shipped history. Only the placement of the search field changes.

## Problem Statement

The founder sent a screenshot of the open search field.

> Founder framing, verbatim: *"clicking on search icon overshadows everything, overshadows the action in Canvas, that switcher between Canvas and others and so on. I guess that needs change now."*

## Jobs To Be Done

- **Preserved from P1782:** find any canvas or letter by title from one field; the tabs lead the page.
- **Corrected:** switching tab and starting something new stay one tap away while searching.

## Current State

```
search closed:  [Canvases • Letters]          (search) [+ New]
search open:    [ Search titles ....................... x ]
```

## Root Cause

`artifacts-header.tsx` rendered the field in place of the search icon and the New button, and set `hidden` on the tabs while search was open, because results span both tabs.

## Redesign

```
search open:    [Canvases • Letters]          (search*) [+ New]
                [ Search titles ....................... x ]
                results from every list, or the open list while empty
```

- The first row never changes. The search icon shows as pressed while the field is open, and clicking it again closes search.
- The field opens on its own row below the first row.
- Choosing a tab while searching closes search and opens that tab (a tab is a request to see that tab). [FOUNDER DECISION: close search on tab choice — the alternative is to keep the query and leave the results unchanged, which makes the tab look broken]

## Predecessor Sections Superseded

| Section | P1782 said | Status | Replaced by |
|---------|-----------|--------|-------------|
| Redesign | "Opening search fills the row, and the tabs come back when it closes" | Superseded | Redesign above |
| AC "Closing search brings back the same tab and list…" | focus returns to the search button | Kept, plus: a tab chosen while searching keeps focus | AC 4 |

## Invariants

Carried from P1782: one `h1` "Artifacts" for screen readers; the row fits at 1440, 375 and 320px with both dots; search covers all six lists; no "nothing matches" while a list loads.

## What Stays the Same

Search scope, results, row layout when search is closed, the New flows, data loading.

## Surfaces in Scope

**In scope:** `src/app/pages/artifacts/artifacts-header.tsx`, `src/app/pages/artifacts/artifacts-page.tsx`, their unit tests, `e2e/p1782-artifacts-row.spec.ts`.
**Out of scope:** everything else on the page.

## Acceptance Criteria

- [x] With search open, the tabs, the search icon and the New button stay on the first row; the field is on a row below it
  *Evidence: unit test "the tabs and New keep their row (P1784)"; e2e at 1440, 375 and 320px checks the field sits below the row and the row (tabs, search, New canvas) still fits, 6 of 6 passed. A control with P1782's header failed at that check.*
- [x] Choosing a tab while searching closes search and shows that tab
  *Evidence: unit test "choosing a tab while searching closes search"; with the close removed from the tab handler it failed.*
- [x] The search icon reads as pressed while search is open and closes it when clicked again
  *Evidence: unit test asserts `aria-pressed="true"`; the icon's click calls close while open (artifacts-header.tsx).*
- [x] Closing search by the field's close button or Escape returns focus to the search icon
  *Evidence: unit tests "closing by click / Escape … returns focus" pass unchanged.*
- [x] All existing tests for P1782 still pass, except the one that pinned the hidden tabs
  *Evidence: 218 Artifacts unit tests pass; one P1782 test (tabs and New give their row to the field) was rewritten to the new rule. The e2e row check now waits for fonts before measuring, after one 320px run under heavy machine load failed and then passed unchanged.*

## Review

Three rounds. Round 1, Gemini and Codex: both found that choosing the open tab while searching did nothing (fixed: each tab closes search on click). Codex found that the visible tabs pointed at panels that were not on the page during search (fixed: results render inside the open tab's panel), and that the browser row check depended on the canvas drafting flag (fixed). Tests were added for closing by the icon and for focus staying on the chosen tab. Rounds 2 and 3: Gemini, clean. Codex was not scheduled for round 2 and hit its usage limit in round 3. Accepted: the results panel is named after the open tab, and New sits between the search icon and the field in tab order.

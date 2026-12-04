---
status: qa
type: change-request
disclosure: public
drafted_by: opus
exec_model: opus
exec_effort: medium
rank: 1000110
changes: p1784
chain_root: p1545
tags:
  - redesign
  - p1784
  - artifacts
created_date: 2026-12-04
delivery_stage: dev
pipeline_ran: [change-request, dev]
---

# P1792: Artifacts search sits open in the row on desktop

> **Redesign of:** [P1784: Artifacts search opens below the tabs, not over them](done/2026-06-10/p1784_artifacts_search_below_tabs.md)
> **What was wrong:** on desktop there is room in the first row for a search field, but P1784 still hid it behind an icon and then opened it on a second row. One click and a layout jump bought nothing.

## Operating Mode

Incremental correction to P1784. P1784 is read-only shipped history.

## Problem Statement

> Founder framing, verbatim: *"Why does it show below? I thought it would be just expanding a bit to the left. I mean, there is space to the left. Why is it not just open? You need to click and then it makes it like opening. It could be just sitting there without complication."*

The founder's screenshot marks a field between the tabs and New canvas, in the same row.

## Jobs To Be Done

- **Preserved from P1784:** search covers every list of both tabs; the tabs and New stay in reach while searching; choosing a tab ends the search.
- **Corrected:** on desktop, search is ready to type into without a click first.

## Current State

All widths: a search icon in the row; clicking it opens a field on its own row below.

## Root Cause

P1784 fixed the overlap for the narrowest width (320px, where the row has no room) and applied the same layout everywhere. Desktop has room for the field itself.

## Redesign

```
640px and up:   Canvases  Letters        [🔍 Search titles     ] [+ New canvas]
below 640px:    Canvases  Letters                          🔍 [+]   (as P1784)
```

One field either way, chosen by width (`useMediaQuery('(min-width: 640px)')`), so screen readers never meet two. Typing starts the search; ✕ (shown once there is text) or Escape empties it; choosing a tab empties it.

## Predecessor Sections Superseded

| Section | P1784 said | Status | Replaced by |
|---|---|---|---|
| Redesign | the field opens on its own row below | Superseded from 640px up | Redesign above |

## Invariants

- The tabs and New never leave the row while searching (carried from P1784).
- The row fits at 320px, 375px and desktop with nothing scrolling sideways (carried from P1782).

## What Stays the Same

Search results, data loading, the narrow-width icon and row, the New buttons and dialog.

## Surfaces in Scope

**In scope:** `src/app/pages/artifacts/artifacts-header.tsx`, its page test, `e2e/p1782-artifacts-row.spec.ts`.
**Out of scope:** search results, other pages' headers.

## Acceptance Criteria

- [x] From 640px the field is in the row with no icon; typing searches every list. Evidence: unit test "shows the field in the row with no icon, and typing searches every list"; e2e desktop screenshot `search-desktop.png` shows the field between the tabs and New canvas.
- [x] ✕ and Escape empty the field and bring the list back; the field stays. Evidence: unit test "Clear and Escape empty the field…".
- [x] Choosing a tab while searching empties the field and opens that tab. Evidence: unit test "choosing a tab while searching empties the field…".
- [x] Below 640px nothing changes from P1784. Evidence: all 190 earlier Artifacts tests pass unchanged (they run narrow); e2e 375 and 320 pass.
- [x] The row fits at desktop, 375px and 320px. Evidence: `npx playwright test e2e/p1782-artifacts-row.spec.ts`: 3 passed.
- [x] Regression control: with the wide query made unmatchable, the 3 new tests fail (3 failed), and pass when restored.

## Review

Six rounds, Gemini and Codex each round (GLM skipped: unknown disclosure state; Opus not triggered by the planner). Reports received: 12 of 12.

- Round 1: focus lost after ✕ (MEDIUM), emptied field kept search open (MEDIUM), padding reserved for an absent ✕ (LOW). All fixed, with tests.
- Round 2: focus lost on an idle resize across 640px (MEDIUM); the row was not tested at 640px (LOW). Both fixed; the e2e now covers 640px.
- Round 3: a resize could pull focus into search when nothing had focus (MEDIUM). Fixed: focus moves only if a search control held it, read during render before the swap.
- Round 4: a focused ✕ lost focus on resize (MEDIUM). Fixed.
- Rounds 5 and 6: both reviewers, no HIGH or MEDIUM.
- Accepted LOW: the no-results "Clear search" button leaves search mode open (the field is empty; nothing visible is wrong on desktop).
- Controls: the new tests failed against each earlier header version and passed after each fix.

---
status: qa
type: change-request
disclosure: public
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 1000108
changes: p1545
tags:
  - redesign
  - p1545
  - artifacts
created_date: 2026-12-04
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
---

# P1782: Artifacts opens with its two tabs, and search covers everything

> **Redesign of:** [P1545: Feed home again, Chats and Artifacts in the menu](done/2026-06-10/p1545_menu_and_artifacts.md). P1545 already names P1582 in `superseded_by`; that link stays.
> **What was wrong:** Search and the New button sat above the Canvases and Letters tabs, as if they worked the same for both. The New button changes with the tab. Search looked only in the open list, though its label said "Search artifacts". The large title and the blue button drew the eye before the tabs did.

## Operating Mode

> This spec is an **incremental correction** to P1545, not a greenfield design. P1545 is **read-only shipped history**.

## Problem Statement

Founder, 2026-12-04:

> "the tabs are below the button new canvas and search. Is it fine or not fine?"

> "the fact that we have two types of artifacts canvases and letters is maybe not so visible"

A person in Letters > Drafts who searches for a letter they already sent is told nothing matches.

P1545's problem (letters and canvases need one home) still holds.

## Jobs To Be Done

- **Preserved:** keep everything I make and receive in one place; see what is new.
- **Corrected:** see at once that there are two kinds of things; find an item by its title without knowing its list.
- **New:** none.

## Current State

```
Artifacts                [search] [+ New letter]
Canvases   Letters
(Drafts) (Sent) (Received)
```

## Root Cause

- `artifacts-page.tsx` drew the header (title, search, New) before the tabs.
- `ListBody` filtered one list only: `filterByQuery(data.rows, query)`.
- P1545 said "New lives in the tab", but only the button's behavior moved. Its place did not.

## Redesign

Founder approved option C with search over everything, 2026-12-04 ("ok do then rview, ship kdd comit").

```
Canvases   Letters       [search] [+ New letter]
(Drafts) (Sent) (Received)
```

Search open:

```
[ Search titles                              x ]
Hello Tom
Letters · Sent · To Tom · 1 of 2 finished
Sales map
Canvases · Mine · Edited on Nov 17
```

- The "Artifacts" title stays for screen readers only, as on Feed and Chats.
- Opening search fills the whole row. Tabs and New come back when it closes. Agent call: results span both tabs, so a lit tab would be false, and three things do not fit on a phone.
- Until something is typed, the current list stays as it is.
- Results name their tab and list in the meta line, newest first.
- New button label: full from 640px, "New" from 360px, "+" below. Its spoken name never changes.

## Predecessor Sections Superseded

| Section | P1545 said | Replaced by |
|---|---|---|
| Split by kind | "**Search** covers the current list only." | Search covers every list |
| Resolved Decisions | "The title and the New artifact button stay; the field expands where the icon was." | The field fills the row |
| Page chrome | Title "Artifacts" | Screen-reader title; tabs lead |

## Invariants

- A search never says nothing matches while a list is still loading, and says when a list could not be loaded.
- The new-item dot on a tab, list or row works as before.

## What Stays the Same

Tabs, lists, row actions, addresses, the live invite above the tabs, who can read what. No database change.

## Surfaces in Scope

**In:** `src/app/pages/artifacts/` (header, page, row, New canvas button, search results, tests).
**Out:** Feed, Chats, Events, the canvas page, the letter pages, the menu.

## Acceptance Criteria

- [x] Canvases and Letters, search and New share the first row; the page keeps one `h1` "Artifacts" for screen readers
  *Evidence: unit test "tabs, search and New share the header row; the h1 is for screen readers only"; e2e checks the tab and search sit on one line at 1440, 375 and 320px.*
- [x] The row fits with no sideways scroll at 1440, 375 and 320px, on both tabs, with both dots showing
  *Evidence: `e2e/p1782-artifacts-row.spec.ts` 6 of 6 passed (2 repeats, no retries). The Letters dot is real; the Canvases dot and New canvas are same-size stand-ins (this test account has canvas drafting off). A deliberately too-wide control run failed, so the check can fail. Tab text is 14px below 360px to fit.*
- [x] Searching from any list finds titles in all six lists, and each result names its tab and list
  *Evidence: unit test "finds a title from every list, and each result names its tab and list" (6 lists); e2e finds a Letters draft from the Canvases tab.*
- [x] Opening search on Letters also loads the canvases
  *Evidence: unit test "opening search on Letters loads the canvases".*
- [x] While a list loads, no "nothing matches" line shows; a list that failed shows the retry line
  *Evidence: unit tests "never says nothing matches while a list is loading", "a list that failed adds the retry line", "with a list failed, no match is not claimed as final".*
- [x] Closing search brings back the same tab and list, clears the text, and returns focus to the search button
  *Evidence: unit tests "closing by click / Escape brings back the same tab and list...".*
- [x] Other Artifacts behavior is unchanged: its existing tests pass, except those that pinned the superseded rules above
  *Evidence: the full suite ran in the pre-commit check (all passed); 7 old tests were rewritten, each pinning a superseded rule (search in one list, title and New stay while searching, old label breakpoints).*

## Review

Three rounds (P1505). Round 1: Gemini, GLM; round 2: Gemini, GLM; round 3: Gemini. Codex failed all three (usage limit). One serious finding, fixed: the row-fit test missed the widest case, and the stronger check found the 16px tabs overflowed at 320px. Open, unverified: Gemini says VoiceOver and Firefox may not name the list panel while the tabs are hidden during search; the accessible-name rules say they should, and only Chromium was tried.

[FOUNDER DECISION: placeholder copy — "No canvases or letters match “…”." and, with a list failed, "No match for “…” in what loaded."]

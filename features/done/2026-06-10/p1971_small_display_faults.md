---
status: all-done
type: bug
rank: 473
severity: low
workstream: C1
date_reported: '2026-12-29'
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [ui, events, feed, letters, agreements]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-29
---

# P1971: Small display faults found by looking at every main page

## Summary

On 2026-12-29, 35 pages were photographed at 320, 375 and 1280 px, signed in and out, and read by an independent reviewer. This spec fixes the faults that need no wording or product decision.

## Root Cause and Fix

| What a person saw | Cause | Fix |
|---|---|---|
| Feed: "2mo ago" broken over two lines beside a long role | role and age share a row and both shrink | the role wraps like running text; the dot, the age and the icon stay together after it |
| Event page at 320 px: the end time and timezone ran out of the card | the two were one unbreakable piece, wider than the card | they still move down together, and the timezone wraps inside the card when it is too long |
| Empty Drafts: "New" alone on its own row in the middle of the sentence | the line was laid out as a column, so each piece of the sentence was its own row | plain centred text |
| Share a Story: "visible on your profile" said twice | the second half was passed as a reason | it is passed only when there is a reason to give |
| Partner agreement on a desktop: the name field cut its hint | field 200 px wide, hint 208 px | 240 px, and never wider than the line it sits on |
| Agreement: hints, small labels and the counter too faint to read | 30% to 50% ink on cream | 65%, enough contrast for small text; the sample terms 50%, so they do not look already filled in |
| Editing an event: Cancel looked as strong as Save Changes | a bordered button for backing out | the quiet style of design rule 3 |
| Event page: "Add to Calendar" 32 px high | small size with hand-typed colours | the standard outline button, 40 px |
| "Page not found" had no main heading | `h2` without an `h1` | `h1` |

## Expected vs Actual

- **Expected:** text stays whole and inside its box, says a thing once, and can be read.
- **Actual:** see the table.

## Affected Files

- `src/app/components/feed/feed-story-card.tsx`
- `src/app/prototypes/events/components/`: `EventDetail.tsx`, `EditEvent.tsx`
- `src/app/pages/`: `artifacts/artifacts-page.tsx`, `create-story-page.tsx`, `story-detail-page.tsx`, `not-found-page.tsx`
- `src/app/components/agreements/agreement-certificate.tsx`

## Invariants

- A timezone label never breaks at its minus sign (P1476), and it starts on the end time's line (P1833).

## Risks / Non-Goals

- Not a fault: the event buttons with a hand-typed `blue-500` look right. The theme maps it to the same blue as the standard button (P1308).
- ACCEPT: "(optional)" on the pledge form is as faint as the agreement's hints were. Another branch (P1945) is changing that file now.

## Acceptance Criteria

- [x] Event page at 320 and 375 px: the time line stays inside the card, the end time and the start of its timezone share a line, "Add to Calendar" is 40 px high.
- [x] Feed at 320 and 375 px: "2mo ago" is on one line after a long role, with its dot.
- [x] Empty Drafts reads as one sentence on one line at 375 px.
- [x] Share a Story says who can see it once.
- [x] Adding a point to a story says who can see it once.
- [x] Partner agreement: at 1280 px the name field is wider than its hint; at 320 px it stays inside its line; the hint is at 65% ink.
- [x] Editing an event: Cancel has no border beside Save Changes.
- [x] "Page not found" is the page's main heading.

All are in `e2e/p1971-small-display-faults.spec.ts` (11 tests). Each fails on the old code.

The P1476 test looked for the whole label in one unbreakable element, which is what ran out of the card at 320 px. It now checks that the end time and "(UTC-7" are unbreakable and that the city follows. It fails when the offset may break and when the city is missing.

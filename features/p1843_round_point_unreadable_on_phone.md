---
status: week
type: bug
rank: 414
severity: high
workstream: calls
date_reported: '2026-12-14'
created_date: '2026-12-14'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [calls, listening-game, mobile, layout]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: e2e/p1843-round-point-readable.spec.ts
  root_cause: "The point's area is the only part of the round panel that may shrink, and the pinned tiles above take their height from the camera picture, so the point gets what is left, down to nothing"
  confidence: high
  surfaces_in_scope: [listener answering, speaker waiting, both sliders live, pinned tiles with an upright camera]
  surfaces_deferred: []
  reproduced_at: 2026-12-14
---

# P1843: On a phone, the point of a listening round cannot be read

## Summary

> Founder, 2026-12-14, on an annotated screenshot of a call at 370x674: "impossible to see in narrow"

In a listening round on a phone, opening the point shows only a strip of it, while the person is asked how well they
understand it. With a camera held upright, the whole round panel is pushed off the screen.

## Root Cause

Two causes, both measured on the gate fixture (`/tree/_gate/listening-game?kind=dm&video=1&point=1`):

1. `ListeningRoundThreadView.tsx`: the topic area (`min-h-0 overflow-y-auto`) is the only child that may shrink; the
   question, slider and Submit are `shrink-0`. The opened card gets what is left. After both answers,
   `listening-round-info` in `ListeningRoundSections.tsx` does the same. Closed, even the one line is cut: the P1767 test
   "375x667: the Listener of a round about a point has Submit on screen" fails on main (line 86% visible).
2. `call-tile.tsx`, `CompactPinnedTile`: the video is in the normal flow with no fixed height around it, so the tile takes
   the picture's shape. At 375 px wide a 640x360 camera makes tiles 126 and 113 px tall; a 360x640 one makes both 332 px,
   and the round panel is left 1 px. An upright phone sends 360x640 (P1806).

## Invariants

- The closed point stays one line, so the slider and Submit are on screen (P1767).
- On a wide and tall window the card is always shown and scrolls in its own area, with the actions on screen (P1778).

## Reproduction Steps

1. Be in a one-on-one call on a 370x674 screen, with a round about a point, as the Listener.
2. Tap the point's line.
3. Only a strip of the card shows; it can only be read through that strip.
4. With a camera held upright, the round panel is not visible at all once the round is live.

**Reproduction rate:** 100% on the fixture.

## Expected Behavior

Founder-approved, 2026-12-14: opened, the point shows in full and the whole panel scrolls; Submit may move below the
screen until the point is closed. Closed, its one line is always whole.

## Actual Behavior

With a landscape camera, the opened card shows 40 to 141 of its 229 px across the four sizes and three states, except at
390x844 while the Speaker waits, where it fits.

## Affected Files

- `src/app/pages/chat/call/ListeningRoundThreadView.tsx`: topic area
- `src/app/pages/chat/call/ListeningRoundSections.tsx`: `listening-round-info`
- `src/app/components/calls/call-tile.tsx`: `CompactPinnedTile`

## Severity

**High**: on a phone people rate their understanding of a point they cannot read.

## Fix Approach

While the point is open, its area stops shrinking and stops scrolling on its own, so the panel scrolls as one. Closed, the
area keeps at least the line's height. In the pinned tile the video fills a box whose height the role card sets.

The draft's picker (`ListeningTopicPicker`) has its own height for the opened card and is not changed.

## Acceptance Criteria

- [ ] At 370x674, 375x667, 320x640 and 390x844, in all three states, the closed line is whole and the opened card shows in
      full; Submit or the slider is reachable by scrolling.
- [ ] An upright camera gives the same tile heights as a landscape one, and the point's line and the slider are on screen.
- [ ] The P1767 layout tests pass, including the one that fails on main today.
- [ ] Wide windows look as before.

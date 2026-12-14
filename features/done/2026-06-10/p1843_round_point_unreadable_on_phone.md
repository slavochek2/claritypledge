---
status: all-done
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
date_resolved: '2026-12-14'
root_cause: the topic area was the only part of the round panel allowed to shrink, and an upright camera set the height of the pinned tiles
pipeline_ran: [create-bug, reproduce, fix, finish, ship]
reproduce_artifact:
  test_file: e2e/p1843-round-point-readable.spec.ts
  root_cause: "The point's area is the only part of the round panel that may shrink, and the pinned tiles above take their height from the camera picture, so the point gets what is left, down to nothing"
  confidence: high
  surfaces_in_scope: [listener answering, speaker waiting, both sliders live, pinned tiles with an upright camera]
  surfaces_deferred: []
  reproduced_at: 2026-12-14
completed_at: 2026-12-14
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

- [x] At 370x674, 375x667, 320x640 and 390x844, in all three states, the closed line is whole and the opened card shows in
      full; Submit or the slider is reachable by scrolling. At 320x640 with both sliders live, the closed line is one scroll
      away (P1767). _Evidence: `e2e/p1843-round-point-readable.spec.ts`, 12 cases; with the open rule removed, 11 of the
      then 15 tests fail._
- [x] An upright camera gives the same tile heights as a landscape one, and the point's line and the slider are on screen;
      at 320x640 the slider is one scroll away with either camera. _Evidence: 3 cases; they fail with the tile change removed._
- [x] The P1767 layout tests pass, including the one that failed on main. _Evidence: with the new spec, 116 passed._
- [x] Wide windows look as before: the card scrolls in its own area, also after a short window is enlarged. _Evidence: the
      resize case, and the P1767 cases at 768 to 1440 px wide._
- [x] Browser check owed: the Listener's answering screen on a real Android phone. _Seen 2026-12-14 on the phone's Chrome, 360x643
      visible: `phone-check-android.mjs ... --expect leave` exit 0, the red button is inside the visible area (583 to 631 of
      643), tiles and round panel are on screen. The point's text was empty there because the page ran without the
      tests' stand-in data. Not looked at on the phone: the opened point._

## Not fixed here

The same report asked why a tile "turns black when selecting a card". Not reproduced: in a real two-person call on TEST with
stand-in cameras, all tiles kept their picture from before the card to the live round. Both accounts used one Mac
camera, in two browser windows, so a shared camera is the leading guess, unproven.

At 360x643 with the point closed, Submit ends 27 px below the panel's edge, one short scroll away. On main it was 232 px
below with an upright camera; with a landscape one it was on screen, but the point's line was not visible at all.

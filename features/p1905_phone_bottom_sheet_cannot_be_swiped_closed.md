---
status: in-progress
type: bug
rank: 444
severity: medium
date_reported: '2026-12-23'
created_date: '2026-12-23'
drafted_by: sonnet
exec_model: opus
exec_effort: high
tags: [mobile, drawer, gesture]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: e2e/p1905-reproduce.spec.ts
  root_cause: "The phone branch of DrawerContent draws a grab handle but has no touch or pointer handlers"
  confidence: high
  surfaces_in_scope: [tools-sheet, ios-install-drawer]
  surfaces_deferred: []
  reproduced_at: 2026-12-23
  fix_shape: open
  fix_shape_why: "use vaul on phones vs add drag-to-close to the plain phone branch"
---

# P1905: A phone bottom sheet cannot be swiped closed

## Summary

On a phone, the Tools sheet shows a drag handle but swiping down does nothing. Only a tap outside closes it.

> Founder: "on mobile closing tools is not boopoisble thorugh slide down - only by lcikcing outside of the dreawer"

## Root Cause

Confirmed by the failing test (real touch events at 375x667 in Chromium): `DrawerContent` in `src/components/ui/drawer.tsx` has a phone branch (touch and under 768px wide, or `forceSheet`) that renders a plain fixed `div` in a portal. It draws the drag handle when `dismissible`, and has no touch or pointer handlers. The `vaul` library, which has the gesture, is used only on the other branch.

`event-links-sheet.tsx` passes `forceSheet`, so the Tools sheet takes the plain branch at every width where it is shown.

## Invariants

- A drawer with `dismissible={false}` (the rating drawers in the live view) stays impossible to close by gesture.
- A list inside the sheet still scrolls. A downward swipe on a scrolled list scrolls it and does not close the sheet.
- The Tools sheet still opens when controlled by `open` with no `DrawerTrigger` (P1179), and stays inside the screen on a short phone (P1310).
- A transparent overlay stays click-through (decisions.md, the `bg-transparent` overlay entry).

## Reproduction Steps

1. On a phone, open the app.
2. Open Tools.
3. Put a finger on the grey handle and swipe down.
4. The sheet does not move and stays open.

**Reproduction rate:** 100% in emulation (first run and retry). Not yet checked on a real phone.

## Surface Audit

- In scope: the Tools sheet and the iOS install drawer (same phone branch, dismissible).
- Unchanged: the live rating drawers (`dismissible={false}`).
- Not affected: the Me sheet and the canvas share sheet are dialogs styled as bottom sheets. They draw no grab handle, so they promise no swipe.

## Expected Behavior

The sheet follows the finger and closes when dragged far or fast enough. A short drag snaps back.

## Actual Behavior

Nothing moves. Tapping the dark area outside closes the sheet.

## Affected Files

- `src/components/ui/drawer.tsx`: the phone branch of `DrawerContent`.
- `src/app/components/layout/event-links-sheet.tsx`: Tools sheet, `forceSheet`.
- `src/app/components/pwa/ios-install-drawer.tsx`: dismissible drawer on the same branch, so affected too.
- `src/app/components/partners/live-mode-view.tsx`: same component, `dismissible={false}`, must not change.

## Severity

**Medium**: tapping outside still closes the sheet, but the handle promises a gesture that does not work.

## Fix Approach

First check whether `vaul` can serve the phone branch. The P1179 note in `drawer.tsx` says a controlled `open` with no trigger never opened on the `vaul` branch at desktop width; verify that on a phone before relying on it either way. If it fails, add drag-to-close to the plain branch, starting from the handle and header, or from the list only when it is scrolled to the top.

## Acceptance Criteria

- [ ] On a phone, dragging the Tools sheet down by its handle closes it
- [ ] A short drag snaps the sheet back and leaves it open
- [ ] Scrolling a long tab inside the sheet does not close it
- [ ] Tap outside still closes the sheet
- [ ] The live rating drawers cannot be swiped away
- [ ] The iOS install drawer can be swiped closed
- [ ] Regression test passes: `e2e/p1905-*.spec.ts`
- [ ] Checked on a real phone or the iOS Simulator

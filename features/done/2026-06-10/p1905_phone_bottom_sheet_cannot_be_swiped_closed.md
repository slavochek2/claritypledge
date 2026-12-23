---
status: all-done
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
date_resolved: 2026-12-23
root_cause: "The phone branch of DrawerContent drew a drag handle but had no gesture handlers"
resolution: "Dismissible drawers use vaul on phones; only dismissible={false} drawers keep the plain panel"
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: e2e/p1905-reproduce.spec.ts
  root_cause: "The phone branch of DrawerContent draws a grab handle but has no touch or pointer handlers"
  confidence: high
  surfaces_in_scope: [tools-sheet, ios-install-drawer]
  surfaces_deferred: []
  reproduced_at: 2026-12-23
spec_review_hash: 86510ef977a6fb61788c042f18ed1fc9a04a1e70cf4060e8c7e0db2aa98cabab
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-23
---

# P1905: A phone bottom sheet cannot be swiped closed

## Summary

On a phone, the Tools sheet shows a drag handle but swiping down does nothing. Only a tap outside closes it.

> Founder: "on mobile closing tools is not boopoisble thorugh slide down - only by lcikcing outside of the dreawer"

## Root Cause

Confirmed by the failing test (real touch events at 375x667 in Chromium): `DrawerContent` in `src/components/ui/drawer.tsx` has a phone branch (touch and under 768px wide, or `forceSheet`) that renders a plain fixed `div` in a portal. It draws the drag handle when `dismissible`, and has no touch or pointer handlers. The `vaul` library, which has the gesture, is used only on the other branch.

`event-links-sheet.tsx` passes `forceSheet`, so the Tools sheet takes the plain branch at every width where it is shown.

## Invariants

- A drawer with `dismissible={false}` (the rating drawers in the live view) has no gesture, no handle and no tap-to-close, and renders as before.
- A list inside the sheet still scrolls. A downward swipe on a scrolled list scrolls it and does not close the sheet. With the list at its top, pulling down drags the sheet and can close it.
- The Tools sheet opens when controlled by `open` with no `DrawerTrigger` (P1179), at phone and tablet widths, and stays inside the screen on a short phone (P1310).
- A transparent overlay on a non-dismissible drawer stays click-through (decisions.md, the `bg-transparent` overlay entry). No dismissible drawer uses a transparent overlay.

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

Dismissible drawers use `vaul` at every width; on a phone only `dismissible={false}` drawers keep the plain panel. The library already handles drag, flick, list scroll against drag, and sets `touch-action: none` on the sheet. The plain panel loses its now-unused handle and tap-to-close code, and `forceSheet` goes.

Writing drag handlers for the plain panel was rejected: it would re-create scroll and browser-gesture handling that the library has, on the component the live rating drawers also use.

## Acceptance Criteria

- [x] On a phone, dragging the Tools sheet down by its handle closes it, and the sheet follows the finger
- [x] A short, slow drag (40px) snaps the sheet back and leaves it open
- [x] A short fast flick closes it
- [x] Scrolling a long tab inside the sheet on a 320x568 screen never closes it; with the list at the top, pulling down closes it
- [x] The same sheet closes by its handle at 800px width with touch
- [x] Tap outside still closes the sheet
- [x] The live rating drawers cannot be swiped or tapped away
- [x] The iOS install drawer can be swiped closed
- [x] Existing Tools sheet tests (p1179, p1323, p1351): no new failures. 9 fail identically on main without this change (INBOX-614); accepted by the founder 2026-12-23 by asking to ship after being told
- [x] Regression test passes: `e2e/p1905-reproduce.spec.ts`
- [x] Phone check done (2026-12-23, Galaxy S22 Ultra, Chrome, `/stake/understanding`, adb gestures): short drag stays open; swipe by the handle closes; a scrolled list pulled down stays open and scrolls; pull from the top of the list closes; quick flick closes; no page reload; the last Tools entry is fully visible after scrolling (bottom 618 of 643 px). iOS Safari not checked

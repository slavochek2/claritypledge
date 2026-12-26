---
status: in-progress
type: bug
rank: 466
severity: low
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [navigation, profile, shell]
disclosure: public
delivery_stage: fix
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: src/tests/p1939-reproduce.test.ts
  root_cause: "isShellEntryActive('profile') lit every /p/ address and never compared it with the signed-in person's slug"
  confidence: high
  surfaces_in_scope: [app-shell-sidebar, bottom-nav-you, simple-navigation-my-profile]
  reproduced_at: 2026-12-27
---

# P1939: "My Profile" and "You" are lit while you look at someone else's profile

## Summary

On another person's profile (`/p/<their slug>`) the sidebar lights "My Profile" and the phone's bottom bar lights "You", as if you were on your own profile. Found by the visual check of P1937 (a profile opened from a call).

## Root Cause

`isShellEntryActive('profile', …)` in `src/app/components/layout/app-shell/shell-nav.ts` returns true for every `/p/` address except `/partners` and canvas pages; it never compares the address with the signed-in person's own slug, although it receives it. The same function drives the sidebar's "My Profile" and the bottom bar's "You" (`bottom-nav.tsx`, `meActive`). The older top navigation repeats the test inline (`simple-navigation.tsx`, the My Profile link). Nothing in `docs/decisions.md` records lighting it on other profiles as intended, and the tests only check one's own profile (`p1512-shell.test.tsx`, `p1545-canvas-back.test.tsx`).

## Reproduction Steps

1. Sign in on TEST as any person.
2. Open another person's profile `/p/<their slug>` (desktop: sidebar; phone width: bottom bar).
3. Observe: "My Profile" (sidebar) or "You" (bottom bar) is shown as the current page.

**Reproduction rate:** 100%

## Expected Behavior

On someone else's profile no menu entry is lit (the page is not one of them). "My Profile" and "You" are lit only on your own profile, its subpages other than Partners and canvases, and `/me`.

## Actual Behavior

"My Profile" / "You" are lit on every person's profile.

## Affected Files

- `src/app/components/layout/app-shell/shell-nav.ts`: `isShellEntryActive`, case `'profile'`
- `src/app/components/layout/simple-navigation.tsx`: the My Profile link's active class

## Severity

**Low**: a wrong "you are here" signal; nothing breaks.

## Fix Approach

In case `'profile'`, require the address to be the person's own profile (`profilePath(slug)` or under it), keeping the Partners and canvas exclusions and `/me`. Use the same rule in `simple-navigation.tsx` (one shared helper rather than a second copy).

## Acceptance Criteria

- [ ] On another person's profile, neither "My Profile" (sidebar, top navigation) nor "You" (bottom bar) is lit
- [ ] On your own profile and on `/me` they are lit as before; Partners and canvas pages unchanged
- [ ] Unit test covers own profile, another person's profile, Partners, canvas and `/me`
- [ ] No console errors

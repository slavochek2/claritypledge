---
status: all-done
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
date_resolved: '2026-12-27'
root_cause: "isShellEntryActive('profile') lit every /p/ address without comparing it with the signed-in person's handle or id; the top navigation repeated the same test inline"
resolution: "One rule in shell-nav.ts decides from the address whether a profile is yours (your handle in any letter case, or your profile id); the sidebar, the phone bar and both top-navigation links (My Profile, Partners) use it"
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: src/tests/p1939-reproduce.test.ts
  root_cause: "isShellEntryActive('profile') lit every /p/ address and never compared it with the signed-in person's slug"
  confidence: high
  surfaces_in_scope: [app-shell-sidebar, bottom-nav-you, simple-navigation-my-profile]
  reproduced_at: 2026-12-27
completed_at: 2026-12-26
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

- [x] On another person's profile, neither "My Profile" (sidebar, top navigation) nor "You" (bottom bar) is lit. Evidence: rendered tests in `src/tests/p1512-shell.test.tsx` (P1939 block: /p/tom, /p/tom/stories, /p/tom/partners unlit in the sidebar, the You tab and the top navigation); browser look on TEST at 1280, 375 and 320 px, another person's profile: `aria-current` on no entry; own profile: only "My Profile". A separate visual QA reviewer of the six screenshots confirmed the selection.
- [x] On your own profile and on `/me` they are lit as before; Partners and canvas pages unchanged. Evidence: rendered tests for /p/ada, /p/ADA, /p/u1 (your id), /p/ada/partners/ (You lit, My Profile not), top-bar Partners on /p/ada/partners, /p/ada/partners/ and /p/u1/partners; `p1545-canvas-back` and `p1545-nav-routes` pass unchanged.
- [x] Unit test covers own profile, another person's profile, Partners, canvas and `/me`. Evidence: `src/tests/p1939-reproduce.test.ts`, which failed on the old code (3 of 6, later 10 with the review cases) and passes on the fix.
- [x] No console errors. Evidence: the browser look logged none from the navigation; the only console error on TEST is the `generate-banner` 500, which TEST returns by design (P1565 bars AI image generation off prod).

## Resolution

`ownProfileRest()` in `shell-nav.ts` reads the profile segment of the address and says whether it is yours: your handle compared without letter case (decoded), or your profile id. `isShellEntryActive('profile')` lights only your own profile and its pages other than Partners and canvases, plus `/me`; `'partners'` lights your own Partners page, with a trailing slash or below it. The sidebar and the phone bar get your id from `useNavAuthState`; the older top navigation calls the same rule through two small helpers, so no second copy exists.

## Known Limitations

- On another person's canvas page the Artifacts entry is lit (a canvas is an artifact wherever it lives). Unchanged by this fix.
- `/me/calibration` did not light My Profile before and still does not; unchanged.
- A hand-typed `/p/<you>/Canvas/<name>` (odd letter case) lights My Profile rather than Artifacts, because the shared canvas check is case-sensitive; unchanged from before.

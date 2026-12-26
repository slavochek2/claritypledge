---
status: week
type: bug
rank: 460
severity: medium
workstream: C1
date_reported: '2026-12-25'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [navigation, back, android-app]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1932: Back is missing on the compare page from a profile, and on the terms and privacy pages

## Summary

Found by the founder on 2026-12-25 in the Android app (version 3, Galaxy S22 Ultra): `/compare/:slug` opened from a profile has no Back, and the phone's own Back then took them out of the app entirely. The founder approved a list of pages to fix (this spec), using the existing `useGoBack` / `FocusHeader`; the phone's Back closing the app is a separate bug in the app shell (P1933).

## Root Cause

- **Compare** (`src/app/pages/compare-page.tsx:274`): `{backTo && <FocusHeader fallback={backTo} />}`. P1337 showed Back only when the page was opened from the event room, which passes `backTo` in navigation state, so that a shared link shows no Back. A visit from a profile (`profile-page-v2.tsx:1281`, `comparePath(profile.slug)`) passes no state, so there is no Back.
- **Terms of Service and Privacy Policy** (`terms-of-service-page.tsx`, `privacy-policy-page.tsx`): no Back at all. Inside the app they are opened from the terms line under the terms notice and popups (`TermsFinePrint`), so a person reading the terms has no way back to where they were except the phone's Back, which closes the app.
- **Badge** (`badge-page.tsx:213-219`): a hand-written Back that always goes to the profile, not "where I came from", and outside the P1364 pattern (`FocusHeader` + `useGoBack`).

## Invariants

- Back means "where I came from", one hook, declared per page (decisions.md 2026-09-29, P1364): a page declares only its fallback for a cold arrival. No new Back logic.
- Pages a person reaches from a menu, a tab or a link with nothing behind it keep no Back (founder-approved list, 2026-12-26).

## Reproduction Steps

1. Signed in, open someone's profile, then "Compare" (`/compare/<slug>`).
2. Observe: no Back control on the page.
3. From the terms notice, tap the Terms of Service link. Observe: no Back control.

**Reproduction rate:** 100% (compare: seen on the phone, 2026-12-25; terms: read from the code).

## Expected Behavior

[FOUNDER DECISION, approved 2026-12-26: Back on all three, reversing P1337's "Back only from the event room" for compare.]

- Compare: Back always shows; it returns where the person came from, and a cold arrival (a shared link) goes to the person's profile.
- Terms of Service and Privacy Policy: Back returns where the person came from; a cold arrival goes home.
- Badge: the standard `FocusHeader` Back, falling back to the profile.

## Actual Behavior

As in Root Cause.

## Affected Files

- `src/app/pages/compare-page.tsx` — line 274.
- `src/app/pages/terms-of-service-page.tsx`, `src/app/pages/privacy-policy-page.tsx` — no Back.
- `src/app/pages/badge-page.tsx` — lines 213-219.

## Severity

**Medium.** A dead end in the app, and the phone's Back closes it (until P1933 ships in an app version).

## Fix Approach

`<FocusHeader fallback={backTo ?? profilePath(slug)} />` on compare (the "Add yours" button keeps using `backTo` alone); `<FocusHeader fallback="/" />` on the two legal pages; replace the badge page's hand-written button with `<FocusHeader fallback={profilePath(profile.slug)} />`. Check `p1364-back-drift-guard` still passes.

## Acceptance Criteria

- [ ] Compare opened from a profile shows Back, and Back returns to that profile.
- [ ] Compare opened from the event room still shows Back to the room.
- [ ] Compare opened cold (a shared link) shows Back, which goes to the person's profile.
- [ ] Terms of Service and Privacy Policy show Back, returning to the page they were opened from.
- [ ] The badge page's Back is the standard one and returns where the person came from.
- [ ] Regression test fails before the fix and passes after.

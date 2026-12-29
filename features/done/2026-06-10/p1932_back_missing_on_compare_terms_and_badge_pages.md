---
status: all-done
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
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: src/tests/p1932-reproduce.test.tsx
  root_cause: "compare renders FocusHeader only when navigation state carries backTo, and its early states none; the legal pages have no FocusHeader; the badge page has a hand-written Back to the profile"
  confidence: high
  surfaces_in_scope: [compare, compare-early-states, terms-of-service, privacy-policy, badge]
  surfaces_deferred: [P1933]
  reproduced_at: 2026-12-26
completed_at: 2026-12-29
---

# P1932: Back is missing on the compare page from a profile, on the terms and privacy pages, and nonstandard on the badge page

## Summary

Found by the founder on 2026-12-25 in the Android app (version 3, Galaxy S22 Ultra): `/compare/:slug` opened from a profile has no Back, and the phone's own Back then took them out of the app entirely. The founder approved a list of pages to fix (this spec), using the existing `useGoBack` / `FocusHeader`; the phone's Back closing the app is a separate bug in the app shell (P1933).

## Root Cause

- **Compare** (`src/app/pages/compare-page.tsx:274`): `{backTo && <FocusHeader fallback={backTo} />}`. P1337 showed Back only when a caller passed `backTo` in navigation state (the event room did until P1337 walkthrough 7, commit `d3708155c`; no production caller passes it today). A visit from a profile (`profile-page-v2.tsx:1281`, `comparePath(profile.slug)`) passes no state, so there is no Back. The page's early states (signed out, "Could not load the comparison.", "We could not find that person.") return before that line and have no Back either.
- **Terms of Service and Privacy Policy** (`terms-of-service-page.tsx`, `privacy-policy-page.tsx`): no Back at the top. The only way out on the page is a fixed "← Back to Home" link at the bottom of the long text, which always goes home. They are opened from the terms line under the terms notice and popups (`TermsFinePrint` in `terms-change-list.tsx`, and other consent lines), whose links use `target="_blank"`. In the Android app that opens in the same view (the WebView's multiple windows are off), so the reader's place is one Back behind them; in a desktop browser it opens a new tab.
- **Badge** (`badge-page.tsx:213-219`): a hand-written Back that always goes to the profile, not "where I came from", and outside the P1364 pattern (`FocusHeader` + `useGoBack`).

## Invariants

- Back means "where I came from", one hook, declared per page (decisions.md 2026-09-29, P1364): a page declares only its fallback for a cold arrival. No new Back logic.
- Browse pages (the feed, events, profiles, the person's own pages: the pages a person reaches from the menu or the tabs) keep no Back, per the founder-approved list of 2026-12-26 in the session that filed this spec.
- On an event night, P1433's rule replaces every page's own cold fallback with the event room (`use-go-back.ts:216`); "cold arrival" below means a day without an event tonight.
- A "cold arrival" means nothing before the page in this tab. A link followed from another site in the same tab has that site behind it, and Back returns there (P1311).

## Reproduction Steps

1. Signed in, open someone's profile, then "Compare" (`/compare/<slug>`).
2. Observe: no Back control on the page.
3. From the terms notice, tap the Terms of Service link. Observe: no Back control.

**Reproduction rate:** 100% (compare: seen on the phone, 2026-12-25; terms: read from the code).

## Expected Behavior

[FOUNDER DECISION, approved 2026-12-26: Back on all three, reversing P1337's "Back only from the event room" for compare.]

- Compare: Back shows in every state the page draws (signed out, could not load, not found, the comparison; while loading the one page loader is drawn alone, P1586, and the phone's own Back, P1933, covers that moment); it returns where the person came from. A cold arrival goes to a way back the caller gave (P1337), else the person's profile (home when no such person exists).
- Terms of Service and Privacy Policy: Back at the top returns where the person came from; a cold arrival (including a link opened in a new browser tab) goes home. The bottom "← Back to Home" link stays as it is [FOUNDER DECISION pending: keep it or remove it].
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

`<FocusHeader fallback={backTo ?? profilePath(person.slug)} />` on compare (the "Add yours" button keeps using `backTo` alone), and a `back` prop on compare's `Shell` for its early states; `<FocusHeader fallback="/" />` at the top of the two legal pages' content column; replace the badge page's hand-written button with `<FocusHeader fallback={profilePath(profile.slug)} />`.

**Not handled here:** the sign-in round trip from compare's "Sign in to compare" (`/login` replaces itself with the compare page, so history holds the compare page twice and the first Back press looks dead); this is the site-wide sign-in redirect pattern, not this page's. The badge page's "Badge Not Found" and zero-points states keep their own buttons ("Go to Home", "View Profile").

## Acceptance Criteria

- [x] Compare opened from a profile shows Back, and Back returns to that profile.
- [x] Compare given a way back in navigation state still uses it as the cold fallback (no caller passes one today).
- [x] Compare opened cold shows Back, which goes to the person's profile; signed out it still shows Back to the profile; for a person who does not exist, Back goes home.
- [x] Terms of Service and Privacy Policy show Back at the top, returning to the page they were opened from; opened cold, Back goes home.
- [x] The badge page's Back is `FocusHeader` (aria-label "Go back"), returning where the person came from; opened cold, it goes to the profile.
- [x] `src/tests/p1932-reproduce.test.tsx` fails before the fix and passes after, for every criterion above. (Run against main's four pages: 18 of 19 fail; the one that passes, a way back given in navigation state, is P1337's existing behaviour, which the test pins.)
- [x] Browser check owed: /compare/<slug> signed in, opened from a profile — Back shows at the top and returns to the profile. Seen 2026-12-29 in Chromium against TEST at 375, 320 and 1280 px via `e2e/p1932-back-compare-badge.spec.ts`, which clicks the profile's own link.
- [x] Browser check owed: /compare/<slug> in the Android app, opened from the profile page — Back shows at the top and returns to the profile. Seen 2026-12-30 on a Galaxy S22 Ultra in the TEST app 1.5, signed in: "Compare with me" tapped on the profile, one Back at the top left, tapped, the profile again. The app ran this branch's build, handed to it over the debug link in place of the deployed test site.
- [x] Browser check owed: /p/<slug>/badge signed in, from a profile — Back in the top bar returns to the profile; the not-found state draws Back once, top left. Seen 2026-12-29, same run and sizes; an independent visual check found nothing on Back.

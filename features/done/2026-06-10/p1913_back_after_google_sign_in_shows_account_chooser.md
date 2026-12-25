---
status: all-done
type: bug
rank: 449
severity: medium
workstream: C1
date_reported: '2026-12-24'
created_date: '2026-12-24'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [auth, mobile, google, back-navigation]
disclosure: public
pipeline_ran: [create-bug, dev]
completed_at: 2026-12-25
---

# P1913: Back after Google sign-in shows Google's account chooser

## Summary

A person who signed in with Google and presses Back lands on Google's account chooser, although they are signed in.

Founder, 2026-12-24: "I click on back button and then I see different Google accounts that I can select for, but I already logged in."

## Root Cause

**Hypothesis, from code; not reproduced on a phone.** `signInWithGoogle` (`src/app/data/api.ts`) uses `signInWithOAuth`, a full-page visit to Google with `prompt: 'select_account'`. `AuthCallbackPage` replaces its own history entry, but a site cannot remove Google's entries, so Back returns to them.

In the Android store app, Google opens in full Chrome (P1738) and an intent link returns to the app. Chrome may stay behind the app, so Back out of the app can reveal it. **UNVERIFIED.**

**Start with the Android app**, where the founder believes it happened. **Cheapest disproof:** on an Android phone, sign in with Google in the app, press Back, and note which screen shows and whether it belongs to Chrome or to the app. Then the same on the site in Chrome.

## Invariants

- The same Google account keeps the same Clarity Pledge account.
- `AuthCallbackPage` stays the only place that creates profiles; redirect, RSVP and pledge parameters survive sign-in.
- A meeting guest who adds Google keeps their account (`linkIdentity`, P1809).

## Reproduction Steps

1. Signed out, in the Android app (then also in Chrome on the phone), open `/login`.
2. Press "Continue with Google" and choose an account.
3. Once signed in, press Back.
4. Observe: Google's account chooser.

**Reproduction rate:** founder reports "sometimes". Seen in the Android app (founder, 2026-12-25: "The pressing back was I believe in Android app").

## Expected Behavior

Back never shows a Google page after a finished sign-in.

## Actual Behavior

Back shows Google's account chooser.

## Affected Files

- `src/app/data/api.ts` — `signInWithGoogle`
- `src/app/components/auth/google-auth-button.tsx`
- `src/auth/AuthCallbackPage.tsx`, `src/auth/AppReturnPage.tsx`
- `index.html`, `src/lib/google-return.ts`, `src/app/data/guest-account.ts`
- `android/app/` — app part

## Severity

**Medium** — confusing, but the person stays signed in.

## Fix Approach

Built 2026-12-25. Google's pages cannot be deleted from history, but they can be stepped over.

- **Website.** Leaving for Google notes the exact history position (`src/lib/google-return.ts`). On `/auth/callback`, a script at the top of `index.html` goes back to the page that started the sign-in, before anything uses the one-time code, and that entry becomes the callback. The address travels in `localStorage`, tied to that history entry: the first version used `sessionStorage` and lost the sign-in on a real phone. Google's pages are then forward entries. If any step cannot run, the callback runs in place, as before.
- **Android app.** Google opens in a Custom Tab inside the app's own task, which closes on return (`MainActivity.java`). **Needs a new Google Play release;** the website deploy does not change the installed app.

Rejected: opening Google with `location.replace` (removes our login page from history, not Google's). Google's own button with `signInWithIdToken` (new Google console settings, a wider Content-Security-Policy and a second sign-in path, for the same result).

## Cost Budget

The website and the app add no Supabase request: a sign-in loads our own page once more from the static hosting (the scripts are already cached). The browser test is the only new Supabase traffic. Measured from one run's network trace, 2026-12-25 (5 tests, all passed):

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 page x 1 load per Google sign-in = 1 (Vercel), at most 2 when the address reaches the first page late and it reloads once, also in a hidden tab; 0 Supabase | sign-ins per hour x 1 | 172 from the browser (155 REST + 8 auth + 6 functions + 3 realtime) + 21 from the test itself (4 users x 3 calls to create, fill in and delete = 12; 3 password grants; 3 for the event: create, one RSVP read, delete; 3 for clean-up) = 193 |
| Egress (bytes) | 1 load x size of `index.html` (36,008) = 36,008 uncompressed | sign-ins per hour x 36,008 |  49,726 REST + 7,667 auth + 936 functions + 10,090 realtime = 68,419 measured; the test's own 21 calls are outside the trace, counted at 5,000 each (one user or event record is under 2,000) = 105,000; total 173,419 |
| Log lines | 0 | 0 | 0 failures provoked; at most 1 access line per request = 193 |
| Service unit | none | none | none |

1. **Fits today?** Yes. TEST is our own server by default (registry row "Compute Engine"), which has no request cap; egress is 173,419 bytes x runs per month. Against the hosted plan's 5 GB: 5,000,000,000 / 173,419 = about 28,800 runs per month.
   Vercel: Google sign-ins per month x 1 against 1,000,000 requests per month on Hobby. An ordinary visit already costs more requests than this adds.
2. **Fits at 10x?** Yes: 10 x sign-ins per month is still far below 1,000,000, and the test has room for about 2,880 runs per month at ten times the size.
3. No upgrade needed.

The RSVP read repeats for at most 5 seconds (about 8 reads) and only until the row appears: the page can show the event before the row can be read, and a single read would fail by chance.

## Acceptance Criteria

- [x] On a real Android phone in Chrome, Back after Google sign-in does not show a Google page. Evidence 2026-12-25: Galaxy S22 Ultra, Chrome 159, real Google, this branch against TEST: the phone's Back went from `/settings` to `/about`; without the step back the same phone showed Google's chooser
- [x] The same on an iPhone in Safari. Evidence 2026-12-25: iPhone Simulator, Safari, the real script from `index.html` with a stand-in for Google: Back lands on our page and the callback runs once; without the script Back lands on Google. The founder accepted the Simulator in place of a real iPhone (2026-12-25)
- [x] The same in the Android app. Evidence 2026-12-25: test app on a Galaxy S22 Ultra, real Google. Old build: signed in, one Back showed Google's chooser. New build: Google opens inside the app's own task, the sign-in returns by itself, one Back goes to the home screen; Back on Google's page returns to the login page
- [x] An existing Google user reaches the same account as before. Evidence 2026-12-25: same phone and real Google; the TEST account created 2026-12-17 was signed in again, no new account
- [x] An event RSVP started before Google sign-in still completes. Evidence 2026-12-25: `e2e/p1913-back-after-google.spec.ts` passes, the RSVP row is in the TEST database (Google itself is a stand-in)

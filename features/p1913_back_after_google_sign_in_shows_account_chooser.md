---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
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
- `vercel.json` — the Content-Security-Policy does not allow Google's sign-in script today
- `android/app/` — app part

## Severity

**Medium** — confusing, but the person stays signed in.

## Fix Approach

Sign in without leaving the page. Website: Google's own button, then `signInWithIdToken`. Android app: the phone's account picker, which needs an app release. Check first: current Google and Supabase docs, the CSP change, in-app browsers, and that `prompt: 'select_account'` (decisions.md 2026-03-12) keeps its purpose.

Rejected: opening Google with `location.replace`. It removes our login page from history, not Google's.

## Acceptance Criteria

- [ ] On a real Android phone in Chrome, Back after Google sign-in does not show a Google page
- [ ] The same on an iPhone in Safari
- [ ] The same in the Android app
- [ ] An existing Google user reaches the same account as before
- [ ] An event RSVP started before Google sign-in still completes

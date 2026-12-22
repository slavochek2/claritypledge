---
status: in-progress
type: bug
rank: 441
severity: medium
date_reported: 2026-12-22
created_date: 2026-12-22
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [terms, pwa, consent]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: src/tests/p1893-reproduce.test.tsx
  root_cause: "The terms check asks whenever the saved version differs from the build's own, so an installed app still on the previous build treats a newer acceptance as missing, asks again, and saves the older version over the newer one"
  confidence: high
  surfaces_in_scope: [terms-acceptance-gate, join-terms-popup, letter-stale-terms, canvas-terms-refusal, record-terms-acceptance]
  surfaces_deferred: []
  reproduced_at: 2026-12-22
---

# P1893: Accepting new terms in the browser does not count in the installed app

## Summary

A member accepts a terms update in the browser, opens the installed app on the phone, and is asked to accept again. The browser may then ask once more.

Founder: "I accepted the new terms. And then I went to mobile app and I had to accept it again. Is that a bug? [...] of course we don't want to multiple times let people accept."

## Root Cause

Acceptance is saved on the account, not on the device. The check compares the saved version with the version built into the running app and asks when they are **different**, not when the saved one is **older**.

Since P1587 the installed app opens the build it already has on the first launch after a deploy. When that deploy carries new terms:

1. The browser (new build) saves v2.3.
2. The phone (previous build, v2.2) sees v2.3, which is not v2.2, and asks.
3. Accepting on the phone saves v2.2 over v2.3.
4. The next opening on the new build sees v2.2 and asks again.

Production, read-only, anonymous counts on 2026-12-22: one account has a recorded v2.3 acceptance, and its profile says v2.2. Three more accounts have a profile version older than one they accepted, and one has none. That the first account is the reporter's is an inference; it was not looked up.

Separately, an app left open with the notice showing keeps showing it after the person answers on another device, because the check runs only on load.

## Invariants

- A saved terms version never moves backwards.
- A version this build does not know, but which is newer than its own, counts as accepted. An empty or unreadable version still asks.

## Reproduction Steps

1. Account has accepted the newest terms (v2.3) in a browser.
2. Open the installed app while it still runs the previous build (its own version is v2.2).
3. The notice shows again. Press Continue.
4. The profile now says v2.2. Reload the browser: the notice shows there again.

**Reproduction rate:** 100% while the installed app is on an older build than the acceptance.

## Expected Behavior

One acceptance per terms version per account, on any number of devices.

## Actual Behavior

Asked once per device, and again on the first one.

## Affected Files

- `src/app/data/api.ts`: `needsTermsAcceptance`, the `!==` comparison
- `src/app/data/terms-records.ts`: `recordTermsAcceptance` overwrites without looking
- `src/app/components/auth/terms-acceptance-gate.tsx`: second read, and a notice left open
- `src/app/components/letters/use-letter-stale-terms.ts`: same comparison through an exact list
- `src/app/pages/chat/use-terms-refusal-kind.ts`: same comparison

## Severity

**Medium**: nothing is blocked, but every terms change repeats it for people with the installed app, and the profile ends up saying something other than what they accepted.

## Fix Approach

One shared "is this version behind mine" comparison used by every check, a save that never lowers the stored version, and a re-check of an open notice when the app comes back to the screen. No database change.

An installed app that already carries the old code keeps the old behaviour until it updates. Accounts whose profile went backwards are asked once more on the current build, then settle.

## Acceptance Criteria

- [ ] With a newer version saved, an older build shows no notice or popup, on the site and on a letter
- [ ] Answering a notice left open on an older build does not lower the saved version
- [ ] A notice left open closes when the app returns to the screen after the person answered elsewhere
- [ ] A person who is behind, or has no saved version, is still asked
- [ ] Regression test passes: `src/tests/p1893-reproduce.test.tsx`

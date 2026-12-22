---
status: all-done
type: bug
rank: 441
severity: low
date_reported: 2026-12-22
created_date: 2026-12-22
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [terms, pwa, consent]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, finish, ship]
reproduce_artifact:
  test_file: src/tests/p1893-reproduce.test.tsx
  root_cause: "The terms check asks whenever the saved version differs from the build's own, so an installed app still on the previous build treats a newer acceptance as missing, asks again, and saves the older version over the newer one"
  confidence: medium
  surfaces_in_scope: [terms-acceptance-gate, join-terms-popup, letter-stale-terms, canvas-terms-refusal, record-terms-acceptance]
  surfaces_deferred: []
  reproduced_at: 2026-12-22
completed_at: 2026-12-22
---

# P1893: Accepting new terms in the browser does not count in the installed app

## Summary

A member accepts a terms update in the browser, opens the installed app on the phone, and is asked to accept again. The browser may then ask once more.

Founder: "I accepted the new terms. And then I went to mobile app and I had to accept it again. Is that a bug? [...] of course we don't want to multiple times let people accept."

## Root Cause

**Corrected 2026-12-22.** The reported case is explained by P1896: since 2026-12-17 the database refuses every profile save, so an acceptance is recorded but never reaches the profile, and the notice returns on every device. The first version of this section blamed an older build on the phone; that was not shown to have happened.

What remains here is a separate weakness, found while looking. The check asks when the saved version is **different** from the running app's, not when it is **older**. Since P1587 the installed app opens the build it already has on the first launch after a deploy, so after a terms change it can ask someone who already accepted the newer version, and save its older version over it. Reproduced in tests; not observed in production.

An app left open with the notice showing also keeps showing it after the person answers on another device, because the check runs only on load.

## Invariants

- Answering a terms notice never moves the saved version backwards.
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

**Low**: one extra notice after a terms change, for people with the installed app. The reported symptom is P1896.

## Fix Approach

One shared "is this version behind mine" comparison used by every check, a save that never lowers the stored version, and a re-check of an open notice when the app comes back to the screen. No database change.

An installed app that already carries the old code keeps the old behaviour until it updates. Accounts whose profile went backwards are asked once more on the current build, then settle.

## Known Limits

- Signing in reads the saved version and writes it back a moment later. An answer given on another device in that moment can be lost, and the person is asked once more. This was there before the fix; closing it needs a database rule.
- A letter's or a join's own popup does not close by itself after an answer elsewhere. Answering it is harmless.
- If another device saves a different older version in the same moment, this answer is recorded but not saved on the profile, and the person is asked once more.

## Acceptance Criteria

- [x] With a newer version saved, an older build shows no notice or popup, on the site and on a letter
- [x] Answering a notice left open on an older build does not lower the saved version
- [x] A notice left open closes when the app returns to the screen after the person answered elsewhere
- [x] A person who is behind, or has no saved version, is still asked
- [x] Regression test passes: `src/tests/p1893-reproduce.test.tsx`, and in a browser with two devices: `e2e/p1893-terms-once-per-account.spec.ts`

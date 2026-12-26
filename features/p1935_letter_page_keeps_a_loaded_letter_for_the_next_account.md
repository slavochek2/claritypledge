---
status: week
type: bug
rank: 463
severity: medium
workstream: C1
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [letters, auth, account-switch]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1935: The letter page keeps a loaded letter on screen when another account signs in

## Summary

Once a letter has loaded, the reading page does not load it again when the signed-in account changes. A letter loaded for account A stays on screen, and stays openable, for account B, who may not be its receiver. Found by the spec review of P1931.

## Root Cause

`src/app/pages/letter-reading-page.tsx` (the load effect around line 205) returns early when the page is already `ready`, `ready_public` or `own_letter`. Its comment says this "covers currentUser?.id dep change": the P694 guard against reloading after a sign-in link. The same guard also skips the reload after a real change of account, so the access checks that set `wrong_user` (lines 295, 307, 454, 477) never run for B.

P1931 binds the letter's terms popup to the reader it was worked out for, so B is asked B's own terms. B is then asked to agree in front of A's letter, and "Open letter" opens it.

UNVERIFIED: driven only by reading the code. It also needs a direct switch from A to B with no sign-out in between, for example a sign-in link for B opened in the tab where A reads. How often that happens is unknown.

## Invariants

- A letter is shown only to an account the server allows to read it. A change of account re-checks access before anything stays on screen.
- The P694 guard keeps working: a sign-in that completes the same reader's first open must not flash or reload the letter.

## Reproduction Steps

1. Signed in as A, the receiver, open `/letter/read?...` for A's letter. It loads (the cover shows).
2. In the same tab, sign in as B, who is not the receiver, without signing out (for example, B's sign-in link).
3. Observe: A's letter cover is still on screen for B, and "Open letter" opens it.

**Reproduction rate:** read from the code; not yet driven.

## Expected Behavior

When a different account signs in, the page loads again for that account: B sees `wrong_user` (or B's own view), and never A's letter.

## Actual Behavior

A's loaded letter stays on screen and stays openable for B.

## Affected Files

- `src/app/pages/letter-reading-page.tsx`: the load effect's `pageStateRef` guard (around line 209).

## Severity

**Medium.** It needs a direct account switch on the letter page, but it shows a private letter to an account that may not be its reader.

## Fix Approach

Record the account the loaded state was loaded for. Skip the reload only when the reader is unchanged, as P694 intends. When the account differs, reset to `loading` and run the load again. Check `docs/decisions.md` for P694, P710 and P717 before changing the guard.

## Acceptance Criteria

- [ ] After a direct switch from receiver A to non-receiver B on a loaded letter, B sees the wrong-account state, not A's letter.
- [ ] A sign-in that completes A's own first open still does not reload or flash the letter (P694).
- [ ] A regression test for both, failing before the fix.

---
status: week
type: bug
rank: 459
severity: medium
workstream: C1
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [terms, auth, consent, live]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1931: A terms popup is not tied to the account it was shown to, or to its own save

## Summary

The three terms popups (the site-wide gate, the letter's popup, the live join's popup) keep their state across a change of signed-in account, and a save's late completion acts on whatever is on screen by then. Found by the code review of P1926; it predates P1926, which only makes a tap survive closing the app.

## Root Cause

Each popup holds plain "open" state and answers for the account signed in at the moment of the tap, not the account the prompt was worked out for. Its async completions (success, failure, `finally`) set that shared state without checking that the account and the prompt are still the same.

- **Gate** (`terms-acceptance-gate.tsx`): on a direct switch from account A to account B (no sign-out in between, so `user` never becomes null), A's open notice or popup stays on screen while B's check runs; if B needs nothing, it stays open, and a tap saves an acceptance for B in the mode A's prompt had. A save started by A that completes after B's prompt opened closes B's prompt (`setShowDialog(false)`) or puts A's error on it; `acceptError` and `isAccepting` carry over to B.
- **Letter** (`use-letter-stale-terms.ts`): `showStaleTerms`/`staleTermsResolved` carry over to a new reader, and A's late `resolve()` can dismiss B's popup or mark B resolved.
- **Live join** (`clarity-live-page.tsx`, `useJoinTermsPopup` in `terms-accepted.ts`): the page stores only the prompt's `missed` list, so a prompt worked out for A is answered by B. Separately, Escape or an outside click while the save runs calls cancel (only the buttons are disabled), which clears `pendingJoinRef`; when the save returns, the handler finds no pending join, reports a consent error and never joins, though the terms answer was saved.

UNVERIFIED: how often a direct account switch without a sign-out happens in this app (for example, a sign-in link for B opened while A is signed in).

## Invariants

- An acceptance is saved only for the person who gave it, in the mode of the prompt they saw (P1768, P1781, P1926).
- A save's completion never changes a prompt shown to a different account, or a prompt opened after it started.

## Reproduction Steps

1. Signed in as A, whose terms are behind; the notice or popup shows.
2. Without signing out, sign in as B (for example, open a sign-in link for B in the same tab).
3. Observe: A's prompt is still on screen for B; tapping it saves for B.
4. Live join: tap Agree on the join's terms popup, press Escape before the save returns. Observe: the terms are saved, the join fails with a consent error.

**Reproduction rate:** read from the code by three reviewers of P1926; not yet driven in a browser.

## Expected Behavior

A prompt shows only for the account it was worked out for, and only that account's own answer closes or changes it. A terms save that succeeds goes on to the join it was for, or the popup cannot be dismissed while it runs.

## Actual Behavior

As in Root Cause.

## Affected Files

- `src/app/components/auth/terms-acceptance-gate.tsx` — dialog state and the two tap handlers.
- `src/app/components/letters/use-letter-stale-terms.ts` — popup and resolved state, `resolve()`.
- `src/app/pages/clarity-live-page.tsx` — the join's terms check and Agree handler (around line 2980).
- `src/app/data/terms-accepted.ts` — `useJoinTermsPopup`.
- `src/app/components/live-meeting/terms-update-dialog.tsx` — dismiss on Escape or outside click while saving.

## Severity

**Medium.** Needs a direct account switch, or an Escape during a save; the wrong-account case saves a real tap, in the wrong mode, for the account that made it.

## Fix Approach

Keep, per popup, the account its prompt was worked out for, show it only while that account is signed in, and have each async completion check it is still answering that prompt before touching state. Block dismissal of the live popup while its save runs, or let a completed save finish the join it was for. P1926's review tried the gate and letter part and removed it again to keep that fix to its own scope (see its spec, "Not handled").

## Acceptance Criteria

- [ ] After a direct switch from A to B, A's prompt is not on screen for B, and B's tap saves only in B's own prompt's mode (gate, letter, live join).
- [ ] A's save completing after B's prompt opened leaves B's prompt as it was, with no error from A.
- [ ] Escape during the live join's terms save either does nothing or still joins once the save succeeds; no consent error after a saved answer.
- [ ] Regression tests for each, failing before the fix.

---
status: week
type: bug
rank: 464
severity: low
workstream: C1
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [live, auth, account-switch]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1936: A /live join goes on for whoever is signed in after the mic-permission wait

## Summary

`completeJoin` in `clarity-live-page.tsx` waits for mic permission, then claims the joiner seat. If another account signs in on the device during that wait, the person signed in now joins the meeting someone else tapped, under the previous account's display name. Found in P1931's code review (an automated security review of its commit); P1931 stops its own terms-popup path between steps, but every join path goes through `completeJoin`.

## Root Cause

`completeJoin(code, joinName)` closes over `user` and `joinName` from the render that made it, awaits `requestMicPermission()`, then calls `joinClaritySession(code, joinName, user?.id)`. Nothing checks after the await that the account which started the join is still signed in. The seat itself is safe: `claim_joiner_seat` decides the occupant from `auth.uid()` inside SECURITY DEFINER (see `api.ts` above the call), so no one can take a seat as another account. What leaks is the action and the name: the account signed in now joins, without having tapped, shown under the earlier account's name. The mic-denied branch also stores `pendingJoinRef.current = { code, joinName }` with no account, and `handleMicRetry` reuses it for whoever is signed in later.

## Invariants

- A join goes on only for the account that started it; a switch while it waits drops it without an error on the new account's screen (the same rule P1931 applies to the terms popup's join).

## Reproduction Steps

1. Signed in as A on /live, enter a code for a session (mic not yet granted).
2. While the browser's mic prompt is open, sign in as B in another tab (AuthContext switches this tab to B).
3. Allow the mic.
4. Observe: this tab joins the session as B, with A's name as the joiner name.

**Reproduction rate:** needs a switch inside the mic wait; UNVERIFIED in a browser (found by reading).

## Expected Behavior

The join is dropped when the account that started it is no longer signed in; nothing is claimed for B.

## Actual Behavior

The seat is claimed for B with A's display name (by reading; not run).

## Affected Files

- `src/app/pages/clarity-live-page.tsx` — `completeJoin` (around the `requestMicPermission` await and `joinClaritySession` call), `handleMicRetry`, the mic-denied `pendingJoinRef` write.

## Severity

**Low** — needs an account switch inside a permission prompt on one device; the server never lets a caller act as another account, so the harm is an unintended join and a wrong name.

## Fix Approach

Pass the starting account's id into `completeJoin` and check it against a live ref of the signed-in id after each await, before the seat claim and before `setSession`/`setView`; store the id in `pendingJoinRef` on mic denial and have `handleMicRetry` refuse when it differs. `ClarityLivePage` is over the complexity limit, so the check likely belongs in a small helper or hook.

## Acceptance Criteria

- [ ] A switch during the mic wait: no seat is claimed for the new account, and no error shows on its screen.
- [ ] The mic-denied retry after a switch does not join for the new account.
- [ ] Regression test failing before the fix.

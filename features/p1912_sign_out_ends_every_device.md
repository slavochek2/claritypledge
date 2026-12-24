---
status: week
type: bug
rank: 448
severity: high
workstream: C1
date_reported: '2026-12-24'
created_date: '2026-12-24'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [auth, mobile, sign-out, analytics]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1912: Signing out on one device signs the person out on every device

## Summary

The ordinary "Sign out" ends every session of the account, so signing out on a laptop also logs the phone out. Related: P1240 (mobile session loss, measured but never explained).

Founder, 2026-12-24: "I'm not sure if on mobile I sometimes can be logged out. I hope the session on mobile is persistent. I don't want the user to re-log in every one or two days."

## Root Cause

- `src/app/data/sign-out.ts` calls `supabase.auth.signOut(undefined)` when no scope is given. auth-js then uses `scope: 'global'` (`GoTrueClient.js`, `_signOut({ scope = 'global' })`), which revokes all of the account's sessions. The other device finds out at its next token refresh, within about an hour. No entry in `docs/decisions.md` chose this; it is the library default.
- Ruled out 2026-12-24: production session limits. The live auth config has `sessions_timebox = 0`, `sessions_inactivity_timeout = 0`, `sessions_single_per_user = false`.
- **Not proven:** that this caused the founder's own logouts.

**The recorder cannot settle it (second defect).** `session_lost_unexplained` fired 39 times in the 90 days to 2026-12-24 (Android 14, Mac 25; 36 in a hidden tab), but:
1. `AuthContext.tsx` skips it only for the tab that signed out. Another tab of the same browser gets a plain `SIGNED_OUT` and records a loss, although `recentDeliberateSignOut()` already knows better. The count is inflated by ordinary sign-outs.
2. `stored_token_present` is read after auth-js has removed the token (`_removeSession` deletes storage, then notifies), so a refused refresh reads as "storage was cleared". P1240's decision table built on this field is invalid.

## Invariants

- A sign-out always ends the session on the device where it was pressed, even when the server does not answer (P1848).
- This person's calls end before the network sign-out (P1711).
- Account erasure keeps `scope: 'local'` (the account is already gone).
- There is always a way to end every session (lost phone).

## Reproduction Steps

1. Sign in to the same account in two separate browsers, A and B.
2. In A, open the account menu and press "Sign out".
3. In B, wait for the next token refresh (up to an hour) or force one.
4. Observe: B is signed out.

**Reproduction rate:** expected 100% from the library code; to be confirmed by `/reproduce`.

## Expected Behavior

"Sign out" ends the session on this device only. Settings has a separate action that ends the session on every device. Founder approved both 2026-12-24.

## Actual Behavior

Every device is signed out, with no wording that says so.

## Affected Files

- `src/app/data/sign-out.ts` — the default scope
- `src/app/pages/settings-page.tsx` — new "Sign out everywhere" action
- `src/auth/AuthContext.tsx`, `src/auth/session-end.ts` — the recorder
- Callers that inherit the new default: `shell-nav.ts`, `simple-navigation.tsx`, `terms-acceptance-gate.tsx`, `live-session-banner.tsx`, `letter-reading-page.tsx`

Push registrations check that their own session still exists in `auth.sessions`, so the signed-out device stops receiving pushes and the others keep them.

## Severity

**High** — affects everyone who uses two devices.

## Fix Approach

Default the scope to `local` in `sign-out.ts`. Add a Settings action that passes `global`; if the server does not confirm, say that the other devices may still be signed in instead of reporting success. In the recorder, skip a loss that follows a recent deliberate sign-out in another tab, and record the refresh refusal's status and code as the reason.

Copy: `[FOUNDER DECISION: draft wording "Sign out everywhere"]`

## Acceptance Criteria

- [ ] After "Sign out" in browser A, browser B is still signed in after a token refresh
- [ ] After "Sign out everywhere" in browser A, browser B is signed out at its next token refresh
- [ ] When the server does not confirm "Sign out everywhere", the person is told other devices may still be signed in
- [ ] An ordinary sign-out with a second tab open records no `session_lost_unexplained`
- [ ] A refused refresh records its reason (status and code), distinct from cleared storage
- [ ] P1240 states that its earlier counts and `stored_token_present` cannot be relied on

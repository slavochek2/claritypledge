---
status: in-progress
type: bug
rank: 455
severity: medium
workstream: auth
date_reported: 2026-12-25
created_date: 2026-12-25
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [terms, android, consent, mobile]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: src/tests/p1926-reproduce.test.tsx
  root_cause: "recordTermsAcceptance runs three round trips after the tap and nothing on the device remembers the tap, so an app closed mid-save is asked again on the next opening"
  confidence: medium
  surfaces_in_scope: [gate-notice, gate-popup, letter-stale-terms, live-join, all via recordTermsAcceptance]
  surfaces_deferred: []
  reproduced_at: 2026-12-25
---

# P1926: The terms notice is asked again when the app closes right after Continue

## Summary

One tap on Continue under the terms notice is not enough when the app closes straight after it. The next opening asks again, and only one acceptance is ever saved. Related: P1893 (asked again on a second device; its main cause was P1896, a refused profile save) and P1768 (record before profile).

## Root Cause

**Partly confirmed from production data and code; which of two orders happened on 2026-12-25 is not determined.**

`recordTermsAcceptance` (`src/app/data/terms-records.ts:41`) needs three network round trips after the tap, one after another: insert the `terms_acceptances` record, read `profiles.accepted_terms_version`, update it. Nothing on the device remembers that the person tapped. `TermsAcceptanceGate` asks again whenever the profile's version is behind (`needsTermsAcceptance`). So closing the app at any point in that window loses the answer:

- **A.** Closed after the insert, before the profile update. The record exists, the profile is still behind, and the next opening asks again. The second answer's insert is refused by `UNIQUE(user_id, terms_version)` (23505, deliberately ignored at `terms-records.ts:63`), then the profile is updated. Result: asked twice, one record. That is the founder's report exactly.
- **B.** Closed before the insert reached the server. Nothing is saved; the next opening asks again and the second answer saves the one record.

**The founder's hypothesis is disproved for production.** The hypothesis was that `hashIP` (`src/app/data/consent-helpers.ts:16`) waits up to 3 s for api.ipify.org before saving. The production CSP `connect-src` does not list api.ipify.org, so the browser refuses the request at once: measured 2 ms on https://claritypledge.com (headless Chromium, 2026-12-25). Every `ip_hash` saved on production since 2026-12-24 (all devices) is the `browser_…` fallback. The app loads the same site, so the same CSP applies. The IP lookup is therefore never a wait, and the stored IP hash is never a real one (see Open question).

### Evidence (production, read-only, 2026-12-25)

- Founder's second account, profile `87d82577-4775-4586-b041-7d4bf7849e50`, Galaxy S22 Ultra store app (version 3, user agent `Android 16; SM-S908B … wv`): one `terms_acceptances` row, v2.3, `notice`, 16:02:41.59 UTC. Its profile now reads v2.3.
- Mixpanel, the same account, the hour of 16:00 UTC: `tos_gate_shown` ×2 (both on `/chats`, mode `notice`), `tos_accepted` ×1.
- `auth.sessions`: that account signed in at 16:03:32.95 UTC, 51 s after the record. No session from before it remains (a signed-out session's row is deleted, so an earlier sign-in at about 16:02 is plausible but not visible).
- A demo account on the same phone (`b3fccbee-6c43-4694-b00e-93a0840eb11b`) accepted at 16:02:20 UTC; shown ×1, accepted ×1.
- Sentry: no `terms-acceptance-gate` error since 2026-12-22, so the first answer did not fail with an error.
- Not available: per-event Mixpanel times (no minute grain), Supabase request logs (the read-only token lacks `analytics_logs_read`), `auth.audit_log_entries` (empty for the last 30 days, a control, not a finding). These would separate A from B.

### Reproduction (2026-12-25)

`src/tests/p1926-reproduce.test.tsx`, before any fix: **3 failed, 2 passed.** Failing (the symptom): Continue on the notice with the app closed after the record (A) or before it (B), and Agree on the blocking popup closed after the record: each next opening shows the notice or popup again. Passing, and must stay passing: closing without a tap asks again and saves nothing; one account's tap never counts for another account on the device. The phone reproduction is owed to the fix's phone check (the phone was in use by another session).

**Hypotheses:** H0 (founder): `hashIP` waits up to 3 s: **killed** (2 ms on production, CSP). H1: no device memory of the tap plus three sequential round trips: **survives** the canary; confidence medium, because production cannot tell A from B.

**Scenario audit (Track B).** Every caller of `recordTermsAcceptance` is a tap: the gate's notice and popup, the letter's stale-terms popup (`use-letter-stale-terms.ts:66`), the live join (`clarity-live-page.tsx:2987`), and `saveSignupTick` (already device-stored, P1781). The gate wraps every route (`App.tsx:281`), so a remembered answer finished by the gate covers all of them; none deferred. Out of scope: `consumePendingTermsAcceptance` (server-held nonce, not a tap on this device).

## Invariants

- One tap on Continue (notice) or Agree (popup) is the person's whole answer: no further step from them is needed for it to count, even if the app closes immediately after the tap.
- An acceptance is saved only for the person who gave it, for the version they were shown, on the device where they gave it. A remembered answer never counts for another account, another version, or an answer nobody gave (P1781: no record of an agreement nobody was asked for).
- A `terms_acceptances` record is kept for every saved acceptance, and the profile never says "accepted" without one (P1768).
- "Decline and log out" outweighs any remembered answer (as `forgetSignupTick` does today).

## Reproduction Steps

1. Signed in, with `profiles.accepted_terms_version` behind `CURRENT_TERMS_VERSION`, on a phone.
2. Open the app; the terms notice shows.
3. Tap Continue, and close the app (swipe it away) at once.
4. Open the app again.
5. Observe: the notice shows again.

**Reproduction rate:** depends on timing: the app must close before the three round trips finish. Founder saw it once on 2026-12-25.

## Expected Behavior

The tap counts. The next opening does not ask again, and the acceptance record and the profile's version are saved for that account.

## Actual Behavior

The notice is shown again; the person has to answer a second time. Only one record exists, so the record cannot show the first answer.

## Affected Files

- `src/app/data/terms-records.ts` — `recordTermsAcceptance`: three sequential round trips, nothing remembered on the device
- `src/app/components/auth/terms-acceptance-gate.tsx` — `handleDismissNotice`, `handleAccept`, and the check that decides to ask
- `src/app/data/signup-tick.ts` — the existing "remembered by this browser" pattern (P1768, P1781), a model for the fix
- `src/app/data/consent-helpers.ts` — `hashIP` (not the cause; see Open question)

## Severity

**Medium** — the person is asked twice and the first answer is not on record; they can answer again, and nothing is blocked.

## Fix Approach

Remember the tap on the device at the moment of the tap, synchronously, before any network call: account id, terms version, mode, time. Then save as today. When the save finishes, forget it. On the next opening, before deciding to ask, the gate finishes a remembered answer for the signed-in account and the current version (the save is already safe to repeat: a second insert is a 23505 and is ignored), and does not ask. A remembered answer for another account or an older version is dropped; "Decline and log out" drops it too. This follows the P1781 pattern (decisions.md 2026-12-04: "Pressing a sign-up button is remembered by that browser only").

Rejected-alternatives check: decisions.md 2026-12-04 (P1781) rejects "marking every new account as accepted (a record of an agreement nobody was asked for)"; this fix records only a tap that happened, so it stays inside that ruling.

**Open question for the founder (not part of this fix unless approved):** the IP hash is never real on production because the CSP blocks the lookup. Either drop the lookup or allow the host; `[FOUNDER DECISION: keep a meaningless ip_hash, drop it, or allow api.ipify.org in the CSP]`.

## Acceptance Criteria

- [ ] Tapping Continue on the notice and closing the app at once: the next opening does not show the notice, and the account has one acceptance record and the current version on its profile. Evidence: a failing-then-passing component test, and the same on the Galaxy S22 Ultra test app.
- [ ] The same for Agree on the blocking popup.
- [ ] Not tapping (closing the app with the notice open): the next opening asks again, and no record is saved.
- [ ] A remembered answer for account A does not count when account B signs in on the same device; B is asked.
- [ ] A remembered answer for an older terms version is not saved under the current version; the person is asked.
- [ ] "Decline and log out" after a remembered answer leaves nothing to save.
- [ ] No console errors during the flow.

---
status: all-done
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
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: src/tests/p1926-reproduce.test.tsx
  root_cause: "nothing on the device remembers the tap, and recordTermsAcceptance can be cut off before the profile update (app closed: A, B) or resolve without changing it (signed out mid-save: C), so the next opening asks again"
  confidence: medium
  surfaces_in_scope: [gate-notice, gate-popup, letter-stale-terms, live-join]
  surfaces_deferred: []
  reproduced_at: 2026-12-25
spec_review_hash: 179512035569c872a4e8b23c910a7ec438df2676ac23ecd61ee7770c50c790c4
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-27
---

# P1926: The terms notice is asked again when the app closes right after Continue

## Summary

One tap on Continue under the terms notice is not enough when the save does not finish: the app closed, or the account was signed out, before the profile was updated. The next opening asks again, and only one acceptance record ever exists. Related: P1893 (asked again on a second device; its main cause was P1896, a refused profile save) and P1768 (record before profile).

## Root Cause

**Partly confirmed from production data and code. Which of three cut-off points happened on 2026-12-25 is not determined.**

`recordTermsAcceptance` (`src/app/data/terms-records.ts:41`) runs one call after another after the tap: the IP lookup (`hashIP`, refused at once on production, see below), insert the `terms_acceptances` record, read `profiles.accepted_terms_version`, and update it if it is behind. Nothing on the device remembers that the person tapped. `TermsAcceptanceGate` asks again whenever the profile's version is behind (`needsTermsAcceptance`). So a save that does not reach the profile update loses the answer:

- **A.** Closed after the insert, before the profile update. The record exists and the profile is still behind, so the next opening asks again. The second answer's insert is refused by `UNIQUE(user_id, terms_version)` (23505, deliberately ignored at `terms-records.ts:63`), then the profile is updated. Result: asked twice, one record, and that record is the first answer. This matches the founder's report.
- **B.** Closed before the insert reached the server. Nothing is saved; the next opening asks again, and the second answer saves the only record.
- **C.** Signed out (or the session dropped) during the save. The profile update then matches no row: it reports no error, `recordTermsAcceptance` resolves, and nothing on the device or the server says the profile is still behind. Found in spec review (2026-12-25). It is code-confirmed and fits the session evidence below, but it is not proven for 2026-12-25.

**The founder's hypothesis is disproved for the measured case.** The hypothesis was that `hashIP` (`src/app/data/consent-helpers.ts:16`) waits up to 3 s for api.ipify.org before saving. The production CSP `connect-src` does not list api.ipify.org, so the browser refuses the request at once: 2 ms on https://claritypledge.com in headless Chromium (2026-12-25). The app's WebView loads the same site with the same CSP, but no trace was taken inside the WebView. Every `ip_hash` saved on production since 2026-12-24 is the `browser_…` fallback. That fallback cannot tell a refusal from a 3 s timeout. The fix does not depend on this: the answer is remembered before the lookup starts.

### Evidence (production, read-only, 2026-12-25)

- Founder's second account, profile `87d82577-4775-4586-b041-7d4bf7849e50`, Galaxy S22 Ultra store app (version 3, user agent `Android 16; SM-S908B … wv`): one `terms_acceptances` row, v2.3, `notice`, 16:02:41.59 UTC. Its profile now reads v2.3.
- Mixpanel, the same account, the hour of 16:00 UTC: `tos_gate_shown` ×2 (both on `/chats`, mode `notice`), `tos_accepted` ×1. Events sent from an app that is being killed can be lost, so the single `tos_accepted` does not prove the first save threw.
- `auth.sessions`: that account's only session started at 16:03:32.95 UTC, 51 s after the record. The session that wrote the record no longer exists, and a session row is deleted on sign-out. So the account was signed out between the two answers. That fits A followed by a new sign-in, and it fits C.
- A demo account on the same phone (`b3fccbee-6c43-4694-b00e-93a0840eb11b`) accepted at 16:02:20 UTC; shown ×1, accepted ×1. Two accounts were in use on one phone within 21 s.
- Sentry: no `terms-acceptance-gate` error since 2026-12-22. This rules out little: a save cut off by a kill never throws, and a killed app may not send its event.
- Not available: per-event Mixpanel times (no minute grain), Supabase request logs (the read-only token lacks `analytics_logs_read`), `auth.audit_log_entries` (empty for the last 30 days, a control, not a finding). These would separate A, B and C.

### Reproduction (2026-12-25)

`src/tests/p1926-reproduce.test.tsx`, before any fix: **3 failed, 2 passed.** Failing (the symptom): Continue on the notice with the app closed after the record (A) or before it (B), and Agree on the blocking popup closed after the record: each next opening shows the notice or popup again. Passing, and must stay passing: closing without a tap asks again and saves nothing; one account's tap never counts for another account on the device. The phone reproduction is owed to the phone check (the phone was in use by another session).

**Hypotheses:** H0 (founder): `hashIP` waits up to 3 s: **killed** for the measured case (2 ms, CSP). H1: nothing on the device remembers the tap, and the save has several steps that can be cut off (A, B, C): **survives** the canary. Confidence medium, because production cannot tell A, B and C apart.

**Scenario audit (Track B).** A tap reaches `recordTermsAcceptance` from four places: the gate's notice and popup (`terms-acceptance-gate.tsx`), the letter's stale-terms popup (`use-letter-stale-terms.ts`), and the live join's terms popup (`clarity-live-page.tsx`). A fifth caller, `saveSignupTick` (P1781), is not a tap: it saves an earlier sign-up line under its own one-try rules. So it must not write a remembered answer. Three places decide whether to ask, and each must finish a remembered answer first: the gate, the letter's check, and the live join's `blockingTermsPrompt`. The gate wrapping every route (`App.tsx:281`) is not enough, because the letter and live checks run on their own. All in scope, none deferred. Out of scope: `consumePendingTermsAcceptance` (a nonce held on the server, not a tap on this device).

## Invariants

- One tap on Continue (notice) or Agree (popup) is the person's whole answer: no further step from them is needed for it to count, even if the app closes immediately after the tap, or the account is signed out before the save finishes.
- An acceptance is saved only for the person who gave it, for the current version, on the device where they gave it. A remembered answer never counts for another account or another version, and is never made up (P1781: no record of an agreement nobody was asked for). Another account using the same device neither uses nor wipes it.
- A save the person was told failed ("Could not save your acceptance") is never saved later without them: the remembered answer ends with the failure, and they are asked again. A failure nobody is shown (the notice hides either way; a finishing save on a later opening) does not end it.
- A `terms_acceptances` record is kept for every saved acceptance, and the profile never says "accepted" without one (P1768).
- "Decline and log out" outweighs that account's remembered answer, whichever build wrote it and whatever its date (one dated ahead of the device clock is otherwise ignored, and would come back once the clock is put right), as `forgetSignupTick` does today, and leaves every other account's alone.
- With device storage unavailable, the tap saves exactly as before this fix.

## Reproduction Steps

1. Signed in, with `profiles.accepted_terms_version` behind `CURRENT_TERMS_VERSION`, on a phone.
2. Open the app; the terms notice shows.
3. Tap Continue, and close the app (swipe it away) at once.
4. Open the app again.
5. Observe: the notice shows again.

**Reproduction rate:** depends on timing: the app must close (or the account be signed out) before the save reaches the profile. Founder saw it once on 2026-12-25.

## Expected Behavior

The tap counts. The next opening does not ask again, and the acceptance record and the profile's version are saved for that account.

## Actual Behavior

The notice is shown again; the person has to answer a second time. Under A the one record is the first answer, and the second answer leaves no trace (its insert is a 23505). Under B the one record is the second answer.

## Affected Files

- `src/app/data/terms-answer-pending.ts` (new): the answer remembered on this device, one entry per account, each naming its terms version, a token for that tap and the tap's time.
- `src/app/data/terms-answer-given-here.ts` (new): `answerTerms` (a tap), `finishPendingTermsAnswer`, `saveAnswerGivenHere` (a cut-off tap, else the sign-up line).
- `src/app/components/auth/terms-acceptance-gate.tsx`: the notice and popup taps, the check before asking, "Decline and log out".
- `src/app/components/letters/use-letter-stale-terms.ts`: the letter's tap and its check.
- `src/tests/p1768-terms-popup.test.tsx`: the popup's save is asserted with its mode, `explicit`, which `answerTerms` now passes instead of leaving to the default (proof in the review receipt: the edited test still fails when the popup saves as `notice`).
- `src/app/data/terms-accepted.ts`: `blockingTermsPrompt`, the live join's check; it no longer asks when a re-read shows the version saved in between.
- `src/app/pages/clarity-live-page.tsx`: the live join's tap.
- `src/app/data/terms-records.ts`: `recordTermsAcceptance` takes `announce` (default true). A finishing save passes false and announces itself only once the profile is seen saved. `saveSignupTick` keeps calling it directly.

## Severity

**Medium.** The person is asked twice; they can answer again, and nothing is blocked.

## Fix Approach (as built)

Each tap calls `answerTerms(userId, mode)`. It writes `{account: {version, mode, token, at}}` to `localStorage` synchronously, before anything awaits, then saves through the same `api` functions as before. The entry ends in three ways, and only the save that wrote it can end it (the token), so a newer tap is never removed by an older save:

- **A popup's save fails** (gate, letter or live join): forgotten. The person is told there and then (the gate's popup shows "Could not save your acceptance" and stays open; the letter shows the same words in a toast and keeps its popup; the live join reports the failure on the page), and the answer is never saved later behind their back.
- **The notice's save fails:** kept. The notice hides either way and says nothing, so the tap is the person's answer and the next opening finishes it.
- **A save returns:** forgotten only once a read shows the profile current. Case C reports success while changing nothing, so the entry stays until the profile really moved.

A tap resolves when its save returns, as before this fix: the gate tracks `tos_accepted` and closes, the letter opens, the live join goes on, without waiting for the confirming read. A record row exists by then; when the profile was left behind (C), the entry finishes it on the next opening, which tracks `tos_accepted` once more with `finished_after_close: true`. So one tap can produce two `tos_accepted` events in that case, and the flag marks the second.

Before asking, each of the three checks (gate, letter, live join) calls `saveAnswerGivenHere`. That finishes a remembered answer for the signed-in account and the current version, and falls back to the P1781 sign-up line otherwise. The finish counts as saved only when the profile is then seen current, and only then announces, so no popup closes early (the recorder's own announce is turned off for it). A finish that leaves the profile behind returns false and keeps the entry; the person is asked unless a sign-up line is also waiting, which is saved under P1781's own rules. A finish that fails keeps the entry. Fully offline, the gate cannot read the profile either and shows nothing on that load, as before this fix; the live join asks with its blocking popup when its read fails, also as before. A blip that fails only the finishing insert asks while keeping the entry. The entry is finished on the next opening that can reach the server. A check waits for the latest save already running on the page for that account rather than starting another; two taps in a row each start their own. The gate's opening check forgets the account's entry when it finds the profile current; other checks leave it, and it is never replayed while the profile is current. "Decline and log out" forgets that account's entry, whichever build wrote it.

Entries are kept for at most 7 days by the device clock, and one dated more than a few minutes ahead of it is ignored. An entry for older terms is ignored when read and dropped from storage on the next write, which also drops any other account's dead entries (only those). An entry from a newer build (P1587: the installed app can run the previous one) is left alone, for the same account too: an older build's tap does not replace it and its checks do not remove it.

This follows the P1781 pattern (decisions.md 2026-12-04: "Pressing a sign-up button is remembered by that browser only"). Rejected-alternatives check: that entry rejects "marking every new account as accepted (a record of an agreement nobody was asked for)". This fix saves only a tap that happened, on that device, for that account, so it stays inside the ruling.

**Not handled, accepted:**

- The `accepted_at` of a finished answer is the server's `now()` at the insert, never a time the device supplies: under B that is the finishing save; under A the record already exists and keeps the first insert's time. The 7-day limit bounds the gap; past it the person is asked again. A finish already started has no deadline of its own.
- An answer to an older version is dropped. A version bump between the tap and the next opening asks for the new terms, which is correct: the new version needs its own answer.
- The live join itself is not resumed after a close: the person joins again. Only the terms answer survives.
- A terms popup is not tied to the account it was shown to, or to its own save: after a direct switch from one account to another (no sign-out between), the first account's open prompt can be answered by the second, and a late save can close or mark the next account's prompt; Escape during the live join's save breaks that join. All predate this fix, which makes such a tap survive a close but does not create it. Filed as P1931; the review tried binding the gate and letter here and removed it again to keep this fix to its own scope.
- Resuming the app without a reload while a save hangs keeps today's behavior.
- "Decline" cannot stop a save already on its way: one started in another tab, or a finish started on the same page by the letter or live check (the popup's own Decline is disabled while its own save runs). P1781's sign-up save has the same window today.
- If a forget's storage write fails after the tap's write worked, the entry stays and can be finished later, even after a shown failure or Decline.
- Cross-tab: and two tabs writing the entry list at the same instant can drop one account's entry (that account is then asked again).
- Signed out in the few milliseconds before a popup's insert: the insert is refused and the popup shows "Could not save", so that answer ends and the person is asked again.
- The profile update's zero-row case still resolves silently inside `recordTermsAcceptance`, as before (P1893's conditional update). This fix handles its consequence, not its signature.

**Untested, said plainly:**

- The live page's own Agree handler (`clarity-live-page.tsx`, one line: `answerTerms`, imported through `terms-accepted.ts`, in place of `recordTermsAcceptance`). Tests render that page, but none reaches its terms popup or presses Agree, so reverting the line would pass every test. Its check (`blockingTermsPrompt`) is tested; its new guard against a version saved in between is not (removing it passes every test, shown by mutation; with the current terms it changes nothing a person sees, because `termsPrompt` of the current version is a notice, `v2.3` having `requiresConsent: false`, and the live join does not block on a notice).
- `saveSignupTick` itself: the test shows `recordTermsAcceptance` writes nothing to the device and `saveAnswerGivenHere` falls back to the sign-up line; that `saveSignupTick` calls the recorder and not `answerTerms` is read from the source.
- Sign-out itself: case C is modelled as an update that changes no row, which is what a signed-out update does; the fake server has no sessions.

**Owed to the phone check:** that a synchronous `localStorage` write survives swiping the Android app away. The canaries model "closing the app" as unmounting the page and keep storage in memory, so they cannot prove it. Chromium may batch storage writes to disk. If it does not survive, the fix still covers C and any close that comes after a flush, but not an instant kill.

**Open question for the founder (not part of this fix unless approved):** the IP hash is never real on production because the CSP blocks the lookup. `[FOUNDER DECISION: keep a meaningless ip_hash, drop it, or allow api.ipify.org in the CSP]`.

## Acceptance Criteria

- [x] Tapping Continue on the notice and closing the app at once (cut off before or after the record; closing modelled as an unmount, the real swipe is the owed phone check below): the next opening does not show the notice, not even after the save is through, and the account has one `notice` record for the current version and the current version on its profile. Evidence: `src/tests/p1926-reproduce.test.tsx`, failing before the fix (3 failed, 2 passed), 32/32 after, with the existing terms suites (p1768, notice banner, p832) at 85/85 together.
- [x] The same for Agree on the blocking popup, with the record saved as `explicit`, and the popup never flashing up on the finishing opening (watched for 150 ms, not sampled once).
- [x] Signed out mid-save (the profile update changes nothing): the account's next opening finishes the answer and does not ask (C).
- [x] Not tapping (closing the app with the notice open): the next opening asks again, and no record is saved.
- [x] A remembered answer for account A does not count when account B signs in on the same device: B is asked. B's own answer does not wipe A's, and A is not asked on its next opening.
- [x] A save the person was told failed is not saved on the next opening; they are asked. A notice save that failed silently, and a finishing save that failed offline, are kept and finished on a later opening.
- [x] A finishing save that leaves the profile behind does not count: the person is asked and the tap is kept, for the notice and for the blocking popup (whose answer no longer closes the popup before it is confirmed).
- [x] An older tap's failed save never removes a newer tap of the same account; an older build keeps a newer build's entry, for another account and for the same one; a tap older than 7 days, or dated ahead of the device clock, is not saved, and the person is asked.
- [x] A remembered answer for an older terms version is not saved under the current version; the person is asked.
- [x] "Decline and log out" leaves nothing remembered for that account, a newer build's answer and one dated ahead of the device clock included, and another account's remembered answer stays.
- [x] With storage unavailable (reads and writes both throwing), the tap still saves.
- [x] The tap is remembered before anything awaits; `recordTermsAcceptance`, which the P1781 sign-up line calls, remembers nothing.
- [x] The letter page's check and the live join's check finish a cut-off answer instead of asking; the letter's own Agree is on the device before its save, and a failed one ends that answer (tested through the letter hook itself). With no tap to finish, the P1781 sign-up line is still saved. The live page's own Agree handler is not tested (see Untested).
- [x] Each guard above was shown to fail when its code is broken: 8 mutations in the first build, 12 after the first code review and 5 after the second, each failing at least one test (recorded in the review receipt). Not caught, and said so under Untested: the live page's Agree line and the live check's new guard.
- [x] Browser check owed: the Android test app (`com.claritypledge.app.test`, app-test.claritypledge.com) signed in on an account whose terms are behind. Tap Continue on the notice, swipe the app away at once, reopen. Look at: no notice on reopening, the profile at the current version, and no new console error from this change (read through the WebView's remote debugger). Also confirms whether the `localStorage` write survives the swipe. **Seen 2026-12-27, S22 Ultra, test app 1.4, app-test build U:** with the acceptance on record and the profile set back to v2.2 (the 2026-12-25 state), reopening showed no notice and the profile moved to v2.3; build T showed the notice again in that same state the day before. The `localStorage` note does NOT survive: on build T it was present right after the tap and gone after a force-stop and reopen, which is why the record-based check (`needsTermsAcceptance` catches the profile up) was added. A close before the tap reaches the server (0.2 s in one run) still asks again: nothing shows the person answered. Console errors were not read in this check.

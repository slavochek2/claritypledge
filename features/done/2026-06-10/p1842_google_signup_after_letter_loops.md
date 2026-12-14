---
status: all-done
type: bug
rank: 414
severity: high
date_reported: 2026-12-14
created_date: 2026-12-14
date_resolved: 2026-12-14
root_cause: "The letter was read before the reader had permission to read it, and a failed save sent the reader between two pages"
resolution: "Create the delivery first; a failed save stays on the sign-up page with a retry; no answers in the tab opens the letter"
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [letters, signup, google, rls]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: e2e/p1842-reproduce.spec.ts
  root_cause: "submitLetterResponseAuthenticated reads clarity_letters.sender_id before the reader is a receiver, so row permissions refuse it; signup and confirm pages then send the reader back and forth"
  confidence: high
  surfaces_in_scope: [google-signup-return, failed-save-on-signup, signed-in-without-answers]
  reproduced_at: 2026-12-14
completed_at: 2026-12-14
---

# P1842: Google sign-up after reading a public letter loops forever and loses the answers

## Summary

A reader who answers a public letter and then signs up with Google bounces between `/signup` and `/letter/:id/confirm` without end, and their answers are never saved. Found from INBOX-526.

## Root Cause

Two defects that combine:

1. `submitLetterResponseAuthenticated` (`src/app/data/letters-service.ts`) first reads `sender_id` from `clarity_letters`. The read policy admits only the sender or an existing receiver. A first-time reader is neither until `create_letter_delivery` runs, which is the step after. The read returns 406 and the function throws.
2. `signup-page.tsx` catches that and forwards to the confirm page, on the belief that the confirm page can re-submit the browser's draft. It cannot since P1768 (commit 6cf3c48f6): it only asks the server, which answers 410 because no reply is stored, and it then returns the reader to `/signup`.

P935 covered this path with a mocked save, so the refusal was invisible. A comment in `e2e/p1768-letter-links.spec.ts` notes the unsaved reply as "an older bug".

The throw is not reported to Sentry, so the absence of Sentry issues says nothing about how many readers met it.

## Invariants

- A failed save must never navigate automatically to a page that can send the reader back to retry it.
- The browser's draft is removed only after the answers are saved.

## Reproduction Steps

1. Signed out, open a sealed one-to-many letter at `/letter/:id`
2. Open it, rate the story, tap Continue; `/signup` shows "Save your responses"
3. Tap "Continue with Google" and complete sign-in (reproduced by returning through `/auth/callback` with the same redirect, in the same tab; Google's own screen was not driven)
4. Observe: the address alternates between `/letter/:id/confirm` and `/signup`; after a while "This is taking longer than usual"

**Evidence (TEST, 2026-12-14):** in about 20 seconds, 41 confirm calls answered 410 and 80 letter reads answered 406. No delivery or rating stored.

## Scenario Audit

| Reader | Result on TEST, 2026-12-14 |
|---|---|
| New, signs up by email, opens the link in another browser | Saved, ends on "Your answers are on their way" |
| Already signed in before opening the letter | Rating saved (opening the letter makes them a receiver) |
| Signs in after answering, same tab (Google) | Loops, nothing saved. **In scope** |
| Same, and the save fails for any other reason | Same loop. **In scope** |
| Signed in on the confirm page, with no stored reply and no answers in this tab (an email link whose reply has expired, for example) | Same loop, found while fixing. **In scope** |

## Expected Behavior

The answers are saved and the reader lands on the letter's "Your answers are on their way" page. If saving fails, the page says so and offers another try, with the answers kept.

## Actual Behavior

Endless redirect; no delivery, rating or position is stored.

## Affected Files

- `src/app/data/letters-service.ts` — `submitLetterResponseAuthenticated`, order of the letter read and the delivery call
- `src/app/pages/signup-page.tsx` — signed-in guard effect, `catch` branch
- `src/app/pages/letter-response-confirm-page.tsx` — where an expired reply sends the reader

## Severity

**High** — one of the two sign-up choices on this page loses the reader's answers.

## Fix Approach

Create the delivery first, then read `sender_id`: the reader is a receiver by then, so the existing policy admits the read. No permission or schema change. On a failed save, stay on `/signup` with the existing error wording and a retry; a retry skips answers that were already stored. When this tab holds no answers, the confirm page opens the letter instead of `/signup`.

## Acceptance Criteria

- [x] After answering a public letter and returning signed in through Google's callback, the reader lands on "Your answers are on their way"
- [x] The rating and the position they gave are stored under their own account
- [x] When saving fails, the reader sees an error and a "Try again" button, the address stops changing, and trying again saves the answers
- [x] When a save stored only part of the answers, trying again stores the rest and duplicates nothing
- [x] A signed-in reader with no stored reply and no answers in the tab lands on the letter, not in a loop
- [x] Email sign-up and already-signed-in readers still work
- [x] Regression test passes: `e2e/p1842-reproduce.spec.ts`

## Resolution

**Evidence (TEST, 2026-12-14):** `e2e/p1842-reproduce.spec.ts` 4 of 4; a one-off browser run covered email sign-up opened in a second browser and an already signed-in reader, both stored the rating; unit suite 20,459 passed. The failed-save screen was seen at 320, 375 and 1280 px. Google's own screen was not driven, and nothing was checked on prod.

**Test changed with the fix:** the Google test in `e2e/p1768-letter-links.spec.ts` asserted that the reply stays unsaved. It now asserts that it is saved, and fails with the fix removed.

**Outdated browser tests (INBOX-526):** seven tests looked for screens changed on purpose and now check today's site: the four in `e2e/p684-signup-flow.spec.ts` (P1379, P1781), two in `e2e/landing-no-horizontal-scroll.spec.ts` (P1004, P1392), one in `e2e/live-page-auth-gate.spec.ts` (P1351). Founder approved 2026-12-14, including dropping the check that the final page has no links into the app, and the line "Your answers are still here." on the failed-save screen.

**Known limitations (review, not fixed):**

- The delivery is marked completed before the answers are stored (older than this bug). If a save fails and the reader opens the link in another tab, that tab shows the letter as answered.
- When the letter's own sender signs in, "Try again" cannot succeed. The site menu stays on screen.
- A profile refresh while the failed-save screen is shown tries the save again in the background. It skips answers already stored.

---
status: all-done
type: bug
rank: 1
workstream: calls
created_date: '2026-12-09'
tags: [calls, rate-limit, direct-calls, ux]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: bba180c994028ef7533b8311b25a81013cd1ce6adbfd86e3446e2e1283689405
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-12
---

# P1805: "Too many tries" stops normal one-on-one calling, and the screen is a dead end

## Problem

**Situation:** A one-on-one call starts with a ring (`chat_call_ring`, P1711 D17). The ring is refused with CC007
`too_many` when any of three counts is reached, and the caller's call screen then shows "Too many tries. Wait a few
minutes and try again." with only Close (`CallControls.tsx` shows Call again only for `outcome`, never for `refused`).

**Complication:** The founder hits this during ordinary testing on TEST (2026-12-09):

> "the rules for too many tries are too strict, we never hit this on WhatsApp and we hit it all the time — something needs changing."

**Root cause (read from code and from TEST's call rows, 2026-12-09):** the count that trips is D17's *"a fourth
unanswered ring of the same person by the same caller within 15 minutes"*
(`20261125162601_p1711_call_round4.sql`, `chat_call_ring`: `answered_at IS NULL AND started_at > now() - 15 min`,
`>= 3`). The ceiling of 3 is low for how people redial, and the count **never resets**, even after a call in that
chat was answered in between. TEST shows the pattern twice in one chat (rings by the founder's account; times UTC):

| When | Outcome | Unanswered in the last 15 min |
|---|---|---|
| 12-09 06:46:09 | cancelled | 1 |
| 12-09 06:46:39 | missed | 2 |
| 12-09 06:53:18 | **answered** | 2 (not reset) |
| 12-09 06:54:33 | declined | 3 → any ring in this chat refused until 07:01:09 |
| 12-08 16:13:01 / 16:13:43 / 16:19:21 | cancelled, missed, missed | 3 → refused until 16:28:01 |

A refused ring writes no row, so the refusals themselves are not in the data; the windows above are where the rule
must have answered `too_many` to any further ring in that chat. **UNVERIFIED** that each reported sighting fell in
these windows (no refusal log was read). Both other counts (6 started calls, 6 passes per 5 minutes) stayed at 3 or
below for every person in the same data, so they did not trip.

Cancelled and busy rings rightly count as unanswered: each writes a "Missed call" line for the person called
(`_chat_call_write_line`; `call-line.ts` `isMissedForReader`: cancelled, missed and busy read "Missed call" to them).

One count is wrong in kind though it did not trip here: `chat_call_issue_pass` and the ring's pre-check count **every
pass** toward 6 per 5 minutes, and every join asks for a new pass (`use-call.ts` `join`, the only caller of
`requestPass`), so Rejoin after Leave (P1777), joining again after a lost connection, a page reload in a call and a
second device's takeover (D8) all spend the same budget as new calls. The engine's own reconnects inside one
connection ask for no pass, so they never counted. Every count is per person: the callee is never limited by the
caller's rings and spends only their own passes.

**Question:** Which limits keep ring spam and short-connection metering abuse bounded while normal use, including
fast testing, does not meet them; and what does the screen offer when a limit is met?

## Appetite

Blast radius: medium-high, every call start and join for every person, on server functions called per request.
Reversibility: high, a migration re-creating `chat_call_ring` and `chat_call_issue_pass` with their previous bodies
and dropping the new limits helper reverts it; no data changes. Decision density: low; P1711's limits were delegated
to the agent (decisions.md 2026-11-24, item 5), the founder asked for this change today, and the only founder call
is the new copy.

## Solution

**S1. The unanswered-ring rule resets on a conversation and allows 5.** In one direct chat, the caller's rings count
when they ended unanswered (`answered_at` null: missed, declined, cancelled, busy) and started after the later of:
15 minutes ago, and the `answered_at` of the latest answered call in that chat, whoever started it. The ceiling rises
from 3 to 5: the 6th unanswered ring in a row is refused. Someone who keeps ringing a person who never answers is
still stopped; once the two of them talk, the count starts again. Only an **answered** call resets it: a call-back
that is itself missed, declined or busy resets nothing (so a victim's ignored call-back cannot renew a caller's
allowance).

**S2. The per-person rate counts different calls, not joins.** The rule "6 per 5 minutes" counts the **distinct
calls** this person started or joined in the last 5 minutes (the union of call ids from their `chat_calls` rows with
`started_by` = them and their `chat_call_passes` rows, each within 5 minutes), so a pass for a call already in that set
is free against it. The ceiling stays 6, so one person can hold no more of the account's 90 call places than today.
*Refined in review (rounds 1 and 2):* the calls a person started count on a ring and on a pass that starts a call,
never on a pass that joins a running call. Otherwise someone with six unanswered rings who answers a call-back is
refused the pass after Accept, a new dead end. Joining a running call counts the calls the person holds a pass for.
A backstop of **12 passes per 5 minutes in all**, rejoins included, bounds a loop of joins. The ring's pre-check
applies both (D17 applies the pass function's per-person rate before ringing). `_chat_call_limits()` keeps its
signature and values (no DROP); the new numbers (5 unanswered rings, 15-minute ring window, 12 passes) live in one
new helper that both functions read.

**S3. A refused ring says when it clears.** `chat_call_ring`'s `too_many` refusal carries, as the error's detail, the
whole seconds until every count that refused it is back under its line: for each tripped rule, the time at which the
item that brings the count below the ceiling (the (N-L+1)-th oldest of N counted items for ceiling L; for the
distinct-calls rule, ordered by each call's latest start or pass in the window) leaves its window; the latest of
those, rounded **up** to whole seconds plus 1, never below 1. The pass function's refusal and the `call-pass` edge
function are unchanged (no function deploy).

**S4. The direct-call refusal screen is not a dead end.** On a `too_many` ring refusal with a time, the client turns
the seconds into a deadline at once (receipt time plus seconds, so a hidden or throttled tab does not stretch the
wait) and the refused screen shows a countdown to it. At the deadline the screen shows **Call again** (the same
primary button an outcome shows) next to Close; pressing it rings once. No ring is sent automatically. With no time
(an older server, an unreadable detail), the screen is today's: the message and Close.

Copy, drafted for the founder's approval at UAT (P1711: the agent drafts, the founder approves):
Approved by the founder 2026-12-12.
- while waiting: "Too many calls in a few minutes. You can call again in {m:ss}."
- at the deadline: "You can call again now." with **Call again** and Close.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Ring spam: 5 unanswered rings per chat, reset by an answered call, rings one person more than before | ACCEPT | Only an answered call resets; the overall rate (6 different calls per 5 minutes per caller) is unchanged; Block stops anyone (P1711 Risks) |
| A loop of rejoins shortens connections below one sweep interval, so their minutes are never metered (P1711 Risks: "bounded by the rate rule") | ACCEPT | Bounded by the 12-pass backstop instead of 6, so up to twice the short connections; it needs a deliberate script, the person and month minute lines still hold on what is seen, and the weekly comparison with the vendor's usage page catches drift (P1711) |
| Edge function invocations from one abusive person rise with the backstop | ACCEPT | See Cost Budget; refused requests were never capped either |
| P1738 (Android ringing, open) states P1711's "fourth unanswered ring within 15 minutes" in its D9 and sizes push sends from it | MITIGATE | P1738 D9 adopts P1711's rules by reference (founder 2026-11-26: "go with what we decided there"), so it inherits this change; its Cost Budget figures read from 3 per 15 minutes must be re-read when it ships. Its spec is not edited here; P1805 is built from `main`, where P1738's code is absent |
| A press of the chat's own Call button during the countdown rings again | ACCEPT | The server refuses it again and the screen shows the fresh time; nothing reaches the other person |
| The rate check in the pass function moves after the running-call lookup (it needs the call id) | MITIGATE | Place it before any write (the event meeting's `ends_at` sync); every refusal keeps its own code |

**Non-Goals**
- Do NOT change any other limit (people per call, account places, month minutes, person share, the hour, the 6).
- Do NOT auto-ring when the wait ends; a ring reaches another person and must be a press.
- Do NOT change the group or event join's refusal screen or the `call-pass` edge function. With S2 a rejoin no longer
  spends the rate, which is how group calls met it; a group `too_many` now needs 6 different calls or 12 passes in 5
  minutes, and keeps today's message.
- Do NOT edit P1738's spec or the Android code.
- Do NOT add a "who can call me" setting (P1711 deferred it).

## Invariants

- Every refusal still happens on the server, before any row or pass is written; the client only shows what the
  server answered (P1711 D3, fail closed).
- `chat_call_issue_pass` and `chat_call_ring` keep their grants, signatures and return shapes for every non-refused
  answer (`client-safe`).
- A ring the person did not press is never sent.

## Acceptance Criteria

- [x] In one direct chat: 4 unanswered rings (any mix of cancel, missed, declined), an answered call, then 5 more
      unanswered rings: every ring is let through. Verified on TEST: `e2e/integration/p1805-call-rate-limits.spec.ts`
      test 1, rings by a signed-in person through the real RPC, ended in turn as cancelled, declined and missed (each
      row's end reason checked).
- [x] 5 unanswered rings of the same person in one chat with no answered call between: the 6th is refused
      `too_many`; a call-back from the other person that is missed or declined does not let the 6th through; after a
      call in that chat is answered, the next ring is let through. Verified on TEST: the same file, tests 1 to 3 (test 2
      makes one missed and one declined call-back).
- [x] Leaving and rejoining the same running group call 7 times in 5 minutes is let through every time (today the 7th
      pass is refused). Verified on TEST through the deployed `call-pass`: `p1711-room-calls.spec.ts` test 6, 12 passes
      on one call let through.
- [x] The 13th pass in 5 minutes is refused `too_many`, and a 7th different call started or joined in 5 minutes is
      refused `too_many`. Verified on TEST: P1711 test 6 (the 13th pass), P1805 test 4 (a 7th call refused by ring and
      by pass, a call dated by its latest pass), test 5 (the backstop refusing a ring) and test 6 (calls a person
      started count against their next ring, never against joining a call they answered: review round 1).
- [x] A `too_many` ring refusal carries a whole number of seconds, at least 1; ringing again right after that many
      seconds is let through. Verified on TEST for each rule: P1805 tests 2, 4 and 5 move the rows back by exactly the
      named seconds and the ring goes through; in test 2, 30 s short, it is still refused (the control).
- [x] A refused ring shows the countdown; at zero the screen shows Call again, and pressing it rings. Checked in a
      browser at 375px, 320px and desktop: `e2e/p1805-call-too-many.spec.ts` in Chromium against TEST, screenshots at
      1280, 375 and 320 in both states, no sideways scroll, buttons inside the window and at least 40px tall.
- [x] A refusal without a time shows today's message with Close (no countdown, no button). Verified by unit tests
      (`src/tests/p1805-call-too-many.test.tsx`, the model and the controls).
- [x] The existing P1711 call tests (unit, `call-pass` function tests, the integration suite's rate test updated to
      the new rule) pass on TEST. Unit suite passed; `call-pass` Deno tests 106 passed; P1711 integration 17 of 18
      passed, test 6 rewritten to the new rule. **Open:** test 8b fails, and not because of this change: P1780 added an
      `unshare` field to the sweep's decision (the sweep function on TEST returns it) and 8b, unchanged on `main`,
      still expects the older shape. Founder accepted 8b as known on 2026-12-12; its fix is filed as a follow-up note.
- [x] Founder approves the new copy at UAT. (2026-12-12: "Ship with this wording".)

## Cost Budget

Signal: a migration re-creates two functions called per request (`chat_call_ring`, `chat_call_issue_pass`) and adds
one helper they read. The client countdown is a local timer and sends nothing; Call again is one press, one ring.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Normal use unchanged: 1 ring RPC per call started, 1 pass (5 requests, P1711 budget) per join. The new counts are indexed queries inside the same database call: 0 more requests | Worst case, one person pressing as fast as allowed: rings 6 per 5 min x 12 = 72 RPCs (unchanged); passes 12 per 5 min x 12 = 144 invocations x 5 requests = 720 requests (was 6 x 12 x 5 = 360). Refused presses: 1 RPC or invocation each, uncapped before and after | Integration: the ring rule by seeding 4 unanswered ring rows (1 insert), then 2 real rings (the 5th let through, the 6th refused; each let-through ring ended by 1 cancel) = 1 + 2 + 1 = 4 requests; the backstop by seeding 11 recent passes (1 insert), then 2 passes (1 let through = 5 requests, 1 refused = 3) = 9; the distinct-calls rule by seeding 5 call rows and 5 passes (2 inserts), then 1 ring in another chat refused (1 RPC) = 3; the rejoin case: 7 passes on one group call = 7 x 5 = 35, replacing test 6's 7 passes (35). About 51 requests, 16 more than today's test 6. Unit tests: 0 |
| Egress (bytes) | A refused ring's error grows by its detail, a number: under 20 bytes | 0 in normal use | under 1 KB |
| Log lines | Unchanged per refusal: 1 database error line per refused RPC, 1 platform line per invocation (P1711) | Worst case 72 + 144 = 216 platform lines (was 144) | 3 refusals in tests, 3 database lines |
| Service unit (engine) | Unchanged per normal call; rejoins of a call already joined are newly let through | 0 in normal use | 1 engine room ensured by the rejoin case (the same room 8 times) |

1. **Fits the plan limit today?** Edge function invocations: Supabase Free, 500,000 per month. Normal use is
   unchanged (1 to 2 passes per person-hour, P1711). Worst case per abusive person = 144 x 730 = 105,120 a month at
   the backstop (was 72 x 730 = 52,560); a refused flood was already uncapped. Fits for normal use; the abuse case is
   the class P1711 accepted.
2. **Fits at 10x?** Normal use adds nothing per join, so it is P1711's answer: 10 x active users x passes per
   person-hour x 730, read against the registry row.
3. **If no:** Supabase Pro, from $25/month (registry).

## Related

- P1711 (`features/done/2026-06-10/p1711_in_app_calls_in_rooms_step_two.md`): D3 pass rules, D8 takeover, D17 ring
  limits, Risks rows on the rate rule.
- P1738 (`features/p1738_android_app_with_ringing_calls.md`): D9 inherits D17's limit.
- P1777: Rejoin after Leave, a source of extra passes.
- decisions.md 2026-11-24 [product] "Room calls ship sound and video together on the free plan with hard limits":
  the design of the limits was delegated to the agent.

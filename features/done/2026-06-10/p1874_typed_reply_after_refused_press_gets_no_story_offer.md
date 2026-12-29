---
status: all-done
type: bug
rank: 431
severity: medium
workstream: mirror
date_reported: 2026-12-17
created_date: 2026-12-17
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [clarify, mirror, stories, p1632]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-29
---

# P1874: A typed reply after a refused Clarify press gets no story offer

## Summary

Sibling of P1871. When Clarify refuses a press (suggestions shown) and the owner types a reply in the thread instead of tapping a suggestion, the point drafted from that reply is published with no story offer.

## Root Cause

Confirmed by test 2026-12-30 (`Expected "ask", Received "none"`): `clarify_message` (latest definition `supabase/migrations/20261204130001_p1632_merge_p1775_round_2.sql`) sets `story_plan = 'ask'` in its final branch only when `v_first` (the thread has no draft at all). After a refused press a draft exists, so `v_first` is false and the plan stays `none`. P1871 fixed the tapped-suggestion path (`clarify_another`) by carrying over the refused press's plan; this path was found in P1871's review round 2 and left out to keep that fix narrow.

## Reproduction Steps

1. Verified owner presses Clarify on a vague message; the Mirror answers with suggestions.
2. Instead of tapping one, type a reply in the Mirror thread.
3. A point is drafted; Publish it.
4. Observe: no story offer.

## Expected Behavior

The same as P1871: the point takes the refused press's story plan and its story is offered after Publish, once per press.

## Actual Behavior

`story_plan = 'none'`, no offer.

## Affected Files

- `supabase/migrations/20261204130001_p1632_merge_p1775_round_2.sql`: `clarify_message`, final `ELSE` branch (where the fault was).
- Fixed in `supabase/migrations/20261229195552_p1874_typed_reply_story_offer.sql` and `20261229202123_p1874_used_offer_stays_used.sql` (the second also redefines `clarify_another`).

## Severity

**Medium**: the user can still add a story by hand; the tap path (more common) is fixed by P1871.

## Fix Approach

In `clarify_message`'s final branch, apply P1871's rule: copy the plan from the newest refused press draft with a plan, unless the thread already published a point, has a story or made an offer. Reuse P1871's integration spec pattern.

## Acceptance Criteria

- [x] A typed reply after a refused press is offered its story after Publish [post-deploy] check the next typed reply on prod is offered its story
- [x] No second offer once the thread published a point, has a story or made an offer
- [x] Regression test calling the real RPCs

## Fix (2026-12-30)

`supabase/migrations/20261229195552_p1874_typed_reply_story_offer.sql` redefines `clarify_message` with one added statement, the same as P1871's in `clarify_another`: the reply takes the plan of the thread's newest press when that press was refused and planned, and the press as `plan_group`, so a typed reply and a tapped suggestion from one press share one offer. Nothing else in the function changed (compared with the version before by diff).

`supabase/migrations/20261229202123_p1874_used_offer_stays_used.sql` (review round 1, Opus) adds one condition to both functions: a press whose own offer was used gives its plan to nobody. Without it, a story that such a press made at once and the owner deleted was offered again on the next reply or suggestion, with a second model run. The tapped path had this since P1871.

- **Unchanged on purpose:** after a published point that still exists, a typed message makes a new point with an offer of its own (P1632 review round 1).
- **Accepted, older than this fix:** in a call thread with several presses, a reply typed after a newer refused press refines an older unpublished card if there is one, and keeps that card's plan.

## Evidence

- `e2e/integration/p1871-suggestion-story-offer.spec.ts`, three new P1874 tests with the real RPCs on TEST: before, the first failed with `Expected "ask", Received "none"`; after, all 8 pass, with every other browser test that uses `clarify_message` or `clarify_another` (40 of 40). The third (a used offer stays used) failed on the first migration with `Expected "none", Received "tick"`.
- Before they were applied to TEST, both migrations ran in a rolled-back transaction, called as a signed-in person.
- `src/tests/integration`, the five files that use it: 133 pass, 2 fail. The two (`p1631-publish.test.ts` (a) and (d)) expect a later member not to read older cards; P1817 changed that on 2026-12-09, so they are out of date and not part of this fix.

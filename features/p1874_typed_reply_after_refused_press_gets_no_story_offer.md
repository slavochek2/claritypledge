---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1874: A typed reply after a refused Clarify press gets no story offer

## Summary

Sibling of P1871. When Clarify refuses a press (suggestions shown) and the owner types a reply in the thread instead of tapping a suggestion, the point drafted from that reply is published with no story offer.

## Root Cause

UNVERIFIED by test, read from code: `clarify_message` (latest definition `supabase/migrations/20261204130001_p1632_merge_p1775_round_2.sql`) sets `story_plan = 'ask'` in its final branch only when `v_first` (the thread has no draft at all). After a refused press a draft exists, so `v_first` is false and the plan stays `none`. P1871 fixed the tapped-suggestion path (`clarify_another`) by carrying over the refused press's plan; this path was found in P1871's review round 2 and left out to keep that fix narrow.

## Reproduction Steps

1. Verified owner presses Clarify on a vague message; the Mirror answers with suggestions.
2. Instead of tapping one, type a reply in the Mirror thread.
3. A point is drafted; Publish it.
4. Observe: no story offer.

## Expected Behavior

The same as P1871: the point takes the refused press's story plan and its story is offered after Publish, once per thread.

## Actual Behavior

`story_plan = 'none'`, no offer.

## Affected Files

- `supabase/migrations/20261204130001_p1632_merge_p1775_round_2.sql`: `clarify_message`, final `ELSE` branch.

## Severity

**Medium**: the user can still add a story by hand; the tap path (more common) is fixed by P1871.

## Fix Approach

In `clarify_message`'s final branch, apply P1871's rule: copy the plan from the newest refused press draft with a plan, unless the thread already published a point, has a story or made an offer. Reuse P1871's integration spec pattern.

## Acceptance Criteria

- [ ] A typed reply after a refused press is offered its story after Publish
- [ ] No second offer once the thread published a point, has a story or made an offer
- [ ] Regression test calling the real RPCs

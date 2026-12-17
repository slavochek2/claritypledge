---
status: all-done
type: bug
rank: 429
severity: high
workstream: mirror
date_reported: 2026-12-17
created_date: 2026-12-17
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [clarify, mirror, stories, p1632]
disclosure: public
pipeline_ran: [create-bug, fix]
date_resolved: 2026-12-17
root_cause: clarify_another (the tapped-suggestion path) never set story_plan, so no story offer after Publish
completed_at: 2026-12-17
---

# P1871: A point drafted from a tapped Mirror suggestion never gets a story offer

## Summary

When Clarify cannot find a clear disagreement, the Mirror offers suggestions. A point drafted by tapping one of them is published without any story offer, while a point drafted directly gets one (P1632).

## Root Cause

A tapped suggestion calls `clarify_another(p_instruction)` (latest definition: `supabase/migrations/20261204130001_p1632_merge_p1775_round_2.sql`), which inserts the draft and never sets `story_plan`, so it stays `none`. The direct press sets `ask`; `clarify_message` sets it only for a thread with no draft at all. Publish then offers nothing.

Prod evidence, 2026-12-17 (founder's own call, private drafts):

| Draft | How made | story_plan | Story offered |
|---|---|---|---|
| a3c292bb | tapped suggestion after refused b642aa71 | none | no |
| 4deb1357 | direct press | ask | yes, story published |
| 3c7b6b62 | tapped suggestion after refused 4cab8914 | none | no |

Founder's words: "the first time it just gives me the point and then it doesn't give the story."

## Reproduction Steps

1. Verified user, a chat with a message too vague for a point (or a live call transcript).
2. Press Clarify. The Mirror answers with suggestions (draft state `refused`).
3. Tap a suggestion. A point is drafted.
4. Publish to chat. Observe: no story offer; the card shows only "+ Add a story".

**Reproduction rate:** 100% on the suggestion path.

## Expected Behavior

A point drafted from a tapped suggestion is the thread's first point, so after Publish the Mirror offers its story, the same as a direct press.

## Actual Behavior

`story_plan = 'none'`; no offer after Publish.

## Affected Files

- `supabase/migrations/20261204130001_p1632_merge_p1775_round_2.sql`: `clarify_another`, which never set `story_plan`. Fixed in `supabase/migrations/20261217094709_p1871_suggestion_point_story_offer.sql`.

## Severity

**High**: vague conversations, common in live calls, always go through suggestions, so those users never see the story feature.

## Fix Approach

New migration redefining `clarify_another`: a tapped suggestion takes the story plan of the thread's newest press when that press was refused and planned (`story_plan`, `plan_lines`, `reason_line_ids`, and the press as `plan_group`, so one offer covers every card from it). It is skipped when, after that press, the thread published a point (even one since deleted), has a story or made an offer. An unpublished point does not use up the offer. "Another point" without an instruction is unchanged. A live-call thread holds several presses, and each keeps its own offer.

Review: 5 rounds (Gemini every round, GLM and Opus in round 1). Fixed: the hard-coded plan, the re-offer after a deleted point, the unpublished point blocking, two cards of one press both offered, and the older press used in a call thread. Known and accepted (rare timing in multi-press calls): a card from before the newest press, published after it, uses up that press's suggestion offer; tapping an older press's card after a newer press takes the newer press's plan. The typed-reply path is filed as P1874.

## Acceptance Criteria

- [x] A point drafted from a tapped suggestion after a refused press gets the refused press's story plan and the story offer after Publish (TEST, real RPCs incl. `clarify_publish`: offer kind `reason`, offer_state `offered`; failed "Expected ask, Received none" before the fix) [post-deploy] check the next tapped suggestion on prod is offered its story
- [x] No second offer: a later suggestion, a suggestion after a deleted point, plain "Another point" and an unverified owner all stay `none` (the deleted-point case failed on the first version, passes now)
- [x] Regression test proves both, calling the real RPC (5 passed on TEST, 2026-12-17, incl. a second press in a call thread)

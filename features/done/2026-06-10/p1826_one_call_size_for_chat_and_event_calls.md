---
status: all-done
type: task
workstream: calls
created_date: '2026-12-10'
tags: [calls, limits]
disclosure: public
rank: 1
pipeline_ran: [dev]
drafted_by: opus
exec_model: opus
completed_at: 2026-12-10
---

# P1826: One call size for chat calls and event meetings

## Problem

> Founder framing, verbatim: *"i think its houdl be same nubmer as event meetings? i mean same vairable - i see not reason to use deiffernet variables?"* and *"lets make it 909 for both - Make it 90 for both. i mean after pricing we will separate per paid or not paid user which imho is better"*

Chat calls allowed 8 people and event meetings 90 (P1746). Until pricing splits limits by paid and free accounts, one size is enough.

## Appetite

One limit value, one copy line, one doc line.

## Solution

`_chat_call_limits()` returns 90 for `people_per_call`, the same as `event_people_per_call` and the account total. The monthly minute and data budgets stay the brake on cost. The refusal text drops "(8 people)". The two columns stay, so pricing can split them again by account type without a type change.

## Risks / Non-Goals

- A group chat call can now grow to 90 people, and a large call uses the monthly minutes faster. Accepted by the founder 2026-12-10.
- Not in scope: limits by paid or free account (comes with pricing).

## Done-When

- [x] `_chat_call_limits()` returns 90 for both sizes on TEST (`[{"people_per_call":90,"event_people_per_call":90}]`).
- [x] The migration refuses to apply if the two sizes differ or are not 90: control with 8 raised `P1826: chat and event call sizes must both be 90 (got 8, 90)`.
- [x] The "call is full" message no longer names 8 people.

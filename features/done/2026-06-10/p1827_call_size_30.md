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

# P1827: Every call holds at most 30 people

## Problem

> Founder framing, verbatim: *"maybe we dont need 90 - lets be realistic - up to 45? ... verificaiton of udnerstnading is proably for teams up to 20 max realistically speaking? so maybe we shold limit to say 30 even"* and *"ok lets go with 30"*

P1826 set every call to 90 people, the whole account total, so one runaway call could block every other call and use the month's minutes in about 50 minutes.

## Appetite

Two limit values and the tests that name them.

## Solution

`_chat_call_limits()` returns 30 for both `people_per_call` and `event_people_per_call`; the account total stays 90, so a full call leaves room for two more. The migration refuses to apply unless the values are 30, 30 and 90. The p1711 integration test fills a call with 30 instead of 8, and its call-length check reads 180 minutes (P1787).

## Risks / Non-Goals

- ACCEPT: an event with more than 30 attendees refuses the 31st. Raise the value if a real event needs it.
- Not in scope: limits by paid or free account (pricing).

## Done-When

- [x] TEST returns `{"people_per_call":30,"event_people_per_call":30,"people_account":90}`.
- [x] The migration refuses other values: control with 8 raised the P1827 exception.
- [x] `p1711-room-calls` and `p1787-call-limits` integration tests pass on TEST except 8b, which fails on main too (screen-share `unshare` key from P1780, unrelated).

---
status: all-done
type: story
rank: 378
workstream: events
created_date: '2026-12-03'
tags: [events, registration, hikes]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: low
driver: heuristic
related:
  - p1675
  - p1714
completed_at: 2026-12-03
---

# P1773: The hike form says why it asks, and volunteering is a Yes/No

## Problem

The hike form asks for a required introduction without saying why a hike asks for it or that people are free to disagree. Some people who opened the form for the 2026-12-06 hike left without registering; the cause is not proven. The role list also shows to everyone.

> Founder framing, verbatim: *"If you want you can introduce another question that is you want to consider volunteering and then people say yes or no and only if they say yes they see the list"*

## Appetite

Blast radius: one form, all hikes that ask before the seat. Reversibility: git revert, no data change. Decision density: zero left; the founder approved the wording on 2026-12-03.

## Solution

Replace the lead text (P1675 R12), make "When will you do it?" a heading, and ask "Do you want to consider volunteering?" with No selected. Yes shows the roles. "Participant" (R16) goes; No stores the same empty help answer. A missing role says "Choose how you would like to help." No link in the form: it would lead people away.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Fewer volunteers, since roles show only after Yes | ACCEPT | The host can ask in the group chat |

- Do NOT change stored answers, the server rules, or whether the introduction is required.

## Done-When

- [x] The lead text, heading and volunteer question match the approved wording: form tests.
- [x] Yes without a role is refused and focus goes to the first role; No drops a chosen role; a role lost by changing transport keeps Yes and asks again: form tests.
- [x] No horizontal overflow at 320, 375 and 1280: browser measurement and screenshots, 2026-12-03, with a stand-in event.
- [x] The P1675 and P1730 tests pass: 245 of 245, 2026-12-03.

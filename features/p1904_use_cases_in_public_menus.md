---
status: week
type: task
rank: 443
workstream: product
created_date: '2026-12-23'
tags: [navigation, menu, use-cases]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: sonnet
exec_effort: low
driver: anomaly
related: [p1903]
---

# P1904: The public menu lists use cases once

## Problem

On a computer the use-case pages are listed twice: under "Use cases" in the top bar and again in the menu beside it.
On a phone the public menu lists each one as its own row, which makes the menu long.

> Founder, 2026-12-23: *"should we "group" all use case pages under ahte use case over point and on hover it shows
> then subagapes? (otherwise the menue grows)"*, then: *"not sure if redudandcy is justified?"* Approved "yes".

## Appetite

Blast radius: low (public menus). Reversibility: git revert. Founder decisions: none left.

## Solution

- **Computer:** take the use cases out of the public menu. The top bar's "Use cases" stays.
- **Phone:** the public menu has one "Use cases" row that opens on tap, as the signed-in menu already does.
- A public menu shown where the top bar has no "Use cases" link keeps them, grouped under one row.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Phone visitors need one more tap to see the pages written for them | ACCEPT | Founder chose the shorter menu |

- Do NOT change the signed-in menus or the top bar.

## Done-When

- [ ] Logged out on a computer, the menu lists no use-case pages and the top bar still does
- [ ] Logged out on a phone, one "Use cases" row opens the pages
- [ ] Every use-case page is still reachable from every public page at both widths

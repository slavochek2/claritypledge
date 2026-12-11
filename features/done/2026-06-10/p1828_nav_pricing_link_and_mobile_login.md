---
status: all-done
type: story
rank: 405
workstream: growth
created_date: '2026-12-11'
tags: [navigation, pricing, mobile, login]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
completed_at: 2026-12-11
---

# P1828: Pricing back in the menu, and Log in visible in the mobile header

## Problem

> Founder, verbatim: "Pricing page is not linked. but maybe it should like in the menu ... for logged in users but also for logged out users ... the menu especially on the mobile is very long and it's hard to find login. Should we put login as we do on desktop near tools also on mobile?"

Pricing was taken out of the menu on 2026-10-07 because the old €295 membership no longer fit; the code comment says `/pricing` stays URL-only "until the paid offer is re-decided". P1794 re-decided it (Free / Premium / Custom). On mobile, Log in sits at the bottom of a long menu, under every content group, while desktop shows it in the header next to Tools.

## Appetite

Blast radius: one surface (the public header and menu, all visitors). Reversibility: git revert. Decision density: settled — founder approved the recommendations 2026-12-11 ("ok").

## Solution

1. Add **Pricing** (`/pricing`) as the last item of the **Product** group in `PUBLIC_NAV_GROUPS`, so the mobile menu and desktop dropdown both show it, signed in and signed out. Label "Pricing" (recommended, accepted with "ok").
2. Logged-out visitors on mobile see a visible **Log in** link in the header bar, beside the menu button. The blue primary CTA stays inside the menu, not in the header (founder-accepted recommendation, keeps the 320px header uncrowded).
3. The mobile menu no longer repeats Log in once it is in the header (same as desktop's P856 `hideLoginItem` behaviour). Create account / Take the pledge stays in the menu.
4. Group order unchanged: Use cases, Product, Learn (P1087, founder).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Header crowding at 320px (logo + Log in + menu button) | MITIGATE | Screenshot at 320px; Log in is a text link, not a button |
| Signed-in bottom bar covering the menu end (decisions 2026-11 P1310 follow-up) | ACCEPT | Unchanged by this work; Pricing adds one row inside the scroll area |

**Non-Goals**
- Do NOT reorder Use cases / Product / Learn.
- Do NOT change the desktop header.
- Do NOT add a header Log in for signed-in users.

## Acceptance Criteria

- [x] Pricing appears under Product in the mobile menu and the desktop dropdown, signed out and signed in, and opens `/pricing`
- [x] Signed out at 375px and 320px, "Log in" is visible in the header without opening the menu, and opens the login page
- [x] The open mobile menu does not show a second Log in
- [x] Signed in, the mobile header shows no Log in
- [x] Nav tests updated (P1087 groups, P1310 mobile nav) and passing

## Related

- P1794 (three-plan pricing page), P1087 (nav groups), P1310 (mobile nav), P856 (desktop visible Log in)

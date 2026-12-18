---
status: all-done
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: medium
rank: 1000108
changes: p1866
tags:
  - redesign
  - p1866
  - pricing
created_date: 2026-12-18
pipeline_ran: [change-request, dev, ship]
disclosure: public
superseded_by: p1881
completed_at: 2026-12-18
---

# P1878: Guided start sells team sessions, not group training

> **Redesign of:** [P1866: The pricing page leads with a guided start](p1866_pricing_page_leads_with_guided_start.md)
> **What was wrong:** The card promises "Group training 6 x 60 min, with the founder, every two weeks" next to six personal sessions. No group exists yet, so the founder would be selling something they would first have to fill, and the fixed two-week rhythm is a schedule the buyer never asked for. The two-week refund window was tied to that rhythm.

## Operating Mode

> This spec is an **incremental correction** to P1866, not a greenfield design.
> The predecessor spec is **read-only shipped history**: do not recommend edits to it.
> Implement the delta below. Settled decisions from P1866 are not up for re-examination.

## Problem Statement

Founder, 2026-12-18: "I have no group and now I offer this group training which makes me, you know, it burdens me." "They can spend their 60 minutes in the way they want, right? And then also they can invite their whole team." On the refund: "It's not two weeks, it's within two sessions." The buyer is promised a group that does not exist, and a rhythm and refund window that no longer fit once sessions are booked freely.

## Jobs To Be Done

- **Preserved from P1866:** get guided help from the founder, then carry on alone; buy directly through Stripe; know the money-back terms before paying.
- **Corrected:** the founder's time goes to the buyer and the people they bring, not to a group the founder must recruit.
- **New:** a leader can bring their team (up to 6) into the sessions.

## Current State

Guided start card in `src/app/components/landing/plans-config.ts`:

**Before (current):**
```
Guided start            $1,200 for 3 months
[Two-week money-back guarantee]
Everything in Premium included
Personal coaching   6 x 45 min   with the founder, every two weeks
Group training      6 x 60 min   with the founder, every two weeks
[ Work with the founder ]
```
Terms (`src/app/content/tos.md:323`): "you can ask for a full refund until two weeks after the first of your six personal sessions."

## Root Cause

The P1866 offer was designed around a group programme that would need recruiting before it could be delivered. The session rhythm and the refund window were both written against that schedule (`plans-config.ts:95-99`, `tos.md:323-324`).

## Redesign

**After (redesign):**
```
Guided start            $1,200 for 3 months
[Full refund before your second session]
Everything in Premium included
Sessions with the founder   6 x 60 min   for you or your team (up to 6 people), within 3 months
[ Work with the founder ]
```
Terms: "For Guided start, the six sessions can be used within three months of purchase. If it is not for you, you can ask for a full refund any time before your second session and within three months of purchase. A refund also ends the Premium included with Guided start."

- **Founder decisions, 2026-12-18:** group training cut; six 60-minute sessions; up to 6 people; used within 3 months, no fixed rhythm; refund until the second session; price stays $1,200; first-customer code changed to a new amount (private notes, never on the page).
- Badge wording "Full refund before your second session", the three-month outer limit on the refund, and the session expiry in the Terms: founder approved 2026-12-18 ("ok so update then"), after review found the refund had no end date.
- The Stripe product description matches the card and Terms (founder approved, same day).

## Predecessor Sections Superseded

| Section | P1866 said | Status | Replaced by |
|---------|-----------|--------|-------------|
| Solution 3, rows | "Personal coaching" 6 x 45 min, ... every two weeks; "Group training" 6 x 60 min, ... every two weeks | Superseded | Redesign, one row |
| Solution 3, badge | "Two-week money-back guarantee" | Superseded | Redesign badge |
| Solution 7 | "until two weeks after the first of your six personal sessions" | Superseded | Redesign terms line |
| AC "The Terms page says when the refund weeks start" | | Superseded | AC 3 below |

## Requirements

- One session row replaces the two; no "every two weeks" anywhere on the card.
- Badge and Terms state the second-session refund rule.
- Terms version does not bump (same reasoning as P1866 Solution 7: a rule for a new offer, bumps wait for the quarterly review).

## Invariants

Carried forward from P1866 in full:
- One filled button in the page content (P955, P1794); "Work with the founder" keeps it and the blue ring.
- The public page shows the list price only (2026-06-15). No code name or discount amount on the page or in the public repo.
- Every code is limited to the one product it is meant for.
- Free and Premium keep the same rows in the same order (2026-12-10). Prices, limits and plan names do not change.
- The Android store app shows none of this.
- The page makes no claim that a guide works better than starting alone.

## What Stays the Same

Price, payment link, checkout, thank-you line, Free/Premium/Custom cards, layout, Premium-for-a-buyer code.

## Surfaces in Scope

**In scope:** `src/app/components/landing/plans-config.ts` (Guided start rows and badge), `src/app/content/tos.md` (refund rule), `src/tests/p1866-guided-start.test.tsx`.

**Out of scope:** Stripe product and price; other cards; landing pages.

## Acceptance Criteria

- [x] The Guided start card shows one row "Sessions with the founder 6 x 60 min, for you or your team (up to 6 people), within 3 months", and no "Group training" or "every two weeks".
- [x] The badge reads the approved refund wording ("Full refund before your second session", seen at 320 px and desktop on localhost:5700).
- [x] The Terms page says a full refund is available any time before the second session, and no longer mentions "two weeks" or "personal sessions" for Guided start.
- [x] Surfaces not in scope are visually unchanged (desktop, 375, 320 px).
- [x] All existing P1866 tests still pass, updated only where this spec supersedes them.
- [x] Regression: no "Group training" string anywhere in `src/`.

## Next Steps

Targeted copy change: run `/dev p1878` directly.

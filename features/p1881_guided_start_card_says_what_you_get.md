---
status: qa
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: medium
rank: 1000109
changes: p1878
chain_root: p1866
tags:
  - redesign
  - p1878
  - pricing
created_date: 2026-12-18
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
disclosure: public
---

# P1881: The Guided start card says what you get

> **Redesign of:** [P1878: Guided start sells team sessions, not group training](done/2026-06-10/p1878_guided_start_team_sessions.md)
> **What was wrong:** The card names a format ("Sessions with the founder, 6 x 60 min") and not what the buyer gets. The badge "Full refund before your second session" reads as unclear, and "within 3 months" does not say what happens within three months.

## Operating Mode

> This spec is an **incremental correction** to P1878 (chain root P1866), not a greenfield design.
> Predecessor specs are **read-only shipped history**. Implement the delta below only.

## Problem Statement

> Founder framing, verbatim: *"Maybe we just say 100% money back guarantee with a star, and that star at the bottom explains the conditions. Wouldn't that be better?"*

> Founder, verbatim, on what a session is for: *"it's not about practicing real conversations, it's about making sure to overcome friction points, you know, because it's not only about individual skill, it's about will, and the will depends on the social norm"*

Also from the founder, 2026-12-18: "Full refund before your second session is not clear." "What do you mean within three months? To be used within three months?" "When we say sessions, what do we mean by sessions?" The sessions are about "why and how it makes sense and benefits them individually and as a collective". Between sessions: "if there is a quick question in text then it's fine". Buyers get "access to the whole material so they can read up before and after".

## Jobs To Be Done

- **Preserved from P1878:** six 60-minute sessions for the buyer and their team, used within three months; refund before the second session within three months; $1,200.
- **Corrected:** the buyer can see what the sessions are for and what the guarantee is.
- **New:** the card names the course material and text questions between sessions, which the founder already gives.

## Current State

```
Guided start            $1,200 for 3 months
[Full refund before your second session]
Everything in Premium included
Sessions with the founder   6 x 60 min   for you or your team (up to 6 people), within 3 months
[ Work with the founder ]
```

## Root Cause

P1878 changed the offer's terms but kept the card's description to its format and conditions; nothing on the card says what the sessions achieve or what else the buyer gets (`src/app/components/landing/plans-config.ts` GUIDED_START).

## Redesign

```
Guided start                      $1,200 for 3 months
[100% money-back guarantee†]
Everything in Premium included
Sessions with the founder   6 x 60 min
  For you and your team (up to 6 people), to use within 3 months. Make checking
  understanding your team's habit: get past the awkward start, and see why it
  pays off for each of you and for the team.
All course material         ✓   to read before and after
Questions by text between sessions  ✓
[ Work with the founder ]

(under the plans, with the existing notes)
† Full refund if you ask before your second session, within 3 months of purchase.
```

- Founder decisions, 2026-12-18: guarantee as "100% money-back guarantee" with a mark and the conditions underneath; "up to 6 people"; "to use within 3 months"; the session line (option A, "ok"); "Questions by text between sessions" (not "unlimited"); the course material row; price stays $1,200 until the first buyers ("rest ok").
- Agent's call: the mark is "†", because "*" already marks the transcription note under the plans.
- The Stripe product description says the same.

## Predecessor Sections Superseded

| Section | P1878 said | Status | Replaced by |
|---------|-----------|--------|-------------|
| Redesign, badge | "Full refund before your second session" | Superseded | Badge with † and the note under the plans |
| Redesign, row | "for you or your team (up to 6 people), within 3 months" | Superseded | Redesign row and two new rows |

## Requirements

- The Terms paragraph from P1878 stays as it is: it already states the expiry and the refund rule.
- The note under the plans repeats the Terms rule in short form.

## Invariants

Carried forward from P1878 and P1866:
- One filled button in the page content (P955, P1794); "Work with the founder" keeps it and the blue ring.
- The public page shows the list price only. No code name or discount amount on the page or in the public repo.
- Every code is limited to the one product it is meant for.
- Free and Premium keep the same rows in the same order. Prices, limits and plan names do not change.
- The Android store app shows none of this.
- The page makes no claim that a guide works better than starting alone.

## What Stays the Same

Price, payment link, checkout, thank-you line, Terms text, Free/Premium/Custom cards, layout.

## Surfaces in Scope

**In scope:** `src/app/components/landing/plans-config.ts`, `src/app/components/landing/plans-section.tsx` (the † note), `src/tests/p1866-guided-start.test.tsx`, the Stripe product description.

**Out of scope:** Terms, other cards, price.

## Acceptance Criteria

- [x] The badge reads "100% money-back guarantee†" and the note under the plans reads "† Full refund if you ask before your second session, within 3 months of purchase."
- [x] The card shows the three rows of the Redesign, word for word.
- [x] The † note sits with the existing notes under the plans; the "*" transcription note is unchanged.
- [x] The Stripe product description matches the card and the note (updated live and read back, 2026-12-18).
- [x] Surfaces not in scope are visually unchanged (desktop, 375, 320 px; seen on localhost:5700, 2026-12-18).
- [x] All existing P1866/P1878 tests still pass, updated only where this spec supersedes them.

## Next Steps

Targeted copy change: `/dev p1881`.

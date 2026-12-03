---
status: week
type: story
rank: 373
workstream: events
created_date: '2026-12-03'
tags: [calls, listening-game, ux, events]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1725
  - p1750
---

# P1767: Listening round polish after the first live test

## Problem

P1725 put the Listening Game inside event calls. The founder's first live test (2026-12-03, desktop Chrome, two accounts plus a second tab) found five things that work but feel wrong, verbatim:

> "in the beginning when the slider is not moving, then there is no number, but when I move it, then the number appears and it jumps up."
> "if there are only two people and both opted in, why do I need to select who I request? I mean, it's clear who I request, right?"
> "the person who has a ring, or everybody who has a ring, even if they opted in, does it make sense that they keep their card? I mean, they cannot slide it up and so on."
> "the end round button is just weirdly positioned" (annotated: "should we put it here [panel header, next to X] to not distract from main action?")
> "second confirmation? why?" (annotated on the confirm box shown under the 10/10 success view)

Founder ruling 2026-12-03: ship P1725 as is and fix these in a separate spec.

Also carried over from P1725's acceptance criteria, which the founder's desktop test did not cover: a tablet viewport check, the 90-person page check, and the rehearsal on a second device and network.

## Appetite

Small. Five UI changes inside the existing round panel and call stage, plus three checks. No schema or RPC changes are expected: every item reads state the client already has.

## Solution

1. **The number never moves the slider.** The 0–10 slider (`ComprehensionRatingCard`, `scale="slider"`, `src/app/components/shared/comprehension-rating-card.tsx`) keeps the number row's height before the first move, showing a placeholder ("–/10") in the same spot, so picking a number moves nothing. Observed in the founder's screenshots: the row is absent untouched and appears on first move. Mechanism UNVERIFIED until reproduced in the `_gate` fixture.
2. **Only one choice, no choosing.** When the Speaker raises their strap and exactly one other person in the call has opted in, that person is picked automatically: no "Select to listen" step, the panel goes straight to the optional point/story and the number. Two or more opted-in partners keep the current tile picker. (Whether today's code already skips the picker in this case is UNVERIFIED: the founder's screenshot had three tiles because one account was open in two tabs.)
3. **Idle cards during a round.** `[FOUNDER DECISION: hide or keep]` the idle grey cards of opted-in people who are not in the active round. Agent recommendation: hide them while a round runs (one round per call is server-enforced, so those cards cannot be raised) and bring them back when it ends; the two people in the round keep their cards. Keeping them reads as "you could start one" when you cannot.
4. **End round lives in the panel header.** One fixed place, top right next to `X`, on every state of the round panel (waiting, sealed question, live sliders, 10/10 success). Remove the other placements (`ListeningEndRound.tsx` renders it under the card, beside the number, and as a full-width button in the success view). Who may end is unchanged (P1725 UAT 3: the Speaker any time, the Listener once they have answered).
5. **No confirmation after a 10/10.** Ending from the success view (both at 10) ends at once. Mid-round, ending still asks "End this round for both of you?" (P1725 UAT 3 ruling, kept).
6. **Carried checks from P1725:** both pair tiles stay visible without scroll or clipped card text at 768×1024; the 90-person page (pagination) keeps the pair visible; one live rehearsal on Android Chrome on a different network from the desktop.

## Risks / Non-Goals

| Risk | Verdict | Note |
|---|---|---|
| Auto-picking reveals who opted in | ACCEPT | With exactly two opted-in people both already see each other's card, so naming the partner reveals nothing new. Opted-out people remain untouched (P1725 invariant). |
| Hiding idle cards hides who has opted in mid-round | ACCEPT if the founder picks "hide" | They reappear when the round ends. |

Non-goals: no new copy beyond the "–/10" placeholder; no change to who may end a round; no server changes.

## Acceptance Criteria

- [ ] Moving the 0–10 slider for the first time moves no element on the panel (the slider's top edge is unchanged before and after, measured in the browser).
- [ ] With exactly two opted-in people in a call, raising the strap goes straight to the optional point/story and the number, with no "Select to listen" step; with three or more, the tile picker shows as today.
- [ ] Per the founder's decision on item 3: during an active round, idle cards of people outside the round are hidden (or kept), and they show again when the round ends.
- [ ] `End round` appears only in the panel header, top right, in every round state where ending is allowed, and nowhere else in the panel.
- [ ] From the 10/10 success view, `End round` ends the round with no confirmation; before 10/10 it still asks for confirmation.
- [ ] At 768×1024 both pair tiles are visible with no stage scroll and no clipped card text.
- [ ] On the 90-person page view the pair tiles stay visible.

## Done-When

- [ ] Founder answers item 3.
- [ ] A live round on Android Chrome on a separate network from the desktop passes the founder's check.

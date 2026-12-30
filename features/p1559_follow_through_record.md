---
status: backlog
type: story
rank: 323
workstream: clarity-chat
created_date: '2026-10-23'
tags: [recognition-chain, clarity-chat, follow-through, clarity-ledger]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1559: Clarity Ledger: recognising checks of understanding, first from event rounds

> **Parked 2026-10-28.** The ledger records checks of understanding, so it waits until people can
> make stories from a transcript and have them checked through chat (P1431, P1484). Live checks
> come from P1390. Founder: "park ledger until then". The first prototype (`/tree/ledger`, a separate
> screen sorted by event type) was the wrong shape and was discarded on 2026-10-29 (decisions.md 2026-10-29 [product]).

> **Rescoped 2026-10-30 (founder): the ledger's first view is the event rounds.** At the sales
> mastermind a check of understanding already happens, out loud: the owner explains back the
> partner's reason until the partner says above 8. P1390 reads those checks from the round threads,
> so the parking condition ("a record cannot come before the check it records") is met for events
> without checks through chat.
> - **An entry is a frozen check, not a story.** "Ben's reason, on Anna's canvas, round 2: understood."
>   It points to the round thread. It becomes a story in Ben's name only when Ben confirms the wording
>   (P1574, P1458). Only understood checks appear (recognition only); a reason that never reached
  above 8 stays in the founder's readout (P1390), never in the shared list.
> - **It lives in the event channel's list**, ordered by round, readable by the event's host and
>   attendees, the same people who can read the round threads. The event channel is a chat (P1512), so
>   "one list per chat" holds. This amends decisions.md 2026-10-29 [product] (2) "not organised by
>   event": for an event, the chat *is* the event.
> - **No numbers in the view.** The numbers stay in the founder's research readout (P1390).
> - **Built only if the session 2 opener passes** (below), so still after the mastermind's first
>   session, as decisions.md 2026-10-29 [product] ordered. Group follow-through (terms, chats and
>   letters answered) is a later view, and the P1558 discovery-call gate applies to it only.

> **PLACEHOLDER spec.** Captures the idea and the rulings it builds on. Do NOT design the group view
> until discovery calls with change leads (P1558's outreach) have tested the need; do NOT design the
> event view until the session 2 opener has passed.

## Problem

**Situation:** H-ChatFollowThrough (hypotheses.md, 2026-10-23, UNTESTED) says the pledge's
follow-through becomes visible in chat. Group members say yes to the Clarity Meeting Principle and the
Clarity Group terms. The Understanding Ledger was scoped on 2026-07-24 as completion counts and
progress. It was never built in the product; it was prototyped in v10 (P1495) and v11 (P1503 D19), and per-card history moved to P1496.
**Complication:** A change lead wants to see an agreed change being carried, and a team wants to
recognise the people who carry it. Nothing shows that today.
**Question:** What does the ledger's count view show a person and a team, so that answering is
recognised?

> Founder framing, verbatim (2026-10-23): "who said yes to Clarity Meeting Principle, Clarity Group terms? Because then follow-through means answering Clarity Chat or answering Clarity letters."
> "it's about rewards ... for praising, we don't need to see who is not following through, but seeing who follows through."

## Appetite

Blast radius: one flow (group chat), and it sets how every later team view presents people.
Reversibility: medium. Decision density: a few.

## Invariants

- **One list per chat, each item opening its card's Details; no separate ledger page** (P1496, P1503 D19,
  2026-10-16). The unit is the story (at an event, a frozen check until the partner confirms it as their story; 2026-10-30), with one state each (decisions.md 2026-10-29 [product]).
- **Counted against a yes the person gave themselves.** Only people who said yes to the terms appear.
- **Recognition only.** The view shows answers given. Nothing else about people.
- **Counts, not scores.** No ranking and no public score (decisions.md 2026-10-22 [product]; calibration
  stays in-team only). Entries are frozen events, as in the 2026-07-24 ledger ruling.

## Solution (direction only)

**First view: event rounds (2026-10-30).** One entry per partner reason checked in a round: whose
reason, on whose canvas, that it was understood, and, when the box changed in the next version, the link
to it (P1574). Written by P1390 from the round threads, in the event channel's list. The founder's
research count (explain-back tries per owner, session 1 vs session 2, goals.md 3a) is not computed
from these entries: it comes from the Understand step (the partner explains back the owner's canvas),
which P1390 records attempt by attempt, and it is a readout for the founder only.

**Later view: group follow-through.**

The Understanding Ledger's v1 count view (decisions.md 2026-07-24), at group level. Each person sees
their own record: when they said yes to the terms, and the chats and letters they answered. The team
sees follow-through recognised, by name or as a total (founder decision below).

[FOUNDER DECISION: the team sees names of who answered, or a total only ("4 answered this week").]
[FOUNDER DECISION: what counts as answered: any reply, setting a position, or answering a letter.]

### Why recognition matters: celebrating reasons that changed a canvas (`UNTESTED`, founder 2026-10-30)

At an event, the ledger can also recognise the people whose reasons changed a canvas: "Ben's reason
about yearly billing came before a change to Anna's pricing box, after Anna explained it back to
Ben's satisfaction." It counts as a change of Anna's mind only when Anna marked a stance on the new box
(stances are optional at the event, P1529). The chain:

1. Reasons and numbers are filed: the words from the round threads (P1592), the numbers people said
   out loud (P1390), and why a point changed with whose reason it was (P1574).
2. The event channel's list, or the host at the session 2 opener, names the people whose reasons
   changed a canvas. Recognition only: no ranking, no numbers (Invariants: counts, not scores).
3. People are celebrated for the behaviour, so the room sees that verifying understanding works.
4. Side effect: data for H-StoryParaphrase (verified paraphrase of the story behind a position moves
   positions).

This is the theory of change's third constraint, "group recursive understanding": participants see
**each other's** shifts, and "when the room sees its own aggregate delta, the social norm inverts"
(theory-of-change.md). That quote supports showing a count; naming the individual people is the
founder's added bet (2026-10-30), untested like the rest. The founder's further bet: a room that sees it work is more likely to carry the
practice outside the room (H-NormFlip; H-ProtocolSpreadsWithoutTool). Related: P1061 (position
movement analytics).

**[2026-11-26: session 2 was cancelled, so this hand test has no venue yet; it needs another second meeting with the same people. See docs/decisions.md 2026-11-26 [product] "Sales mastermind retired in its current form after session 1; session 2 cancelled".]**
**Falsifier, by hand, before building:** at the sales mastermind's session 2 opener the host names 2-3
reasons that changed a canvas (docs/events/sales-mastermind.md, Between sessions). If the people named
are not pleased and the room does not lean in, this chain is wrong and none of P1574 / P1390-for-this
/ this view is urgent.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Teams want terms chosen together, not handed down | DEFER | Ask change leads in discovery calls how their teams agree on terms |
| Answering is counted but the change itself still lags | ACCEPT | Answering is an early signal; P1558 presents it as that |

**Non-Goals**
- Do NOT build manager dashboards or exports.
- Do NOT score calibration here (H-CalibrationPredicts owns that, in-team only).
- Do NOT rebuild per-card history (P1496).

## Done-When

- [ ] **Event view:** the session 2 opener result is recorded; if it passed, the event view is scoped
  with Acceptance Criteria (audience, wording, what a wrongly attributed entry looks like and how it
  is removed); if it failed, the event view is dropped and this decision recorded.
- [ ] **Group view:** both founder decisions above are recorded, informed by at least 5 discovery calls.
- [ ] **Group view:** expanded into a buildable Solution with Acceptance Criteria, or dropped if the
  calls show no need. Dropping one view never drops the other.

## Related

- decisions.md 2026-07-24 [product] (Understanding Ledger v1 = completion counts); [P1459](archive/p1459_clarity_chat_clarity_ledger.md) (rejected, superseded by P1496); [P1496](p1496_clarity_chat_card_history_in_details.md) (history on cards).
- [P1558](p1558_change_leads_use_case_page.md): use-case page whose copy follows this spec.
- hypotheses.md H-ChatFollowThrough, H-CalibrationPredicts; decisions.md 2026-10-23 [product], 2026-10-22 [product].
- [P1437](p1437_conversation_groups_agents_check_understanding.md): conversation groups.
- What the ledger records, by source: [P1484](archive/2026-12/p1484_clarity_chat_letter_loop_v7.md) (async: the letter arrives in the DM and is answered on the letter page, after [P1469](archive/2026-12/p1469_clarity_chat_letter_loop_v6.md)); [P1390](p1390_room_audio_fills_live_from_the_transcript.md) (live: numbers said in the room are recorded); [P1431](p1431_mirror_agent_letter_chat.md) (the stories being checked, drafted by the mirror agent from a transcript).

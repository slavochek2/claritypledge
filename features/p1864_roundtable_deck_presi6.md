---
status: week
type: story
rank: 425
workstream: events
created_date: '2026-12-16'
tags: [events, roundtable, slides]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
---

# P1864: Slides for the online roundtable at /presi6

## Problem

The founder hosts an online roundtable on Wednesday 13 January 2027 (60 minutes, up to 12 people, in our own video call) and has no slides for it. The newest deck, `/presi5`, was made for an evening in one physical room.

> Founder framing, verbatim: "a spec to prepare a presentation for this meeting which would be probably a copy of slash prezi 5 so it will be prezi 6 and it will end with something like this"

"This" is the invitation the founder approved on 2026-12-16 ("i like this one!"), quoted under Solution.

## Appetite

Blast radius: low, one new static page. Reversibility: delete the folder. Decision density: a few, all about which slides stay.

## Solution

Copy `/presi5` whole to `/presi6`, then change only what is listed here (ruling of 2026-11-24: the previous deck with the event swapped in).

**Approved by the founder**

1. Title slide: "How to keep your high-stakes meetings from getting stuck", with the link and QR code to `claritypledge.com/roundtable`.
2. Agenda slide, the four lines that are live on the event page since 2026-12-16:
   1. Welcome and introductions (5 min)
   2. Your experience: what made a past high-stakes meeting succeed or fail, and what it cost (35 min)
   3. Live example: the host and a partner use the app on something they really disagree about, so you see a hidden gap come up and get bridged (10 min)
   4. Questions and what you take away (10 min)
3. Last slide:
   > If you'd like to try this on one of your own meetings, I'll do it with you, 45 minutes, free. Send me a message and we'll find a time.

**Proposed, the founder decides**

- `[FOUNDER DECISION: slides made for a physical evening. Proposed: move "When my hand goes up", "Tap Close", "Group photo", "A gift for Chiang Mai", "Join the communication activism community" and the three Sales Mastermind app screens to the backup block.]`
- `[FOUNDER DECISION: length. The host speaks for about 5 minutes before the discussion, and /presi5 has 12 slides before its Q & A. Proposed main part, 7 slides: title, agenda, "Point A → Point B", the discussion question, "What is Cognitive Understanding?" just before the live example, Q & A, the invitation. Everything else goes to the backup block.]`
- `[FOUNDER DECISION: the discussion slide's words. Proposed: "What did it cost when a high-stakes meeting went wrong? Who was in it? What frustrates you most?"]`

The live example has no slide of its own: the host stops sharing and uses the call.

## Invariants

- No price or offer terms in the deck, backup block included. Decks are public pages and anyone with the address can open every slide (2026-09-16).
- Slides that are moved go to the backup block, not deleted, unless the founder says delete (2026-11-24).
- `/presi5` does not change.
- The QR code and link use `/roundtable`, never a dated address.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Small text is unreadable when shared in a video call | MITIGATE | Check the main slides in a real call from a second device, one of them a phone |
| The partner does not come | MITIGATE | The film link is in the speaker notes of the Q & A slide, to post in the chat |
| `/roundtable` opens a later event after 13 January | ACCEPT | Intended; the deck can be reused |

**Non-Goals**

- Do NOT write new teaching slides.
- Do NOT change the event page or the call.

## Done-When

- [ ] `/presi6` opens on the roundtable title, shows the four agenda lines word for word, and ends its main part on the approved invitation.
- [ ] The founder has decided the three open points and the deck follows them.
- [ ] The QR code, scanned with a phone, opens the roundtable event.
- [ ] No Sales Mastermind wording, link or app screen is left in the main part, and no price anywhere.
- [ ] Shared in a real call, the main slides are readable on a second laptop and on a phone.
- [ ] `/presi5` is unchanged.
- [ ] The founder has gone through it once with the partner before 13 January.

## Related

- P1616: `/presi5`, the deck this copies
- P1819: the roundtable event page

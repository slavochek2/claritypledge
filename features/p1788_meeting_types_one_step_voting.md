---
status: backlog
type: story
rank: 334
workstream: events
created_date: '2026-12-04'
tags: [meeting-types, high-stakes, events, prototype]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
---

# P1788: /meeting-types becomes one-step voting, scoped to a meeting's participants

**Status: backlog, not now.** Filed to keep the ideas and the criticism together, so neither is repeated. Premature until a public online session has run.

## Problem

**Situation:** `/meeting-types` (P1721, live in prod since 2026-11-26, public and unlinked, stores nothing) asks a host to name their next high-stakes meeting, rate it 1 to 5 on the five dimensions of high stakes (P1727: Fuzzy intent, Delayed feedback, Serious damage, Irreversible, Explanatory divergence), and shows a verdict. It takes three steps.

**Complication:** Three criticisms, from three sources:

1. **It mirrors without surprising** (decisions.md 2026-11-25 [process], P1721): it "only gives the host back what they entered". Rating a hiring decision high on serious damage produces "High on serious damage", which the host already knew. The direction recorded then: "a mirror with a surprise: pick a meeting and get a real short failure story for that kind of meeting, with no sliders. The stories are the founder's to write."
2. **The scale is unclear.** A friend of the founder tried it (2026-12-04): "when it says high or low, it's not clear. It's more like you strongly agree or strongly disagree. So the scale is not clear."
3. **Three steps is too many.** Founder, 2026-12-04, verbatim: "I think it's also overcomplicated with one, two, three. It's just like one thing. Select the meeting, and maybe it's like voting. You vote, and then you see the average vote." And: "The first step is only selecting a meeting. Continue makes no sense. And the second step is voting, and then you see what you voted on. That makes also no sense. But if more people vote, then it maybe makes more sense."

**Where it might be useful:** inside a meeting room, not alone. Founder: "Who cares what the average fuzzy intent perception of average attendees. But inside a given meeting room, maybe it's interesting, because then you see who voted, you know?" The proposed session format starts with participants naming the meetings that go wrong for them, and the page could crowdsource that ("which meetings suffer from that where you think others don't understand you... and then on each of their top three they kind of rate and they see other people's ratings").

**Question:** Should `/meeting-types` become a one-step vote whose results are shown to the participants of one meeting, and is that a new build or a use of the points and positions that already exist?

> Founder, 2026-12-04: "Does it become more like a voting page, you know, or a topic voting page? Or it's premature because it's an artifact that improves experience inside the event, but we didn't run any event, I don't know."

## Appetite

- **Blast radius:** low as long as it stays an unlinked page; medium if it starts storing votes (it would then be the page's first backend write, see the 2026-11-26 [technical] ruling below).
- **Reversibility:** high.
- **Decision density:** high. Shape, wording and whether to build at all are founder calls.

## Solution

Two candidate directions. `[FOUNDER DECISION: which direction, or neither, after the first session has run.]`

**A. Reuse points and positions, no new build.** Write one statement per kind of meeting, for example "In project kickoffs I'm in, people leave with different understandings", publish them under one tag, and let session participants agree or disagree. Everyone already sees the others' positions, which is the "see who voted" the founder wants inside a meeting. Costs: writing about 5 to 8 statements; the page itself is left as it is or retired.

**B. Rebuild `/meeting-types` as one step.**
- One screen: pick a meeting (from the list or typed), then answer five agree-or-disagree statements about "your meeting", one per dimension, in place of the 1 to 5 high-or-low scales. For example, Delayed feedback becomes "If this goes wrong, we'd only find out months later." `[FOUNDER DECISION: the five statements' wording.]`
- Results appear in place as soon as you answer: your answers next to the others'.
- Scoped to one meeting room's participants, so you see who voted. Possibly resettable per session.
- This needs storage, sign-in and a room scope that the page does not have today.

Either way, the P1721 direction ("a mirror with a surprise", a short real failure story per kind of meeting, written by the founder) stays an option to combine with A or B.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Building before any session shows the need | MITIGATE | Status backlog; decide after the first public session |
| Polishing before a person test (repeats P1721's five review rounds on the wrong thing) | MITIGATE | decisions.md 2026-11-25 [process]: show the rough version to one real person first and ask "did this change how you see your meeting?" |
| B adds the page's first backend write | DEFER | decisions.md 2026-11-26 [technical]: `/meeting-types` is public because it "runs entirely in the browser, with no backend calls and no stored data". Storing votes reopens that review |

**Non-Goals**
- Do NOT change the five dimensions themselves (P1727 owns them).
- Do NOT link the page from the first outreach message; it belongs inside the session or its preparation, if anywhere.

## Acceptance Criteria

- [ ] The founder has chosen A, B, or neither, recorded here with the date.
- [ ] If A: the statements exist under one tag, and a session's participants can each see the others' positions on them.
- [ ] If B: a person picks a meeting and answers in one screen, with no Continue step, and sees the other participants' answers for that meeting room.
- [ ] Before any polish: one real person has tried the rough version and answered "did this change how you see your meeting?"

## Related

- P1721 (the prototype; done), P1727 (five dimensions on a scale).
- decisions.md 2026-11-25 [process] (person test before polish; the "mirror with a surprise" direction) and 2026-11-26 [technical] (why the page is public: no backend).
- `docs/high-stakes-examples.md` (the list of kinds of meeting).

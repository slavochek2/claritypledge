---
status: backlog
type: story
rank: 900
workstream: live
created_date: '2026-12-22'
tags: [calls, listening-round, phone, desktop]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 12c90c66e24fd41e07def30bcfbb90c09c39bd28a565cee4b99b44743973a35b
spec_review_vendors: [gemini, openrouter]
---

# P1902: One thing per step in a listening round

## Problem

**Situation:** P1857 makes the call screen calm: one filled button at a time, the pair's pictures always in view, one place for each thing. During a round the panel (desktop) or sheet (phone) still holds several things at once: a "Listening round" header with "Remind roles" and the arrow, the result with two rows of dots, the point or story, the question, the slider and "End round".
**Complication:** Simplified pictures of the same screens, drawn for the app store, look better to the founder than the real thing. Each shows one thing: a large number, and the two people's faces beside their numbers.
**Question:** What is the one thing in each step of a round, and what of today's screen can step back without anyone losing it?

> Founder framing, verbatim (2026-12-22): "the way it simplified or kind of visualized the interface was inspiring. Looks much better. [...] Of course, it's a simplified way" and "some things I kind of still not very happy and I don't know how to decide".

The pictures are drafts, kept private; none of them goes into this repo. They also leave out what a real call needs: "End round", "Remind roles" and the call's own buttons.

## Appetite

Blast radius: normal, the round's own panel and sheet, and your small picture on a phone outside a round (item 5); no call control and no server function changes. Reversibility: a git revert. Decision density: many, so a clickable prototype comes before the build, as P1844 did for P1857.

Starts after P1857 is on main. It builds on that code.

## Solution

**1. A clickable prototype first.** Every step of a round at 320, 375 and 1280 px, under `/tree/`, with fake people, two options for each open question below. The founder picks before anything is built.

**2. What stands out in each step.** Everything else in the step is smaller, or one press away.

| Step | The one thing |
|---|---|
| You asked, waiting | Who you are waiting for |
| Your number | The question and the slider |
| You answered | Who is still to answer |
| Both answered | The result: one large number, and each person's face beside their own number |
| 10/10 | The good news |
| Ended | The last result |

Someone who watches the round sees the same steps without the slider: before the result, who is still to answer. Someone who was asked and answers in the chat, outside the call, sees who asked and about what. At 10/10 the good news stands first and the result under it is smaller.

**3. The large result with faces.** "Shared understanding", the number large, and under it one line per person: their picture, whose number it is in words, their number. Today's rows show a first name and ten dots, black where they started and blue for what they gained. The gain must still be readable while people move their sliders; the prototype tries "4 → 7" and today's dots. The person's picture is their profile picture, not a second copy of the camera.

`[FOUNDER DECISION: the words of the two lines. The rows today are first names alone.]`

**4. Can the "Listening round" header go?** It holds three things: the title, "Remind roles", and the arrow that hides the panel. The coloured role cards already say that a round runs. The prototype shows the round with the header and without it, and in the second one "Remind roles" stands beside "End round" and the arrow in the sheet's top corner.

`[FOUNDER DECISION: header or no header, from the prototype.]`

**5. A picture of yourself you can drag, on a phone.** Outside a round your small picture stands at the bottom right, over the other person. You can drag it to any of the four corners; it settles in the nearest one, clear of the top bar and the call's buttons, and stays there for that call, through a turned phone and a round. A reload puts it back at the bottom right. With three or more people there is no small picture over someone, so nothing to drag. During a round nothing changes: the two pictures stand beside their role cards.

`[FOUNDER DECISION: on a desktop too, or on a phone only.]`

**6. Reading a story over the whole sheet, on a phone.** Approved by the founder on 2026-12-23. Measured in P1857's round 11 at 370x674: an opened story scrolls to its end, but only 176 px of its 1,168 px show at a time, and its picture comes before its words. The prototype shows the opened story over the whole sheet, with a way back to the step it was opened from; the slider and what was set on it are unchanged after going back.

The founder confirmed the faces of item 3 on the same day, from a round 11 screenshot ("small icon photos of people in listening round left of their name").

## Invariants

- One filled button at a time (P1857 D19).
- The pair's pictures stay in view in every step (P1857 D102), and the role cards keep their full instruction wherever it fits (P1857 D115).
- "Remind roles" is there for everyone in the call for the whole round, with its words, not as a bell alone (P1857 D99: "nobody knows what the bell is for").
- "End round" is reachable without scrolling in every step from your number to 10/10, and never looks like an "x" (P1857 round 11: an "x" reads as "close this" and would end the round for both).
- Nobody sees a number before both have answered (P1857, Invariants).
- The large number is the lower of the two: "The lower number is the level of the pair's shared understanding" (decision log, 2026-11-19).
- Green only for the good news, red only for Leave.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A large result pushes the question or the slider off a short phone | MITIGATE | The prototype is judged at 320x568 first; the slider and "End round" stay whole |
| Without the header, people do not find how to hide the panel | MITIGATE | The prototype shows where the arrow goes; the founder tries it on a real phone |
| Dragging your picture fights with scrolling or a swipe | MITIGATE | The drag starts on your picture only, and the picture takes no other swipe; tried on a real Android phone, not only in a phone view |
| P1857 used by real people teaches something else | ACCEPT | This waits until it is on main; notes from real calls go into the prototype |

**Non-Goals**
- Do NOT show what someone said back as a quote; the store picture's sentence is an illustration, and no such text exists in a round.
- Do NOT make the role cards movable or resizable (P1857 round 11).
- Do NOT change the meaning of the numbers, the order of the steps, or any server function.
- Outside a round, do NOT change anything but your small picture. Do NOT touch the chat or Your Mirror.

## Done-When

- [ ] A prototype shows every step in the table at 320, 375 and 1280 px, with the header and without it, and the founder has picked.
- [ ] Three people who have not seen the design are shown a picture of each step for five seconds and asked "what is this screen about?"; at least two of three name the one thing in the table, for every step.
- [ ] When both have answered and the result is under 10/10, the result is the largest text on the screen, with each person's picture beside their own number, and moving a slider changes that person's number.
- [ ] In every step from your number to 10/10, "End round" and "Remind roles" can be pressed without scrolling at 320x568, 375x667 and 1280x720.
- [ ] On a real Android phone your picture can be dragged to each corner, stays there until the call ends, and never covers the top bar or the call's buttons.
- [ ] At 370x674 an opened story fills the round's sheet, scrolls to its last word by touch, and going back shows the same step with the slider where it was.
- [ ] The call suites of P1857 pass; a test changed because the design changed names the decision.

## Open Questions

1. "I don't know how to decide" (founder): is the unease about how much is on the screen, or about how it looks? The prototype should show one option that only removes things and one that also restyles.

## Related

- P1857: the call screen this builds on; its round 11 names this follow-up.
- P1844: the first phone room prototype, and how the founder picked from it.

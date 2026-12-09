---
status: week
type: story
rank: 402
workstream: growth
created_date: '2026-12-09'
tags: [events, registration, video, meeting-types]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1819: Event page shows the demo film, asks who registers, explains high-stakes meetings, and shows places left

## Problem

**Situation:** The first recurring online session, "How to keep your high-stakes meetings from getting stuck", runs on 2026-12-15 13:30 Paris for up to 20 people from the founder's warm list of about 530 people who lead decisions. Its page is text only. Registration asks nothing, so the founder cannot match a registration to a person on the list or see whether they lead such meetings. Only hikes (P1675) and the retired mastermind (P1529) have a registration step.

**Complication:** The founder, 2026-12-09, verbatim:

> "Okay, so embed the demo film yet now."

> "let's make LinkedIn required, unless we already have their LinkedIn profile. I think we can check for that, right? ... How often are you a host of events? daily, multiple times a week, weekly, a few times."

> "maybe they should choose top three meetings they lead or not from a list ... Upcoming high-stake meetings, I wouldn't talk about that. Pass is predictor of the future in this case."

> "Don't you want to embed something like ... [the /meeting-types five dimensions] ... they can hover and see what it means ... Or maybe they can even expand and see the whole list of all meetings."

> "if it's limited then it should show how many places"

**Question:** Add these four things to event pages so the 15 December session can be promoted with them.

## Appetite

- **Blast radius:** medium. Registration is the seat path for every event; a new flow must not break hikes, ordinary one-tap registration, or the waiting list.
- **Reversibility:** high for the film, the visual and the places line (client only); medium for the questions (a migration with a new answers table and RPC).
- **Decision density:** a few (below).
- **Deadline:** live before outreach for 2026-12-15, so ideally merged by 2026-12-12.

## Solution

1. **Demo film on the event page.** The host can attach the product demo film to an event; the page shows it as a player in the description area. The film exists (`src/app/content/how-it-works-demo.ts`: full v4.8 and the super-short cut). The event description markdown has no video support today. Mechanism is the implementer's call between a per-event field and a markdown token restricted to our own media; it must never render arbitrary third-party embeds. `[FOUNDER DECISION: full film or the super-short cut on the event page; recommended: super-short, with a link to the full one.]`
2. **Registration questions for this series**, on the existing registration step (P1529 D24 shell, as hikes use it). Following the P1675 precedent (decisions.md 2026-11-17 [technical]: each flow gets its own answers table and RPC rather than widening another flow's), this series gets its own flow, selected by its series recipe (`series-recipes.ts`, `registration:`):
   - (a) **LinkedIn profile URL, required, asked only when the person's profile has none.** Saved to the profile, not only to the answers. Validated as a LinkedIn profile URL. The profile column is PII-restricted (P877 column grants); the write goes through the person's own update path and never widens what others can read.
   - (b) **"How often do you host meetings?"** Daily / Several times a week / Weekly / A few times a month or less. Required.
   - (c) **"Which high-stakes meetings do you lead? Choose up to three."** From a fixed list taken from the /meeting-types catalogue. Required, at least one. `[FOUNDER DECISION: the list's entries and wording; default: the meeting kinds /meeting-types already shows.]`
   - No question about an upcoming meeting (founder: past is the better predictor).
   - Preparation is not presented as a required step at registration. The event has preparation off.
   - The host sees each registrant's answers on the event's host view, as for hikes.
3. **High-stakes meetings, shown not told.** A compact block on the event page with the five dimensions from /meeting-types (Fuzzy intent, Delayed feedback, Serious damage, Irreversible, Explanatory divergence). Each one opens a short explanation and one example meeting on hover or tap (tap on mobile; hover alone is not enough). An "All high-stakes meetings" expander lists the meeting kinds. Placement: below the description, before participants. The host turns it on per event. `[FOUNDER DECISION: the explanation and example wording per dimension; default: /meeting-types' own text.]` Note: a friend read /meeting-types' high/low as agree/disagree (P1788); this block shows definitions, not a high/low scale, so it avoids that.
4. **Places left.** When an event has a registration limit, the line under Reserve a seat shows how many places remain ("6 of 20 places left"); when full, the waiting-list wording already in place applies. Counts follow the existing displayed-count rule (decisions.md: the host counts when the host has no RSVP row).
5. **Optional, deferred:** a live poll on the page showing which meeting kinds other registrants chose (founder: "it can be poll ... they can see what other people select"). DEFER until after the 15 December session; it needs the answers from item 2 to be public in aggregate, which is a privacy decision.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A new registration flow breaks hikes or one-tap registration | MITIGATE | Own table and RPC per the P1675 precedent; e2e on a hike, a plain event and this series |
| LinkedIn write widens PII exposure | MITIGATE | Use the person's own profile update path; P877 grants unchanged; a test that anon cannot read the column |
| Video embed becomes an injection surface | MITIGATE | Only our own media URLs render as a player; anything else stays text |
| Not live before outreach | ACCEPT | Outreach can start with the text page; the questions apply to whoever registers after deploy |
| Aggregate poll reveals who chose what | DEFER | Item 5, after the session |

**Non-Goals**
- Do NOT change hike or mastermind registration.
- Do NOT add enforcement of preparation (P1709 stays rejected).
- Do NOT redesign /meeting-types (P1788 owns that).
- Do NOT build the poll (item 5).

## Done-When

- [ ] On TEST, the 15 December event shows the demo film as a player; a non-own URL does not render a player.
- [ ] Registering for this series asks LinkedIn only when the profile has none, saves it to the profile, and refuses an invalid URL with a message on the field.
- [ ] Registering asks the hosting-frequency question and up to three meeting kinds; fewer than one or more than three is refused with a message on the question.
- [ ] The host sees each registrant's three answers; another attendee does not.
- [ ] A hike and a plain event still register exactly as before (e2e).
- [ ] The meeting-kinds block opens an explanation per dimension on hover and on tap, and expands to the full list, at 320px, 375px and desktop.
- [ ] An event with a limit shows "N of M places left" under Reserve a seat; an event without a limit shows no count line.
- [ ] Browser check owed: the founder sees the event page with all four on TEST before prod.

## Related

- P1675 (hike registration questions; decisions.md 2026-11-17 [technical]), P1529 (registration step), P1788 (/meeting-types one step and voting), P877 (profile PII grants), P1787 (calls long enough; must also ship before 15 Dec), P1794 (pricing page).

---
status: all-done
type: story
rank: 402
workstream: growth
created_date: '2026-12-09'
tags: [events, registration, video, meeting-types]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 4c627c2e5b0dc6130e385adc43572f1a2ed1bd8c8a52078a920638e6ecc88cec
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-10
superseded_by: p1858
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

1. **Demo film on the event page.** The host can attach the product demo film to an event; the page shows it as a player in the description area. The film exists (`src/app/content/how-it-works-demo.ts`: full v4.8 and the super-short cut). The event description markdown has no video support today. Mechanism (decided at /dev): a per-event column `demo_film` that holds only a key (`short` or `full`), never a URL; the client maps the key to our own film constants, so no third-party embed can render and an unknown value renders nothing. Founder decision 2026-12-09: the super-short cut, with a link to the full film.
2. **Registration questions for this series**, on the existing registration step (P1529 D24 shell, as hikes use it). Following the P1675 precedent (decisions.md 2026-11-17 [technical]: each flow gets its own answers table and RPC rather than widening another flow's), these questions get their own answers table and RPC. Found at /dev: the 15 December event has no series and no flow on TEST (a plain event), so a series recipe cannot select it. The questions are a per-event host switch (`asks_meeting_questions`) instead, which leaves every flow and recipe unchanged:
   - (a) **LinkedIn profile URL, required, asked only when the person's profile has none.** Saved to the profile, not only to the answers. Validated as a LinkedIn profile URL (`linkedin.com/in/...`). Signed out, the profile is unknown, so the field is shown; the server writes it only when the profile has none. The profile column is PII-restricted (P877 column grants, unchanged). The registration RPC writes it in the same transaction as the seat, only for the caller and only when the profile has none (an existing one is never overwritten). The answers row keeps a copy of the LinkedIn the person registered with (the one on file, or the one given), so the event's host can match the registration to a person: the host cannot read `profiles.linkedin_url` for an unpledged person (P877). The form says the host sees the answers. Cancelling a registration deletes the answers row, as for hikes.
   - (b) **"How often do you host meetings?"** Daily / Several times a week / Weekly / A few times a month or less (the founder said "a few times"; the unit is proposed). Required.
   - (c) **"Which high-stakes meetings do you lead? Choose up to three."** From a fixed list taken from the /meeting-types catalogue. Required, at least one. Founder decision 2026-12-09: the meeting kinds /meeting-types already shows (its "Meetings" and "Shareholder and board decisions" groups, 20 kinds; not "Another meeting"). Stored as keys, checked against an allowlist on the server, distinct, one to three.
   - No question about an upcoming meeting (founder: past is the better predictor).
   - Preparation is not presented as a required step at registration. The event has preparation off.
   - The host sees each registrant's answers on the event's host view, as for hikes.
   - The switch is honoured only for a clarity-night event (no hike or mastermind flow); Edit Event offers it only there. The seat guard (`_event_rsvps_need_answers`) gains a first branch: a clarity-night event with the switch on refuses a seat without an answers row (host excepted), so a direct insert cannot skip the questions.
   - A plain event has no waiting list: full stays "Event Full". The switch never turns on the mastermind's waiting list.
3. **High-stakes meetings, shown not told.** A compact block on the event page with the five dimensions from /meeting-types (Fuzzy intent, Delayed feedback, Serious damage, Irreversible, Explanatory divergence). Each one opens a short explanation and one example meeting on hover or tap (tap on mobile; hover alone is not enough). An "All high-stakes meetings" expander lists the meeting kinds. Placement: below the description, before participants. The host turns it on per event (Edit Event, as for the film and the questions). The explanation is /meeting-types' own hint (itself still marked a founder decision in `model.ts`). /meeting-types has no example meeting per dimension, so each example is `[FOUNDER DECISION: proposed at /dev, one meeting from the catalogue per dimension]`. Note: a friend read /meeting-types' high/low as agree/disagree (P1788); this block shows definitions, not a high/low scale, so it avoids that.
4. **Places left.** When an event that is not a mastermind has a registration limit, a line under its registration button shows how many places remain ("6 of 20 places left"), from the first registration; when full, the existing "Event Full" button applies. Places left = limit minus registrations other than the host's, the server's own limit rule (register_for_hike, register_for_event). The mastermind's existing line (shown from 8 registered) is unchanged; other events show it from the first registration.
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

- [x] On TEST, the 15 December event shows the demo film as a player with a link to the full film; the database refuses a film value other than `short`/`full`, and the page renders no player for an unknown value.
- [x] Registering for an event with the questions switched on asks LinkedIn only when the profile has none, saves it to the profile, and refuses an invalid URL with a message on the field.
- [x] Registering asks the hosting-frequency question and up to three meeting kinds; fewer than one or more than three is refused with a message on the question.
- [x] The host sees each registrant's three answers (LinkedIn included); another attendee does not.
- [x] With the switch on, a direct seat insert without answers is refused; cancelling deletes the answers.
- [x] A hike and a plain event still register exactly as before (e2e).
- [x] The meeting-kinds block opens an explanation per dimension on hover and on tap, and expands to the full list, at 320px, 375px and desktop.
- [x] An event with a limit shows "N of M places left" under Reserve a seat; an event without a limit shows no count line.
**Evidence (ship, 2026-12-10):**
- Film: TEST event (moved to 17 Dec) renders the player (`event-demo-film` holds the play button). A `demo_film='bogus'` update is refused by the CHECK (rolled-back SQL probe); unknown values render nothing (unit tests). **Changed by the founder during build:** the full-film link was dropped (commit 3c74d9130), so no link is shown.
- Server rules, rolled-back SQL probe on TEST as real users: invalid LinkedIn refused; 0 and 4 kinds refused; a valid answer returns `ok` and `my_profile_has_linkedin` goes false→true (saved to the profile); the host reads the answer row with LinkedIn, frequency and kinds, another attendee reads 0 rows; a direct seat insert without answers is refused; cancelling leaves 0 answers.
- Form messages per field and the 1-3 limit: 60 of 60 unit tests (`src/tests/p1819-*`).
- Hike and plain registration: `e2e/p1819-register-hidden-online-event.spec.ts`, `e2e/p1730-hike-first-arrival.spec.ts`, `e2e/p1365-rsvp-repeat.spec.ts`: 9 passed, `FUNCTIONS: trusted`.
- Meeting kinds: **changed by the founder during build** (commit fe7e273c6, "examples instead of the explainer"): the five dimensions are a numbered list in the description, and the block is one link that expands to all 23 kinds. Checked at 375 (23 items after the tap), 320 and 1280 with no horizontal overflow; the hover explanations no longer exist.
- Places: "12 of 12 places left" under Reserve a seat on TEST; no-limit shows no line (unit test).

- [x] Browser check owed: the founder sees the event page with all four on TEST before prod. (Founder approved the TEST page in chat on 2026-12-10, after the 375/320/1280 screenshots and visual QA.)

## Related

- P1675 (hike registration questions; decisions.md 2026-11-17 [technical]), P1529 (registration step), P1788 (/meeting-types one step and voting), P877 (profile PII grants), P1787 (calls long enough; must also ship before 15 Dec), P1794 (pricing page).

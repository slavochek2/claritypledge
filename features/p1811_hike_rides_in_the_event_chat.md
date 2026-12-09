---
status: week
type: story
rank: 397
workstream: events
created_date: '2026-12-09'
tags: [hikes, rides, chat, whatsapp]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
---

# P1811: Hike rides are arranged in the event chat, not WhatsApp

## Problem

**Situation:** Hike registration asks how each person is coming (car, motorbike, bike or on foot,
"I need a ride"), how many free seats a driver has, and, on the full form, how they will help, with
"Transport lead" as a role (`hike-answer-model.ts`, `hike-copy.ts`). Only the host can see the answers
(`useHikeAnswersForHost`). The form then tells drivers *"Post your free seats in the hike's WhatsApp
group"* and riders *"Rides are arranged there"*. Every event has its own chat that every registrant
joins automatically. Each person sees that chat **from the moment they registered** (P1512 D3/D4).

**Complication:** Nobody posts in WhatsApp, and WhatsApp cannot be matched to the registration list:

> Founder, verbatim (2026-12-09): *"people say me anybody has [seats]? Then I go on the participants
> page and I see, oh yeah, this person has two seats. I messaged this person on Clarity Pledge … And
> done, you know, nothing."* … *"if we do only WhatsApp, there is no way to know this person is this
> person on WhatsApp. And even if we know that, not everybody joins WhatsApp."* … *"Nobody posts. So
> they kind of answer and that's done."*

> *"in the WhatsApp group per definition everybody can see your number but sometimes not able to see
> your name. And so if your name and Clarity Pledge and your name in WhatsApp don't match or one of
> them is absent or different then you cannot be matched."*

> *"if I'm in the middle, then they ask me again."*

There are not always enough seats. When there are too few, riders need to see each other and group up
around a transport lead, a volunteer or someone who says "I'll do it":

> *"sometimes if there is no match … they see who is the volunteer to be transport lead or they can
> appoint a different transport lead and say, hey, I do it and then they bunch together … and
> coordinate."*

Not every hike needs any of this:

> *"maybe there are some hikes that don't need coordination on [rides], in which case WhatsApp is
> fine, right? But if they do need it, then it can be enabled and then it kind of switches to this
> thing."*

**Question:** On a hike that needs it, how do ride offers and ride needs get into the event chat,
written by the people themselves, and stay visible to everyone who registers later, so riders and
drivers find each other without the founder in the middle?

## Appetite

- **Blast radius:** medium-high. It covers ride hikes, the copy on their WhatsApp surfaces, and, if
  the founder agrees, who can read event-chat history.
- **Reversibility:** high for copy and offers; medium for the history change (a rule change, no data
  migration).
- **Decision density:** low now; the blocking call (history) was decided and moved to P1817.

## Decisions already made (founder, 2026-12-09)

- **D1.** Ride coordination moves to the event chat. WhatsApp keeps photos and the founder's
  announcements until chat photos ship (P1813). **This reverses P1571 decision 5** (2026-10-28,
  *"Transport runs in WhatsApp, not the app … There is no transport tool. Revisit after the next hike
  over 15 people"*).
- **D2.** People post their own ride messages. The system offers and pre-writes; it does not post for
  them (*"not system messages but they decide do you like to post it in this channel and they say
  yes"*).
- **D3.** Backwards compatible: hikes that do not need ride coordination keep today's behaviour, and
  ride coordination is enabled per hike.
- **D4.** No phone numbers are shared or collected for rides (*"sharing numbers, I think it's
  counterproductive"*).
- **D5.** No alerts are posted into WhatsApp (*"We don't do any alerts on WhatsApp, honestly"*).

## Solution

### 1. Later registrants see earlier ride posts (P1817)

Today a person sees an event chat only from their own registration time (P1512 D3). A driver who
posts "2 free seats" on Monday would be invisible to a rider who registers on Wednesday.
**Decided (founder, 2026-12-09): every member of every group and event chat sees its whole history,
one rule for all chats.** That change is its own spec, **P1817, which this spec waits for.**

### 2. A per-hike switch: "Arrange rides in the hike chat"

A new setting on the event form, **off by default**, so existing hikes are untouched. It is offered
only when both hold: the event is a hike (`recipeForEvent(event).registration === 'hike'`) **and** its
registration form asks how people are coming (`hikeAsksOf(...)` includes transport, i.e. the preset
is "when + transport" or "all"). Without the transport question there are no answers to build offers
from (founder, 2026-12-09: *"If there is no question, then it cannot be arranged. So it's both"*).
If a host later removes the transport question, the switch turns off with it. Everything below
applies only when the switch is on.

### 3. The offer: where, when and what

**Where:** on the event page, in the registered state, for a registrant of a ride hike whose answers
call for one. Registering lands people on the preparation page or the confirm page (or a `returnTo`),
so the event page is the one place every registrant returns to. The confirm page shows the same offer.
The preparation page does not, because it has its own task. On each surface the offer respects P955's
one-primary rule: where a primary already exists, the offer's button is secondary.

**What, by answer.** The server allows the Transport lead role only together with "I need a ride", so
there are three cases:

| Answer | Offer | Post (fields filled by the person; empty fields left out) |
|---|---|---|
| Car with free seats ≥ 1 | "Post your free seats in the hike chat?" | "I'm driving and have {n} free seat(s). Leaving from {place} at {time}." |
| Motorbike with free seats ≥ 1 | "Offer a ride on your motorbike in the hike chat?" | "I'm going by motorbike and can take {n} passenger(s). Leaving from {place} at {time}." |
| I need a ride, not transport lead | "Post that you need a ride?" | "I need a ride. Coming from {place}." |
| I need a ride and Transport lead | "Tell the group you're the transport lead?" | "I need a ride too, and I'm the transport lead for this hike. If you need a ride, reply here. Coming from {place}." |
| Bike or on foot, or 0 seats | No offer | — |

`{place}` and `{time}` are separate input fields, never literal blanks in the text. The post can be
edited before sending. [FOUNDER DECISION: offer and post copy.]

- **Post** sends it as the person's own message (the chat's existing send, whose client id makes a
  double tap send once) and opens the chat. **Not now** hides the offer.
- **What is remembered:** one small record per registration, posted or dismissed, so the offer is not
  shown again. Answers cannot be changed after registering (`register_for_hike` returns 'already'), so
  the offer never re-targets.
- **Anyone can step up as transport lead** by writing so in the chat, including on a hike whose form
  does not ask the help question.

### 4. Fullness is kept by the poster

A driver edits their own post as seats fill ("1 seat left", "Full"). Editing your own message exists.
If someone cancels and registers again, their old post stays visible to everyone and they can edit
it again (P1817 Solution 4). [FOUNDER DECISION: a structured ride card that
counts seats itself is a later spec, built only if edited posts prove unreliable; recommended later.]

### 5. Every place that sends rides or lifts to WhatsApp changes, on ride hikes only

On a hike with the switch on, these lines change. On every other event they stay as they are:

- The form's driver line and rider line (`hike-copy.ts`: `HIKE_WHATSAPP_FREE_SEATS_LINE`,
  `HIKE_NEED_RIDE_LINE`).
- The form's Transport lead role text (`HIKE_ROLE_TRANSPORT_LEAD`, which sends leads to the WhatsApp
  group and says the founder sends driver numbers). It changes to point at the hike chat, and the
  driver-numbers sentence goes (D4; decided, founder 2026-12-09).
- The group-chat block before registering (*"… Last-minute changes, questions, and getting there. If
  you need a lift, just ask."*) and after (*"Last-minute changes, questions, lifts."*).
- `GroupChatLine`, wherever it renders: the preparation page (both forms) and the hike feedback
  thank-you (P1542 round 3).

[Decided, founder 2026-12-09: the WhatsApp line reads "Announcements, photos, and last-minute
messages on the day. Rides: in the hike chat." It keeps the hike-morning use that P1812 has not yet
replaced. The other replacement lines: FOUNDER DECISION on copy.]

**This narrows decisions.md 2026-09-11** ("One group-chat line for every in-person event; per-event copy
rejected"). The line becomes per-event, keyed to this switch, never to `trail_url` or the event type
string (narrowing approved, founder 2026-12-09). The guard tests that assert "no hike-only wording"
(`p1194-event-group-chat.test.tsx`) are rewritten to assert the old line on every event without the
switch.

### 6. The hike playbook follows

- The hike series base description's ride line (*"Need a ride, or have free seats? Say so in the
  WhatsApp group after registering."*) is rewritten. Descriptions are copied into each event when it is
  created, so this changes new hikes only; published ones keep their text.
- P1571 decision 5 and the hike-roles doc's transport-lead template point to the hike chat.

## Invariants

- **Nothing is posted in a person's name without their press.** Registration and every other code
  path never send a chat message. Only the offer's Post button does (D2).
- **Registration answers stay host-only.** Only what a person chooses to post is visible to others.
- **Events without the switch render exactly as today,** including the one group-chat line.
- **Who can read an event chat does not widen.** P1817 moves *when* a registrant's history
  starts. It never adds readers beyond the registrants and the host.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| People tap "Not now" and still nobody posts | MITIGATE | The founder can post a nudge in the chat; the event page shows the channel |
| Replies go unseen until P1810 ships | MITIGATE | Dependencies: ship after P1810 |
| Hike-morning messages still go to WhatsApp | ACCEPT | The draft WhatsApp line keeps that use until P1812 ships |
| A stale "2 free seats" post | ACCEPT | The poster edits it; a counting card is deferred (Solution 4) |
| A person who cancelled leaves a ride post behind | ACCEPT | It stays visible to all (P1817); other registrants see who is still registered on the event page |
| Each ride post triggers alert emails to every member | MITIGATE | P1810's chatter cadence caps it at one email a day per person |

**Non-Goals**
- Do NOT add automatic matching, seat booking or seat counting.
- Do NOT collect or show phone numbers (D4).
- Do NOT post anything into WhatsApp (D5).
- Do NOT build notifications (P1810, P1812).
- Do NOT change non-hike events or hikes without the switch.

## Dependencies

- **Needs P1817 on main** (whole history for new members): without it, later registrants cannot see
  ride posts. Can be built in parallel with P1817; ships after it.
- **Ships after P1810** (message alerts by email). It can be built in parallel; `/ship` of this spec
  checks P1810 is in `features/done/` first (Pre-deploy Checklist).
- **P1521** (@mentions) makes "@Anna, can I join?" reach the driver; useful, not required.

## UX Notes

- **Happy path:** the founder turns on "Arrange rides in the hike chat". A driver registers with 3 free
  seats, opens the event page, sees "Post your free seats in the hike chat?", types "Nimman" and "7:00",
  taps Post, and lands in the hike chat. Two days later a rider registers and sees that post in the chat.
- **Too few seats:** five riders have posted "I need a ride". One, registered as transport lead, has
  posted that too; the others reply in the thread and agree on a shared taxi.
- **Not now:** the offer disappears for good for that person.
- **No switch:** the hike looks and reads exactly as today.

## Acceptance Criteria

- [ ] The switch appears only on hikes, defaults off, and with it off the hike renders exactly as before
      (snapshot of every surface in Solution 5).
- [ ] With it on, a car driver with free seats sees the driver offer on the event page; Post sends the
      composed text into the event chat under their name, and a double tap sends one message.
- [ ] A motorbike rider, a rider, and a rider who is transport lead each see their own offer; someone on
      foot or with 0 seats sees none.
- [ ] Empty place or time fields are left out of the post; no blank placeholder is ever sent.
- [ ] After Post or Not now, the offer does not appear again for that registration.
- [ ] A test asserts that registration sends no chat message for any answer combination.
- [ ] A rider who registers after a driver's post reads that post in the hike chat (with P1817 on main).
- [ ] The switch is offered only on hikes whose form asks the transport question.
- [ ] Every line in Solution 5 reads the new copy with the switch on and the old copy without it; the
      rewritten p1194 guard tests pass.
- [ ] Other attendees still cannot see anyone's registration answers.
- [ ] The hike series doc and P1571's playbook say rides happen in the hike chat.

## Pre-deploy Checklist

- [ ] P1817 and P1810 are shipped (in `features/done/`) before this ships.
- [ ] Founder decisions above answered and recorded.

## Related

- **P1810** message alerts by email (dependency). **P1812** phone alerts. **P1813** photos in chat.
- **P1521** @mentions.
- **P1817** new members see chat history (blocks this spec). **P1512** D3/D4 (the rule P1817 reverses).
- **P1571** decision 5 (reversed by D1).
- **P1675** hike registration form (questions, presets, transport-lead rule).
- **P1545** empty event channels join the Inbox 24 hours before; the Channels tab lists upcoming ones.
- **P1194 / decisions.md 2026-09-11** one group-chat line for every in-person event (narrowed, Solution 5).
- **P955** one primary action per view.

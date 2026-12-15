---
status: all-done
type: story
rank: 397
workstream: events
created_date: '2026-12-09'
tags: [hikes, rides, chat, whatsapp]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 447b039d82f36a98da60954d0d23f2758d3c89727ff9840bc9276c56ebbffea9
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-15
---

# P1811: Hike rides are arranged in the event chat, not WhatsApp

## Problem

**Situation:** Hike registration asks how each person is coming (car, motorbike, bike or on foot,
"I need a ride"), how many free seats a driver has, and, on the full form, how they will help, with
"Transport lead" as a role (`hike-answer-model.ts`, `hike-copy.ts`). Only the host (and the person themselves) can see the answers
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

## Resolved Decisions

**Founder, 2026-12-15, after the first look at the built version.** These replace the parts of the
Solution below that disagree with them:

- **R1. No switch.** Rides go to the event chat on every social hike whose form asks the transport
  question. The "Arrange rides" box, its column and its help text are gone; the server rule reads only
  the hike's registration questions.
- **R2. One name: "Event chat".** Every event already has its own chat, so it is called "Event chat"
  everywhere. "Hike chat" is gone from every screen and email.
- **R3. The ride card comes first on the success screen**, right under "You're registered", for drivers
  and for people who need a ride. The person writes the place and time; the box starts empty with a
  hint. Drivers: "Offer your free seats" / "Offer seats". Riders: "Find a ride" / "Find a ride". No
  "nothing is sent until" line.
- **R4. WhatsApp stays, small.** Members see "Add to calendar" and "Event chat" side by side, then a
  small WhatsApp link for last-minute news on the day. Rides go to the event chat only.
- **R5. The top Share button on the event page is removed**; the share row with icons stays.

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
so the event page is the place to come back to. The confirm page shows the same offer.
The preparation page does not, because it has its own task. On each surface the offer respects P955's
one-primary rule: where a primary already exists, the offer's button is secondary.

**What, by answer.** The server allows the Transport lead role only together with "I need a ride", so
there are four offers:

| Answer | Offer | Post (fields filled by the person; empty fields left out) |
|---|---|---|
| Car with free seats ≥ 1 | "Post your free seats in the hike chat?" | "I'm driving and have {n} free seat(s). Leaving from {place} at {time}." |
| Motorbike with free seats ≥ 1 | "Offer a ride on your motorbike in the hike chat?" | "I'm going by motorbike and can take {n} passenger(s). Leaving from {place} at {time}." |
| I need a ride, not transport lead | "Post that you need a ride?" | "I need a ride. Coming from {place}." |
| I need a ride and Transport lead | "Tell the group you're the transport lead?" | "I need a ride too, and I'm the transport lead for this hike. If you need a ride, reply here. Coming from {place}." |
| Bike or on foot, or 0 seats | No offer | — |

`{place}` and `{time}` are separate input fields, never literal blanks in the text. The post can be
edited before sending. [FOUNDER DECISION: offer and post copy.]

- A missing field drops its words: both → "Leaving from {place} at {time}."; place only → "Leaving from
  {place}."; time only → "Leaving at {time}."; neither → no such sentence. One seat is "1 free seat",
  one passenger "1 passenger".
- **Post** sends it as the person's own message (one server call, section 7; a double tap sends once) and
  opens the chat. If it fails, the typed text stays and the person can try again. **Not now** hides the
  offer.
- **The offer ends when the hike starts** (screen and server). "Not now" on one device does not block a later
  press of Post on another that still shows the offer: the press is what counts.
- **The way to the chat:** on a ride hike, the words "hike chat" in the WhatsApp line (section 5) are a
  small link that opens the chat, for every registrant and the host on the event page, and on the confirm
  page. It does not depend on the WhatsApp link: with no group, or with the group already opened, the line
  still shows (with no group it is only "Rides: in the hike chat."). Without it a later registrant has no sign that ride posts exist: an event chat enters the Inbox
  only with a message written after they joined, or 24 hours before the start. This narrows P1551 (no "Open chat" button on
  event pages, founder 2026-10-23) for ride hikes only. [FOUNDER DECISION: keep this link? Built; to
  confirm at the live look.]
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
- `GroupChatLine` (the end of the preparation page) and the same caption hardcoded in `RegisteredLinks`
  (`PrepPieces.tsx`), which is what a hike's confirm page shows. The feedback thank-you has its own
  caption without ride words and does not change.
- The event page for someone who already opened the WhatsApp group: that state shows only a quiet link and
  no line, so on a ride hike the line is added there.

- The confirmation email (`supabase/functions/_shared/series-email-block.ts`), which sends the same
  driver, rider and Transport lead lines from a twin of `hike-copy.ts`. Its sender selects
  `rides_in_chat` and `hike_registration` and applies section 7's rule. The reminder has no ride lines
  (only the WhatsApp invite) and does not change.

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
  WhatsApp group after registering."*) gets a second version for hikes with the switch on; the first stays
  for the others, because the switch is off by default. Descriptions are copied into each event when it is
  created, so a host who turns the switch on later edits that line by hand; the switch's help text says so.
- P1571 decision 5 and the hike-roles doc's transport-lead template point to the hike chat.

### 7. Build design (2026-12-14)

- **Setting:** `events.rides_in_chat boolean NOT NULL DEFAULT false`. Every reader uses one derived rule:
  the column is true, the flow is social-hike, and the preset asks transport. The Edit event form is the
  only place it is set, beside the "Before the seat" choice (the create form has no hike settings), and
  saving a preset without the transport question writes false. It is a silent key: no "event updated"
  email.
- **Offer record:** a nullable `ride_offer` (`posted` or `dismissed`) on the person's
  `event_hike_answers` row. Cancelling already deletes that row, so registering again offers again.
- **Posting is one server call**, `post_ride_offer(p_event, p_body)`: it locks the person's answers row,
  finds the event's conversation, calls the existing `send_chat_message` as that person and marks
  `posted` in the same transaction. A double tap, a second device or a lost reply can therefore never
  post twice, and a post can never land without its record. A repeat call returns the chat without
  sending, even after the start.
  The event chat is created if this is its first use. It refuses when the switch is off, the event is
  cancelled or has started, or the answers call for no offer (a
  person who registered before the transport question was asked has none). `dismiss_ride_offer(p_event)` marks
  `dismissed` on the caller's own unanswered row and otherwise does nothing.
- **Own answers:** the person's own row is readable today by RLS ("own or host reads hike answers"), so
  no read policy changes.
- **Editing the text:** place and time fields compose the post. Once the person edits the text itself,
  the fields step aside and the text is theirs.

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
| People tap "Not now" and still nobody posts | MITIGATE | The founder can post a nudge in the chat; the event page links to it (Solution 3) |
| Replies go unseen until P1810 ships | MITIGATE | Dependencies: ship after P1810 |
| Hike-morning messages still go to WhatsApp | ACCEPT | The draft WhatsApp line keeps that use until P1812 ships |
| A stale "2 free seats" post | ACCEPT | The poster edits it; a counting card is deferred (Solution 4) |
| A person who cancelled leaves a ride post behind | ACCEPT | It stays visible to all (P1817); other registrants see who is still registered on the event page. Someone who registers again with a different answer can have two posts, and can edit the old one |
| Each ride post triggers alert emails to every member | MITIGATE | P1810: chatter alerts only within 7 days of the start, only people who had already joined, at most one email a day |
| An early ride post alerts nobody who registers later | MITIGATE | The link to the hike chat on the event and confirm pages (Solution 3) |

**Non-Goals**
- Do NOT add automatic matching, seat booking or seat counting.
- Do NOT collect or show phone numbers (D4).
- Do NOT post anything into WhatsApp (D5).
- Do NOT build notifications (P1810, P1812).
- Do NOT change non-hike events or hikes without the switch.

## Cost Budget

Applies because the offer reads again after a reconnect and the e2e test creates users
([metered-services.md](../../../docs/technical/metered-services.md)). Estimated, not measured. No timer, poll or model call.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 answers read x 2 pages (confirm, event) = 2, plus 1 post or dismiss and 1 chat-list read = 4 (2 list reads when the first one fails or is overtaken). A failed read adds 1 per reconnect. A hidden tab reads nothing | 0 on an idle page | Own calls: the 31 answer combinations x 2 (remove the registration, register again) = 62, plus 5 registrations x 4 = 20, so 82, plus about 30 seeding and checking calls: about 112, plus the page loads; 4 users and 3 events created and deleted |
| Egress | 3 small rows (under 1 KB each) + one chat list (about 10 KB, assumed) = about 13 KB | 0 | 5 x 13 KB = 65 KB, plus page loads |
| Log lines | 0; 1 per refused post | 0 | 5 deliberate refusals = 5 |

1. **Fits today?** `registrants of ride hikes a month x 13 KB`: 100 x 13 KB = 1.3 MB against 5 GB egress. Fits.
2. **Fits at 10x?** 13 MB. Fits.
3. **Test runs:** about 112 calls a run x 20 runs a month = about 2,240 calls, all on the TEST server, none on prod. Fits.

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

- [x] (R1) There is no switch: a social hike that asks the transport question takes ride posts; any other
      hike or event renders as before.
      — evidence: p1811-rides-switch.test.tsx (no switch on the form; on/off by the questions alone); e2e "with the switch off" now a hike without the transport question; TEST server rule reads no column (checked 2026-12-15)
- [x] With it on, a car driver with free seats sees the driver offer on the event page; Post sends the
      composed text into the event chat under their name, and a double tap sends one message.
      — evidence: e2e "a driver registers" (double click, one message) and "the server itself" (two calls at once, one message)
- [x] A motorbike rider, a rider, and a rider who is transport lead each see their own offer; someone on
      foot or with 0 seats sees none.
      — evidence: p1811-ride-offer.test.tsx, the offer by answer; e2e walker test
- [x] Empty place or time fields are left out of the post; no blank placeholder is ever sent.
      — evidence: p1811-ride-offer.test.tsx "drops the words of every empty field"
- [x] After Post or Not now, the offer does not appear again for that registration.
      — evidence: e2e driver and rider tests, after a reload
- [x] A test asserts that registration sends no chat message for any answer combination.
      — evidence: e2e "no answer a person can give at registration posts anything" (31 combinations of transport, seats and role)
- [x] A rider who registers after a driver's post reads that post in the hike chat (with P1817 on main).
      — evidence: e2e "a rider who registers later finds the post"
- [x] (R1) Ride posts are on exactly for hikes whose form asks the transport question.
      — evidence: p1811-rides-switch.test.tsx, all four presets
- [x] (R2) No screen or email says "hike chat"; the chat is "Event chat".
      — evidence: grep of src, supabase/functions, e2e is empty outside tests that assert its absence; p1811-ride-offer.test.tsx; p1811-hike-rides-email.test.ts
- [x] (R3) On the hike success screen the ride card sits right under "You're registered", empty, with the
      founder's wording for drivers and riders; an empty Post sends nothing and asks for where and when.
      — evidence: screenshots confirm-car / confirm-need_ride at 1280, 768, 390, 320; p1811-ride-offer.test.tsx
- [x] (R4) Registered members see Add to calendar beside Event chat, and the WhatsApp group as a small
      link for last-minute news.
      — evidence: p1811-ride-offer.test.tsx (registered-event-chat, event page open-event-chat); screenshots event-line at 1280, 375, 320
- [x] (R5) The event page has no Share button beside the title; the share row stays.
      — evidence: screenshots event-* at four widths
- [x] Browser check owed: /events/<ride hike>/confirm and the event page, signed in as a driver — the "Posted as: …" line sits above the empty box and reads right at 320px; and on a Clarity Night page as a member the old WhatsApp block and calendar button are unchanged (TEST server unreachable when this was built, 2026-12-15) — founder looked 2026-12-15 on :5800 as the sample driver ("yes looks good"); back arrow and centred WhatsApp seen in the same look
- [x] Every line in Solution 5 reads the new copy with the switch on and the old copy without it (a
      description already copied into an event keeps its stored text); the
      rewritten p1194 guard tests pass.
      — evidence: p1811-ride-offer.test.tsx, both states of every line; p1194-event-group-chat.test.tsx, five kinds of event without the switch
- [x] The confirmation email of a hike with the switch on points rides to the hike chat; with the switch
      off, and for every other event, emails are byte-identical.
      — evidence: p1811-hike-rides-email.test.ts (rendered email; send-event-emails is not deployed with this yet)
- [x] The confirm page shows the same offer, as a secondary action; answering on one page settles both. The
      preparation page shows none.
      — evidence: e2e driver and rider tests; screenshots of the confirm page at five widths
- [x] The first post on an event whose chat does not exist yet succeeds. After the start there is no offer
      and the server refuses.
      — evidence: e2e "the server itself"; p1811-ride-offer.test.tsx for the screen
- [x] With the switch on, a registrant and the host can open the hike chat from the event page; with it off
      there is no such link.
      — evidence: e2e rider and host tests; "with the switch off" has no link
- [x] Other attendees still cannot see anyone's registration answers.
      — evidence: e2e walker test: reads only their own row
- [x] The hike series doc and P1571's playbook say rides happen in the hike chat.
      — evidence: social-hike.md, social-hike-roles.md, P1571 decision 5

## Pre-deploy Checklist

- [x] P1817 and P1810 are shipped (in `features/done/`) before this ships.
- [x] Founder decisions above answered and recorded. Answered 2026-12-15: R1 to R5. Still open: the
      registration form's driver, rider and transport lead lines (builder's wording), and whether
      `/publish-run`'s hike description template drops its WhatsApp rides line.
  Closed 2026-12-15: founder accepted the registration-form wording as built ("okay with everything else"); the /publish-run template line moves to the next session.

Order: the migration must be on prod before the app is deployed, because the ride card posts through its new database functions. `send-event-emails` reads no new column any more, so it has no ordering constraint.

## Related

- **P1810** message alerts by email (dependency). **P1812** phone alerts. **P1813** photos in chat.
- **P1521** @mentions.
- **P1817** new members see chat history (blocks this spec). **P1512** D3/D4 (the rule P1817 reverses).
- **P1571** decision 5 (reversed by D1).
- **P1675** hike registration form (questions, presets, transport-lead rule).
- **P1545** empty event channels join the Inbox 24 hours before; the Channels tab lists upcoming ones.
- **P1194 / decisions.md 2026-09-11** one group-chat line for every in-person event (narrowed, Solution 5).
- **P955** one primary action per view.

---
status: qa
type: story
rank: 420
workstream: events
created_date: '2026-12-15'
tags: [events, registration, preparation, confirmation]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: ab9a980438056c21a0874bdc7679cde0f30d32bfe775c0eae04e4e30f9dd7f5c
spec_review_vendors: [codex, gemini, openrouter]
---

# P1855: "You're registered" comes first, for every event

## Problem

> Founder, verbatim: "I just confirmed the event. there was no confirmation, it went straight to your introduction,
> which is weird."

After registering, some people never see that it worked. The founder's rule: "You're registered" always comes first,
for every event. Preparation is offered below it, marked required or optional. It never replaces the confirmation.

**What the code does today** (read 2026-12-15 at `f66009074`). What decides is the event's flow
(`series-recipes.ts`), and then, for two flows, the person's own answer in the form:

| Event kind | After registering | Confirmation |
|---|---|---|
| Hike that asks its questions, answer "I'll do it now" | `/prepare` | **Skipped** |
| Hike, answer "later" or "at the meeting point"; hike with one-tap registration | `/confirm` | First, learning below |
| Sales mastermind, answer "now" | `/prepare`, also after signing up | **Skipped** |
| Sales mastermind, any other answer | `/confirm` | On the page, **below** the preparation |
| Clarity Night with preparation on | `/confirm` | On the page, **below** the preparation |
| Event without preparation, with or without the meeting questions | `/confirm` | First |
| Online event, registered from its room's "register first" screen (`returnTo`), signed in | The room | **Skipped** |
| The same, signing up on the way | The event page, **not registered** | None, and no message |

Every row but the last two is without a `returnTo`, which takes precedence in every flow. The order in the Clarity
Night and mastermind rows applies while preparation is unfinished and its state has loaded.

So there are three defects:

1. **Skipped.** The "now" answer and the `returnTo` link navigate past `/confirm`. The preparation page says nothing
   about the registration.
2. **Outranked.** For a Clarity Night or mastermind, `PrepConfirm` draws the preparation question as the page's `h1`,
   and "You're Registered!" as a smaller heading in a box under it. On a phone, "Prepare now" is also pinned to the
   bottom. Whether the box is below the first screen on a phone has not been measured.

3. **Not registered at all.** Signing up from an online event's room loses the registration. `AuthCallbackPage.tsx:490`
   takes the event's slug with `split('/')[2]`, which keeps the `?returnTo=…` part, so the event is not found. Found
   by reading the code, then reproduced in a browser against the test database: no place, no message.

This differs from the first report, which had hikes confirming and Clarity Nights skipping. A hike confirms only when
the answer is not "now", and a Clarity Night does open the confirmation page but leads with the preparation. Which
of the two the founder met is not known, and the rule covers both.

## Appetite

Blast radius: high, every event registration passes through this. Reversibility: high, client code only, no
migration. Decision density: a few, all answered on 2026-12-15.

## Solution

**One landing.** Every successful registration lands on `/events/:slug/confirm`, whatever the flow, the answer or the
link. All the routes that skip it today are covered:

- the hike's "now" (`onHikeRegistered` in `EventDetail.tsx`), including answers kept through sign-up;
- the mastermind's "now" (`onRegistered` in `EventDetail.tsx`);
- the mastermind's "now" after sign-up (`auto-rsvp-destination.ts`);
- every `returnTo` (`postRsvpDestination`), which today accepts any path under the event. It no longer replaces the
  confirmation; it becomes the confirmation's way on;
- a mastermind waiting-list request that turns into a place because one opened meanwhile.

**Signing up from a room registers the person.** The callback reads the slug from the path alone and carries the checked
`returnTo` through to the confirmation, including when it first sends the person back to the event page (`?action=rsvp`):
hikes, the meeting questions and waiting-list requests finish registering there. Signing in again after a lost session
uses the same callback and is covered too.

**The confirmation checks the place.** Today `/confirm` says "You're registered" to anyone who opens its address. Someone
without a place goes to the event page instead. A registration that just succeeded is shown at once, without waiting for
that check.

**One order on that page, for every flow:**

1. "You're registered", as the page's main heading, with date, time and place.
2. The quiet links: calendar, group chat, share.
3. The preparation, if the event has one: marked required or optional, why, how long, one button.

The hike's page (`RegisteredBlock`, then `LearnInvitation`) already has this order and is the model, except for when its button hides (see Invariants). Clarity Night and
mastermind move to it. Each keeps its own preparation words, its reminder link and the calendar, chat and share links it
shows today. The page has one `h1`.

**Changed on 2026-12-16, after the founder tried it: one step at a time** ("we have so many things competing"). This
replaces items 2 and 3 above:

1. "You're registered", with date, time and place, and Add to calendar directly under it.
2. One next step, with the page's one blue button. The next step appears when this one is done or put off: the ride, if
   the person has one to arrange (P1811); then the preparation, if the event has one.
3. With no step left, the event page's row of share icons (for a hike, until it starts).

- **The ride** is posted from the page and the person stays: "Posted in the event chat", with a link to it, then the
  preparation. The button says "Post in event chat". On the event page posting still opens the chat.
- **The ride text is the person's own** (founder, 2026-12-16, second look: "otherwise we put words in their mouth"). The box
  starts with the sentence their answers give ("I'm going by motorbike and can take 1 passenger.") and all of it can be
  changed; exactly what is in the box is posted. The question ("Where do you leave from, and when?") stands above the
  box. No "Posted as" line.
- **The registration form** says what comes: "After you register, you can post in the event chat that you need a ride." /
  "After you register, you can post your free seats in the event chat." The emails keep their words: their readers are
  registered.
- **An optional preparation** can be put off with "Not now" (for this visit). A required one cannot.
- **The room**, when it is open, is the blue button, with the preparation below as the second one, as before. Share
  waits until after the room.
- **Event chat and WhatsApp links leave this page.** Both stay on the event page.
- **No arrival time is worked out for a hiker** ("Please come at 13:54" is gone here and at the end of the preparation),
  and a hike's calendar entry on the site starts with the hike. A mastermind keeps its doors time.
- **The community** is named with its link. An event of no community says nothing about one.
- A ride read that fails, or gives no answer in 4 seconds, counts as no ride, so it never hides a required preparation.
  Until then a placeholder stands where the next step comes. "Not now" moves on even when it could not be saved.

**Someone who answered "now"** sees the confirmation with the preparation's button directly below. One tap continues.
Nothing moves them on automatically. Their hike card says "Required for this hike.", never "We'll remind you by email".

**Someone who came from the room** sees "Join the room" as the main button while the room is open, with any preparation
below as the secondary one. On a phone "Prepare now" is then not pinned. Before it opens
(45 minutes before the start) the page says when, and preparation leads. Only a `returnTo` to the room gets this button,
and an external meeting keeps its own availability, which has no such window.

**Required or optional comes from one function of the event**, not from each screen's own condition. It sets the mark
only. `PrepBlock`'s existing `required` switch must not be reused for it: that switch also hides the reminder and shows
the mastermind's Clarity Canvas text.

| Event kind | Marked | Basis |
|---|---|---|
| Hike that asks its questions | Required | Already said on its card (P1675 R14) |
| Hike with one-tap registration | Optional | Already said on its card (P1595) |
| Clarity Night with preparation on | Required | Founder, this request. Today it asks "Do you have 15 minutes to prepare for the event?" |
| Mastermind, canvas made at the event | Required | Already said on its page (P1529 E4) |
| Mastermind, canvas made at home | Required | Founder, 2026-12-15. Today it is asked as a question |

Required belongs to the event, not to the series for good. Founder, 2026-12-15: "Some events will be required, some
events will be not required." So the function reads what the host already sets on the event (preparation on or off, the
hike's questions, the canvas timing), and the table is its result today. If a host later needs to choose directly, that
setting is read in this one function.

## Invariants

- No one who registers on an event's page, or by signing up from it, reaches the preparation or a room before being shown
  "You're registered".
- On an event whose preparation is required, the button shows unless the plan is known to be complete. "Unfinished"
  means a step of this event's plan is not done; a failed or slow read counts as unfinished. Today the hike's card hides
  its button from members of the organising group, from people who learned elsewhere, and when a read fails or times out
  (`PrepRoom.tsx:253, 269`), which would leave someone who answered "now" with no way on. The
  card's remembered answer in the browser must not hide it either. Clarity Night and mastermind also draw nothing while
  loading or after a failed read (`PrepConfirm.tsx`); the button shows there too.
- A hiker who already finished every step elsewhere is still recorded as finished, now by the confirmation itself. Opening the preparation does that
  today (`use-auto-finish.ts`); without it the 24-hour reminder would ask them to start.
- The mark describes the preparation. It does not block: nobody is turned away from a hike (2026-11-17, P1675), and
  the room's preparation gate keeps its "join without" choice (2026-10-01, P1336).
- `returnTo` still accepts only paths under the same event (`safeEventReturnTo`, P1746).

## UX Notes

- **Already prepared, or nothing left to do:** the confirmation, with no preparation button.
- **Preparation still loading or failed to load:** "You're registered" shows at once and never waits for it.
- **Event without preparation:** today's page with the new heading. It still returns to the event after 10 seconds,
  except when a group chat link is shown (as today) or a way on to the room is shown (new).
- **Phone:** the confirmation is visible without scrolling at 375x667 and 320x568. A pinned "Prepare now" may stay
  (P1387) if it does not cover it.
- **Back:** from the confirmation, to the event. After leaving the preparation, Back may pass the confirmation once more,
  as it does on a Clarity Night today.

## UI Contract

- Main heading on every flow: "You're registered" (the hike's and the founder's spelling; two other screens say
  "You're Registered!").
- The line that replaces the question, for a Clarity Night and for a mastermind with the canvas made at home: "Do your
  {minutes}-minute preparation", with the minutes each shows today (15 for a Clarity Night).
- The required mark keeps the hike card's and the mastermind page's current words. On a Clarity Night and a
  home-canvas mastermind that line is the mark; their "why" text stays as it is today.
- The button to the room: "Join the room".

The founder accepted these on 2026-12-15.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| People who said "now" stop at the confirmation and never prepare | ACCEPT | One extra tap is the price of knowing it worked. For hikes, compare how many who answered "now" start, before and after. Not possible for the mastermind, which does not store "now" |
| Clarity Night preparation starts fall once the question no longer leads | ACCEPT | The founder's rule. The button stays pinned on phones |
| The form's "I'll do it now" reads as a promise to go there directly | MITIGATE | The button is directly below the confirmation |
| Someone who leaves the page at the ride card has not seen the preparation there, though it is required | ACCEPT | Founder, 2026-12-16. The reminder email a day before still asks for it, and "Not now" is one tap |
| Someone joining an online event that is already running gets an extra screen | MITIGATE | The way to the room is that screen's main button |

**Rulings this changes**

- 2026-11-17 (P1675): "now" on a hike goes straight into the introduction after the seat. The required introduction
  and the stored answers stay.
- P1675 R20: the mastermind's "now" goes straight to the preparation.
- 2026-12-15 (P1811, R3 and R4): the confirmation shows Event chat beside the calendar and WhatsApp as a small link. Both
  are now on the event page only. "Offer seats" and "Find a ride" are now "Post in event chat", and posting from the
  confirmation no longer opens the chat.
- 2026-12-15 (P1811, R3): the ride box started empty, behind a fixed first sentence. It now starts with that sentence, to
  be changed.
- P1675 R19: the arrival line, and the calendar entry 15 minutes early, for a hiker who does the introduction at the
  meeting point. The emails keep both (Non-Goal).
- P1194, P1595: the group chat link on the confirmation.
- 2026-10-02 (P1387): on the confirmation screen the preparation question leads. Its pinned-action rule stays.
- P1542 (rounds 6 and 10): the hike card hides its button from members, people who learned elsewhere and slow reads. That
  stays only where preparation is optional.

Recorded in `docs/decisions.md` 2026-12-15 (P1855).

**Non-Goals**

- Do NOT add a host setting for required or optional.
- Do NOT change the registration forms, their questions or the stored answers.
- Do NOT change the preparation's steps or the room's gates.
- Do NOT change the emails. They already open with "You're registered for …" (P1380).
- Do NOT change the next-event button on the feedback page. A one-tap place is confirmed there ("Your place is
  reserved"); an event with a form opens its own page and follows this spec.
- Do NOT add a screen for someone the host moves in from the waiting list. They are away and are told by email.

## Cost Budget

The change adds one read (two on a hike that arranges rides: the place and the ride answers), and its browser spec creates test users
([metered-services.md](../docs/technical/metered-services.md), rule 6).

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Registering: 0 extra (the place is known). Reopening the confirmation: 1 place read + 1 ride read (ride hikes only; once more if posting a ride fails) = at most 2. Finished elsewhere: 1 write per event, once | at most 2 x reopenings per hour; no timer, loop or hidden-tab read | 6 journeys x about 100 app requests = 600; 3 users x 2 (create, delete) + 7 events x 3 (create, set, delete) = 27; the sign-up journey's place polls, at most about 30, + 2 (terms read, update) = 32; 3 checks of the posted ride; total at most about 662 |
| Egress (bytes) | at most 2 reads x about 1 KB = 2 KB | 2 KB x reopenings per hour | 662 x about 5 KB = 3.3 MB |
| Log lines | at most 2 reads x 1 line = 2; a failed read adds 1 per press of "Try again" | 2 x reopenings per hour | 662 x 1 = 662 |

1. **Fits the plan limit today?** Yes. Production: 2 KB x reopenings per user x active users per month, against the
   registry's monthly egress for the plan in use. The test server is the self-hosted one (Compute Engine row): the machine
   is billed by the hour whether the spec runs or not, and 3.3 MB x runs per month stays inside its machine.
2. **Fits at 10x?** Yes: 20 KB per user per 10 reopenings, and 33 MB per ten runs.
3. No upgrade is needed.

## Acceptance Criteria

- [x] Registering for a hike with "I'll do it now" shows "You're registered" first, with the introduction marked
      required and its button below. Same when signing up on the way.
- [x] Registering for a mastermind with "now" does the same. Same when signing up on the way.
- [x] Registering for a Clarity Night shows "You're registered" as the main heading, above "Do your 15-minute
      preparation".
- [x] A one-tap hike shows the same page with the learning marked optional.
- [x] An event without preparation shows "You're registered" and no preparation.
- [x] Registering from an online event's open room shows "You're registered", then one tap opens the room. Same when
      signing up on the way, and the person is registered. The page does not leave by itself.
- [x] A Clarity Night registrant still has "Remind me by email" and sees no Clarity Canvas text.
- [x] A member of the organising group who answers "now" and has not finished the introduction sees its button. So does
      someone whose progress could not be read.
- [x] At 375x667 and 320x568, "You're registered" is visible without scrolling and nothing covers it, on every kind above.

- [x] A driver with free seats sees, under "You're registered" and the calendar, only the ride. Posting it keeps them on
      the page, says "Posted in the event chat", and brings the preparation. "Not now" brings it too.
- [x] With no ride to arrange, the preparation comes straight away. With nothing left to do, the share icons come.
- [x] No "Please come at", no Event chat link and no WhatsApp link on the confirmation; a hike's calendar entry starts
      with the hike.
- [x] The ride text starts with the person's own answer, can be changed in full, and is posted exactly as written. The form's
      two ride lines say "After you register".

## Done-When

- [x] One test covers every **successful** registration: each flow, each form answer, one-tap and asking hikes, meeting
      questions, preparation on and off, both canvas timings; each signed in and signing up; with and without `returnTo`.
      The two exceptions under Non-Goals are left out.
      It fails if any lands anywhere but `/confirm`, or if "You're registered" is not first there. It is seen failing on
      today's code for both "now" answers, for `returnTo` and for Clarity Night's order.
- [x] Someone refused (full, cancelled, removed) or left on the waiting list never sees "You're registered", also when
      they open `/confirm` directly.
- [x] A hiker who did every step elsewhere is recorded as finished without opening the preparation. The rule for "every
      step" is the preparation's own, unchanged: the Clarity Meeting Principle step has no record outside an event, so
      someone who has not done it for this hike still has that step (about 2 minutes) and keeps the button.
- [x] The tests that assert the old destination, heading or order are updated, each naming this spec. Known:
      `p1529-auto-rsvp-destination`, `p1675-hike-registration-step`, `p1675-r19-surfaces`, `p1675-r10-stated-minutes`,
      `p1441-uat`, `p1336-registration-prep`, `p1387-mobile-prep-one-page`.
- [x] The reversal is recorded in `docs/decisions.md` (2026-12-15).

## Known limitations

Found in review, written down rather than fixed: each needs an unusual sequence and loses nothing.

- A hiker the host seated without answers reads "We'll remind you by email".
- A confirmation left open in one tab still says "You're registered" after the same person cancels in another, until reloaded.
- A hike answer that is never read (a request with no reply) keeps "Required for this hike" a placeholder; a failed one shows it.
- "Join the room" stays for an external meeting after it ended.
- A hiker who does the introduction at the meeting point still reads "Please come at {time}" in the emails, whose calendar
  links start 15 minutes early; the site's start with the hike.
- A hike that starts while the ride card is open: the card closes and a text not yet posted is gone, without a word.
- A ride post whose answer was lost is looked up once. If that fails too, a retry posts nothing new and says "Posted",
  and "Not now" does not say it was posted, until the page is opened again.
- "Not now" on an optional preparation is not stored: opening the page again offers it again.
- The preparation opened from the confirmation does not lead back to the room (its steps are a Non-Goal here).

## Related

- [P1675](done/2026-06-10/p1675_hike_short_introduction_required.md): the hike form and its "now"
- [P1529](done/2026-06-10/p1529_canvas_event_host_coordination.md): the mastermind form
- [P1387](done/2026-06-10/p1387_mobile_prep_screens_scroll_in_two_parts.md): the confirmation's phone layout
- [P1595](done/2026-06-10/p1595_event_room_polish_and_registered_page.md): the hike's registered page
- [P1811](p1811_hike_rides_in_the_event_chat.md) (open): adds a ride offer to the same confirmation page

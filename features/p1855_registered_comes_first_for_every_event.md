---
status: week
type: story
rank: 420
workstream: events
created_date: '2026-12-15'
tags: [events, registration, preparation, confirmation]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: edaa73be2f62afcf98cb4ac6c14e336c085898d0bfdae14c22e049ba6ea31e33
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

The order in the Clarity Night and mastermind rows applies while preparation is unfinished and its state has loaded.

So there are three defects:

1. **Skipped.** The "now" answer and the `returnTo` link navigate past `/confirm`. The preparation page says nothing
   about the registration.
2. **Outranked.** For a Clarity Night or mastermind, `PrepConfirm` draws the preparation question as the page's `h1`,
   and "You're Registered!" as a smaller heading in a box under it. On a phone, "Prepare now" is also pinned to the
   bottom. Whether the box is below the first screen on a phone has not been measured.

3. **Not registered at all.** Signing up from an online event's room loses the registration. `AuthCallbackPage.tsx:490`
   takes the event's slug with `split('/')[2]`, which keeps the `?returnTo=…` part, so the event is not found. Checked
   by reading the code and running that line, not yet in a browser.

This differs from the first report, which had hikes confirming and Clarity Nights skipping. A hike confirms only when
the answer is not "now", and a Clarity Night does open the confirmation page but leads with the preparation. The
founder will name the event they registered for; that tells us which defect they met. The rule covers both.

## Appetite

Blast radius: high, every event registration passes through this. Reversibility: high, client code only, no
migration. Decision density: a few, listed under Open Questions.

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
`returnTo` through to the confirmation.

**One order on that page, for every flow:**

1. "You're registered", as the page's main heading, with date, time and place.
2. The quiet links: calendar, group chat, share.
3. The preparation, if the event has one: marked required or optional, why, how long, one button.

The hike's page (`RegisteredBlock`, then `LearnInvitation`) already has this order and is the model. Clarity Night and
mastermind move to it. Each keeps its own preparation words, its reminder link and the calendar, chat and share links it
shows today. The page has one `h1`.

**Someone who answered "now"** sees the confirmation with the preparation's button directly below. One tap continues.
Nothing moves them on automatically. Their hike card says "Required for this hike.", never "We'll remind you by email".

**Someone who came from the room** sees "Join the room" as the main button while the room is open, with any preparation
below as the secondary one. Before it opens (45 minutes before the start) the page says when, and preparation leads.

**Required or optional comes from one function of the event**, not from each screen's own condition. It sets the mark
only. `PrepBlock`'s existing `required` switch must not be reused for it: that switch also hides the reminder and shows
the mastermind's Clarity Canvas text.

| Event kind | Marked | Basis |
|---|---|---|
| Hike that asks its questions | Required | Already said on its card (P1675 R14) |
| Hike with one-tap registration | Optional | Already said on its card (P1595) |
| Clarity Night with preparation on | Required | Founder, this request. Today it asks "Do you have 15 minutes to prepare for the event?" |
| Mastermind, canvas made at the event | Required | Already said on its page (P1529 E4) |
| Mastermind, canvas made at home | [FOUNDER DECISION: required or optional. Today it is asked as a question] | |

## Invariants

- No one who registers on an event's page, or by signing up from it, reaches the preparation or a room before being shown
  "You're registered".
- On an event whose preparation is required, the button shows unless the plan is known to be complete. "Unfinished"
  means a step of this event's plan is not done; a failed or slow read counts as unfinished. Today the hike's card hides
  its button from members of the organising group, from people who learned elsewhere, and when a read fails or times out
  (`PrepRoom.tsx:253, 269`), which would leave someone who answered "now" with no way on.
- A hiker who already finished every step elsewhere is still recorded as finished. Opening the preparation does that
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
- [FOUNDER DECISION: the Clarity Night line that replaces the question, now that it is required. Proposed, from the
  mastermind's existing words: "Do your 15-minute preparation".]
- [FOUNDER DECISION: the words of the required mark. The hike card and the mastermind page each have their own today.
  Proposed: keep each one's wording.]
- [FOUNDER DECISION: the label of the button to the room after registering from it. Proposed: "Join the room".]

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| People who said "now" stop at the confirmation and never prepare | ACCEPT | One extra tap is the price of knowing it worked. For hikes, compare how many who answered "now" start, before and after. Not possible for the mastermind, which does not store "now" |
| Clarity Night preparation starts fall once the question no longer leads | ACCEPT | The founder's rule. The button stays pinned on phones |
| The form's "I'll do it now" reads as a promise to go there directly | MITIGATE | The button is directly below the confirmation |
| Someone joining an online event that is already running gets an extra screen | MITIGATE | The way to the room is that screen's main button |

**Rulings this changes**

- 2026-11-17 (P1675): "now" on a hike goes straight into the introduction after the seat. The required introduction
  and the stored answers stay.
- P1675 R20: the mastermind's "now" goes straight to the preparation.
- 2026-10-02 (P1387): on the confirmation screen the preparation question leads. Its pinned-action rule stays.

Record the reversal in `docs/decisions.md` when this ships.

**Non-Goals**

- Do NOT change the registration forms, their questions or the stored answers.
- Do NOT change the preparation's steps or the room's gates.
- Do NOT change the emails. They already open with "You're registered for …" (P1380).
- Do NOT change the next-event button on the feedback page. A one-tap place is confirmed there ("Your place is
  reserved"); an event with a form opens its own page and follows this spec.
- Do NOT add a screen for someone the host moves in from the waiting list. They are away and are told by email.

## Acceptance Criteria

- [ ] Registering for a hike with "I'll do it now" shows "You're registered" first, with the introduction marked
      required and its button below. Same when signing up on the way.
- [ ] Registering for a mastermind with "now" does the same. Same when signing up on the way.
- [ ] Registering for a Clarity Night shows "You're registered" as the main heading, above the preparation, which is
      marked required.
- [ ] A one-tap hike shows the same page with the learning marked optional.
- [ ] An event without preparation shows "You're registered" and no preparation.
- [ ] Registering from an online event's open room shows "You're registered", then one tap opens the room. Same when
      signing up on the way, and the person is registered. The page does not leave by itself.
- [ ] A Clarity Night registrant still has "Remind me by email" and sees no Clarity Canvas text.
- [ ] A member of the organising group who answers "now" and has not finished the introduction sees its button. So does
      someone whose progress could not be read.
- [ ] At 375x667 and 320x568, "You're registered" is visible without scrolling and nothing covers it, on every kind above.

## Done-When

- [ ] One test covers every **successful** registration: each flow, each form answer, one-tap and asking hikes, meeting
      questions, preparation on and off, both canvas timings; each signed in and signing up; with and without `returnTo`.
      It fails if any lands anywhere but `/confirm`, or if "You're registered" is not first there. It is seen failing on
      today's code for both "now" answers, for `returnTo` and for Clarity Night's order.
- [ ] Someone refused (full, cancelled, removed) or left on the waiting list never sees "You're registered".
- [ ] The tests that assert the old destination, heading or order are updated, each naming this spec. Known:
      `p1529-auto-rsvp-destination`, `p1675-hike-registration-step`, `p1675-r19-surfaces`, `p1675-r10-stated-minutes`,
      `p1441-uat`, `p1336-registration-prep`, `p1387-mobile-prep-one-page`.
- [ ] The reversal is recorded in `docs/decisions.md`.

## Open Questions

1. Which event did the founder register for? It confirms which defect they met. It does not change the rule.
2. The [FOUNDER DECISION] items above: the home-canvas mastermind's mark, and three pieces of wording.

## Related

- [P1675](done/2026-06-10/p1675_hike_short_introduction_required.md): the hike form and its "now"
- [P1529](done/2026-06-10/p1529_canvas_event_host_coordination.md): the mastermind form
- [P1387](done/2026-06-10/p1387_mobile_prep_screens_scroll_in_two_parts.md): the confirmation's phone layout
- [P1595](done/2026-06-10/p1595_event_room_polish_and_registered_page.md): the hike's registered page
- [P1811](p1811_hike_rides_in_the_event_chat.md) (open): adds a ride offer to the same confirmation page

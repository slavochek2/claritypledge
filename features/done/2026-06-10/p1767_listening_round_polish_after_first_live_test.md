---
status: all-done
type: story
rank: 373
workstream: events
created_date: '2026-12-03'
tags: [calls, listening-game, ux, events]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1725
  - p1750
spec_review_hash: 88d3a4fce670a452b57564cd39a5413b11b5b57805b4e592ec5f28ae318c6418
spec_review_vendors: [codex, gemini]
completed_at: 2026-12-04
---

# P1767: Listening round polish after the first live test

## Problem

P1725 put the Listening Game inside event calls. The founder's first live test (2026-12-03, desktop Chrome, two accounts plus a second tab) found five things that work but feel wrong, verbatim:

> "in the beginning when the slider is not moving, then there is no number, but when I move it, then the number appears and it jumps up."
> "if there are only two people and both opted in, why do I need to select who I request? I mean, it's clear who I request, right?"
> "the person who has a ring, or everybody who has a ring, even if they opted in, does it make sense that they keep their card? I mean, they cannot slide it up and so on."
> "the end round button is just weirdly positioned" (annotated: "should we put it here [panel header, next to X] to not distract from main action?")
> "second confirmation? why?" (annotated on the confirm box shown under the 10/10 success view)

Founder ruling 2026-12-03: ship P1725 as is and fix these in a separate spec.

Also carried over from P1725's acceptance criteria, which the founder's desktop test did not cover: a tablet viewport check, the 90-person page check, and the rehearsal on a second device and network (the rehearsal moved to P1750, see Done-When).

## Appetite

Small. Five UI changes inside the existing round panel and call stage, plus three checks. No schema or RPC changes are expected: every item reads state the client already has.

## Solution

1. **The number never moves anything.** The 0–10 slider (`ComprehensionRatingCard`, `scale="slider"`) keeps the number row's height before the first move, empty until a number is picked (a "–/10" placeholder looked like a minus sign, founder 2026-12-03). Reproduced in the `_gate` fixture: the first move shifts the panel 32px at 375, 320, 768 and 1280 wide, because the number row renders only once a number is picked. Where the card sits at the bottom the slider stays and the question above it jumps; where it scrolls, the slider jumps. The "Pick a number first" hint also comes and goes, so on the slider it sits on one line in the left half of the same row. The 0–10 buttons (`/live`, letters) are unchanged.
2. **Only one choice, no choosing.** When a draft starts and exactly one other person **now in the call** has opted in (counted by person, not tile), that person is picked: no "Select as listener" step, the panel opens on the optional point/story and the number. Same for raising the strap and for "Start listening round" on a point card. That person's tile then carries no select chip, ring or button, and the panel shows no one-name list. Two or more keep today's picker.
   - Counted once, when the draft starts. If someone else opts in later, the pick stays and tiles can be tapped to change it.
   - If the picked person leaves or opts out, the draft behaves as it does today after a hand-made pick; nobody else is picked automatically.
   - Nobody else opted in: unchanged.
   - On a phone, while drafting, the tiles take at most 38% of the screen and the listener and point/story share a line, so the point/story, the number and `Submit` are on screen without scrolling (two stacked tiles had pushed them under the call bar).
3. **Idle cards during a round: hidden** (founder, 2026-12-03: "Hide them"). From the Listener's accept to the end of the round, the idle grey cards of opted-in people outside the round are hidden on every screen, the person's own included, and come back when it ends. The pair keep their cards. Only the card is hidden: the person still counts as opted in, so watchers keep the bell and "Principle ✓". A hidden card reports `data-card-state="none"`. A pending request hides nothing.
4. **End round lives in the panel header.** The control that starts an ending is in one place, top right next to `X`, whenever the round is active, this viewer may end it (the existing `canViewerEndRound`, unchanged, so a host who is the Listener keeps the right) and their screen does not show the 10/10 view (item 5). It is removed from under the card and beside the number, and the Speaker's `Cancel` on the accepted-but-unanswered wait goes too (it ended the round under a second name). A pending request has no `End round`, and its `Cancel` stays. `/live`'s success view is unchanged.
   - The question "End this round for both of you?" opens directly under the header, over the content, so nothing moves. It keeps its own `End round` and `Keep going`. What it covers is inert. `Escape` means `Keep going` and does not minimise the call. On a short drawer it scrolls, so both buttons are reachable.
   - Focus goes to `Keep going`, then back to what opened it; a question opened by the strap leaves focus in the call (P1725, kept).
5. **After a 10/10, ending is the main action, with no confirmation.** While this person's own screen shows the success view, `End round` is its one filled blue, full-width button, alone, and the header has none (founder, 2026-12-03, on the first build: "it has to be the main button … properly filled with blue"). That button and pulling the strap down both end the round at once, still passing a slider value not yet saved. In every other state ending asks first: mid-round, with the panel closed, and for a host outside the pair. An open question stays open if the scores change. Below 10/10 the button asks again.
   - `End round` stays on screen while the rest of the success view scrolls, and the view opens at its top, on the good news. On screens 700px tall or less the confetti emoji is dropped so the good news and the button both fit at 320x640.
   - A phone held sideways (500px tall or less) has no room for the button, so `End round` stays in the header there, filled blue, and also ends at once.
   - If the question is open when the scores reach 10/10, `Keep going` puts focus on the success view's `End round`.
6. **Founder's notes on the test page (2026-12-03).** No "Listener: name" line in the draft: the chosen tile and the question already name that person. `Add a point or story` is filled and in the middle of the free space. `Select as listener` / `Selected as listener` replace `Select to listen` / `Selected listener`; until somebody is picked the tiles to choose from darken and the button gets a white ring, because in the live test a blue button on a blue avatar was missed. A narrow tile shows the short `Select` and `✓ Listener`. `Request to listen` and `Principle ✓` are blue.
7. **Founder's notes on the second live test (2026-12-04).** They replace earlier items where they differ.
   - The question matches what the round is about, on both sides, before and during: with nothing attached it is about your intended meaning; about a point, "the experience or reasoning behind your position on this point"; about a story, "your intended meaning behind your story". The other side names the other person.
   - The words "confidence" and "belief" become one: "Your belief" and "[name]'s belief", in calls, in `/live`, and in letters, which share that journey.
   - The journey shows "Shared understanding: N/10" large, N being the lower of the two.
   - `Add a point or story` is blue-bordered, not filled, and a little lower, because it is optional.
   - `Accept to listen` is bigger with a soft pulse; `Request to listen` stays calm.
   - The Chat button shows how many messages are unread, and a new message shows for 6 seconds at the top of the call. Tapping it opens the chat.
   - On a phone the round's point or story is one line that opens on a tap.
   - A round never calls somebody "Participant" whose name the call knows.
8. **Carried checks from P1725:** both pair tiles stay visible without scroll or clipped card text at 768×1024; the 90-person page (pagination) keeps the pair visible. The live rehearsal on Android Chrome on another network moved to P1750 (founder, 2026-12-03: checked there anyway).

8. **Third live test (founder, 2026-12-04).** The journey is one line a person with its ten dots (black start, blue gain, hollow loss), the shared result under it; nothing but the round shows while it opens; the point keeps its card shape while it loads; the list of points is read before the first draft; a round needs no scrollbar on a desktop window (spread and footer hidden, three lines of a long point); a picked point shows as that card; an event chat's field says "Message participants"; a cancelled request leaves no "Message deleted".

## Risks / Non-Goals

| Risk | Verdict | Note |
|---|---|---|
| Auto-picking reveals who opted in | ACCEPT | With exactly two opted-in people both already see each other's card, so naming the partner reveals nothing new. Opted-out people remain untouched (P1725 invariant). |
| Hiding idle cards hides who has opted in mid-round | ACCEPT | Founder picked hide; they reappear when the round ends. |
| A partner reaches 10 just before you tap `End round`, so it ends without asking | ACCEPT | The round ends with its 10/10 result saved; the success view replaces the slider, so the change is visible. |
| Before the answer, `End round` still records the round as cancelled | ACCEPT | Same as the `Cancel` it replaces; no server change. |
| After a reload, idle cards can show for a moment until the round is read | ACCEPT | The call screen already starts from an empty state. |

Non-goals: no new copy beyond the words the founder chose in items 5, 6 and 7 and the two short labels on narrow tiles; no change to who may end a round; no server changes.

## Supersedes in P1725

Founder rulings of 2026-12-03, each replacing one P1725 detail (tests that assert the old detail are updated with it):

- UAT 2 "header is `Listening round` + `X` only" → header also carries `End round` (item 4).
- UAT 2 "10 & 10 shows the success view with `End round` and `Adjust`" → kept, with `End round` as the only button, `Adjust` removed; after it the header has none (item 5).
- UAT 3 "actions in the panel sit at the bottom" → still true for the number, Submit, a pending `Cancel` and ending after 10/10; ending before that is in the header (item 4).
- UAT 3 "ending asks for confirmation" → not from the 10/10 success view (item 5).

## Acceptance Criteria

- [x] On both sealed cards (Speaker's draft, Listener's answer), at 375, 320, 768 and 1280 wide, the card, question, slider and Submit keep the same position across: untouched, Submit pressed with no number (hint shown, nothing sent), first move.
- [x] With exactly two opted-in people in a call, raising the strap and "Start listening round" on a point card both go straight to the optional point/story and the number, with no "Select as listener" step or chip; with three or more, the tile picker shows as today; people opted in to the event but not in the call do not count.
- [x] Per the founder's decision on item 3 (hide): during an active round, idle cards of people outside the round are hidden, and they show again when the round ends; the pair's cards, the watcher's bell and "Principle ✓" stay; a pending request hides nothing.
- [x] Below 10/10 the control that starts an ending appears only in the panel header, top right, in every active-round state where ending is allowed, and nowhere else in the panel; the question under the header moves nothing, is fully reachable at 375x667, 320x640, 768x1024, 844x390 and 1280x800, and `Escape` closes it without minimising the call.
- [x] The 10/10 success view has one `End round`, full width and filled blue, fully visible without scrolling at 375x667, 320x640, 768x1024 and 1280x800, and the header has none; held sideways (844x390) it is in the header instead. It and the strap end the round with no confirmation; mid-round, with the panel closed and for a watching host it still asks.
- [x] After the first live test (founder, 2026-12-03): the point is not shown at 10/10; an incoming request says `Accept to listen` (`Accept` on a phone; was `Pull up`); on a phone the journey is two lines, start to now, and an active round and the 10/10 view fit at 370x674 and 320x640 with no point attached. *Evidence: e2e/p1767 (74 browser tests green), unit test for the point.*
- [x] The 10/10 view has no way back to the slider (`Adjust` removed, founder 2026-12-03: "10 10 done"), and `End round` cannot be pressed twice.
- [x] While choosing, the tiles to choose from darken behind a blue, white-ringed `Select as listener` (names stay bright); after the pick the chosen tile says `Selected as listener` and the others step back. No label is cut off at 320x640, 375x667, 768x1024 and 1280x800 with four and six people.
- [x] The draft shows no "Listener: name" line; `Add a point or story` is filled blue, centred at the top, and its search opens inside the panel with the header in view; the cue over your own card and `Principle ✓` are blue.
- [x] Second live test (item 7, founder 2026-12-04). Questions, belief labels, the shared number, the bordered `Add a point or story`, the bigger `Accept to listen` (never faded, whole inside its tile), the chat count and preview (covers no control), the one-line point and the names: `p1767-uat2.test.tsx` and `e2e/p1767-listening-polish.spec.ts`. Item 7's `Add a point or story` replaces "filled blue" above. Known limits: at 320x640 a round about a point needs a short scroll for `Submit` (Listener) and for the point; held sideways (844x390) the number needs a scroll, as before.
- [x] Third live test (item 8): `p1767-uat3.test.tsx`, and in `e2e/p1767-listening-polish.spec.ts` no scrollbar in a round about a long point at 1024x720, 1280x737, 1440x800, 1280x600 and 768x1024. At 320 wide and short the shared result stays first: one line fits there. Replaces item 7's and the phone journey's layout above. Not re-tested in a live call.
- [x] In a video call the Listener's card says `Explain what's missing.` and `Ask questions to test understanding.` (founder, 2026-12-04); the printed card and the game page keep the 0 to 10 question. `p1767-uat3.test.tsx`; fits at 320, 375, 768 and 1280 (screenshots).
- [x] At 768×1024 with the drawer open both pair tiles are visible with no stage scroll and no clipped card text (measured).
- [x] With 90 people the same two pair tiles stay visible on the first, a middle and the last page while the other tiles change.

## Done-When

- [x] Founder answers item 3. *Hide, 2026-12-03.*

Moved out, not checked here: the live round between Android Chrome and a desktop on another network (request, accept by strap, both numbers revealed, a slider move seen on the other device, end, and both back where they were) is now P1750's. *Founder, 2026-12-03: "after 1750 I'm supposed to check it anyway".*

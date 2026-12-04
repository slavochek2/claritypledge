---
status: week
type: story
rank: 382
workstream: events
created_date: '2026-12-04'
tags: [calls, listening-game, badges, session-history]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1725
  - p1776
  - p685
spec_review_hash: 5b1ea5e057b917d5e4a49a58b44f9e5d0201b75ea774157edd6628063e4349f2
spec_review_vendors: [gemini]
---

# P1778: Listening rounds earn badge points and appear in Session History

## Problem

**Situation:** In `/live`, when a badge giver is the Speaker and both people reach 10/10, the Listener can earn a badge point. `/live` sessions appear in Session History. Listening rounds in calls do neither.

**Complication:** The same practice, in a call, leaves no badge and no history entry.

> "will badging work in the same way it works in Slash Live? … if I select one of our system stories that are giving badges and I am verified badger giver … can we apply the same logic as in slash life And badge people first and second."

> "does it go in session history? … we can save them in session history to see, right?"

**Question:** How do rounds give the same badge, under the same rules, and show up in the same history?

## Appetite

Blast radius: medium (badges are public and lasting). Reversibility: low for awarded badges, high for the history. Decision density: low; the rules are `/live`'s.

## Decisions

- **D1 (founder, 2026-12-04):** same badge rules as `/live`, and rounds in Session History.
- **D2 (decision log, 2026-04-12, P686):** awards made by the browser were accepted for one badge giver only. This spec does not add a second path like that: **the server awards.**

## Who earns, and for what (as `/live` does today)

All of these must hold when both sides are at 10:

| Condition | `/live` today | In a round |
|---|---|---|
| Speaker is a badge giver (`profiles.is_certifier`) | yes | same |
| A **story** was chosen | the story's latest point tagged `understanding` (highest `v` number) | same |
| A **point** was chosen | not offered as such | the point itself, only if tagged `understanding` and still the current version |
| Listener's position on that point | `agree` or `strongly_agree` | same, read from saved positions |
| Already earned | nothing happens | same |

No topic, or a story or point with no `understanding` point: no badge, no message. The Speaker earns nothing for that round. After roles are swapped, a new round is judged by its own Speaker. A badge stays with the point version it was earned on.

## Invariants

- The award is decided and written on the server, in the same step that records 10/10. The browser never says who earned what.
- One badge per person and point (`UNIQUE(user_id, point_id)`), whichever way it was earned.
- A round's badge needs no `/live` session, and no fake session is created. Exactly one source is recorded when it is earned: a session or a round.
- A round's badge outlives the call and the chat. Deleting either must not take it away.
- A failed award never blocks or undoes a 10/10.
- Sealed numbers stay sealed (P1725, 2026-12-02). The check runs only after both are in.
- `/live` badges and their counts do not change.

## Solution

1. **Award.** One server step runs wherever a round reaches 10/10. Today that is two functions: submitting a number (`lg_submit_rating`) and moving the slider afterwards (`lg_update_slider`). It reads Speaker, Listener, topic, positions and badge-giver flag from the database. It runs each time both reach 10, so a pair that comes back to 10 after the Listener agreed can earn it then; a point already earned does nothing. Moving the slider away later does not take a badge back.
   - A position saved after 10/10 earns nothing by itself. The pair would have to reach 10/10 again.
2. **Storage.** `badge_points.session_id` becomes optional and a `round_id` is added. Never both at once (a check); exactly one when the row is written (a check on insert, since a table check cannot tell a deleted source from a missing one). Deleting a round or its chat empties `round_id` and keeps the badge. Deleting a `/live` session deletes its badge, as today. Every reader of `session_id` is listed and handled, and so is every reader that expects a `story_id`, which a point round does not have.
   The browser's own insert path stays for `/live`; its policy must require a session and no round, because an optional column would otherwise let a badge giver write a badge with no source.
3. **Shown.** On the 10/10 view of the two players, the message `/live` already shows ("Badge point earned!", `free-mode-success.tsx`), with the same count, capped at 9. Only one of the two makes the call that reaches 10, so both screens read it from the server, for this round, through a read open to the two players only. Watchers do not see the message (the badge itself is public, as every badge is). The badge page counts it like any other.
4. **Session History.** Rounds you played as Speaker or Listener, that were accepted and have ended, are listed with your `/live` sessions by date. A row shows the other person, the chat or event name, the topic (if you may still read it), the final number (the lower of the two at the end of the round, as the round's "Shared understanding" shows) and a link to the round in its chat.
   - Requested, declined or cancelled rounds are not listed. A round that ended without numbers is listed like an abandoned session is today, quieter (P813: a journal of what happened).
   - Read access is the round's own: only a person who can still read that chat sees it. If they cannot, the row is absent.
   - The 50 newest rounds load first, then 50 more at a time. The list of `/live` sessions loads as today.
- Failed reading shows the page's existing error, never "no sessions".
5. **All kinds of calls.** Events now. When P1776 lands, rounds in one-on-one and group calls count in the same way with no further work; nothing here may test for an event.

## Rollback Strategy

Drop the award step; rounds work as today. Badges already given stay. Making `session_id` required again is not safe once a round badge exists, so it stays optional.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | History: 1 extra read per page opening. Award: 0 extra calls, it runs inside an existing one | `history openings / 730 per month` | 5 |
| Egress | 0.5 KB x rounds in the list, at most 50 per page = 25 KB | `openings x 25 KB` | 5 x 25 = 125 KB |
| Log lines | 1 per failed award | failures x 1 | 1 (the forced failure) |
| Database work | Per 10/10: 5 indexed reads, 1 insert | `rounds at 10/10 x 6` | 10 x 6 = 60 |

1. **Fits the plan limit today?** `openings x 25 KB` a month against 5 GB. The builder records "fits" or "does not fit".
2. **Fits at 10x?** Same, openings times 10.
3. **If not:** Supabase Pro, from $25 a month.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A caller fakes a 10/10 for themselves | MITIGATE | Both numbers must come from two different people in the same call; the check reads the database only |
| Award error breaks 10/10 | MITIGATE | Caught and logged; tested by forcing one |
| Two 10/10 events at once | MITIGATE | The unique rule; conflict is "already earned" |
| A story's points change mid-round | ACCEPT | Judged at 10/10, as in `/live` |

**Non-Goals**
- Do NOT move `/live`'s award to the server here.
- Do NOT change the badge rules, the 9 stations, or who is a badge giver.
- Do NOT award rounds played before this ships.
- Do NOT add a page, menu item or badge colour.

## Acceptance Criteria

- [ ] A badge giver speaks on a story with an `understanding` point, the listener holds "agree", both reach 10: the listener has exactly one new badge, the message shows to both players only, and the badge page counts it.
- [ ] The same with the point itself chosen. A point without the tag, or an older version, gives none.
- [ ] No badge for each of: Speaker is not a badge giver; listener's position is neutral, disagree or missing; no topic; 9/10; already earned; asked through a direct server call by the listener, a watcher or a stranger.
- [ ] Reaching 10/10 through the slider awards once, and moving away and back awards nothing more. If the Listener agrees only after the first 10/10, coming back to 10/10 earns it.
- [ ] A badge giver's direct insert without a session, or with a round, is refused.
- [ ] With the award made to fail, 10/10 still shows, and one line is logged.
- [ ] Deleting the call record leaves the badge. Deleting the chat leaves the badge.
- [ ] `/live`'s badge tests pass unchanged, and a `/live` badge still needs a session.
- [ ] Session History lists a finished round for both players, by date, with name, topic and number, and opens the round. A watcher, and a player who left the chat, do not see it. Declined and cancelled rounds are absent.
- [ ] Fits at 375, 320 and 1280.

## Done-When

- [ ] Cost Budget verdicts filled in.
- [ ] Every reader of `badge_points.session_id` is listed in the spec with what was done.

## Related

P685 (why badges) · P686, P804, P806 (how `/live` awards) · P1725 (rounds) · P1776 (one-on-one and group rounds; either order works) · P1767 (10/10 view; build after it is on main).

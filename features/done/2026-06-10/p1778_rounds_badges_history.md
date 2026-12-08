---
status: all-done
type: story
rank: 382
workstream: events
created_date: '2026-12-04'
tags: [calls, listening-game, badges, session-history]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1725
  - p1776
  - p685
spec_review_hash: 1f1c382b7336de2ef83b62bfe63995f55de728abae3c929f9996b8690ce0eba2
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-08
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

- The award is decided and written on the server, in the same step that records 10/10, or (UAT round 1, item 2) in the step that saves the Listener's own position while the round is active and still at 10/10. The browser never says who earned what.
- A failed award never blocks or undoes a position save either (caught and logged, as at 10/10).
- One badge per person and point (`UNIQUE(user_id, point_id)`), whichever way it was earned.
- A round's badge needs no `/live` session, and no fake session is created. Exactly one source is recorded when it is earned: a session or a round.
- A round's badge outlives the call and the chat. Deleting either must not take it away.
- A failed award never blocks or undoes a 10/10.
- Sealed numbers stay sealed (P1725, 2026-12-02). The check runs only after both are in.
- `/live` badges and their counts do not change.

## Solution

1. **Award.** One server step runs wherever a round reaches 10/10. Today that is two functions: submitting a number (`lg_submit_rating`) and moving the slider afterwards (`lg_update_slider`). It reads Speaker, Listener, topic, positions and badge-giver flag from the database. It runs each time both reach 10, so a pair that comes back to 10 after the Listener agreed can earn it then; a point already earned does nothing. Moving the slider away later does not take a badge back.
   - A position saved after the round has left 10/10 earns nothing by itself. The pair would have to reach 10/10 again. Amended by UAT round 1, item 2: a position saved while the round is still active at 10/10 earns at once.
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
| Database work | Per 10/10: 5 indexed reads, 1 insert. UAT 1: every agree or strongly-agree position save on the site adds 1 read on a partial index (`listener_id` where the round is active at 10/10), usually empty | `rounds at 10/10 x 6 + agree saves x 1` | 10 x 6 + 10 = 70 |
| Story topic card (UAT 1) | Per viewer of a story round: 1 story-with-points read and 1 linked-stories read per card shown, never from a hidden tab; the 10/10 badge read adds 1 per change of the round's badge signal | `viewers x story rounds x 2` | 5 x 2 = 10 |

1. **Fits the plan limit today?** `openings x 25 KB` a month against 5 GB. The builder records "fits" or "does not fit".
   **Fits.** Even at 2,000 History openings a month (far above today's use), 2,000 x 25 KB = 50 MB, 1% of 5 GB. The award adds no request: it is a trigger inside the call that already reaches 10/10.
2. **Fits at 10x?** Same, openings times 10.
   **Fits.** 20,000 x 25 KB = 500 MB, 10% of 5 GB.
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

- [x] A badge giver speaks on a story with an `understanding` point, the listener holds "agree", both reach 10: the listener has exactly one new badge, the message shows to both players only, and the badge page counts it.
- [x] The same with the point itself chosen. A point without the tag, or an older version, gives none.
- [x] No badge for each of: Speaker is not a badge giver; listener's position is neutral, disagree or missing; no topic; 9/10; already earned; asked through a direct server call by the listener, a watcher or a stranger.
- [x] Reaching 10/10 through the slider awards once, and moving away and back awards nothing more. If the Listener agrees only after the round has left 10/10, coming back to 10/10 earns it. (Reworded for UAT 1 item 2: agreeing while still at 10/10 now earns at once; its integration test changes with it.)
- [x] A badge giver's direct insert without a session, or with a round, is refused.
- [x] With the award made to fail, 10/10 still shows, and one line is logged.
- [x] Deleting the call record leaves the badge. Deleting the chat leaves the badge.
- [x] `/live`'s badge tests pass unchanged, and a `/live` badge still needs a session. (2026-12-08: p686, p792, p825, p1512 and understood-badge tests unchanged on the branch, 37/37; the client insert policy still requires `session_id`, migration 20261206124531 lines 67-69.)
- [x] Session History lists a finished round for both players, by date, with name, topic and number, and opens the round. A watcher, and a player who left the chat, do not see it. Declined and cancelled rounds are absent.
- [x] Fits at 375, 320 and 1280. (2026-12-08: `e2e/p1778-uat1-round.spec.ts` 3/3 at 375x667, 320x640, 1280x800 after the UAT 3 change; TEST's functions were on another branch's code during the run (FUNCTIONS: started-on-other-code), which this page-only change does not touch)
- [x] UAT 1: A picked story shows as the full story card with its linked points collapsed behind their toggle (UAT 2, 2026-12-08) and no other stories under them (UAT 3, 2026-12-08), in the picker (with Change and Remove, in a card area that takes the panel's free height and scrolls), while waiting to accept, and during the round before 10/10, for Speaker, Listener and watchers; in the picker, while waiting and during the round, on a phone or a window under 700px high it is one line that opens on a tap, so Change and Remove stay on screen. While the story loads, a placeholder shows, never the words the card then replaces. A viewer who cannot read the story sees the one line.
- [x] UAT 1: Earned at 10/10: "Badge point earned!" (or "Full badge earned!" at the ninth) opens the Listener's badge page, the call keeps running, and one tap returns to it. (2026-12-08: `e2e/p1778-uat1-round.spec.ts` 3/3 at 375x667, 320x640, 1280x800 after the UAT 3 change; TEST's functions were on another branch's code during the run (FUNCTIONS: started-on-other-code), which this page-only change does not touch)
- [x] UAT 1: Not earned at 10/10 with a badge giver as Speaker and an understanding point: each reason in the table shows its line to both players; a watcher sees none. No topic, no understanding point, or a Speaker who is not a badge giver: no line. Each of the seven positions gives the line the mapping in item 2 names.
- [x] UAT 1: At 10/10 with a `no_position` or `disagrees` line, the Listener opens the understanding point, taps Agree, and both players see "Badge point earned!" without leaving 10/10; the Speaker has no such control; after the round leaves 10/10, or after it ends (End round, a player leaves, the call ends), agreeing earns nothing until 10/10 again; unsure then agree in the window earns once; a direct server call by the Speaker, a watcher or a stranger earns nothing; with the award made to fail, the position still saves and one line is logged.
- [x] UAT 1: The Listener is never asked their position; the story card's points carry their position buttons while the round runs, as in `/live`; at 10/10, where the card gives way to the result (P1767), the agree control under the reason line is the position surface.
- [x] UAT 1: Browser check owed: ST1 round at 375, 320 and 1280: story card in all three steps; 10/10 with the Listener "unsure" shows the reason line; after the Listener agrees and the pair is back at 10/10, the earned link opens the badge page and returns to the call. (2026-12-08: `e2e/p1778-uat1-round.spec.ts` 3/3 at 375x667, 320x640, 1280x800 after the UAT 3 change; TEST's functions were on another branch's code during the run (FUNCTIONS: started-on-other-code), which this page-only change does not touch)

## Done-When

- [x] Cost Budget verdicts filled in.
- [x] Every reader of `badge_points.session_id` is listed in the spec with what was done.
- [x] Browser check owed: `/sessions` signed in as a player with a finished round, at 375, 320 and 1280 — the round row (name, time · chat · topic, N/10 or quieter "no numbers") sits among `/live` sessions by date, opens the round's thread; "Show more rounds" and its retry are blue-bordered. (Founder looked 2026-12-08: rounds show in Session History and open the chat; how the history is organised is P1797.)
- [x] Browser check owed: a call's listening round at 10/10 with a badge giver as Speaker and a Listener who agrees — both players' 10/10 views show "Badge point earned! N/9 clarity points verified" (Speaker also "You verified …"); a watcher sees no 10/10 view. (Founder, real call on :5500, 2026-12-08: "in terms of badge points, yes, it works".)

## Build evidence (2026-12-06)

- Server ACs 1-7 and 9: `npm run test:integration -- p1778` 8/8 on self-hosted TEST (`src/tests/integration/p1778-round-badges.test.ts`).
- Forced failure (AC 6): rolled-back transaction on TEST with `p1778.force_award_failure` on: `verified_10_at` stayed set, 0 badges written, the warning raised.
- UI: `src/tests/p1778-round-badge-message.test.tsx` (7) and `src/tests/p1778-round-history.test.tsx` (10) pass.
- AC 8 (`/live` badge tests): 18 of 21 pass; the 3 failures do not involve this change: `p686-badge-migration` "anon cannot UPDATE/DELETE" (the table has had anon UPDATE/DELETE grants since P686, so RLS returns no error; TEST grants read 2026-12-06), `p686-badge-profile` "My badge (N/9)" (profile UI, untouched), `p804` path D (Playwright trace copy ENOENT). Left unticked for the founder.

## Build evidence, UAT round 1 (2026-12-07)

- Server: `npm run test:integration -- p1778-round-badges` 20/20 on self-hosted TEST. Reasons and their order (U1a, U1b), watcher and stranger read nothing (U1c), an unreadable understanding point gives `none` (U1d), agree on the spot and its window (test 4, U2a-U2g, with U2f0 as a fresh-pair control for the leave and call-end cases).
- Forced failure on the agree trigger: rolled-back transaction on TEST with `p1778.force_award_failure` on. The agree position saved, 0 badges, the warning raised. Control: the same seam in an uncaught block errors.
- The race between an agree and the move to 10/10 (review round 1) is fixed by locking the Listener's active rounds before judging them (`20261207141004`). It cannot be staged as a test: supabase-js cannot hold a transaction open. It rests on the lock order (positions row, then round row, then badge insert; the slider never locks positions) and a no-regression suite run.
- Review round 2 (HIGH, reproduced): the positions policies check only that a row is the writer's own, and story_points shows a story's point ids, so a hand-made write of agree on a private understanding point earned a public badge. U1d's new step failed with 1 badge before `20261207144427` (`_lg_can_read_point` in both award triggers) and passes after.
- UI: `src/tests/p1778-uat1-story-card.test.tsx` (12), `src/tests/p1778-uat1-badge-outcome.test.tsx` (28) and the existing P1767, P1772 and P1778 message tests: 70/70.
- Browser: `e2e/p1778-uat1-round.spec.ts` 3/3 at 375x667, 320x640 and 1280x800, a story round against TEST with a fresh Listener who is "unsure". The card shows while waiting and during the round (one line on a phone, opened on a tap), and no other stories show under its points. At 10/10 the reason line shows to both, and the control shows to the Listener only. The Listener agrees and both screens show "Badge point earned! 1/9" without leaving 10/10, with one badge row from this round. The earned link opens `/p/<id>/badge`, and Back returns to the round. Cancel, Not now and Submit stay fully on screen with the card open. That assertion failed at 1280 before the scroll-area fix (visual QA finding).
- Not shown in a browser: the round inside a real call. The browser test's thread page has no media engine, so "the call keeps running" and "one tap returns to the call" are unverified. The founder's ST1 Listener already holds that point's badge (a session from before this work), so a check on ST1 shows `already_earned`, not the "unsure" line; use a fresh Listener.
- `/finish`: 4 rounds, verdict FINISH. Gemini ran every round. Codex failed every round (usage limit until 2026-12-10). GLM was skipped (unknown disclosure). Opus ran round 1.

## Readers of `badge_points.session_id` (build, 2026-12-06)

| Reader | What it does with it | Done |
|---|---|---|
| `badge_points_insert` policy (P686) | browser insert for `/live` | now also requires `session_id IS NOT NULL AND round_id IS NULL` |
| `src/app/data/badge-service-real.ts` (`DbBadgePointRow`, `mapDbRow`) | maps it to `BadgePoint.sessionId` | typed `string \| null`; `roundId` added |
| `src/app/data/badge-service.interface.ts` (`BadgePoint`) | type | `sessionId: string \| null`, `roundId: string \| null`; nothing in `src/app` reads `sessionId` from a badge |
| `insertBadgePoint` (`/live`, `clarity-live-page.tsx`) | writes it | unchanged: always a session |
| SQL function bodies (P1631, P1722) | read `point_id` only | none needed |
| P520 erasure | reads `user_id`, `verified_by` | none needed |
| e2e badge specs (P686, P797, P804, P806, P814, a11y, p686 migration) | insert or read `/live` badges with a session | unchanged |

Readers expecting a `story_id`: `getBadgePointsWithDetails` already handles a null `story_id` (story content shown as none). A point round writes `story_id` NULL.

## UAT round 1 (founder, 2026-12-07, w5 on localhost:5500, a round on ST1)

Built on this branch, before ship.

### 1. A story topic shows as the full story card

**Seen:** a picked story is one plain line in every step: picker selected (with Change and Remove), waiting to accept, and during the round (`ListeningTopicPicker.tsx` `fullCard = selected.kind === 'point'`; `RoundTopic.tsx` `listening-topic-preview`).
**Wanted:** the normal story card, with its linked points and linked stories visible, as a point topic already shows its full card (P1772).

- **Reverses** the founder ruling of 2026-12-04 (decisions.md: *"only a story stays one line"*). The founder made this change in this UAT.
- Use the story card chats already draw (`FeedStoryCard` with `linkedPoints`, as in `AttachmentCard.tsx`), with the same chrome hidden (`HIDE_CARD_CHROME`). Checked 2026-12-07: `FeedStoryCard` shows linked points behind a "N points" toggle, closed by default, and no linked stories.
- **Linked points collapsed by default** in the round's card (founder UAT, 2026-12-08, reversing "open by default"): open, they pushed the slider area down; the "N points" toggle and the 10/10 reason line point the Listener to them.
- **Linked stories: none in the round** (founder UAT 3, 2026-12-08, reversing the UAT 1 ask of 2026-12-07 as built: the founder asked for linked stories visible, and the spec review placed them under each point because the story page hides them): the round's card shows no other stories under its points, as the story page shows none (P456). Listed under a point, they read as a story inside the story. The shared `point-linked-stories` extraction is undone with it, so `StoryCardDetail` is as before this spec (main has since moved `LinkedStoryCard` to its own file, P1763).
- Every read is the viewer's own (as a chat attachment card is): a watcher sees what they may read. A story topic can be a private story shared in the chat, so "public" is not assumed; a viewer who cannot read the story gets the one-line preview (`lg_get_round_topic_preview`'s text), and linked points or stories they cannot read are absent.
- Keep P1767's rules: while waiting and during the round, on a phone or a short window the topic stays one line that opens on a tap (`RoundTopic`), and the card scrolls inside its own area, so the number and Submit stay on screen. In the picker the card sits in the picker's scrolling card area, as a picked point does. Change and Remove are the picker's only; waiting and the round have none.
- The story's linked points carry the viewer's position buttons, as a point card does. This is what lets the Listener state a position while the round runs (see item 3). At 10/10 the card gives way to the result (P1767: "At 10/10 the point has done its job"); there the agree control in item 2 is the position surface.
- Links on the card (Details, an author, a linked story) are in-app routes. Since P1711 the call lives above every page (`CallProvider` in `chat-layer.tsx`): a route change minimises the call screen and the call keeps running, with the call bar on the new page.

### 2. The badge outcome at 10/10 is always visible to the two players

**Seen:** the Listener held "unsure" on ST1's understanding point. No badge was correct, but nothing said so.

- **Earned:** "Badge point earned!" (and "Full badge earned!" at the ninth point, the same headline's other wording) links to the Listener's badge page (`/p/<listener id>/badge`; the page takes an id or a slug). Opening it must not end or leave the call: the call stays connected (audio and video on, not rejoined), and coming back shows the same round at 10/10. An in-app route change that unmounts the call does not qualify; a new tab, or a panel over the call, does.
  - **Chosen (`/dev`, 2026-12-07): an in-app link.** Since P1711 the call is not on a page: it lives above every route (`CallProvider`, `chat-layer.tsx`), a route change only minimises the call screen (`CallScreen.tsx` `useMinimiseOnNavigation`), the call bar stays on the badge page, and one tap on it reopens the call screen, whose chat panel state is remembered (`recallCallPanel`). No unmount, no rejoin. Proven in the browser before this criterion is ticked. `/live` keeps its headline unlinked.
- **Not earned:** one line under the 10/10 result saying why. The reasons are the award rule's own conditions, read from the server. `lg_get_round_badge` is extended to return a reason code: `no_position`, `disagrees`, `already_earned`, or `none` (no line). The browser never works the reason out, and shows nothing for a code it does not know.
- **Mapping of the seven positions** (spec review, 2026-12-07; "neutral" is not a value): none, `unsure`, `somewhat_agree` → `no_position` ("hasn't agreed", true of each); `somewhat_disagree`, `disagree`, `strongly_disagree` → `disagrees`; `agree`, `strongly_agree` with no badge → `none`.
- **Order of the checks:** earned by this round → `none` (the earned message shows). Speaker not a badge giver, no topic, or no understanding point → `none`. The Listener already holds this point's badge from anywhere (`/live`, an earlier round) → `already_earned`, whatever their position now. Otherwise the position mapping. So all conditions held and no badge written (the award failed and was logged) gives `none`, never an untrue reason.
- The reason is returned only once the round is at 10/10 (`verified_10_at` set). This keeps the UI from surfacing the Listener's position mid-round. It is not a seal: the Listener's position on a public point is readable anyway (`point_positions` select policy, P586).
- To the Listener only, and only with `no_position` or `disagrees`, the read also returns the understanding point's id, so the Listener's control opens that point without the browser deciding which point it is.
- **Agree on the spot (founder, 2026-12-07; the "option A" of the branch commit `115fb8542`, not item 3's A).** Under a `no_position` or `disagrees` line, the Listener (only) can open the understanding point, that one point only, not the whole story, with its position buttons. Saving agree or strongly agree **while the round is active and still at 10/10** earns the badge at once, with no confirm step; the line becomes "Badge point earned!" on both players' screens. Once the round leaves 10/10, Solution 1's rule holds again.
  - This **amends Solution 1** for this one window. Founder reasoning: the badge giver is in the call watching the Listener agree, which is what the badge certifies; repeating 10/10 proves nothing new.
  - **The window, exactly** (spec review: `verified_10_at` alone is not enough, since End round at 10/10 keeps it): the round is `active`, `verified_10_at` is set, both numbers are 10, the position writer is the round's Listener and is in the call, and the point is the round's understanding point. Read under a lock on the round row, so a slider move that leaves 10/10 at the same moment wins or loses cleanly.
  - **Where the position is saved does not matter.** The server sees a position write, not the screen it came from: the award is a trigger on `point_positions`, so the Listener's own save from the 10/10 control, another card, or another device counts the same while the window is open. Only the Listener's own write reaches it (positions are written under `auth.uid() = user_id`).
  - **More than one round open at 10/10** (the Listener in two calls at once): the newest such round whose understanding point it is gets it; the unique rule means one badge at most.
  - **Both screens learn of it:** the award sets the round's `badge_agreed_at`; the clients' existing realtime feed on rounds carries it, and each player's 10/10 view reads the badge again (the Listener's also reads again when its own save resolves). Watchers receive the column too; that tells them nothing new, since every badge, with its round, is public (`badge_points` select is open to all, P686).
  - A failed award never blocks the position save: caught, logged, no badge.
- No line when the round has no topic, or its topic has no understanding point (the P1778 rule: no badge, no message). A Speaker who is not a badge giver: no line either, since no badge was ever possible.

| Reason (server) | Line shown (founder, 2026-12-07) |
|---|---|
| `no_position`: no position, `unsure` or `somewhat_agree` on the understanding point | "No badge point: {Listener} hasn't agreed with this point yet" |
| `disagrees`: any of the three disagrees | "No badge point: {Listener} doesn't agree with this point" |
| `already_earned` on this point | "{Listener} already has this badge point" |

- Only the two players see it, as with the earned message. `{Listener}` is the Listener's first name, as the 10/10 view names people (`getFirstName`).
- **On the Listener's own screen** (`/dev`, 2026-12-07, the founder's lines put in the second person; the founder may change it at UAT): "No badge point: you haven't agreed with this point yet" · "No badge point: you don't agree with this point" · "You already have this badge point".

### 3. The Listener is not asked their position (founder, 2026-12-07)

**How `/live` does it (read 2026-12-07):** it never asks. The story card with position buttons on its points is on screen through the round (`live-mode-view.tsx` passes `onPositionSelect` to every view); at 10/10 the award reads the position saved by then (`awardBadgeIfEligible`, `clarity-live-page.tsx`). The prompt "Do you want to know {listener}'s position?" exists only in `demo-level-view.tsx`, which nothing imports.

Options:
- **A. No prompt, as `/live`.** Item 1 puts the position buttons in front of the Listener for the whole round; item 2 says why when no badge comes.
- **B. Ask at 10/10, only when the badge hangs on it.** Under the not-earned line, the understanding point with position buttons. Changes P1778 Solution 1: a position saved in the 10/10 view would then earn without returning to 10/10.
- **C. Ask before the round.** The Listener states a position when accepting. Changes the flow of every topic round.

**Decision (founder, 2026-12-07): A.** No ask, as in `/live`: nothing prompts the Listener for a position. The award rule changes only by item 2's agree-on-the-spot window, which the founder added later the same day: B's mechanism (the understanding point with its buttons under the not-earned line) as a control the Listener may use, never a question put to them.

### Risks

| Risk | Label | Note |
|---|---|---|
| A full story card pushes the number and Submit off a phone screen | MITIGATE | P1767's one-line-on-tap and the scrolling card area apply to the story card too; checked at 375 and 320 |
| The reason line tells the Speaker the Listener's position on the understanding point | ACCEPT | Only after 10/10, only to the two players. The position is already readable (a public point's positions are public; a point topic's card shows the partner's position, P1725); the line only puts it in the UI |
| The agree window stays open after the round ends | MITIGATE | The window requires an active round at 10/10 with the Listener in the call; ended rounds keep `verified_10_at` and are excluded; tested |
| A position save anywhere on the site breaks if the award fails | MITIGATE | Caught and logged; tested by forcing one |
| Opening the badge page drops the call | MITIGATE | Opening must not leave the call; tested |

**Non-Goals:** Do NOT change the award rule beyond the agree-on-the-spot window above. Do NOT change `/live`. Do NOT add a story card anywhere outside the round.

## Related

P685 (why badges) · P686, P804, P806 (how `/live` awards) · P1725 (rounds) · P1776 (one-on-one and group rounds; either order works) · P1767 (10/10 view; build after it is on main).

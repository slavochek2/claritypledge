---
status: all-done
type: story
rank: 392
workstream: live
created_date: '2026-12-08'
tags: [calibration, listening-round, profile, calls]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1778
  - p1797
  - p967
  - p1278
  - p539
  - p1725
  - p1776
  - p581
  - p1150
spec_review_hash: 6b56aca380780227d97f101281765941ae4345d02c88e7768e6c6fc8aaa91d0b
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-08
---

# P1798: Listening calibration counts rounds from calls and meeting rooms, the same for every visitor

## Problem

**Situation:** A person's listening calibration is read in three places, and all three read only `/live` records (`story_verifications`):

1. **The profile summary** (`InlineCalibration` on `/p/:slug`, from `calibrationService.getCalibration`, `src/app/data/calibration-service-real.ts:118-206`). It averages the two numbers of each record where the person was the Listener, and separately where they were the Speaker. Only the Listener row is shown; the Speaker card (`CalibrationDisplay`) is used in no page.
2. **The 5-session counter** ("Complete 5 sessions in a listener role to unlock your calibration score", `calibration-display.tsx:165`). Its count is the same Listener record count.
3. **The breakdown** (`/me/calibration`, `calibration-breakdown-page.tsx`), one row per record, from `get_my_listener_calibration_diffs()` (latest body: `supabase/migrations/20260911173000_p1278_d_a_guest_round_is_recorded.sql`). Only its owner can open it.

Listening rounds in calls and meeting rooms (P1725, P1776, P1778) give the same kind of numbers, and none of the three readers looks at them.

**Complication:** The same practice in a call leaves the person's calibration untouched. P1778 just gave rounds badges and a place in Session History; calibration is the one `/live` reward rounds still lack.

> Founder framing, verbatim: *"Listening rounds in calls and meeting rooms (P1725, P1776, P1778) store the same speaker_rating and listener_rating, 0 to 10, set at reveal, so they should count too."*
>
> *"The numbers others see on a profile change, so add tests that pin the exact averages and counts with /live only, rounds only, and both mixed."*

**Question:** How do all three readers count rounds as they count `/live` records, and show one score to everyone?

### Found while reading (spec review, 2026-12-08), each checked against the code

1. **Other people do not see the owner's score today.** The profile computes calibration in the viewer's browser, under the viewer's own read rights (`.from('story_verifications')`). The one read policy on that table ("Verifications visible when story visible", last altered in `20260911173000`) shows a stranger only the owner's records about public stories (and letters to their two participants only). So the owner may see "calibrated, based on 12 sessions" while a visitor sees "Complete 5 sessions". Rounds are readable only by members of their chat (`call_listening_rounds_select`, `20261201194028`). Settled by D3.
2. **Letters count as a partner rating of 0.** When a person rates their understanding of a letter, the sender's side is stored as `speaker_rating = 0`, a placeholder (`letters-service.ts:319` and `:1064`, "Placeholder — sender predicts separately"; `supabase/functions/confirm-letter-response/index.ts:233`), and the letter insert policy requires it (`20260910130000`: `speaker_rating = 0`). Both ratings are non-null, so each rated letter sits in the reader's Listener average and breakdown as "they believe you understood them: 0", pushing them towards "overconfident". Settled by D6.
3. **A round's first hidden pair comes before any explain-back.** The Speaker gives their hidden number when starting the round (`lg_start_round`, `p_speaker_rating`), the Listener on accepting; after the reveal both drag live sliders while the Listener explains back (P1725 redesign, 2026-12-02). The Speaker's sealed number is therefore a guess before hearing anything back, unlike `/live`'s partner rating, which the breakdown labels "after you explained back" (`calibration-breakdown-page.tsx:80`). Settled by D7.

## Decisions

- **D1 (founder, 2026-12-08):** a round counts the same as a `/live` session, both for the 5-session threshold and in the averages.
- **D2 (founder, 2026-12-08):** rounds already played count from day one, not only new ones. No backfill: the readers compute on read.
- **D3 (founder, 2026-12-08): the same score for every visitor.** The server computes the owner's score over all their counted records and returns counts and averages only. Anyone who opens the profile, signed in or not, sees what the owner sees. Accepted costs are in the Risks table.
- **D3 amended (founder, 2026-12-08, after the round 1 review): the Speaker numbers go to the owner only.** The review showed that one round moves the Listener's listener numbers and the Speaker's speaker numbers at the same moment, so a visitor polling two profiles could pair the two people and time the round, not only recover its numbers, which the first Risks row had said was impossible. No screen shows Speaker numbers. The founder: *"the speakers numbers is kind of like an appendix… nothing changes for the user. If that is so, then sure, why not?"* Visitors get the Listener side only; the screen is unchanged for everyone.
- **D6 (founder, 2026-12-08): a letter's missing sender rating is stored as "not rated" (NULL), and old letters are fixed.** The founder's words: *"wouldn't it be better to record as it is instead of saying zero if that's the case than saying undefined? And then it would not be counting, but it would be more accurate."* Letter ratings then drop out of calibration by the existing rule (both ratings non-null). No flow lets a sender rate a letter today; if one is ever built, its rows would count without a change here.
- **D7 (founder, 2026-12-08): no extra step in the round; the Speaker's slider is the after-explain-back number.** The founder rejected a confirmation tap as friction: *"is it not fair to assume that if the slider moved, that the explain back happened? Or why would it have moved?"* and *"if I move it to 6 and then in one second I move it to 7, I guess the idea is that I wanted to move it to 7."* So for a round:
  - **Listener's number:** their first hidden number (check 1's `listener_rating`): their own confidence before any feedback, as the breakdown's column 1 says ("Your own rating, before feedback").
  - **Speaker's number:** where the Speaker's slider rested when the round ended (`call_listening_rounds.speaker_slider`), not any position passed on the way. The reveal sets it to the Speaker's hidden number, only moves change it, nothing clears it, and the slider is refused once the round is no longer active (`lg_update_slider`, `20261204060808`: "round is not active"), so its value at the end is frozen.
  - **The round counts only if the Speaker's slider moved after the reveal:** `speaker_slider IS NOT NULL AND speaker_slider <> call_listening_checks.speaker_rating` (check 1), never `IS DISTINCT FROM`, which would admit a NULL slider. The sealed table is emptied at reveal, so check 1's `speaker_rating` is the only copy of the Speaker's hidden number. Moved means the explain-back happened; unmoved means it cannot be told, and a guess made before hearing anything back stays out of a public score. (Agent default, from the founder's rule; one condition to change if the founder wants unmoved rounds counted with the hidden number.)
  - The breakdown's wording then holds for round rows too: no copy change.
  - Later, a transcript of the call could confirm the explain-back (founder); out of scope.
- **D4 (agent, from D1, D2, D7, P967 and P1725):** which rounds count, and when.
  - A round counts once it has **ended** (`status = 'ended'`, whatever its `end_reason`), was **accepted**, its check 1 was **revealed**, and the Speaker's slider moved (D7). Pending, declined and cancelled rounds never count; an active round counts from the moment it ends.
  - Roles are the round's `speaker_id` and `listener_id`; a round whose check 1 names other people is skipped, and so is one with no slider (both possible only before the P1725 redesign).
  - One round is one record (P967). Watchers are neither Speaker nor Listener, so they never count.
  - A round counts whether or not the person can still read its chat; only the breakdown row's topic and link depend on read access (D5).
  - A round record's date is `call_listening_rounds.ended_at` (never NULL once ended: a table CHECK), and its `id` in the breakdown is the round's id. Rows order by date, newest first, then by id.

## Appetite

- **Blast radius:** high. The score shown on every profile changes for everyone who played a round, rated a letter, or has storyless or private-story `/live` sessions; two server functions change or are added; letters change what they store.
- **Reversibility:** high for the score (computed on read); medium for letters (old rows rewritten 0 to NULL; reversible by the same rule); medium for trust.
- **Decision density:** settled (D1 to D7).

## Solution

1. **One rule for which records count, written once.** An internal `SECURITY DEFINER` SQL function (`SET search_path = ''`, no client grant: it must read rounds of chats the person has left, which their own read rights no longer reach) returns a person's counted records with role, the Listener's and Speaker's numbers and the date: their `/live` records with both ratings non-null, and their counted rounds (D4, D7). Both readers below use it, so the profile and the breakdown cannot drift apart (P1278 D fixed exactly such a drift).
2. **The profile score from the server (D3).** A `SECURITY DEFINER` function taking a profile id, with `SET search_path = ''`, `REVOKE ALL ... FROM PUBLIC`, `GRANT EXECUTE` to `anon` and `authenticated`, and an entry in `scripts/anon-execute-allowlist.txt` (read by the daily grant check). It always returns one row: the Listener and Speaker counts, and each role's two averages (the Speaker count and averages to the profile's owner only, NULL for everyone else: D3 amended, migration `20261208102147`) (`float8`) **only when that role's count is 5 or more**, otherwise NULL, so the 5-session gate holds on the server. Today only the Listener is gated, and Speaker averages are returned from one record; the Speaker gate is new, because under D3 a stranger would otherwise read the exact numbers of a person's first Speaker round. Nothing on screen shows Speaker numbers. `getCalibration` calls it in place of its two `story_verifications` reads, keeps its `profiles` read (for `earsCount`), its result shape, its gate on the Listener count and its error fallback to "insufficient". `profile-page-v2.tsx` and `calibration-display.tsx` do not change. Unit tests that mock the two table reads (`src/tests/calibration-service-real.test.ts`, `src/tests/p826-calibration-listener-threshold.test.ts`) move to the function call.
3. **The breakdown lists rounds.** `get_my_listener_calibration_diffs()` reads the same rule as Listener, `listener_id = auth.uid()`, `authenticated` only, newest first, ties by id. For a round row: `listener_rating` is the Listener's hidden number, `speaker_rating` the Speaker's resting slider; `story_id` and `story_title` are NULL (a deployed client then renders no `/story/` link); new columns carry `kind` (`live` or `round`), `round_id`, `conversation_id` and `thread_root_id` (both NULL unless the caller can read the chat now), and `topic_text` (D5). The return shape changes, so `DROP FUNCTION` and `CREATE` go in one migration, then the grants as today. `CalibrationDiffRow.story_id` becomes nullable. `e2e/integration/p967-listener-diffs-rpc.spec.ts:289` asserts `story_title` is a string while the function returns NULL: `/dev` runs it first, records whether it fails today, and rewrites it for the new shape (nullable `story_title`, the new columns).
   - **Do not copy `lg_get_my_round_history`'s row filter** (`access_since IS NOT NULL AND created_at >= access_since`): it would drop rounds from chats the person left and break faithfulness. Only the label follows read access.
4. **D5: a round's breakdown row.** The other person (linked to their profile, as today) and the date, as a `/live` row. Under them, the topic text, one line:
   - Text: the point's statement, or the story's text, cut on the server to 140 characters with line breaks removed. Shown only if the point or story is public, is the person's own, or was attached in that chat at a time they could read it (P1778's rule in `lg_get_my_round_history`).
   - Link: to the round (`roundHref` in `src/app/data/round-history.ts`: its thread, else the chat) only while the person can read the chat now; text without a link otherwise.
   - No topic, or text not readable: no label, as a storyless `/live` row today. The numbers always show.
5. **Letters store "not rated" (D6).** Every writer of a letter rating writes `speaker_rating` NULL: `letters-service.ts` (both places), `confirm-letter-response`, and `submit_rating_by_token` (latest SQL body). The letter insert policy accepts NULL. Already-deployed clients still send 0, so they keep working: a trigger before insert turns `speaker_rating = 0` into NULL **only** when `source = 'letter' AND verified = false` (every letter rating row today; a `/live` 0 is a real rating and is never touched), before the policy check (the builder confirms the order on TEST). The edge function and `submit_rating_by_token` write with rights that skip the policy, so the trigger is what covers them between the migration and their deploy. The trigger is transitional: removed by a later spec once no deployed client or function writes the 0. Existing letter rows (`source = 'letter' AND verified = false AND speaker_rating = 0`) are set to NULL in the same migration, counted before and after; no writer has ever stored a real sender rating on a letter, so no real 0 is lost. Every reader of a letter row's `speaker_rating` or `accuracy_achieved` (generated from `speaker_rating`, so it turns from false to NULL) is listed in this spec with what was done. Found so far: the position-movement reads (`20261117160000`, `20261117190000`, `20261117200000`, P1061) pass it through, and `src/app/data/movement-service.ts:33` already maps a non-boolean to null; the account-erasure functions (P520, latest in `20261030090000`) name the column; `calibration-service-real.ts` types it as `boolean`. Tests that write or expect the letter 0 change with it: `p1150-story-verification-counterparty`, `20260817120000_p1067_anon_rating_gates`, `p684-rpc-auth-guards`, `20260930120000_p1379_public_letters_no_author_prediction`, `20260630130000_p977_p979_restore_dropped_sd_guards`, `20261014071448_p1485_profile_counters_server_owned` (all `e2e/integration/`), `e2e/p1379-public-letter-no-prediction.spec.ts`, and `src/tests/p1278-live-calibration-write.test.ts`.
   - **Readers, as built (`/dev`, 2026-12-08):**
     - `get_point_movement_rows` / `get_story_movement_rows` (P1061) pass `accuracy_achieved` through; `movement-service.ts:33` maps a non-boolean to null and `position-movement.ts:212` treats anything but `true` as "tried", which is what a letter row always was. No change.
     - Erasure (P520) names the column only to delete rows. No change.
     - `calibration-service-real.ts` row interfaces and `StoryVerification` / `DbStoryVerification` in `src/app/types/index.ts`: `speaker_rating` / `speakerRating` and `accuracy_achieved` / `accuracyAchieved` typed nullable. The verification-history methods that map them are called by no page.
     - Calibration itself: the shared rule needs both ratings, so a letter row drops out.
   - **Tests, as built:** `p684-rpc-auth-guards`, `20260817120000_p1067_anon_rating_gates`, `20260930120000_p1379_public_letters_no_author_prediction`, `20260630130000_p977_p979_restore_dropped_sd_guards` and `20261014071448_p1485_profile_counters_server_owned` still insert a letter row with 0 and their letter tests pass unchanged on TEST: the trigger stores NULL, so they now double as deployed-client coverage. (`p684`'s `submit_point_response_by_token: authenticated caller succeeds` fails, unrelated: that function never touches `story_verifications`; its fixture predates P1631's sealed-point check. Filed to the task inbox.) `e2e/p1379-public-letter-no-prediction.spec.ts` (browser): 8 of 9 pass unchanged; `author overview of a public letter` fails, unrelated: it expects the text "Their rating", which P1545 (`e1b1ee085`) removed from the app. Filed to the task inbox. `src/tests/p1278-live-calibration-write.test.ts` reads the P1278 C migration file, which is unchanged, so it passes unchanged. `p1150-story-verification-counterparty`'s control asserted the stored 0; it now asserts NULL for the deployed-client shape (0) and gains a sibling control for the new shape (NULL), both through the signed-in policy path.
   - **Old rows on TEST (self-hosted):** after the migration, 0 letter rows hold the placeholder 0 (the migration raises if any remain). The before count is not recorded: `migrate.sh` does not print the migration's notices. For prod, read the before count with a read-only query just before `/push` applies the migration.
6. **The 5-session counter** reads the Listener count from step 2; the breakdown's own "N of 5" counts step 3's rows.

## Invariants

- **Faithfulness (P967, P1278 D):** for the owner, the breakdown's rows rebuild the profile's Listener average and count: same row set (one rule), same denominator, same sign. Tests compare averages within 1e-9 (the profile subtracts two averages, the footer averages differences; floating point makes these equal only to rounding).
- **Sealed numbers stay sealed (P1725, 2026-12-02):** only revealed checks and the round's own slider columns are read. Nothing reads `call_listening_sealed_ratings`.
- **Numbers only, gated on the server:** the profile function never returns a record, partner, topic or date, no average for a role below 5 records, and no Speaker number to anyone but the profile's owner. The breakdown function stays limited to the caller's own records, never `anon`.
- **Watchers never count**, and nobody counts in a role they did not hold in that round.
- **A deployed client can still rate a letter** after the migration, before it reloads.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Someone who reads a profile before and after a single round can work out both of its numbers from the averages and the count | ACCEPT (founder, D3) | The server gate stops it below 5 Listener records. As first filed this row said it never gave the partner; that was false while Speaker numbers were public (one round moved both people's numbers together). Visitors now get the Listener side only (D3 amended), so pairing needs both people to have been Listener in rounds close in time |
| The count of a person's Listener rounds and sessions is visible to anyone | ACCEPT (founder, D3) | A count, never which or with whom; the Speaker count goes to the owner only |
| The score becomes stronger public evidence, against the 2026-10-22 [product] ruling ("Use it in-team only, with no public score until it corroborates and survives a visibility (Goodhart) test") | ACCEPT (founder, D3) | Public on every profile since P539 (2026-03-19); this adds records and makes it one score; no new public score |
| The Speaker moved the slider after seeing the Listener's hidden number, and both aim for 10/10 (the badge), so round scores may lean towards "calibrated" | ACCEPT (founder, D7) | The founder chose no extra step; a transcript may confirm explain-back later |
| A slider moved and moved back to the same number reads as unmoved, and the round does not count | ACCEPT | Rare; the person's view did not change |
| Scores move for people who rated letters (usually towards "calibrated"); some drop below 5 sessions | ACCEPT (founder, D6) | The corrected score is the true one |
| Old clients write a letter rating with 0 after the policy changes and are refused | MITIGATE | The insert trigger turns the 0 into NULL; a test writes a letter row with 0 as an old client would |
| Speaker numbers shift for anyone who sent letters or has a record with a missing rating: today's browser code reads Speaker records with no null filter and adds a missing rating as 0 | ACCEPT | The shared rule needs both numbers for both roles, which removes that read. Nothing on screen shows Speaker numbers |
| New profile function not on prod when the new client loads | MITIGATE | Migration first (`/push` step 2.5); on error the client falls back to "insufficient", as today |
| A round's partner erased their account: rounds cascade on profile delete, and the round leaves both scores | ACCEPT | As the round's history row (P1778) |
| A restricted person (P1763) keeps their counted rounds | ACCEPT | Restriction governs what a person can do, not past numbers |

**Non-Goals**
- Do NOT write rounds into `story_verifications` or copy them anywhere.
- Do NOT add any step, button or question to a round (D7).
- Do NOT change `ears_count`, `verification_session_count`, `stories.understood_count` or badges.
- Do NOT change the calibration display, its labels, its threshold or any copy.
- Do NOT add a story title to `/live` breakdown rows (the function returns none today; a separate gap).
- Do NOT change the breakdown's empty state or its "Start a session" link.
- Do NOT change what a letter asks or shows; only what is stored for the missing sender rating.

## Acceptance Criteria

- [x] A person with 3 `/live` records and 2 counted rounds as Listener sees their calibration unlocked on their own profile, and the bar matches the hand-computed average of all 5.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration a3 (MIXED: count 5, 35/5 = 7.0, 42/5 = 8.4); `e2e/p1798-calibration-visual.spec.ts` renders the owner's profile unlocked at 1280, 375 and 320 (`test-results/p1798/profile-owner-*.png`).
- [x] Another signed-in person with no shared chat, and a visitor who is not signed in, see the same calibration state and "Based on N sessions" as the owner.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration a1–a4b read every person through `calibEveryone` (anon, a stranger, the owner) and assert identical rows, counts included. In the browser, a signed-out visitor's bar is unlocked with the knob at the owner's position. The "Based on N sessions" text sits in a hover tooltip and is built from the same count; the tooltip itself was not captured.
- [x] A person with fewer than 5 counted records reads "N more sessions in a listener role" where N counts rounds too.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration a4 (mixed, 4) and a4b (rounds only: 4 counted rounds give count 4, averages NULL); the client takes that count as `sessionsCompleted` (`src/tests/p826-calibration-listener-threshold.test.ts`, `calibration-service-real.test.ts`).
- [x] On `/me/calibration`, round rows sit among `/live` rows by date, each with the other person, the date, the Listener's hidden number and the Speaker's final slider number; the topic text shows when readable, linked to the round while the person can read its chat; a round in a chat the person left shows its numbers and readable topic text unlinked. The footer's sum and count match the profile bar.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration c (faithfulness within 1e-9), d (row shape, newest first, topic cut to 140), e (left chat: numbers kept, link dropped); `src/tests/p1798-breakdown-round-row.test.tsx` (7 cases, a deliberate break fails them); the browser shows 5 rows and footer average 1.4, equal to the profile's gap (`breakdown-*.png`).
- [x] Declined, cancelled, pending, active and ended-but-unrevealed rounds, and rounds where the Speaker never moved the slider, change nothing; a watcher's score does not move.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration a5 (none moved the mixed person) and the watcher's own score in a5.
- [x] A person who rated letters no longer has them in their score or breakdown, and rating a letter still works, from a fresh page and from a page loaded before the release.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration g; `p1150-story-verification-counterparty` writes the deployed-client shape (0) and the new shape (NULL) through the signed-in policy path, both stored NULL; the letter specs listed in Solution 5 pass.
- [x] Browser check owed: `/me/calibration` and the profile's calibration line at 375, 320 and 1280, for an owner with mixed records, and the profile as a visitor.
  - **Evidence (TEST, self-hosted, 2026-12-08):** Playwright (`e2e/p1798-calibration-visual.spec.ts`, 4 passed, `window.innerWidth` asserted per width, no console errors) took 9 screenshots; a separate QA reviewer applied the visual checklist and the main session viewed the 1280 and 320 shots. No problem from this change. Seen and not from this change: at 320 the breakdown table needs a sideways scroll to reach the gap column (the table was already in an `overflow-x-auto` box); the info icons are under 40px.

## Done-When

- [x] Before changing anything, the owner's and another viewer's view of one TEST profile with a storyless `/live` record are compared once and the result is written into this spec (evidence for Problem item 1; if they match, the Problem is corrected first).
  - **Evidence (TEST, self-hosted, 2026-12-08, today's `getCalibration` before any change):** one Listener with 5 `/live` records, (Speaker, Listener) = (8,9) and (6,8) about a public story, (7,7), (9,9), (5,6) storyless. Owner: `sufficient`, 5 sessions. Signed-in stranger: `insufficient`, 2 sessions. Signed out: `insufficient`, 2 sessions. Problem item 1 holds.
- [x] Integration tests on TEST pin exact counts and averages, hand-computed, for three people: `/live` only, rounds only, and mixed; each at 5 or more Listener records, plus one under 5 for each. Mixed example: `/live` (Speaker, Listener) = (8,9), (6,8), (7,7) and rounds (Speaker's resting slider, Listener's hidden number) = (5,9), (9,9) give a Listener count of 5, a Speaker-number average of 35 / 5 = 7.0, a Listener-number average of 42 / 5 = 8.4, a gap of +1.4 (shown as -1.4, "overconfident").
  - **Evidence (TEST, self-hosted, 2026-12-08):** `src/tests/integration/p1798-calibration-rounds.test.ts`, 13 of 13: LIVE 5 / 7.0 / 7.8, ROUNDS 5 / 8.0 / 8.2, MIXED 5 / 7.0 / 8.4, and under 5 for each (mixed 4, `/live`-only 4, rounds-only 4), averages NULL.
- [x] The mixed person's fixture (where any counted extra would move pinned numbers) also holds a declined, a cancelled, a pending, an active and an ended-but-unrevealed round, a round whose Speaker never moved the slider, a round whose slider moved 6 then 7 (counts with 7), a round ended as `left` after its reveal (counts), a round where the person was Speaker, a round they only watched, and a rated letter. Tests assert which move which numbers.
  - **Evidence (TEST, self-hosted, 2026-12-08):** a5, a6 (a slide 6 then 9 counts with 9; a round ended as `left` after reveal counts). Reworded after the round 2 review: as first written the box said "each fixture"; the `/live`-only and rounds-only fixtures hold counted records only.
- [x] The `/live`-only person's Listener count and averages equal what today's `getCalibration` returns for the same fixture (hand-computed, and the old code's result recorded once here as evidence).
  - **Old code's result (same run as above, read as the owner):** `listenerSessionCount` 5, `listenerCalibrationAvg` 7, `listenerSelfRatingAvg` 7.8, `calibrationGap` 0.7999999999999998, `speakerSessionCount` 0, Speaker averages null.
  - **New code, same fixture:** a1 gives 5 / 7.0 / 7.8, equal.
- [x] A test asserts the breakdown rows rebuild the profile's Listener average and count for the mixed person, within 1e-9.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration c.
- [x] Tests assert: the profile function returns one row of counts and averages only; `anon` gets the owner's Listener numbers and no Speaker numbers (D3 amended); averages are NULL below 5 for each role; `anon` cannot call the breakdown function or the internal rule; the grant drift check passes with the allowlist entry.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration f and a1–a4b (`calibEveryone`: anon and a stranger equal the owner on the Listener side and get NULL for all three Speaker fields; the owner gets them); `scripts/function-grant-drift-check.py` on TEST: `get_profile_calibration` not flagged with the entry, flagged without it (control); its 3 other findings predate P1798.
- [x] Tests assert a Speaker record with either number NULL is left out of the Speaker numbers.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration b: a NULL Speaker number and a NULL Listener number each added to the 5-record Speaker person; count and averages unchanged (34/5, 35/5).
- [x] Letters: a test writes a letter rating as today's client does (0) and as the new one does (NULL), and both are stored as NULL and admitted; the migration's before-and-after counts of letter rows with 0 are recorded here, and the after count is 0; every reader of a letter's `speaker_rating` or `accuracy_achieved` is listed here with what was done.
  - **Evidence (TEST, self-hosted, 2026-12-08):** integration g and `p1150`; readers listed in Solution 5. After count on TEST: 0. Before count on TEST was not printed (see Solution 5). `[pre-push]` read prod's before count read-only just before `/push` applies the migration, and the after count once it has.
- [x] Unit tests for the round row: point topic, story topic, no topic, unreadable topic, chat no longer readable (text without link), and a deployed-client row shape (round with `story_title` NULL renders no `/story/` link).
  - `src/tests/p1798-breakdown-round-row.test.tsx`, 7 of 7, plus the full topic on hover (removing `title` fails 2).
- [x] Cost Budget verdicts confirmed after the build.
  - As built: a profile open is the `profiles` read plus one `get_profile_calibration` call (2 requests, was 3), returning one row of 6 numbers; the breakdown is one call; a letter write is one insert plus the trigger. Both verdicts stand.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Profile open: `profiles` read + 1 function call = 2, today 3 (`profiles` + 2 table reads), so 1 fewer. Breakdown open: 1 call, unchanged. Letter rating: unchanged (1 insert) | `profile opens x (2 - 3) = -1 per open` | 3 people x (1 profile + 1 breakdown) + 2 viewers x 1 + 2 letter writes = 10 calls |
| Egress | Profile: 1 row of 6 numbers, under 0.2 KB, replacing 2 ratings per record (about 40 bytes x records). Breakdown: + about 0.3 KB x rounds listed (topic capped at 140 characters) | `opens x 0.2 KB` | 10 x 1 KB = 10 KB |
| Log lines | 1 per failed call, as today (`logDbError`) | failures x 1 | 0 expected |
| Database work | Profile: indexed reads on `story_verifications` (`idx_verifications_listener`, `_speaker`) and `call_listening_rounds` (`_listener_created`, `_speaker_created`), joined to check 1 by `call_listening_checks_round` = 4. Migration: one UPDATE of the letter rows holding 0, once. Letter insert: + 1 trigger call | `opens x 4 reads` | fixture setup: 3 people x about 16 rounds, records and letters = about 48 inserts, deleted after |

1. **Fits the plan limit today?** A profile open returns 6 numbers instead of every record, and one request fewer. **Fits.**
2. **Fits at 10x?** The same per open, times 10; still below today's code at 10x. **Fits.**
3. **If not:** n/a.

## Pre-deploy Checklist

N/A as manual steps, each one is done by `/push` itself (reworded at ship, 2026-12-08: the boxes could not be ticked before the merge they follow):

- The two migrations reach prod before the client that calls the new profile function: `/push` step 2.5 applies the migrations the pushed SHA carries, and the `schema-ready` required check refuses a push whose migrations are not on prod.
- `confirm-letter-response` with the NULL write reaches prod: `/push` step 7 deploys every edge function stale at the pushed tip.
- The after-deploy look (a profile with rounds and one without, signed out, on prod; no `getCalibration` error in Sentry; a read-only prod count of letter rows with `speaker_rating = 0` returns 0) is filed to the task inbox, due this week.

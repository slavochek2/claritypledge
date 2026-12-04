---
status: all-done
type: story
rank: 380
workstream: events
created_date: '2026-12-03'
tags: [calls, listening-game, chat]
disclosure: public
pipeline_ran: [create-spec, dev, dev.2, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1725
  - p1767
  - p1772
spec_review_hash: 9fcbcb9ab5d75f06115db1cf15c1f6c265284d57eeb39deac40cfef20a867ff2
spec_review_vendors: [gemini]
completed_at: 2026-12-04
---

# P1776: The Listening Game works in one-on-one and group calls

## Problem

**Situation:** The Listening Game and `Review principle` work in event meetings only (P1725). Starting a round refuses any chat whose kind is not `event`, a round row requires an event, and a person's yes to the principle is stored per event.

**Complication:** Two people who disagree in an ordinary call must create an event to play one round.

> "should we enable it in the normal call why why is it not enabled in the normal call"

> "We know how they agree to the principal. They can review the principal from the meeting or prepare before the meeting."

**Question:** How do people play the same game in a one-on-one or group chat's call, with a yes that belongs to that chat?

## Appetite

Blast radius: high (who may start, read and end rounds is enforced on the server). Reversibility: medium (database changes; forward-only). Decision density: low; the rulings are below.

## Decisions

- **D1 (founder, 2026-12-03):** one-on-one and group calls are both in. Reverses P1725's non-goal "Do NOT add the game to direct or group chat calls".
- **D2 (founder, 2026-12-03):** outside events, a yes is saved once per chat and person, and holds for later calls in that chat.
- **D3 (founder, 2026-12-03):** built as the next spec, after P1767 is on main.

- **D4 (founder, 2026-12-04, revised at UAT the same day):** Every game call (dm, group, event) uses the meeting room stage from the start: equal tiles, same principle button, same cards. No before-yes layout and no two-tile switch.
- **D5 (founder, 2026-12-04):** on phones the round opens under the tiles, as in event meetings. The plain chat button keeps today's behaviour: it leaves the call screen (P1711).
- **D6:** a "group" is an organisation's chat; its members are that organisation's members. Nobody outside the pair can end a round here (no host); a round ends when a player leaves the call, the call ends, or a player stops being a member.

## Invariants

- Each person says yes only for themselves. A member's row is never written by another member.
- Only current members of the chat can read or start its rounds, or read who said yes. Someone who leaves or is removed loses that access and can no longer play; their yes does not count again until they rejoin and say yes.
- Sealed numbers stay unreadable by anyone but their owner until both are in (decisions.md 2026-12-02 [technical], P1725).
- Event meetings behave exactly as before, including a yes given in preparation.
- A round needs both people to have said yes, to be in the same running call, and not to have blocked each other where the chat already refuses messages for that reason.

## Solution

1. **Server.** A round belongs to a chat; the event becomes optional. Both people are checked (membership, yes, in the call, not blocked) when a round starts, is accepted and is rated, and every read of a round, its numbers or its replies requires current membership. Every function that checks event access or an event's yes resolves it by chat kind: event chats as today; `dm` and `group` chats by current membership and the chat's own record of yes. `mirror` chats stay refused. Functions, policies, realtime and the result message in the chat all follow the same rule. The build lists every function carrying an event check and covers each one.
   Storage: one row per chat and person, written only by that person through a server function, readable by current members, live to their screens, removed with the account or the chat. Leaving the chat clears the yes and ends that person's open round; so does changing it to no, as in events. Leaving or being removed from the organisation counts as leaving its chat, so the server reacts to that change itself. In a one-on-one chat a block ends the open round, where a block already stops messages. Large groups load the list 50 at a time. The event's storage and its checks are untouched.
2. **Saying yes.** `Review principle` appears in one-on-one and group calls (on your own tile, in the same place as in the meeting room, in every game call). It opens the same principle page; the yes is saved for this chat. You can open it again and change your answer, with the same rules for an open round as in events.
3. **Who said yes.** The principle page shows the members of this chat and their answers, as the event page does for its people. Others' screens update without a reload.
4. **Playing.** Strap, request, accept, round panel, point or story, 10/10 view and chat result are the event meeting's, unchanged. In a two-person call the other person is picked automatically once they have said yes (P1767). In a one-on-one call this is all in the meeting room's equal tiles (D4). On a phone the round, and a point you start a round on, open under them (D5). A yes taken back ends the open round, as in item 1.
5. **Audio-only calls** work without a camera: the same equal tiles, each person shown as the meeting room's tiles show them when the camera is off.
6. **Points offered** in the picker are only ones the current rules let this chat's members see; the same holds for stories, and a topic from before a member joined stays hidden from them. A round's topic must be one both players may see; the server checks both. Sharing one through a round never makes a private point more visible.

## Cost Budget

Metered surfaces (docs/technical/metered-services.md, Supabase Free row): Realtime messages and peak connections, and RPC requests. One new Realtime table (`chat_listening_optins`, filtered by `conversation_id`) and three row triggers that run only on a no, a leave or a block.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | per call: 1 opt-in read + 1 `lg_set_chat_optin` per answer (about 1) + 1 principle-page read (`lg_get_chat_optins`, 50 a page) = about 3 | calls per hour x 3 | 28 E2E cases: 4 live-round users x 3 = 12, plus seeding through the existing helpers |
| Realtime messages | one answer reaches every member with this chat's call open: 1 answer x members in the call (2 in a dm, M in a group) | answers per hour x M | 2 live rounds: dm 2 answers x 2 = 4; group 2 answers x 3 = 6; total 10 |
| Realtime connections | 0 new sockets: one more channel on the call screen's existing socket | 0 | 0 |
| Egress (bytes) | opt-in read: members who said yes x about 40 bytes; principle page: 50 rows x about 300 bytes = about 15 KB a page | negligible against the per-call media | under 100 KB |
| Log lines | a refused start (no yes, not a member, blocked) logs one error per attempt; the client offers no start in those states | attempts per hour | 0 expected |

1. **Fits the plan limit today?** Fits: monthly Realtime messages = active callers x calls per month x answers per call (about 1) x people in the call; against 2 million a month this is several orders of magnitude below the limit. Connections are unchanged (channels ride the existing socket).
2. **Fits at 10x?** Fits: the same formula x 10 stays far below 2 million messages; no new connection.
3. Not needed (both fit).

## Rollback Strategy

One app switch decides whether a chat kind offers the game, and one server condition decides whether it may start a round. Turning both off hides and refuses it: starting, accepting and saying yes are refused, while a running round can still be ended and a request declined or cancelled; event rounds never read the new rows.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| One event check is missed and a round half works | MITIGATE | List them from the live function bodies, not from memory; a test per function and chat kind |
| A non-member reads a round through realtime | MITIGATE | Two-account tests: member, removed member, stranger |
| Members of a large group are asked to play by someone they do not know | ACCEPT | Nothing happens unless both said yes |
| P1772 changes the same panel | MITIGATE | Start from the main that holds P1767; rebase if P1772 lands first |

**Non-Goals**
- Do NOT carry a yes from one chat to another, or from an event to a chat.
- Do NOT add a preparation flow for chats.
- Do NOT change the game's rules or the event meeting's layout. Wording changes only where it says "event", and only outside events: the event meeting's server messages are checked by name in existing tests and stay. One round at a time per call stays too, so a pair that stalls in a group call blocks others until one of them leaves.
- Do NOT change who may call whom.

## Acceptance Criteria

- [x] In a one-on-one call, two people say yes, play a round to 10/10 and end it; the result shows in that chat. Verified by a two-browser test. _Evidence: e2e/p1776-listening-chat-calls.spec.ts "one-on-one chat: both say yes" (28/28 passed, retries 0)._
- [x] The same works for two members in a group call while a third member watches. _Evidence: same spec, "group chat: two members play while a third watches the thread"._
- [x] A stranger and a removed member can neither read nor start a round, nor read who said yes. Verified against the server with their own sessions. _Evidence: src/tests/integration/p1776-listening-chat-server.test.ts tests 4 and 5 (10/10 passed on TEST)._
- [x] A removed member who rejoins must say yes again. _Evidence: integration test 5 (removal sets the yes to false)._
- [x] A one-on-one call looks like the meeting room at 320, 375, 768x1024 and 1280x800, compared side by side with the event fixture: equal tiles with the same size and position, the principle button bottom-left on your own tile in the same place, the cards the same, before a yes, at a request, in a live round and at 10/10, with and without video. Group calls already use the meeting room stage (`mode: group`). _Known limit: the fixture draws the event's top bar for both; a real dm or group call keeps its name and timer header above the stage (founder decision pending). A dm call opened before the chat list has loaded starts in the plain layout and switches once the chat is known (review round 2; calls normally start from the chat). Evidence: e2e 30/30 on the fixture, each phase compares dm and event tile and button boxes in whole pixels (fails when the old layout is restored); a separate screenshot review of 16 pairs found layout, tiles, button and cards equal, one label difference ("End call" vs "Leave")._
- [x] Founder UAT on a phone (2026-12-04): the round fits under the tiles in both the meeting room and one-on-ones. The picked number sits in the slider thumb (with a bubble above it while a finger holds it) instead of a row of its own; a one-on-one or group call on a phone hides its name-and-timer block while the round is open (kept while reconnecting or while the other person transcribes; Minimise and the transcription Stop stay); tapping Submit before picking moves nothing. _e2e p1767 card-geometry (100 cases, 320x640 to desktop) and p1725/p1767/p1776/p1783 suites: 140 passed, 1 flaky; unit 305/305 on slider and call tests. /finish: 8 rounds to FINISH (receipt written). Known limits: at 320x640 the round still scrolls about 74px (shrinking the tiles is a founder decision); the name-block hide has a helper test only._
- [x] Blocked people in a one-on-one chat cannot start, accept or rate a round. _Evidence: integration test 7._
- [x] Nobody reads the other's hidden number before both are in, in either chat kind. _Evidence: integration tests 1 and 2._
- [x] A `mirror` chat is refused by the server. _Evidence: integration test 8._
- [x] Event meetings: the existing P1725 and P1767 suites pass. _Evidence (after the D4 revision): e2e p1725 + p1767 + p1776 136 passed, 1 flaky (the live dm round, passed on retry; TEST ran another branch's functions, this branch changes none); unit p1725/p1767/p1776 268/268._
- [x] No overflow or cut-off at 375, 320, 768x1024 and 1280x800 in one-on-one and group calls: before a yes, principle page, request, live round, 10/10. _Evidence (after the D4 revision): 30 layout cases in e2e on the meeting room stage (no horizontal overflow, tiles and principle button fully inside); group calls use the same stage as the event fixture._


## Check after shipping

Founder chose to ship before these were tried in a real call (2026-12-04, option B). Each needs two devices; tick it with what you saw.

- [ ] In the next call in that chat nobody is asked again; in a different chat they are. _Server: integration test 9 (a yes in one chat does not count in another); the yes is a row that outlives the call. Not driven across two calls in a browser: UAT._
- [ ] With only one yes, a request cannot be sent and the app says why, as in events. _Server refusal: integration test 3. The in-app wording: UAT._
- [ ] On a phone, starting or accepting a round in a one-on-one and a group call opens it under the tiles and stays in the call; the plain chat button still leaves the call screen. _The chat button leaving: unit test "dm call on a phone". The round under the tiles on a real phone: UAT._
- [ ] Browser check owed: on a real phone, open a round in a one-on-one call and confirm the name and timer hide and come back when the round closes.
- [ ] Leaving mid-round, or changing a yes to no, ends the round on both screens without a reload. _Server: integration test 6 (a no ends the round), leaving ends rounds through the P1725 call-leave trigger. Both screens live: UAT._
- [ ] An audio-only call plays a full round. _Layout: e2e audio-only dm at four sizes. A full round on audio only: UAT._
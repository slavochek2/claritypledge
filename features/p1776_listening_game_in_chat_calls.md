---
status: week
type: story
rank: 380
workstream: events
created_date: '2026-12-03'
tags: [calls, listening-game, chat]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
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

- **D4 (founder, 2026-12-04):** once both people have said yes, a one-on-one call switches to the event meeting's two equal tiles, and back if either takes the yes back. Before that it looks as today: the other person fills the screen and you are a small corner video, or a portrait in an audio call.
- **D5 (founder, 2026-12-04):** on phones the round opens under the two tiles, as in event meetings. The plain chat button keeps today's behaviour: it leaves the call screen (P1711).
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
2. **Saying yes.** `Review principle` appears in one-on-one and group calls (on your own tile; in a one-on-one call before both said yes, beside your own small video, or in the same place when your camera is off). It opens the same principle page; the yes is saved for this chat. You can open it again and change your answer, with the same rules for an open round as in events.
3. **Who said yes.** The principle page shows the members of this chat and their answers, as the event page does for its people. Others' screens update without a reload.
4. **Playing.** Strap, request, accept, round panel, point or story, 10/10 view and chat result are the event meeting's, unchanged. In a two-person call the other person is picked automatically once they have said yes (P1767). In a one-on-one call this is all in the two tiles of D4. On a phone the round, and a point you start a round on, open under them (D5). If the tiles switch back because a yes was taken back, the open round ends first, as in item 1.
5. **Audio-only calls** work without a camera: the same two equal tiles, with each person's photo in place of video.
6. **Points offered** in the picker are only ones the current rules let this chat's members see; the same holds for stories, and a topic from before a member joined stays hidden from them. A round's topic must be one both players may see; the server checks both. Sharing one through a round never makes a private point more visible.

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

- [ ] In a one-on-one call, two people say yes, play a round to 10/10 and end it; the result shows in that chat. Verified by a two-browser test.
- [ ] The same works for two members in a group call while a third member watches.
- [ ] In the next call in that chat nobody is asked again; in a different chat they are.
- [ ] With only one yes, a request cannot be sent and the app says why, as in events.
- [ ] A stranger and a removed member can neither read nor start a round, nor read who said yes. Verified against the server with their own sessions.
- [ ] A removed member who rejoins must say yes again.
- [ ] In a one-on-one call the two equal tiles appear on both screens when the second yes arrives, and go when either is taken back, without a reload and without the sound stopping (the call is not reconnected and no sound track is dropped).
- [ ] On a phone, starting or accepting a round in a one-on-one and a group call opens it under the tiles and stays in the call; the plain chat button still leaves the call screen.
- [ ] Leaving mid-round, or changing a yes to no, ends the round on both screens without a reload.
- [ ] Blocked people in a one-on-one chat cannot start, accept or rate a round.
- [ ] An audio-only call plays a full round.
- [ ] Nobody reads the other's hidden number before both are in, in either chat kind.
- [ ] A `mirror` chat is refused by the server.
- [ ] Event meetings: the existing P1725 and P1767 suites pass.
- [ ] No overflow or cut-off at 375, 320, 768x1024 and 1280x800 in one-on-one and group calls: before a yes, principle page, request, live round, 10/10.

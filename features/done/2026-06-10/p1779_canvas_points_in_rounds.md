---
status: all-done
type: story
rank: 383
workstream: events
created_date: '2026-12-04'
tags: [calls, listening-game, clarity-canvas, points, privacy]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1725
  - p1772
  - p1776
  - p1657
spec_review_hash: f6155069a3bde27ec77dfbf4f390d2ae274bfba81a91278c64cae8aa0cabee2b
spec_review_vendors: [gemini]
completed_at: 2026-12-08
---

# P1779: Pick a point from a Clarity Canvas for a listening round

## Problem

**Situation:** A round can be about a point shared in this chat, a story shared in this chat, or one of your ten latest public stories (`listEligibleRoundTopics`). The server checks the same list in `lg_start_round`.

**Complication:** Points on a Clarity Canvas cannot be picked unless someone first shares each one in the chat.

> "if I have a Clarity Canvas shared with this person, Can we have clarity canvas points also somehow? … maybe I can search by canvas name … and then see which box they belong and then select them … if it's shared with me and I have access so either my canvas or their canvas"

**Question:** How can two people pick a point from a canvas they can both open, without showing it to anyone who cannot?

## Appetite

Blast radius: medium. It adds a new way to read private points, so access is the main risk. Reversibility: high: no stored data changes meaning. Decision density: low, one founder call.

## Decisions (founder, 2026-12-04)

- **D1:** the picker shows the canvas name and the box name, and you can search by both.
- **D2:** only canvases you can open: yours, or one shared with you.
- **D3 (2026-12-06):** canvas points with no Speaker position are shown; picking one asks for your position, with the existing position buttons, before the round can start. Founder: "yes, show canvas points without a position, and ask for one".

## Invariants

- **Both players must be able to open the canvas.** The server checks both, when listing, when the round starts, and when it is accepted.
- **"Can open" means the owner, or someone the canvas is shared with** (a person, event or group entry). `_canvas_can_read` answers exactly this today; use it. A canvas that is open by link does not count by itself. Its link is a secret, and nothing here may read, list or pass it on.
- **Someone watching sees a private point only if they can open the canvas too.** Otherwise they see the round with no topic. A point that is public anyway reads as any public point; that it came from a canvas, and which, is never shown to them. The same goes for chat lines, results, previews, search, notifications and live updates.
- Only published versions and current points. Never a draft.
- Picking a point does not share it, does not make it more visible, and does not post it in the chat.
- If access ends during a round, the round goes on and the text disappears from the next read for the person who lost it.
- Sealed numbers, and who may start a round, are unchanged (P1725, P1776).

## Solution

1. **Listing.** One new server function returns, for this chat and the chosen listener, the canvas points both can open. Each has its text, canvas title, owner's name and box. The client passes no access facts, only ids (chat, listener, and the search text).
   - Before a listener is picked, canvas points are not listed.
   - Changing the listener drops a picked canvas point that the new listener cannot open.
   - 50 at a time, newest canvas first. With more than one page, searching asks the server, so it finds points that are not loaded yet.
2. **Picker.** Canvas points come after the chat's own topics, grouped under a heading with the canvas title and, if it is not yours, the owner's name. Each row shows the point and its box name, in the canvas's own order and wording. Search matches point, canvas title, owner's name and box. A point already listed among the chat's topics is listed once, there. One shared in the chat but not listed there is listed under its canvas.
3. **Your position.** A round needs the Speaker's position on the point (`lg_start_round`). Canvas owners can publish points without one (P1657), so their own points may lack it. Decided (D3): show them, and ask for your position after picking, with the position buttons that exist.
4. **Round.** `lg_start_round` takes the canvas as well as the point, because one point can be on several canvases; `lg_accept_round` checks it again. Access is checked before the position: today the position is checked earlier, and its different answer would tell a stranger that a point exists. The round stores which canvas it came from, so later reads can check it. Round rows and chat lines carry only ids; the canvas id is not readable by watchers. For these rounds the app's fallback read of the point (`getRoundTopicPreview`) is not used. `lg_get_round_topic_preview` and the round's point card use that check for each viewer.
   - P1772's live positions follow the same rule: no position on a canvas point reaches someone who cannot open the canvas.
5. **After the round.** The result stays in the round's chat line. The canvas is not changed and gets no mark.

## Rollback Strategy

One server condition turns canvas points off: they are no longer listed, and starting or accepting a round with one is refused. A request already waiting can still be declined or cancelled, and a running round can finish. Rounds already played keep their topic for those who can open the canvas.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 when the picker opens with a listener picked, 1 per change of listener, 1 per further page, 1 per pause in typing only when there is more than one page | `picker openings x 4 / 730 per month` | 10 x 4 = 40 |
| Egress | 50 points x 0.4 KB = 20 KB at most | `requests x 20 KB` | 40 x 20 KB = 0.8 MB |
| Log lines | 1 per failed read, no automatic retry | failures x 1 | 2 (refusal tests) |
| Database work | 2 access checks per canvas, not per point | `openings x canvases x 2` | 10 x 3 x 2 = 60 |

1. **Fits the plan limit today?** `requests per month x 20 KB` against 5 GB. The builder records "fits" or "does not fit".
2. **Fits at 10x?** Same, openings times 10.
3. **If not:** Supabase Pro, from $25 a month.

**Verdicts (builder, 2026-12-06):** at an assumed 1,000 picker openings a month, 4,000 requests x 20 KB = 80 MB against 5 GB: **fits**. At 10x, 800 MB: **fits**. The listing asks `_canvas_can_read` twice per candidate canvas (owned by one of the two, or with an audience entry), never per point.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A watcher sees a private point through a side path | MITIGATE | List every read of a round's point; test each with a stranger to the canvas |
| A refusal reveals that a canvas exists | MITIGATE | One answer for "no such point" and "not for you" |
| Access check run once per point is slow | MITIGATE | Once per canvas and person (as `get_canvas` does) |
| A long list hides chat topics | ACCEPT | Chat topics come first; search covers all |

**Non-Goals**
- Do NOT change who can open a canvas, or add sharing from the picker.
- Do NOT offer draft points, or stories from a canvas.
- Do NOT change the canvas page.
- Do NOT use canvas points in `/live`.

## Acceptance Criteria

- [x] With a canvas shared with your partner, you pick one of its points by searching the canvas name, and by searching the box name, and play the round to 10/10. The same with their canvas shared with you.
- [x] A canvas only you can open is not listed. Starting a round with its point by a direct server call is refused, with the same answer as for a made-up id.
- [x] A canvas open by link but shared with nobody is not listed and is refused.
- [x] A person in the same call who cannot open the canvas sees no text of the point, in the panel, the chat line, the result, previews, search, notifications or live updates, and cannot read the canvas id. The point in this test is private. Checked with that person's own session against the server.
- [x] Draft and replaced points are not listed and are refused.
- [x] Access removed between picking and starting, and between asking and accepting: refused, with the panel still usable.
- [x] Changing the listener drops a point they cannot open.
- [x] With more than 50 canvas points, searching finds one that is not on the first page.
- [x] A made-up point, a point without your position on a canvas you cannot open, and a made-up canvas all get the same answer.
- [x] No row in the chat or the canvas changes by picking.
- [x] The picker works by keyboard and fits at 375x667, 320x640 and 1280x800. — Seen 2026-12-08 in a two-party call on :5506 against TEST: 1280x800 and keyboard (Tab focus with outline, Enter picks); 375x667 and 320x640 (width-only viewport): canvas line, card and the bottom hint fit with no sideways overflow, the hint wraps to two lines at 320, and the panel scrolls to reach the position buttons under the hint (as it does to the score box).
- [x] Existing P1725, P1767 and P1772 tests pass.

## Done-When

- [x] The founder decision in Solution 3 is recorded (D3).
- [x] Cost Budget verdicts are filled in.
- [x] Browser check (founder, 2026-12-08, desktop, two-party call on :5506 against TEST): canvas group heading, box line under each point, search by canvas name; a public-link-only canvas and canvases not shared with the listener correctly absent
- [x] Browser check owed: position ask on a no-position point, Try again, keyboard, 375x667 / 320x640 — Seen 2026-12-08: the founder checked the ask, clearing asks again and the hint in the score's place on desktop ("works"); the agent saw the hint and card at 375x667 and 320x640 in the same live call. Try again after a failed save is covered by a unit test only (not staged in the browser).

## Known limitations

- **The canvas listing does not require an active call** (review round 8, MEDIUM): an opted-in chat member can list which of their own openable canvases another member can also open, outside a call. Follow-up: require the active call, as `lg_start_round` does.
- **A chat point shared before the listener joined, whose canvas row is past the first loaded page,** is started as a chat point and refused; searching for it finds the canvas row (review round 5, MEDIUM).
- **A promoted chat point with no position of the Speaker** gets the server's "set your position first", as chat points did before (review round 7, MEDIUM).
- Show more and a failed server search have no visible in-flight or error state (LOW).

- **The round's point card for a player who does not own the canvas** reads the point under the `points` table's own rules, which do not admit canvas readers, so it shows the point's words (from the server's per-viewer preview) without the position counts. Nothing leaks: a watcher's reads of `points` and `point_positions` return nothing (integration test 4). Making the card canvas-aware would need a canvas-checked point read; not in this spec's scope.

## Related

P1725 (rounds) · P1772 (point card; build after it) · P1776 (one-on-one and group rounds; every round is two people, so the canvas rules are the same in all) · P1515 (who can open a canvas) · P1657 (owner positions).

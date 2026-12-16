---
status: week
type: story
rank: 423
workstream: live
created_date: '2026-12-16'
tags: [calls, video, connection, analytics]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
---

# P1862: Show whose connection is weak in a call, keep a record of it, and mirror your own picture everywhere

## Problem

**Situation:** In a production call on 2026-12-16 the other person said the founder's video was very slow. They could hear the founder well. The founder saw them well.
**Complication:** Nothing in the call said whose side was weak, so both guessed. Afterwards our own data could not answer either: the app reads the connection quality every 2 seconds to pace recording uploads, then drops it. The call provider's dashboard did answer. The founder's sending side reached at most 12 pictures a second at about 65 kbit/s. After a change of Wi-Fi it was a steady 23 at about 500 kbit/s with no loss. The other side was a steady 30 throughout.
**Question:** How does a person see during the call whose connection is weak, and how do we know it afterwards?

> Founder framing, verbatim: "Maybe it needs some kind of like in WhatsApp, small bars and connection quality and so on, and showing on whose side it is. And also, I don't know, monitoring."

A second, small defect was found while checking: your own picture is mirrored in one-on-one calls and in the floating window, but not in group and event calls (`CallTileView`). Other call apps mirror it for you only.

## Appetite

Blast radius: normal. It adds to the screen every call uses, and changes nothing in how a call connects, sends or receives. Reversibility: high, a git revert with no database change. Decision density: low. The founder approved all three parts and left the place of the bars to us (2026-12-16).

## Solution

1. **Mirror.** Your own camera picture is mirrored for you in group and event tiles, the compact pair included. Nothing that is sent changes, so everyone else sees you as before. A shared screen is never mirrored.
2. **Bars.** Three small bars for every person, you included. They come from the call engine's own rating of each person's connection: excellent 3, good 2, poor 1, lost 0. Poor and lost are amber, the rest white. While the engine has given no rating, no bars are drawn. A screen reader hears "Connection: good" and so on.
   - **Place:** in front of the person's name, inside the same dark label. The right side of a tile holds the role card during a round and the top left holds Muted and Ringing, so a corner would collide. In a one-on-one call, where the pictures carry no name, the bars sit in the bottom-left corner of each picture. With the other person's camera off they stay in the same corner of the stage. The floating window shows the other person's bars beside their name.
3. **Message.** When a rating stays poor or lost for 6 seconds, one line appears with the call's other notices: "Your connection is weak", or "{name}'s connection is weak". It goes once the rating has been good or excellent for 6 seconds. One line at a time: yours first, then the first other person in tile order.
4. **Record.** When a person's call ends, their browser sends one Mixpanel event, `call_quality`. It holds numbers about their own side only:
   - seconds in the call, seconds measured, seconds rated poor or lost;
   - sent video: average pictures a second, seconds under 15 pictures a second, average and highest loss, seconds held back by the network, seconds held back by the computer;
   - received video: average pictures a second, average loss;
   - average round-trip time.
   No names, chat ids, call ids or content, the same rule as `call_join_failed` (P1847). The event's person and time are enough to find the call in the provider's dashboard. A call under 10 measured seconds sends nothing. A value that was never measured is left out, never sent as 0.
   The numbers are read in the browser every 5 seconds, which makes no network request.

## Invariants

- Reading or showing the connection never changes, delays or ends a call. Any failure in it is swallowed and the call goes on.
- The picture sent to others is never mirrored.
- `call_quality` never says who was in a call with whom.
- A notice during a call is drawn inside the call screen (decisions.md 2026-12-14, P1845).
- The call engine stays out of the app shell: new modules the shell imports take only types from it (P1749).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The rating covers both directions of a person's connection, so it cannot say "sending" or "receiving" | ACCEPT | The words say whose side, which is what the founder asked. The record separates sent from received. |
| We cannot tell Wi-Fi from the internet provider or a VPN | ACCEPT | The message says "connection", never "Wi-Fi". |
| A rating that flips back and forth makes the line flash | MITIGATE | 6 seconds to appear, 6 seconds to go. |
| An ad blocker or a closed laptop loses the event | ACCEPT | Enough calls report to see a pattern; the provider's dashboard covers a single call. |
| P1857 redesigns this screen | MITIGATE | Bars and message are separate components it can place. It keeps names on a dark backing (D14), so the bars move with the name. |
| P1806 changes the same video element in `call-tile.tsx` | MITIGATE | Keep the change to that line small; whichever ships second merges it. |

**Non-Goals**
- Do NOT change what video is sent (size, bitrate, a second smaller copy). It would not have helped here: the sending side was the weak one.
- Do NOT add a table, a migration or an alert.
- Do NOT change how recording uploads are paced.

## Acceptance Criteria

- [ ] In a group or event call my own picture is mirrored and the other people's are not, in the normal tiles and in the compact pair.
- [ ] Every person in a one-on-one, group and event call has bars, and they change when that person's rating changes.
- [ ] With my connection poor for 6 seconds I read "Your connection is weak"; with another person's poor I read their name. The line goes after 6 good seconds.
- [ ] The bars fit at 320 px, 375 px and desktop, with a long name, with Muted, and during a round, covering nothing.

## Done-When

- [ ] Leaving a call sends exactly one `call_quality` event with the fields above and no names or ids; a call under 10 measured seconds sends none. Closing the tab also sends it.
- [ ] A failing statistics read leaves the call running and the event without those values.
- [ ] `docs/technical/analytics.md` lists the event.
- [ ] A real two-browser call on TEST shows bars on both sides.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 event x calls that person joins | 1 x (people leaving calls that hour) | 0: analytics run in production builds only |
| Egress (bytes) | about 1 KB x 1 event = 1 KB a call | 1 KB x (people leaving) | 0 |
| Log lines | 0 | 0 | 0 |
| Service unit | 1 Mixpanel event x $0 inside the free 1M a month | same | 0 |

1. **Fits the plan limit today?** Yes. Mixpanel free: 1M events a month. Calls x people per call adds at most one event per person per call, next to the events that person already sends.
2. **Fits at 10x?** Yes, by the same arithmetic.
3. No upgrade needed. The provider's ratings arrive on the connection a call already has.

A hidden tab: the call's end may happen with the tab hidden. The one event is then sent, as `call_join_failed` already is.

## Related

- P1799 (reads the same rating for upload pacing), P1847 (`call_join_failed`), P1806 (portrait video in tiles), P1857 (call screen redesign: D2, D13, D14).

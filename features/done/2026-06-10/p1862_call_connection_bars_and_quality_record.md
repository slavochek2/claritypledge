---
status: all-done
type: story
rank: 423
workstream: live
created_date: '2026-12-16'
tags: [calls, video, connection, analytics]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: d0ebfdbbfcf2eae7050146cc78e5b317a98ab1b72090ab42013fe6a00bd26af6
spec_review_vendors: [gemini]
completed_at: 2026-12-16
superseded_by: p1957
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
   - **Place:** in front of the person's name, inside the same dark label. The right side of a tile holds the role card during a round and the top left holds Muted and Ringing, so a corner would collide. Placement follows the part of the screen, not the kind of call. Every tile (`CallTileView`: group, event, a one-on-one with the listening game on, the strip beside a shared screen) has them in its name label. The one-on-one stage without the game has no names, so they sit in the bottom-left corner of the other person's side, camera on or off, and of your own small picture. With your camera off that stage draws nothing of you, so no bars either; the message below still speaks up. The floating window shows them beside the other person's name and on your own small picture.
   - Two small widths keep today's rule: on a tile under 200 px during a round the bell may already cover the name label. The bars never shrink; a long name is cut sooner.
3. **Message.** When a rating stays poor or lost for 6 seconds, one line appears with the call's other notices: "Your connection is weak", or "{name}'s connection is weak". It goes once the rating has not been poor or lost for 6 seconds. One line at a time: yours first, then the first other person in the call's own order, also when their tile is on another page. No rating counts as not weak. A person who leaves takes their line with them. Nothing is shown while this device reconnects; the screen already says that. The bars themselves are never announced, only read when a screen reader reaches them.
4. **Record.** When a person's call ends, their browser sends one Mixpanel event, `call_quality`. It holds numbers about their own side only:
   - seconds in the call, seconds measured, seconds rated poor or lost;
   - sent video: average pictures a second, seconds under 15 pictures a second, average and highest loss, seconds held back by the network, seconds held back by the computer;
   - received video: average pictures a second, average loss;
   - average round-trip time.
   No names, chat ids, call ids or content, the same rule as `call_join_failed` (P1847). The event's person and time are enough to find the call in the provider's dashboard. A call under 10 measured seconds sends nothing. A value that was never measured is left out, never sent as 0; some browsers do not report every value. How each is read:
   - Camera only, never the shared screen. Sent video counts only while the camera is on and someone else is in the call, and not while the engine pauses it.
   - Time is the real time between readings, at most 10 seconds each, so a laptop that slept does not add an hour. Seconds are therefore accurate to about one reading.
   - Received video is averaged over the people whose picture is arriving, and is not read while the page is hidden, also when the floating window is open then. Round-trip time comes from anything this person sends, sound included.
   - Closing the tab sends the event from the page's `pagehide`, ahead of Mixpanel's own flush. A call that ends for any other reason sends it too: leaving, a limit, a lost connection. A rejoin is a new event. A call that ends while the tab is hidden sends it when the tab is next shown; if that tab is never shown again, the record is lost.
   The numbers are read in the browser every 5 seconds, which makes no network request.

## Invariants

- Reading or showing the connection never changes, delays or ends a call. Any failure in it is swallowed and the call goes on.
- The picture sent to others is never mirrored.
- `call_quality` carries no name, no other person's id, no chat id and no call id. (Two people's events can still be matched by time, as any two events can.)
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
| `call-tile.tsx` has two video elements and P1806 changes one of them | MITIGATE | Both get the mirror; whichever spec ships second merges that line. |

**Non-Goals**
- Do NOT change what video is sent (size, bitrate, a second smaller copy). It would not have helped here: the sending side was the weak one.
- Do NOT add a table, a migration or an alert.
- Do NOT change how recording uploads are paced.

## Acceptance Criteria

- [x] In a group or event call my own picture is mirrored and the other people's are not, in the normal tiles and in the compact pair. — unit tests (normal and compact tiles) and the real call on TEST (transform read in both browsers).
- [x] Every person drawn on a one-on-one, group and event call screen has bars once the engine has rated them, and they change when that person's rating changes. — real call on TEST, both sides; unit tests for each place without a name label.
- [x] With my connection poor for 6 seconds I read "Your connection is weak"; with another person's poor I read their name. The line goes after 6 good seconds. — real call on TEST with simulated packet loss: both screens named the right side, and the line went again.
- [x] The bars fit at 320 px, 375 px and desktop, with a long name, with Muted, and during a round, covering nothing that is uncovered today. — `e2e/p1862-connection-bars.spec.ts` layout test at 1280, 375 and 320 px, idle and during a round, with a covered-bars control.

## Done-When

- [x] In a production build, leaving a call sends exactly one `call_quality` event with the fields above and no names or ids; a call under 10 measured seconds sends none. Closing the tab also sends it. — real call with the production switch on and Mixpanel replaced by a stand-in: one event, numbers only; unit tests for tab close, hidden tab and under 10 s. `[post-deploy]` look at the first real event in Mixpanel.
- [x] A failing statistics read leaves the call running and the event without those values. — unit tests.
- [x] `docs/technical/analytics.md` lists the event. — done.
- [x] A real two-browser call on TEST shows bars on both sides. — done; TEST ran another branch's server functions at the time, which this change does not use.

- [x] Browser check: with the weak line showing, Leave is fully visible above a phone's own toolbar (P1830) — looked at in real Mobile Safari (iOS Simulator, iPhone 17e) on the test page, which draws the real notices and controls, idle and during a round. Not seen: a live call on a physical phone, or Android.

## Known limitations

- While a picture stalls completely, the received averages skip that time; `weak_s` still shows it.
- An event waiting for a hidden tab is lost if the tab is never shown again.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 event x calls that person joins | 1 x (people leaving calls that hour) | Mixpanel 0 (replaced by a stand-in). Supabase: 2 users, 1 organisation, 1 chat and their clean-up, about 30 calls |
| Egress (bytes) | about 1 KB x 1 event = 1 KB a call | 1 KB x (people leaving) | about 30 calls x 2 KB = 60 KB |
| Log lines | 0 | 0 | 0 |
| Service unit | 1 Mixpanel event x $0 inside the free 1M a month | same | LiveKit: 2 people x about 1 minute = 2 participant-minutes; at most 2 x 5 = 10 when it hangs |

1. **Fits the plan limit today?** Yes. Mixpanel free: 1M events a month. Added a month: calls a month x people per call x 1. Every person in a call already sends several events on the way there, so this adds a small share to the present total, which fits. The test runs by name only: runs a month x 2 participant-minutes.
2. **Fits at 10x?** Yes, by the same arithmetic.
3. No upgrade needed. The provider's ratings arrive on the connection a call already has.

A hidden tab sends nothing (rule 3): the event waits until the tab is shown.

## Related

- P1799 (reads the same rating for upload pacing), P1847 (`call_join_failed`), P1806 (portrait video in tiles), P1857 (call screen redesign: D2, D13, D14).

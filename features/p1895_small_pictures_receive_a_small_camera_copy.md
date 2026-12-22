---
status: backlog
type: task
rank: 435
workstream: calls
created_date: '2026-12-22'
tags: [calls, video, cost, livekit]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 44d5c2796d3dd099f7813d87b4d3d29515f7a5fa4e59d0f4b70764173c4cb6e3
spec_review_vendors: [gemini, openrouter]
---

# P1895: In bigger calls, small pictures receive a small copy of the camera

## Problem

**Situation:** Each camera in a call is sent once, at up to 640x360 and 500 kbit/s, with no smaller copy (`simulcast: false`, `src/lib/calls/call-config.ts`). Everyone who sees it receives that one version.
**Complication:** With nine pictures on a screen, or four on a phone, each is drawn small but still costs the full data. That is most of a big call's bill, and it uses a phone's data and battery.
**Question:** If each camera also sends a small copy, and small pictures receive that one, how much data is saved, and can anyone see the difference?

> Founder, 2026-12-22, verbatim: *"okay yes we can do a separate task after ... the smaller pictures you can file"*, after asking whether the quality would suffer.

## Appetite

- **Blast radius:** normal. Every call with video, sending and receiving.
- **Reversibility:** high. It goes back to one version by configuration; nothing is stored.
- **Decision density:** one: the founder compares the two side by side and decides.

## Solution

1. Each camera sends a second, small copy next to the current one. The current one stays exactly 640x360 at up to 500 kbit/s. Two sizes are measured:
   - 320x180 at about 160 kbit/s, half the size, which every browser can send;
   - 426x240 at about 250 kbit/s, if the browsers we support can send that ratio (unverified).
2. The receiving side already reports the size of each picture (`adaptiveStream`), and the delivered copy is the smallest one that is not smaller than the picture. Which copy is chosen therefore depends on the screen: a page of nine on a 1280 px window draws each picture about 400 px wide, so the 320 px copy would never be chosen there. On a phone with a dense screen the engine doubles the reported size, so a 180 px picture counts as 360 px. The task may set that factor (`pixelDensity`) or accept a slightly softer picture; the founder's side-by-side decides.
3. In a call of two, no small copy is sent, so nobody uploads more for nothing. Whether a third person joining switches it on during the call, or it is on in every group call, is settled by measuring: the engine may have to send the camera again to switch, which interrupts the picture for a moment.
4. The app-wide data estimate (P1892) assumes one version per camera. It is lowered here to match what was measured.
5. Before it ships, the founder sees both versions side by side on a phone and on a large screen.

## Decision Criteria

Adopt a size if all four hold. Otherwise keep one version and record the numbers.

1. Data received per person in a ten-person call, no round running, first page, falls by at least 40%: on a 1280 px window at pixel ratio 1, and on a real phone at ratio 3.
2. The founder, comparing side by side without being told which is which, accepts the small version at the size it is drawn, on a phone and on a large screen.
3. On an upload limited to 1 Mbit/s, others receive the caller's sound with no more loss than today, and the full picture at no less than 90% of today's frames per second.
4. On the founder's Android phone, the camera's sent frames per second stay at 90% of today's or more over 10 minutes.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The second copy uses upload and processor on weak devices | MITIGATE | Criteria 3 and 4, measured before the decision. |
| decisions.md rejected a lighter backup picture once, because it does not help a weak upload | ACCEPT | That was about a poor connection. This is about data received in big calls. |
| A picture is soft for a moment when it is enlarged | ACCEPT | Checked in the side-by-side. |

**Non-Goals**
- Do NOT change the full version's size or bit rate, screen sharing or recordings.
- Do NOT start before P1857 (call screen) and P1892 (hidden cameras are not received) have shipped.

## Done-When

- [ ] Data received and sent per person is measured before and after in calls of 2, 6 and 10 people on TEST, for a phone-sized and a desktop window.
- [ ] In a one-on-one call, nothing changes in what is sent or received.
- [ ] If adopted: a picture that becomes large receives the full version within about 2 seconds.
- [ ] If adopted: the data estimate and its test use the new measured number.
- [ ] The founder's side-by-side verdict and the four criteria's numbers are written into this spec.

## Cost Budget

| Measure | Per person, per minute | 14-person call, per hour, at most | Test run |
|---|---|---|---|
| Requests | 0 new | 0 | 0 |
| Received video, a page of nine (8 others) | today 8 x 3.75 = 30 MB; at 250 kbit/s 8 x 1.875 = 15 MB; at 160 kbit/s 8 x 1.2 = 9.6 MB | today 14 x 60 x 30 = 25,200 MB; after 12,600 or 8,064 MB | 10 people, 3 minutes: at most 10 x 3 x 30 = 900 MB on our own TEST server, unbilled |
| Sent video | at most 1.875 MB more | at most 14 x 60 x 1.875 = 1,575 MB more | at most 10 x 3 x 5.625 = 169 MB |

1. **Fits today?** Yes, it lowers use. 2. **At 10x?** It moves the point where data is billed beyond the plan. 3. No upgrade needed.

## Related

- [P1892](p1892_call_minutes_warn_explain_and_show_usage.md): a camera not on screen is not received; the data estimate
- [P1857](p1857_calm_call_screen_phone_and_desktop.md): the call screen

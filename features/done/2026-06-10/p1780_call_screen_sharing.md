---
status: all-done
type: story
rank: 384
workstream: events
created_date: '2026-12-04'
tags: [calls, meeting-room, screen-sharing]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1711
  - p1746
  - p1767
  - p1776
spec_review_hash: 642c1043cac7156903d1646b584ca46723265bd8cfa6af530d70de68a41a2e8c
spec_review_vendors: [gemini]
completed_at: 2026-12-08
---

# P1780: Share your screen in a call

## Problem

**Situation:** Calls carry voice and camera only. The call pass allows `microphone` and `camera` and nothing else (`supabase/functions/call-pass/token.ts`). The stage draws camera tiles only.

**Complication:** To show a document or a page, people must leave for another tool.

> "Should we implement the share screen functionality? … like in Google Meet"

**Question:** How does one person show their screen so everyone can read it, without breaking a round or using up the month's call data?

## Appetite

Blast radius: high. It changes the layout of every call, the server's pass and the data count. Reversibility: high: taking the permission out of the pass ends it. Decision density: medium, two founder calls.

## Decisions

- **D1 (founder, 2026-12-04):** screen sharing is wanted, as its own piece of work, because it changes the layout.
- **D2 (founder, 2026-12-06):** when a second person starts sharing, the newer share replaces the older one, as in Google Meet.
- **D3 (founder, 2026-12-06):** on the free plan, sharing is allowed in calls of up to 10 people, until we are on the paid plan. (One hour to 90 people would use about 32 GB of the month's 50 GB, see Cost Budget.)

## Invariants

- Sharing starts only from the person's own press and the browser's own chooser. Nothing is shared before they choose.
- The sharer can always see that they are sharing and stop it with one press. Stopping in the browser's own bar counts too. Leaving, being removed or the call ending stops it.
- A round keeps working: both players' tiles, cards and controls stay visible and usable.
- The server decides who may share, through the pass, and counts the data. The month's limits still end calls on time.
- The shared picture is not recorded, stored or transcribed.

## Solution

1. **Sharing.** A `Share screen` button in the call controls, on browsers that can share. Phones and other browsers that cannot: no button. They can watch. No sound is shared. While sharing, the button becomes stop, and the sharer sees a notice instead of their own screen, so it does not mirror itself.
   - If the person cancels the browser's chooser, nothing happens and no error shows.
2. **Server.** The pass also allows the `screen_share` source (never `screen_share_audio`), in every chat kind that has calls, only in call sizes D3 allows. A pass lasts 5 minutes but a person already connected keeps what it gave, so the every-minute sweep must also end a share that is not allowed, by a server call to LiveKit (today it can only list and remove people). The builder checks in LiveKit's documentation, and with a real call, which call does that without removing the person. D2: the older sharer's app stops when it sees the newer share; the sweep ends the older one if it does not.
   - A share from an old page, or a page open before this ships: the older page shows calls as before and ignores the share.
3. **Layout, no round.** The share takes the main area, never cropped. People become a strip beside it on a wide screen and above it on a phone. The strip pages as today, with its own smaller page size; swiping the strip does not move the share. In a one-on-one call the viewer sees the share filling the screen, with both people small; the sharer keeps the call as it looks today, plus the notice.
4. **Layout, during a round.** The two players matter most.
   - Wide screen: the share on one side, the two players' tiles stacked on the other, at a size where their cards and bells still work. Others are not shown until the round ends, but a watcher keeps their own bell (it sits on their own tile today, so it needs its own place, as on phones).
   - Phone: the tiles and the round stay as they are. One line says who is sharing; pressing it opens the share full screen, and back returns to the round. The line must not move the number or `Submit`.
   - Starting or ending a share never changes or closes a round.
5. **Phones: view only.** The share fits the width. The person can turn the phone and pinch to zoom. A phone held sideways keeps the phone layout, although it is wider than 640px.
6. **Picture.** 1280x720, 5 pictures a second, at most 800 kbit/s (LiveKit's `h720fps5`), so text can be read. One size only; no second layer. A viewer whose tab is hidden or who has the share off screen does not receive it (the engine's `adaptiveStream` and `dynacast`, on today).
7. **Counting.** Today the sweep counts 5 MB a minute per camera and 0.6 MB per voice. It gets a third number: 6 MB a minute per share for each other person in the call. It counts people, not who is looking, so it can only count too much. The pass cannot cap the picture's size, so the sweep ends a share LiveKit reports as larger than 1280x720.

## Cost Budget

Arithmetic: 800 kbit/s / 8 = 100 KB/s x 60 = 6 MB a minute for each person watching. One hour = 360 MB per watcher.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| LiveKit data | 6 MB a minute watched | 2 people: 1 x 360 MB = 0.36 GB. 10 people: 9 x 360 MB = 3.24 GB. 90 people: 89 x 360 MB = 32 GB | 2 watchers x 3 minutes x 6 MB = 36 MB |
| LiveKit minutes | 0 new | 0 | 3 people x 3 = 9 |
| Requests | 0 new (the pass and sweep run today) | 0 | 0 |
| Log lines | 1 per refused share | refusals x 1 | 1 |

1. **Fits the plan limit today?** `shared hours a month x watchers x 0.36 GB` + what calls use now, against 50 GB. With D3's limit of 10 people: 15 such hours = 48.6 GB, so it does not fit for heavy use. The builder records "fits" or "does not fit".
2. **Fits at 10x?** No on the free plan. On Ship: 250 GB included, then $0.12 per GB; one hour with 90 people costs at most 32 x $0.12 = $3.84.
3. **If not:** LiveKit Ship, from $50 a month (registry row). It is a founder decision (D3).

## Rollback Strategy

Remove `screen_share` from the pass and hide the button. People already in a call keep the permission until they leave, so the sweep ends running shares.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A share eats the month's free data | MITIGATE | Size limit, the count, and the existing refusal at 90% of the month |
| A changed app sends more data than counted | ACCEPT | Size is checked by the sweep; the month's refusal at 90% leaves room |
| The count misses shares between sweeps | ACCEPT | One minute at most per share |
| Text too blurred on 720p | DEFER | Check with a real document; 1080p costs about three times as much |
| Someone shares private content by mistake | ACCEPT | Browser chooser, visible stop |
| P1767, P1772, P1776 and the people list touch the same screen | MITIGATE | Build last, on a main that holds them |

**Non-Goals**
- Do NOT share sound, or a phone's screen.
- Do NOT record, draw on, or remote-control a screen.
- Do NOT change how calls are joined or the pass's other rules.
- Do NOT add a host control over who shares.

## Acceptance Criteria

- [x] On a computer, sharing a window shows it to the other person within 5 seconds; stopping in our button, and stopping in the browser's bar, both end it for everyone. Founder two-window test on TEST, 2026-12-08: yes.
- [x] The other person receives a picture 1280 wide (from a source at least that wide), and the founder can read a shared document with 14px text in the pictures. Cap to 1280x720 asserted in p1780-call-share.test.ts; founder saw shared text readable, 2026-12-08.
- [x] A phone has no share button and shows the share, in both directions, without cropping. No-button and phone-viewer cases in p1780 tests; founder saw a phone-sized window show the share uncropped, 2026-12-08.
- [x] A second share follows D2. Founder test 2026-12-08: the second share replaced the first.
- [x] A watcher can still ring their bell while someone shares during a round. Phone and wide round stage tests keep the tile listening props during a share. `[post-deploy]` ring the bell in a real round on prod.
- [x] Sharing a tab's sound is not possible, also by a direct publish with the pass. Tests: capture asks no sound; the pass never carries screen_share_audio (handler.test.ts).
- [x] A pass for a call that is too large has no `screen_share` source, and a share in a call that grows over the limit ends within 2 minutes. Handler and sweep tests (106 passed). `[post-deploy]` watch one over-limit call end its share on prod.
- [x] Two people play a whole round to 10/10 while a third shares, at 375x667, 667x375, 320x640, 768x1024 and 1280x800: cards, number, `Submit` and `End round` stay usable, and starting or stopping the share does not change the round. Round-during-share stage tests (stays mounted, phone and wide rounds). `[post-deploy]` one real three-person round at these sizes.
- [x] With a share on, the data count grows by 6 MB a minute for each other person in the call; with it off it does not. Sweep sends the share per person (sweep.test.ts); the per-minute rate is in the migration. `[post-deploy]` read the count before and after one share on prod.
- [x] A hidden tab stops receiving the share. Adaptive streaming is on in call-config.ts, which pauses video in hidden tabs. `[post-deploy]` confirm with the data count on prod.
- [x] Cancelling the chooser leaves the call as it was. Leaving the call ends the share. Cancelled-chooser test in p1780-call-share.test.ts; founder test 2026-12-08.
- [x] Calls without a share look the same as before at all four sizes. "No share" stage tests (34 passed).

## Pre-deploy Checklist

### Deploy commands
- [x] The call-pass function and the data-count migration are deployed before the button appears. `/push` applies the migration before the push (step 2.5) and deploys the stale function (step 7). `[post-deploy]` on prod, one share between two accounts appears and is counted.

## Related

P1711 (calls) · P1746 (event meetings, 90 people) · P1767 (round layout) · P1776 (one-on-one tiles).

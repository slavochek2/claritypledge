---
status: all-done
type: story
rank: 381
workstream: events
created_date: '2026-12-04'
tags: [calls, chat, meeting-room, devices]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1711
  - p1746
  - p1767
  - p1748
spec_review_hash: 6eaafc884a1232bef06c7e1d14031c820b380619940c8ee5723a7016a598ee64
spec_review_vendors: [gemini]
completed_at: 2026-12-04
---

# P1777: Choose your microphone, camera and speaker, see who is in the call, and rejoin after leaving

## Problem

**Situation:** Our calls and event meetings use whatever microphone, camera and speaker the browser picks. Tiles show names that lead nowhere. When you leave, the call screen goes away.

**Complication:** Someone whose browser picked the wrong microphone or speaker cannot take part and has no way to fix it in the app. Nothing in a call opens a person's profile. Someone who leaves by accident must find the way back alone.

> "for camera and audio maybe selection of sources audio and video sources otherwise not everybody would be able to access"

> "it has both for output and input that's cool … I don't think we need like blur and so on but we do need probably selection right"

> "at the top we have people … and that is cool because then I can go to their profile links … otherwise how do I go to the profile of the person who is in the meeting"

> "the success screen when ending, there is a rejoin button and so on. So that's cool. And then there is a countdown."

**Question:** How does a person fix their own sound and picture, see who is here, and come back, without leaving the call?

## Appetite

Blast radius: medium. Every call shares this screen, and the microphone is shared with transcription. Reversibility: high; browser code only. Decision density: low.

## Decisions (founder, 2026-12-04: "the rest, I guess, is approved")

- **D1:** choose microphone, camera and speaker, before joining and during the call. No blur.
- **D2:** a people list with a link to each person's profile.
- **Kept (decision log 2026-12-02, P1746):** the event lobby stays minimal, with `Join meeting` and `Back to event`. The device arrows sit on the microphone and camera buttons it already has; no other button is added, and there is still no call connection while waiting.
- **D3:** a screen after leaving, with Rejoin and no countdown. A countdown could move someone away before they rejoin.

## Invariants

- **A chosen device is a wish, never a requirement.** If it is unplugged or refused, the browser's default is used. Today's code opens the microphone with no device id on purpose: an unplugged microphone's old id makes the request fail (`src/lib/audio/mic-owner.ts`; decision log, USB-C microphone entry). When joining, ask for the remembered device as "ideal", never "exact", and try once more without it if the request fails. Only a switch made by hand during a call asks for exactly that device and has no fallback, because a fallback could show a camera the person did not choose.
- **One microphone for the whole tab.** The call and the transcript each use a copy of the same microphone (2026-11-17, P1688). Changing it changes both, with no silent copy left behind. The transcript does not stop.
- Changing a device never unmutes anyone and never turns a camera on.
- Lists read only people already in this call. No new server read decides who is in it.

## Solution

1. **Device choice.** A small arrow beside the microphone and camera buttons opens that list, in the event lobby, on the ringing screen and in the call. The microphone menu also lists speakers and shows a live sound level for the chosen microphone. The current device has a check mark. The browser gives device names only after permission. Before that the menu shows one line and a button that asks for it; nothing is asked until it is pressed. The sound level opens the microphone only while the menu is open, and closing the menu or leaving the lobby turns it off again (unless the call itself uses it). With one device only, the menu still shows its name. On phones where an arrow beside each button would not fit, one control opens all three lists in one sheet; every control stays at least 40px.
   - **Speaker** appears only where the browser can switch sound output. Elsewhere it is left out, not shown greyed.
   - **Switching in a call** opens the new device first, then swaps it in, so a failure leaves the old one working. If it fails, the old one stays selected and the existing microphone or camera notice says so.
   - **Plugging in or out** refreshes the list. When the microphone in use goes away, today's behaviour stays: the notice says so and its button opens one again (it does not reopen by itself, so nobody is heard by surprise). It uses the default device if the chosen one is gone. The list must stay reachable then, although the mute button is hidden.
   - **Remembered on this device only**, in the browser. Never sent to the server.
   - Phones show what the browser lists. Two cameras on a phone are two entries.
2. **People list.** A people button with the count sits at the top of the call. It opens a list in the side panel (full height drawer on a phone) with a search field. Each row: photo, name, "You" for your own, and whether their microphone is off. The row opens `/p/{slug}` in a new tab, so the call goes on. Someone with no profile address has no link. Addresses come from the public profile read the app already uses for people in a chat; no new table access. Someone whose profile that read does not return has no link. People who join or leave appear or go at once, from the call's own list of tiles. One row per person.
   - In a one-on-one call the same button lists two people.
   - Opening the list replaces the chat panel; closing it goes back to what was open. During a round the round stays open behind it.
3. **After leaving.** Pressing Leave shows a small screen: the words that you left, `Rejoin` (the one filled button), and the way back that exists today (the event, or the chat). It stays until the person acts. `Rejoin` joins the same call with the microphone and camera as they were (today a join always starts with the camera off, so this is new). Once the app knows the call has ended, from the chat's own live call state or at the latest from pressing `Rejoin`, the existing "This meeting has ended." shows and no `Rejoin`. The screen belongs to the call screen, not to the call's idle state, so signing out or leaving the page never shows it.
   - Shown only when the person pressed Leave. Every other ending keeps its own screen: removed, time limit, connection lost, joined on another device, ended by the server.
   - A one-on-one call: Leave is `End call` and ends it for both (P1711), so there is no `Rejoin` and no new screen.
   - Waiting on this screen keeps no connection to the call and no microphone or camera open.
   - Text: [FOUNDER DECISION: the line on this screen. Recommended: "You left the meeting", and "You left the call" outside events.]

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Profile addresses: 1 read per opening of the people list, for people not already loaded. `Rejoin`: 1 read of the running call (it refuses to start a new one), then 1 pass, as any join | `(list openings + rejoins) / 730 per month` | Feature: 5 list openings + 5 rejoins (each 1 read + 1 pass) + 5 status reads after Leave = 20. Fixture: 2 first joins, 2 users created and 2 deleted, the org and chat set up and removed (about 8). Total about 28 (counted from `e2e/p1777-call-devices-people-left.spec.ts`). Lobby lane (`e2e/p1777-lobby-mic.spec.ts`): fixture 8 (2 users created, 1 event, 1 RSVP insert, 1 sign-in, 1 chat-list read, 1 switch-on, 1 allow insert) + cleanup 6 (2 call writes, 1 allow delete, 1 event delete, 2 users deleted) + feature 6 (2 room reads, 2 joins of 1 read + 1 pass each) = about 20. Both lanes: about 48 |
| Egress | 1 KB per person in the list, at most 90 people = 90 KB | `openings x people x 1 KB` | 5 x 2 x 1 KB = 10 KB |
| Log lines | 1 per failed read, no retry | failures x 1 | 0 |
| Call minutes | 0 new: switching a device keeps the same connection; the leave screen holds none | 0 | 2 people x 5 minutes = 10, plus the lobby lane's 2 people x about 1 minute = 2; about 12 |

1. **Fits the plan limit today?** `openings per month x people x 1 KB` against 5 GB, and call minutes unchanged against 5,000 (Build plan row). **Fits.** As built, a list opening reads only people not already loaded (the chat's own author list counts as loaded), at most once per opening, no retry. A generous month of 500 openings x 20 people x 1 KB = 10 MB, 0.2% of 5 GB. Call minutes: 0 new (a device switch swaps the track on the same connection; the leave screen holds none; Rejoin is one pass, as any join).
2. **Fits at 10x?** Same formula, openings times 10. **Fits.** 100 MB, 2% of 5 GB; call minutes still 0 new.
3. **If not:** Supabase Pro, from $25 a month; LiveKit Ship, from $50 a month.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A switch leaves the transcript on the old microphone | MITIGATE | Both copies are replaced together; tested with sound from two fake devices |
| A remembered device was unplugged | MITIGATE | Wish, not requirement; default used |
| Some browsers cannot switch speakers | ACCEPT | Not shown there |
| A rejoin shortly after leaving counts as a new pass | ACCEPT | The existing limit on passes answers as today |
| Profile link takes a phone user out of the app | ACCEPT | New tab; what a hidden call tab does today does not change |

**Non-Goals**
- Do NOT add blur, backgrounds, noise settings or a separate settings page.
- Do NOT add host controls (mute others, remove people) to the list.
- Do NOT add a countdown or move anyone automatically after leaving.
- Do NOT store devices on the server.
- Do NOT change who may join or how a call ends.

## Acceptance Criteria

- [x] With two fake microphones, choosing the other one during a call is heard by the other person within 3 seconds, and the transcript keeps running on it. The same before joining, in the lobby. — **In-call: E2E (all live audio on the target device after a switch). Lobby: e2e/p1777-lobby-mic.spec.ts — the chosen mic is the only one requested at Join and B hears A within 3 s. Limit: Chromium's fake mics report `default` for a preferred (`ideal`) device, so the live track's device id cannot be checked there; `ideal` is kept on purpose so a missing remembered mic falls back to the default.**
- [x] With two cameras, choosing the other changes the picture on both screens; a camera that is off stays off.
- [x] A remembered microphone that no longer exists: joining works on the default, with no error screen.
- [x] A switch that fails keeps the old device working and still selected.
- [x] A muted person stays muted after switching.
- [x] In the lobby, before permission, the menu asks only when its button is pressed. After closing the menu no microphone is open.
- [x] Unplugging the microphone in use shows today's notice; choosing another from the list, or the notice's button, brings sound back.
- [x] Where the browser cannot switch speakers, the speaker list is absent.
- [x] The people list shows everyone in the call, updates when someone joins or leaves without a reload, finds by name, and each row opens that person's profile in a new tab while the call continues.
- [x] With a round open, opening and closing the people list leaves the round as it was. — **Bug found and fixed: the list unmounted the round (its open search was lost). Now hidden, not unmounted. src/tests/p1777-people-during-round.test.tsx, desktop and phone, failed before the fix, passes after.**
- [x] After Leave, the screen with `Rejoin` is still there after 2 minutes, holds no connection, microphone or camera, and `Rejoin` returns to the same call. When the call ends while the screen is open, `Rejoin` goes away without a reload.
- [x] Each other ending keeps its present screen.
- [x] At 375x667, 320x640, 768x1024 and 1280x800: menus, list and leave screen fit, every control is at least 40px high, and the menus work by keyboard.

## Done-When

- [x] The Cost Budget verdicts are filled in.
- [x] Before and after pictures at four sizes are shown to the founder. — **Founder chose a live check instead: tested the call screen in Chrome on the TEST event room (round + people list + Chat, phone size), then said "ok ship". The four-size E2E pictures (menu, people, left) were also sent as attachments.**

## Related

P1711 (calls) · P1746 (event meetings and lobby) · P1767 (build after it is on main) · P1748 (guests; their rows will have no profile link).

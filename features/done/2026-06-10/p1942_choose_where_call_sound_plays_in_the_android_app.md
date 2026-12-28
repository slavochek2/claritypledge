---
status: all-done
type: story
rank: 471
workstream: calls
created_date: '2026-12-27'
tags: [calls, android, audio, bluetooth]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 195c85c91ec97bffc14238bca4c78c48ac1b9f74da53bde93f2acaa693e1b868
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-28
---

# P1942: In the Android app, choose where a call's sound plays, separately from the microphone

## Problem

**Situation:** In a call on an Android phone, More → Devices lists microphones and cameras, and no speakers. The speaker list appears only where the browser can switch sound output (P1777), and P1857 measured on a Galaxy S22 Ultra that Chrome on Android cannot.
**Complication:** The founder wants to hear a call in a Bluetooth headset while speaking into a wireless microphone (Hollyland Lark M2) whose receiver sits in the phone's USB-C port. Nothing on our side offers that.
**Question:** Can our Android app play call sound in the headset while the USB microphone stays the microphone, and if so, how does a person choose it?

> Founder, 2026-12-27, verbatim: "i like to have audio out on bluettoht headset and audio in via microphone that i connect hollyland lark m2 on my phone … i cant change the audio out and mic separately?"

> Founder, earlier (P1906), verbatim: "I want to be granular on where I get my audio input and output: output on my Bluetooth headphones if connected, input on a Bluetooth microphone."

## Appetite

Blast radius: normal. A mistake can send any app call's sound to the wrong place, so the app changes nothing until a person picks an output. Reversibility: medium, the app part needs a Google Play release, the page part does not. Decision density: low, one founder call after the trial if the two cannot be separated.

## Solution

**Part 0: the trial. Nothing else is built until it is answered.** A build of the test app (`apptest`, installed beside the real app) on the founder's S22 Ultra, with the headset and the Lark connected. During a real call it moves the sound between outputs and records, for each step: what was asked and through which API, the output Android reports, the input Android reports for the active recording (`AudioManager.getActiveRecordingConfigurations`), and what people hear.

Android's report alone is not proof. **The tap test decides which microphone is live:** the founder taps the Lark, the headset and the phone's bottom edge in turn, and the other side says which tap is loud.

Before any routing, the trial checks two things: that the Lark appears in the web view's microphone list as its own entry, and whether Android also counts its receiver as an *output*. The receiver has no speaker, so sound sent there is silence.

Three parties can steer the sound, and the trial must say which one wins:
1. Android's calling system (Telecom). The app already places each call there as a self-managed call (`OngoingCallService`, `CallConnection`), so it may own the route. Its own route calls (`requestCallEndpointChange` on Android 14+, `setAudioRoute` before) are tried first.
2. The web view, which makes its own choice when it opens the microphone. On this phone it listed microphones as "Speakerphone" and "Headset earpiece" (P1857), which look like routes rather than microphones. Hypothesis, not checked. Opening the Devices menu also opens the microphone for its level meter, so the trial opens and closes the menu during the call.
3. Our own request through `AudioManager.setCommunicationDevice` (Android 12+), tried second.

**Part 1: the menu, if the trial passes** (what was built is under "As built")**.** Inside the Android app, More → Devices gains the Speaker list that computers already have: the connected headset, the phone's speaker, and the earpiece. The page asks the app for the outputs and the choice through the existing `StoreShell` bridge. The check mark shows the output Android reports as in use, not the one asked for. The list follows devices as they connect and disconnect, told by the app, since the web view's own device event may not fire for it.

- **Today's menu cannot show the real output:** it passes no in-use speaker and falls back to the remembered one, then the first (`DeviceMenu.tsx`, `selectedId`). In the app, an unknown output shows no check mark.
- **The choice lasts for the call.** It is not remembered for the next one, and the app gives the route back to Android when the call ends.
- **In the call only.** The same menu also opens in the event lobby and while ringing, before the app has a call to route; there the Speaker list stays hidden.
- **An output with no speaker is not offered**, and sound never falls back to it.

An app version without this part, or a phone whose Android offers no way to choose, shows no Speaker list, as today.

## Decision Criteria

Judged on the S22 Ultra in a two-person call, from Android's own report plus what the founder and the other side hear.

0. **The control must read correctly first.** With the Lark unplugged, the report must name a different microphone and the tap test must agree. If not, the trial is invalid: fix the measuring and repeat, no verdict.
1. **Sound in the headset and the Lark still live, for 5 minutes, and again after switching output away and back** → build Part 1.
2. **Moving the sound also moves the microphone, but choosing the Lark again restores it and it then holds as in 1** → build Part 1, with the page choosing the microphone again after each output switch.
3. **Anything else** (the Lark is not listed, the headset cannot be chosen, the web view takes the route back, or the pair does not hold) → stop. Bring the founder the alternatives with what each sounds like: play the call to the headset as media, or offer the speaker choice without a separate microphone.

The trial also records which of the three parties set the final route, because Part 1 is built on that one.

## Trial results (2026-12-27)

S22 Ultra, Android 16, web view 159, test app with the debug probe, a Bluetooth headset, and the Lark M2 on USB-C. Android lists the Lark as an input only. The web view does not list it by name.

**Without a call**, each entry of the web view's microphone list is a pair, not a microphone:

| Entry | Microphone recorded | Sound |
|---|---|---|
| Speakerphone | the phone's | phone speaker |
| Headset earpiece | the Lark | phone earpiece |
| Bluetooth headset | the headset's | the headset |

Asking Android for the headset with the Lark open (`setCommunicationDevice`) moved the microphone too, and within 3 seconds the web view had put both back.

**In real two-person calls** (`e2e/p1942-phone-route.spec.ts`), all as Android reported it:

| Step | Microphone | Sound |
|---|---|---|
| As today, headset connected | headset | headset, call quality |
| Telecom asked for the speaker | phone | phone speaker; held for the 8 s watched |
| Microphone opened without voice processing, call still in Telecom | headset | headset, call quality |
| The same, Telecom told earpiece | the Lark | phone earpiece |
| **The same, call taken out of Telecom** | **the Lark** | **headset, as media** |

The last row held for about 45 seconds, and the other side received sound (loudest sample 0.36).

**Verdict: 3.** As a phone-type call the two cannot be separated: Telecom owns the route and moves both. The first alternative, playing the call to the headset as media, works, at these costs: the call is no longer in Telecom, so an incoming phone call no longer puts it on hold by itself (P1738 Solution 6; since built another way, see "As built"), and the browser's echo and noise removal are off.

**Not proven in the trial:** the tap test (one attempt gave no usable reading), the control of criterion 0 with the Lark unplugged, 5 minutes in a call, sound delay in the headset, and what an incoming phone call does. The build's results below settle the tap test and the 5 minutes; with the Lark unplugged, Android then reported the phone's own microphone in the same steps.

**Founder decision, 2026-12-27: "yes"**, build it: the Speaker list, and headset sound with a separate microphone, at those costs. The costs apply only while a person uses the split.

## As built (2026-12-28)

- **Lists.** In a call in the app on Android 12 or newer, More → Devices shows the app's own microphone and speaker lists, with the check marks on what Android reports in use. They replace the web view's list, whose entries are routes. Older apps, older Androids and browsers keep today's menu.
- **Ordinary picks** go through Telecom, which moves sound and microphone together: the headset with its own microphone, the phone speaker or the earpiece with the phone's.
- **The split** is the headset with any other microphone. The page lets the microphone go completely, opens it without voice processing, and the app takes the call out of Telecom. Any other output ends the split.
- **The Lark works only with the headset.** With the phone speaker, Telecom uses the phone's microphone, and picking the Lark there shows the error.
- **Another call during the split.** Telecom no longer holds the Clarity call, so the app watches Android's audio mode: a phone call by its own mode, another app's call (WhatsApp) by the shared call mode while our raw microphone is open.
- **Which microphone a split gets is Android's choice:** a plugged-in one comes before the phone's own. Picking the phone's microphone while the Lark is plugged in is refused with the menu's error, and the Lark stays.
- **During a switch** the other side hears silence for up to about 5 seconds. When no microphone opens again, the call says that the microphone is lost, as it does today.
- **A microphone remembered from the web view's list is forgotten** by a pick here: its entry is a route and would pull the sound to itself.
- **The route is given back** by leaving Telecom at the end of the call; the app never sets a route of its own outside it.
- **A refused pick** that changed between split and ordinary goes back to where the call was. Every refused pick shows the menu's error, and the check marks stay on what Android reports. **A lost headset** ends the split on the phone's own parts.

## Results of the build (2026-12-28)

Same phone, headset and Lark, in real two-person calls, picking from the menu.

| Check | Result |
|---|---|
| Lark and headset held | 20 of 20 readings over 5 minutes |
| Split, phone speaker, headset, repeated | 10 of 10 rounds, 2 to 5 s a switch (phone's microphone in the Lark's place). Before the last fix 2 of 5 returns to the speaker were refused |
| Tap test, loudest sample at the other side | Lark 1.0, headset 0.65, phone's edge 0.33 |
| Heard by the founder | split: only the headset; phone speaker: only the phone; ordinary headset call: only the headset, 5 of 6 |
| Bluetooth switched off during the split, before the last fix | 4 of 5 times the sound and microphone moved to the phone's own by themselves. Once nothing recorded afterwards and the other side received 0, even with the Mac speaking beside the phone |
| The same, after the fix | 2 of 2: the phone's microphone recorded. Once the Mac spoke, and the other side received 0.30 (0 in the quiet before it: the phone's noise removal). The headset did not reconnect by itself, so there were no more rounds |
| The Mac speaking beside the phone, loudest sample at the other side | split (Lark) 0.52 against 0.016 quiet; phone speaker 0.50 against 0.12 quiet |
| "Phone microphone" picked with the Lark plugged in | refused, the error shows, the Lark stays |
| Lark switches after the last change | 12 of 12, none taken for another call |
| Another app's call during the split (Chrome opening a processed microphone, which uses the same call mode as a calling app) | Clarity held at once: its sound off, the other side received 0. 16 s later the call ended, and the sound, the Lark and the headset came back |

**The fault behind the silent call is likely, not proven:** the open menu's level kept the old microphone open under the new one after each lost headset (2.7 s until the new one opened, 0.7 s since). It now lets go first, and a microphone that does not open is tried again, at most twice (added to the page after the phone check, proven by automated tests only).

**Unexplained:** once, after picking the headset's microphone while on the phone speaker, the founder heard no voice. The same step was heard 2 of 2 times afterwards.

**Not tested:** a real phone call or a real WhatsApp call during the split (the test phone has no SIM and no WhatsApp in its main profile), sound delay in the headset, the screen locked during the split, a wired headset, other phones.

**Known limitations** (small, from the last review round, written down and not fixed):
- When some part of the page refuses to let its microphone go, a pick fails and the "no voice processing" setting can stay on until the next pick or the end of the call.
- While Android names no output, another microphone cannot be picked: the error shows.
- If Android named no output at all after a lost headset, and reported nothing later, the call would keep the microphone without echo removal while on the phone's speaker. Not seen on the phone.
- Another app's call answered in the few seconds a switch takes may make the switch fail instead of holding Clarity at once (not reproduced).

## Invariants

- Choosing an output never mutes, ends or drops a call.
- A headset that disconnects mid-call never leaves the call silent: sound moves to an output that exists, and the list shows which.
- Answering another call still holds the Clarity call, and ending it resumes with sound: through Android's calling system where it accepted the call (P1738 Solution 6; P1934 covers when it did not), and during the split through the audio mode (see "As built").
- Only the trusted page can ask the app to change the route (P1738 Solution 9).
- A person who never picks an output hears calls where they hear them today; a route picked in one call never carries over to the next call or another app.
- The new app with the old page, and the old app with the new page, both behave as today.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The web view changes the route back after we set it | MITIGATE | Part 0 decides; the check mark shows the real output |
| In a call the headset's sound is of phone-call quality, not music quality | ACCEPT | Normal for calls; noted in the trial, and it matters for alternative 3 |
| Bluetooth names need an extra Android permission | MITIGATE | The app asks for none today. Part 0 records whether names are readable without one; if not, the list says "Bluetooth" and no permission is added without the founder |
| Other phone makers behave differently | DEFER | Checked on the S22 Ultra; reports from others open a bug |

**Non-Goals**
- Do NOT change calls in Chrome on Android, on iPhone or on computers.
- Do NOT release to Google Play. That needs the founder's separate yes.
- Do NOT change which microphone a call uses by default.
- Do NOT fix the call guards of P1934 here.

## Cost Budget

The trial uses real test calls. Adds no timer, retry or per-user traffic.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 0 new requests x 1 = 0 | 0 | 6 trial calls x the requests of one ordinary call |
| Egress (bytes) | 0 | 0 | audio only, 60 minutes x 60 s x 4 KB/s (32 kbit/s, assumed) = 14.4 MB |
| Log lines | 0 | 0 | 0 on the server; the report stays on the phone |
| Service unit | 0 | 0 | 6 calls (control, Telecom route, `setCommunicationDevice` route, menu opened mid-call, phone call answered, one repeat) x 2 people x 5 minutes = 60 participant minutes, once, on our own TEST call server (no per-minute fee) |

Fits today and at 10x: the feature adds nothing per user, and the trial is one-off. Upgrade: none needed.

## UX Notes

- **No headset connected:** the list shows the phone's speaker and earpiece.
- **Choice failed:** the existing "device" error line of the menu; the check mark stays on the real output.
- **No microphone permission (listening only):** no Speaker list, as the menu works today.
- **Headset disconnects:** it leaves the list, and the check mark moves.
- Names: the device's own name when Android gives it (it did, without a permission), else "Bluetooth", "USB microphone" or "Headphones"; the phone's own parts are "Phone speaker", "Earpiece" and "Phone microphone". Confirmed by the founder, 2026-12-28.

## Acceptance Criteria

These apply: the verdict was 3, and the founder chose to build the first alternative (2026-12-27).

- [x] In a call in the Android app, with a Bluetooth headset and a USB microphone connected, a person opens More → "Mic, camera, speaker" (called Devices in this spec) and picks each separately, hears the call in the headset, and the other side hears a tap on the USB microphone louder than one on the headset or the phone.
- [x] Switching to the phone's speaker and back works during the call: the call stays connected and both sides still hear each other.
- [x] Turning the headset off mid-call: the call is still heard, and the list shows where.
- [x] A phone call answered during a Clarity call, then ended: the Clarity call's sound comes back. Shown with an imitated call on the phone, which has no SIM; accepted by the founder as enough to release, 2026-12-28.

## Done-When

- [x] The trial's readings (one row per step: asked, API, reported output, reported input, tap test, heard), the control run and the verdict are written here.
- [x] Automated tests show that the app's outputs appear with the real one checked; an old app shows no Speaker list and no error; a refused choice shows the error and keeps the check mark on the real output; the route is given back when the call ends.
- [x] Without the app and without `setSinkId`, as in Chrome on Android today, no Speaker list appears.

## Related

- [P1906](../../p1906_phone_camera_view_and_bluetooth_in_calls.md): measures Bluetooth headphones on the phone; the trial here answers its Android app half
- P1857 R4 (measured microphones and cameras), P1777 (the device menu), P1738 (the app, its call service and bridge)
- [P1934](../../p1934_app_call_guards_read_the_service_not_the_call.md): when Android refuses the call service, the call is not placed with Telecom, so the route may have a different owner

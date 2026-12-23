---
status: backlog
type: task
rank: 901
workstream: calls
created_date: '2026-12-23'
tags: [calls, android, camera, bluetooth]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
---

# P1906: On a phone, compare the call's camera view with WhatsApp, and check Bluetooth earphones

## Problem

**Situation:** Two checks of P1857 (R3, R4) are left over. The founder saw their own camera look zoomed in on the phone compared with WhatsApp, and wants to choose the microphone and where sound plays, for example Bluetooth headphones. P1857 fixed what its screen did wrong: your small picture now has the camera's own shape, and all four cameras of the phone can be chosen.
**Complication:** What remains needs the founder's phone, WhatsApp and Bluetooth earphones, and is not a fault of the call screen P1857 ships.
**Question:** Does a call still show less of the room than WhatsApp from the same spot, and what does Devices do with Bluetooth earphones, in Chrome and in the Android app?

> Founder, verbatim: "On mobile my own camera is zoomed in… On WhatsApp I see everything, it's zoomed out. On Clarity it's in my face."

> Founder, verbatim: "On mobile specifically, I want to be granular on where I get my audio input and output: output on my Bluetooth headphones if connected, input on a Bluetooth microphone. Will we be able to do that, or not yet?"

## Appetite

Blast radius: low, measurements only. Reversibility: nothing to undo. Decision density: one founder call, only if the camera's shape should change.

## Approach

1. **Camera.** The founder takes one picture in WhatsApp's video call and one in ours, same phone, same spot, upright. Compare how much of the room each shows. Already measured in P1857: we ask for at most 640 x 360, and upright 360 x 640 shows the full height and three quarters of the width that 480 x 640 shows at the same zoom.
2. **Bluetooth.** With earphones connected, in Chrome and in the Android app: what Devices lists, whether choosing a microphone works, and where the sound plays. Already measured in P1857 without earphones: "Speakerphone" and "Headset earpiece" can both be chosen, and Chrome on Android gives a site no way to choose where sound plays.

## Decision Criteria

1. If our picture shows clearly less of the room than WhatsApp's, the founder decides whether to ask for a 4:3 camera shape. That changes the data each camera sends (P1711 D5), so it comes with the cost measured. If not, nothing changes.
2. A Bluetooth microphone that is listed and does not work when chosen is a bug and gets its own report. If the browser offers no choice, the answer is "not in the browser", and routing sound in the Android app's own code is a separate spec.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| One phone does not stand for all | ACCEPT | It is the phone the report came from |

**Non-Goals**
- Do NOT change the camera's shape or size here.
- Do NOT change how a computer's wide picture fills a phone.

## Done-When

- [ ] Both pictures compared, the difference written here, and the founder's answer recorded if there is one to give
- [ ] What Devices lists and does with Bluetooth earphones written here, for Chrome and for the Android app
- [ ] The founder has a plain answer to "can I choose my headphones?"

## Related

- [P1857](p1857_calm_call_screen_phone_and_desktop.md): R3 and R4, with the measurements so far
- P1806 (archived): an upright phone's picture on a desktop

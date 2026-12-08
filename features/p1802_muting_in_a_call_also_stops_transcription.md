---
status: in-progress
type: story
rank: 393
workstream: live
created_date: '2026-12-08'
tags: [calls, transcription, privacy, mute]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 9d25e86943439116d846b3d06f5bfb1400f75bfceb0ba3b03a77659dc364e725
spec_review_vendors: [gemini, openrouter]
---

# P1802: Muting yourself in a call also stops your voice being transcribed

## Problem

**Situation:** In a call, one person can start transcription for everyone, and each device records
its own microphone (P1711, `call-auto-transcribe.ts`). A person who is **already muted** is not
joined automatically: they join once they unmute (`call-auto-transcribe.ts:233`). But **pressing
Mute does not stop a transcript that is already recording them.** The P1688 invariant says so:
*"Leaving or muting the call never stops or silences the track capture records"*. It was proven by
e2e case S1 ("with A muted in the call, A's transcript keeps arriving") and asserted in
`src/tests/p1688-use-call.test.ts` ("muting and leaving the call never ends or silences the
recorder's track"). P1711 left the question open for the founder: *"should Mute also pause a
transcript that is already running?"*

**Who is still recorded while muted today:** the person who started the transcript; anyone who
joined it and then muted; anyone whose transcript was running before the call started.

**Complication:** People expect Mute to mean nobody hears them, including the AI. This surfaced while
designing video recording (P1799), whose rule is "muted means not recorded".

> Founder framing, verbatim: *"i think maybe muting should also be muted from trnascription?
> otherise its a loop whole - can be part of the same spec i guess?"* (2026-12-08; then agreed to a
> separate spec so the fix ships ahead of P1799.)

**Question:** How do we make Mute in a call stop that person's voice reaching the transcript, on
every path, with nothing sent while muted?

## Appetite

- **Blast radius: medium.** Every call with transcription, and it **reverses a founder-approved
  invariant** (P1688; answers P1711's open question).
- **Reversibility: high.** Code only, no data change.
- **Decision density: low.** The founder decided the direction above.

## Solution

- **Mute pauses that person's transcript; unmute resumes it.** It uses capture's existing pause,
  which sends and archives nothing while paused (`room-capture-context.tsx`, D3/D13). So no silent
  audio reaches the transcript service or the bucket, and nothing is billed while muted.
- **Every capture that records this person while they are in a call**, however it started: the
  starter, a joiner, and a transcript running before the call. The tab that actually records may not
  be the tab holding the call, so the pause reaches that tab too.
- **The mute is taken at the press**, not after the call engine confirms it. Speech during the
  engine's wait must not leak.
- **Starting or joining while muted starts paused.** No new microphone copy (after a switch, an
  unplug recovery, Reconnect, a resume or a tab takeover) records while the person is muted: the
  pause holds, whichever track arrives.
- **Leaving the call while muted:** a transcript that started in that call stops with the call
  (existing rule). One that runs on after the call resumes, and the bar says so.
- **The "no sound" warning (P1388)** does not fire while paused for mute, and its clock restarts on
  unmute, so it does not fire the moment someone unmutes.
- **The bar says so.** While muted, the person's own bar reads
  [FOUNDER DECISION: copy, e.g. "Muted, not transcribed"]. Others see nothing new.
- **The tests that assert the old rule are rewritten to the new one:** e2e S1 in
  `e2e/p1688-calls.spec.ts` and the "muting and leaving…" case in `src/tests/p1688-use-call.test.ts`.
  Leaving the call keeps its existing behaviour.

## Invariants

- **Muted in a call means nothing of that person is sent to the transcript.** This holds on every
  path above, from the press until unmute.
- **One microphone opening per tab** for the call and capture (P1688). Pausing never opens or closes
  the device.
- **Capture's rules hold:** re-check the world after every await, and never reopen a lost mic on
  its own (decisions.md 2026-10-02 [technical], P1388).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A path that hands capture a fresh, switched-on copy while muted (`mic-owner.ts:43`) records again | MITIGATE | The pause holds regardless of the track. An AC covers each path |
| The mute and capture states live in different parts of the app (call provider vs capture provider) | MITIGATE | The mute choice is published at the press to where capture reads it, including the tab that records |
| Speech in the slice that straddles the press reaches the transcript | ACCEPT | It was said unmuted. Nothing after the press is sent |
| Each mute and unmute flips a pause, adding a few heartbeat requests | ACCEPT | Same cost as a pause today |

**Non-Goals**
- Do NOT change who can start or stop transcription for others.
- Do NOT change what leaving the call does to a transcript.
- Do NOT build anything for video recording (P1799).

## Acceptance Criteria

- [x] In a two-person call with transcription on, the person who mutes (starter, and separately a
      joiner) sends no slice from the press until unmute (slice watch, as in e2e S1), and has no
      transcript lines for that span. The other person's lines continue
      — Evidence: live e2e S1 (`P1688_LIVE=1`, 3 passed with S1b/S1c at `08698ddf2`; S1 and S1b also
      passed at `292d71432`): "S1 starter muted: none sent from after it; recorder cleared 1 ms after
      the press", "S1 joiner muted: … cleared 0 ms"; the other person's stored lines are asserted
      inside each span. Unit: `p1802-mute-pauses-transcript.test.tsx` (the press stops the tap
      synchronously; nothing sent).
- [x] After unmuting, their lines appear again within the next live slice period
      — Evidence: S1/S1b assert a slice within 13 s + 7 s of the unmute and a stored line after it,
      for the starter, the joiner and the other-tab transcript.
- [x] A transcript running before the call is paused by mute in the same way
      — Evidence: S1's starter starts its transcript before joining; S1b's runs before the call, in
      another tab. Both pass.
- [x] Muted, then each of: mic switch, unplug recovery, Reconnect, tab takeover: still nothing sent
      — Evidence: unit only, `p1802-mute-pauses-transcript.test.tsx` (switchMic, unplug, Reconnect,
      observer takeover while muted: no recorder started, nothing sent); live e2e does not drive these.
- [x] Starting Transcribe while muted starts paused; nothing is sent until unmute
      — Evidence: unit, `p1802-mute-pauses-transcript.test.tsx` ("start while muted") and
      `p1688-use-call.test.ts` (a join that starts muted publishes the mute at once).
- [x] With capture recording in another tab, mute in the call tab still pauses it
      — Evidence: live S1b (call in a second tab of the same browser; "cleared 1 ms after the
      press") and S1c (another tab's mute entry, no call); unit cross-tab tests, including the slice
      gate reading storage before the storage event arrives.
- [x] No "no sound" warning while muted, and none in the first seconds after unmute
      — Evidence: unit, `p1802-mute-pauses-transcript.test.tsx` (no warning while muted; the
      silence clock restarts at unmute).
- [ ] The muted person's bar shows the muted state, in the founder-approved copy
      — Built and shown with the spec's example words "Muted, not transcribed" (`capture-status.ts`,
      `STATUS.muted` and `SHORT.muted`, marked PROPOSED). Screenshots at 1280, 375 and 320 px (S1,
      S1b, S1c) passed visual QA after a layout fix; on a phone the words are cut short ("Muted, not
      tra…" at 375, "Muted, no…" at 320; whole on hover) because the row leaves 108 and 80 px for
      words that need 153. Open: the founder's copy, and whether a shorter phone form is wanted.
- [x] e2e S1 and the unit case are rewritten to the new rule and pass
      — Evidence: S1 rewritten (starter then joiner), S1b and S1c added; 3 passed live. Unit case
      "muting and leaving…" rewritten in `p1688-use-call.test.ts`; full unit suite 19496 passed.

## Related

- P1688 (Invariants: muting never silences capture; reversed here)
- P1711 (call transcription; its open question on mute is answered here)
- P1388 (silence warning), P1799 (video recording: muted means not recorded)

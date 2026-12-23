---
status: in-progress
type: comment
rank: 331
workstream: calls
created_date: '2026-11-28'
tags: [calls, transcription, cost, metered-services]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 8a7707221dc74c3932e71dfb71060b9eeae90e33e6acbb0271e9402f6f439532
spec_review_vendors: [gemini, openrouter]
---

# P1742: Cut the cost of call transcription without losing who said what

## Problem

**Situation:** Since P1711, when one person starts transcription in a call, everyone else in the
call joins automatically. Each person's device sends its own microphone to the transcription
model, so a call's cost is microphones x minutes. At the registry rate for `gemini-3.5-transcribe`
(about $0.005 a minute, `docs/technical/metered-services.md`), that is about $0.30 per person-hour,
so a 4-person hour costs about $1.20.
**Complication:** The cost grows with the number of people as well as the length of the call. Most
people are silent most of the time, but their silence is still sent and billed.
**Question:** Which change lowers the cost per call-hour while keeping exact speaker attribution
and keeping each person's audio on their own device?

> Founder framing, verbatim: "if just one person sends all audio channels and voices from all
> four, does it get cheaper? ... is there a way to make it cheaper without [losing] quality or
> it's a separate later discussion."

Filed for later at the founder's request (2026-11-28).

**Moved up on 2026-12-22.** Transcription becomes part of the plan's meeting hours, with no limit of its own (P1892), so it is the largest cost behind every plan: the cost of a fully transcribed hour grows with the number of people speaking (worked figure in the private notes). Founder: "Not paying to transcribe silence is probably something we can also do as a follow-up spec now."

## Appetite

Blast radius: none in this spec (research only); the follow-up build touches one flow. Decision
density: one founder call (quality against cost, below).

## Approach

Investigate before building. The candidates, with what is already known about each:

1. **Send only while the person is speaking (voice activity gating),** per device, keeping one
   channel per person. Expected to save the most at no cost to attribution. The risk is clipped
   first words and a gate that fails open or closed.
2. **One sender for everyone (founder's question).** A single mono mix is about N times cheaper
   in channel-minutes, but it loses device-owned attribution (decisions.md 2026-09-05: device
   ownership is what makes live attribution free). A multichannel upload that keeps one channel
   per person might keep attribution, if the model bills it below N separate streams. That is
   unverified. Either way one device would hold everyone's audio, which contradicts the privacy
   promise that each device records only its owner. So this option is out unless the founder
   changes the policy.
3. **Cap automatic joins by call size** (for example, at N people, only those who press
   Transcribe are recorded). This saves money by recording fewer people, and it changes P1711's
   behaviour, so it needs a founder decision.
4. **A cheaper engine for the same audio,** a lower-cost model tier or on-device recognition with
   the current model as fallback. Listed so it is compared, not because it is preferred:
   decisions.md 2026-09-05 chose the current engine on quality. Found on 2026-12-22, prices from the
   vendors' pages, none tested on our audio: Mistral Voxtral 3.1 (preview) at $0.0035 to $0.004 a
   minute; Groq Whisper large-v3-turbo at $0.04 an hour, but every request counts as at least 10
   seconds. We send a slice every 13 seconds, so gating shortens slices and can hit that minimum.
   Whisper also invented sentences on short slices in the 2026-09-05 comparison.

## Research Questions

1. What share of a real call's per-person audio is silence? "Silence" means the VAD's speech
   probability is below its default threshold. Measure on at least 5 calls of 20+ minutes with
   3+ people.
2. Does the model bill for silent audio the same as speech? It bills per audio token, which
   suggests yes. Verify on the pricing page and with one billed test.
3. Does browser-side voice activity detection clip the first word? Measure on the founder's
   devices, Android included (decisions.md: Android recognizer starvation when the mic is shared).

## Method (fixed 2026-12-23, before any gate result)

**Audio.** No participant's call is used. The sample is the AMI Meeting Corpus (CC BY 4.0): one headset
track per person and a human transcript with a time for every word. Eight 4-person meetings over 20 minutes:
ES2004b, ES2011c, IS1009b, IS1009c, TS3003b (project meetings), EN2002a, EN2002b, EN2002d (a research
group talking freely). TS3010c is used to choose the gate's settings and is never scored.

**Gate simulated.** Silero VAD v6, 32 ms frames, on the device's own track, keeping today's 13 s cadence.
Each tick sends the voiced parts of the window (with pre-roll and hangover), or nothing. Settings are
chosen on TS3010c, then frozen.

**Arms, same audio** (minutes 10 to 15 of every track): *shipped* (13 s pieces, 1 s lead-in, the real
`dedup.ts`), *gated*, and *shipped shifted by 6.5 s*, which removes nothing and so shows how many first words
change by chance. Two broken gates prove the instrument: one stuck open, one stuck closed. A third with
no pre-roll must score worse than the real one.

**Definitions.**
- *Billed minutes*: all audio sent, lead-in and padding included, full length of every track.
- *Utterance*: the person's own words after at least 1 s without one. *First word*: its first word that
  is not a filler (um, uh, mm, hmm, er, erm, mm-hmm, uh-huh).
- *Lost first word*: right in the shipped arm, not right in the gated arm (missing or changed). This is
  the figure held against 1 in 50. If the shifted control alone passes 1 in 50, the text cannot resolve
  the criterion, and the share of first words whose audio was not sent is reported beside it, both shown.
- *Invented words*: words returned for shipped pieces in which no human transcript has anyone speaking.

**Cheaper engines on the same pieces:** `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite`. Voxtral 3.1 and
Groq need new accounts, so they are not run.

## Decision Criteria

- Adopt gating if it cuts billed audio minutes by **at least 60%** **and** first-word loss is
  **at most 1 in 50 utterances**. Measure on at least 200 utterances, scored against a parallel
  ungated recording made on the same device for the test only. A lost word counts; a lost filler
  ("um") does not.
- Option 2 is not scored unless the founder first changes the privacy policy.
- Option 4 is adopted only if its word error rate on the same sample is within 2 points of the
  current engine.
- If none passes, keep per-device sending. The size cap (option 3) is a founder call, not a
  research verdict.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A voice gate that fails open saves nothing; one that fails closed drops speech | MITIGATE | P1242 shows a silence gate can fail open in production. Test both failure directions before trusting it |
| Clipped first words reduce transcript quality | MITIGATE | Pre-roll buffer; measured by Decision Criteria |
| One sender breaks the privacy policy's per-device promise | ACCEPT as a reason to reject | Only reconsidered with a policy change and founder sign-off |
| Same-room echo makes one device pick up another person | ACCEPT | Already true today; gating does not change it |

**Non-Goals**
- Do NOT ship a change in this spec. It ends in a recommendation; building it is a follow-up spec.

## Done-When

- [ ] Research Questions 1-3 answered with measurements, written into this spec
- [ ] At least one cheaper engine scored on the same sample as the current one, including invented sentences on silence
- [ ] A recommendation scored against the pre-registered Decision Criteria
- [ ] Founder decision recorded: [FOUNDER DECISION: adopt gating, a cheaper engine, the size cap, a combination, or none]

## Cost Budget

| Item | Today | With gating at 60% silence removed |
|---|---|---|
| 4-person call-hour | 4 x 60 x $0.005 = $1.20 | 0.4 x $1.20 = $0.48 |

The live key carries a spend cap (figures kept private). The research itself costs a few
dollars of test calls.

## Related

P1711 (automatic joins, the source of the per-person cost) · P1242 (a production silence gate that
failed open) · P1236 (live per-person transcription engine).

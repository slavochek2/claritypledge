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

## Results (2026-12-23)

Harness: `scripts/p1742-silence-gate-bench.py`. 32 headset tracks, 8 meetings, 1,079 minutes for the silence share;
160 minutes, 7,278 words and 521 utterances for the text. Settings frozen on TS3010c before the scored meetings ran
(pre-roll 0.5 s, hold after speech 1.0 s, shortest piece 3 s).

**1. How much is silence? 56% as recorded; people speak 23% of the time.** The gap is the neighbours: in one room every
headset also hears the others (two meetings show only 23 to 27% silence for that reason).

| Billed audio removed | One room, as recorded (the registered measure) | 4 people, each alone (estimate) | 2 people, each alone (estimate) |
|---|---|---|---|
| Trim: send only the voiced parts | **27.8%** | 62.9% (54 to 70% by meeting) | 39.1% |
| Skip: drop only pieces with no voice at all | 6.7% | 32.7% | 14.6% |

The estimates were added after the settings meeting showed the neighbour problem, and the two-person and skip columns
after the scored savings were seen, so neither was registered. They silence a track only while somebody else speaks
and its owner does not; noise that fools the detector still counts. In a two-person call each side talks about twice
as much, so there is less silence to save.

**2. Is silence billed like speech? Yes for audio, no for text.** 14 s of speech, of a quiet microphone and of digital zero
all bill 350 audio tokens (25 a second). Silence returns no text tokens. So a silent minute costs about $0.0032, not
$0.005, and removing audio saves less money than minutes (Cost Budget below). The price page does not mention silence.

**3. Does the gate clip first words? Not proven either way by the text; rarely by the audio.**

| Arm | Error on the person's own words | First words lost | First words won back | First word's audio not fully sent |
|---|---|---|---|---|
| Shipped | 23.2% | | | 4 of 521 (0.8%) |
| **Trim** | 22.8% | **16 (3.1%, range 1.7 to 4.9%)** | 15 | 8 (1.5%) |
| Skip | 23.1% | 1 (0.2%) | 0 | 4 (0.8%) |
| Control: shipped, cut 6.5 s earlier | 24.0% | 36 (6.9%) | 36 | 2 (0.4%) |
| Broken: opens late, no pre-roll | 27.5% | 189 (36.3%) | 14 | 267 (51.2%) |
| Broken: stuck closed | 100% | 413 (all it could lose) | 0 | 521 (100%) |

Stuck open removes 0.0%. Moving the cuts changes 6.9% of first words with nothing removed, so the text cannot resolve
1 in 50, as the Method foresaw. Errors here are higher than P1868's 11.6% because every microphone is scored,
quiet ones included. Neighbours' words are counted apart and are not in the error.

**On the founder's phone** (Galaxy S22 Ultra, Chrome 159, the app's own audio tap, a recorded clip as the source):
4.2 ms of work per 32 ms of sound, no sample dropped, and the same voice probabilities as the harness (largest
difference 0.000004). **Not measured:** a live microphone, where the phone's own noise and echo processing applies, any
other device, and the load of a video call running at the same time. The detector adds about 6 MB to download.

**Cheaper engines, same 768 pieces**

| Engine | Error on own words | Words nobody said | Pieces with nobody speaking (20) |
|---|---|---|---|
| `gemini-3.5-transcribe` (today) | 23.2% | 928 | 0 invented |
| `gemini-3.5-flash-lite` | 33.2% | 1,417 | 1 invented ("My name is Michael Myers.") |
| `gemini-3.1-flash-lite` | 36.5% | 1,877 | 20 of 20 invented ("I'm going to go to the store.") |

**One sender for everyone: out on the facts too.** A 4-channel file bills as one channel, but the model mixes the
channels. With one person speaking the text came back unlabelled; with all four speaking it returned nothing.

**Found on the way, a live cost bug.** On one stretch of audio (heard by two microphones) the live model repeats itself until
its output limit: 32,768 tokens, about $0.39 for a 14 s piece, the price of about two hours of one microphone.
It did so on every try. 2 of 2,989 pieces here, none of them in the shipped arm. `maxOutputTokens: 400` stopped it at 400.
`transcribe-slice` sends no such limit.

### Verdict against the Decision Criteria

| Option | Rule | Result |
|---|---|---|
| Gating | at least 60% of audio removed **and** at most 1 in 50 first words lost | **Not met.** 27.8% as registered. The 62.9% for remote four-person calls is an estimate, and first words read 3.1% by text, 1.5% by audio |
| One sender | needs a policy change first | Not scored; also fails technically |
| Cheaper engine | within 2 points of today's error | **Not met.** 10 and 13 points worse |
| Size cap | founder call | Not a research verdict |

By the rule written before the measurement, nothing is adopted and per-device sending stays.

**Recommendation (a judgment, not the rule's result):** build the trim gate anyway, in its own spec, switched off until
one real remote call has been recorded both ways on the founder's devices. Overall errors did not rise (22.8% against
23.2%), first words lost and won back cancel out (16 against 15), and the estimated saving is about half the
transcription bill of a remote 4-person call. The bar failed mostly because the public meetings share one room. The
reason to say no: one-on-ones save only about a quarter, and people calling from the same room save little.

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

- [x] Research Questions 1-3 answered with measurements, written into this spec (question 3 on the founder's Android phone with a recorded clip; a live microphone is left to the follow-up build)
- [x] At least one cheaper engine scored on the same sample as the current one, including invented sentences on silence
- [x] A recommendation scored against the pre-registered Decision Criteria
- [ ] Founder decision recorded: [FOUNDER DECISION: adopt gating, a cheaper engine, the size cap, a combination, or none]

## Cost Budget

Corrected 2026-12-23: the first version removed 60% of the whole $0.005 a minute. Only the audio part ($0.003) shrinks
with silence; the text part ($0.002 at the price page's speaking rate) follows the words spoken.

| Remote call, one hour, everyone transcribed | Today | Trim | Skip |
|---|---|---|---|
| 4 people | $0.95 | $0.46 (-52%) | $0.69 (-27%) |
| 2 people | $0.56 | $0.41 (-27%) | $0.50 (-10%) |

Audio at 14 s sent per 13 s, text at the words per minute of the sample; savings are the estimates in Results.

The live key carries a spend cap (figures kept private). The research itself costs a few
dollars of test calls.

## Related

P1711 (automatic joins, the source of the per-person cost) · P1242 (a production silence gate that
failed open) · P1236 (live per-person transcription engine).

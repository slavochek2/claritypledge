---
status: all-done
type: comment
rank: 331
workstream: calls
created_date: '2026-11-28'
tags: [calls, transcription, cost, metered-services]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 8a7707221dc74c3932e71dfb71060b9eeae90e33e6acbb0271e9402f6f439532
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-23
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
160 minutes, 7,302 words and 464 utterances for the text. Settings frozen on TS3010c before the scored meetings ran
(pre-roll 0.5 s, hold after speech 1.0 s; a new piece under 3 s is lengthened backwards with the sound before it, a
continued one is not). Gemini and Codex reviewed the harness and this text in several rounds. The settings stayed, the faults they
found were fixed, and every number below was measured again afterwards. The verdict was the same each time.

**1. How much is silence? 56% as recorded; people speak 23% of the time.** Most of the gap is the neighbours: in one
room every headset also hears the others (two meetings show only 23 to 27% silence for that reason).

| Billed audio removed | One room, as recorded (the registered measure) | 4 people, each alone (estimate) | 2 people, each alone (rough stand-in) |
|---|---|---|---|
| Trim: send only the voiced parts | **27.8%** | 60.2% (52 to 67% by meeting) | 37.8% |
| Skip: drop only pieces with no voice at all | 7.6% | 26.4% | 12.3% |

Neither estimate was registered. They were added once the settings meeting showed the neighbour problem, and the
two-person and skip columns after the first scored savings were seen. The four-person estimate replaces moments when
only somebody else speaks with the detector's readings from the same microphone while nobody speaks, so breath and
typing still cost money (without that it reads 62.9%). The stand-in is
one person's microphone with a second person's speech added, so that a side talks about half the time.

**2. Is silence billed like speech? Yes for audio, no for text.** 14 s of speech, of a quiet microphone and of digital zero
all bill 350 audio tokens (25 a second). Silence returns no text tokens. So a silent minute costs about $0.0032 (with
today's 14 s sent per 13 s), not $0.005. The price page does not mention silence.

**3. Does the gate lose first words? Trim: more than allowed by the text, but the text cannot resolve it. Skip: none.**

| Arm | Error on the person's own words | First words lost | First words won | First word's audio not fully sent |
|---|---|---|---|---|
| Shipped | 19.7% | | | 0 of 464 |
| **Trim** | 19.3% | **16 (3.4%, range 2.3 to 4.7%)** | 10 | 4 (0.9%) |
| **Skip** | 19.5% | **0** | 0 | 0 |
| Control: shipped, cut 6.5 s earlier | 19.3% | 28 (6.0%) | 32 | 0 |
| Broken: opens late, no pre-roll | 23.9% | 202 (43.5%) | 10 | 252 (54.3%) |
| Broken: stuck closed | 100% | 375 (all it could lose) | 0 | 464 |

Stuck open removes 0.0% and loses nothing. Moving the cuts alone changes 6.0% of first words, so this text cannot
resolve 1 in 50, as the Method foresaw. The error counts wrong, missing and invented words. It leaves out words a
neighbour said into this headset, which more than double it in every working arm; those are
recognised by the transcripts, not by listening. When a repeated word came back once, either copy could be the lost one:
counting it the other way gives trim 16 again and the control 25. Extra words in a piece that crosses the edge of the five minutes are
kept or dropped with the whole piece; placing them one by one instead moves no error rate by more than 0.1 point. It is higher than P1868's 11.6% because
every microphone is scored, quiet ones included.

**On the founder's phone** (Galaxy S22 Ultra, Chrome 159, the app's own audio tap, a recorded clip as the source):
4.2 ms of work per 32 ms of sound, no sample dropped, and the same voice probabilities as the harness (largest
difference 0.000004). **Not measured:** a live microphone, where the phone's own noise and echo processing applies, any
other device, and the load of a video call running at the same time. The detector adds about 6 MB to download.

**Cheaper engines** (the same 768 pieces, plus 20 pieces from the whole meetings in which nobody speaks:
5 moments, each heard by 4 microphones)

| Engine | Error on own words | Words nobody said | The 20 pieces with nobody speaking |
|---|---|---|---|
| `gemini-3.5-transcribe` (today) | 19.7% | 703 | 0 invented |
| `gemini-3.5-flash-lite` | 30.2% | 1,238 | 1 invented ("My name is Michael Myers.") |
| `gemini-3.1-flash-lite` | 35.0% | 1,793 | 20 of 20 invented ("I'm going to go to the store.") |

**One sender for everyone: a first try failed.** A 4-channel file bills as one channel. One made-up clip was tested: four people who each return 50 to 60 words alone, talking at once, returned nothing.

**Found on the way, a live cost bug.** On one stretch of audio (heard by two microphones) the live model repeats itself until
its output limit: 32,768 tokens, about $0.39 for a 14 s piece, the price of about two hours of one silent microphone.
It did so on every try. That is 2 of about 3,000 pieces here, none in the shipped arm. A limit of 400 output tokens
stopped it at $0.005. `transcribe-slice` sends no limit, and it shows the text of an unfinished answer.

### Verdict against the Decision Criteria

| Option | Rule | Result |
|---|---|---|
| Gating, trim | at least 60% of audio removed **and** at most 1 in 50 first words lost | **Not met.** 27.8% as registered; 60.2% for remote four-person calls is an estimate on the line. First words unresolved: 3.4% lost, but the control loses 6.0%; 0.9% not fully sent |
| Gating, skip | the same | **Not met** on savings (7.6%; 26.4% estimated). No first word lost |
| One sender | needs a policy change first | Not scored; the one clip tried returned nothing |
| Cheaper engine | within 2 points of today's error | **Not met.** 10 and 15 points worse |
| Size cap | founder call | Not a research verdict |

By the rule written before the measurement, nothing is adopted and per-device sending stays.

**Suggestion (a judgment, not the rule's result).** The sample could not settle the case that matters, people calling
from separate places. If the estimated saving below is worth a build, a follow-up spec builds trim switched off,
records one real remote call both ways on the founder's devices, and turns it on only if both rules pass there.
The reason not to: one-on-ones save about a quarter, and people sharing a room save little.

### Decision (2026-12-23)

The founder left the choice to the agent ("up to you"). Chosen: **trim, in its own spec, switched off.** It is turned on only
after one real remote call, recorded both ways on the founder's devices, passes both rules (at least 60% of audio
removed, at most 1 in 50 first words lost). If it fails either, sending stays as it is today.

- Why trim: transcription is the largest cost behind every plan (P1892), and trim is the only option here that could halve it.
- Not skip: about a fifth saved on four-person calls and 8% on one-on-ones. It is the fallback if trim loses words.
- Not a cheaper model: 10 to 15 points more errors, and one invents sentences in silence.
- Not a size cap: it saves by not transcribing people, which is a product change nobody asked for.
- First of all: the missing output limit (INBOX-617), which is live today.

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

- [x] Research Questions 1-3 answered with measurements, written into this spec. Question 3 was measured with a recorded clip on the founder's Android phone; the live-microphone part moved to the trim build (Decision), which cannot be switched on without it
- [x] At least one cheaper engine scored on the same sample as the current one, including invented sentences on silence
- [x] A recommendation scored against the pre-registered Decision Criteria
- [x] Founder decision recorded: trim, in its own spec, switched off until a real call passes (Decision, 2026-12-23)

## Cost Budget

Corrected 2026-12-23: the first version removed 60% of the whole $0.005 a minute. Only the audio part ($0.003) shrinks
with silence; the text part ($0.002 at the price page's speaking rate) follows the words spoken.

| Remote call, one hour, everyone transcribed | Today | Trim | Skip |
|---|---|---|---|
| 4 people | $0.96 | $0.49 (-49%) | $0.76 (-21%) |
| 2 people | $0.57 | $0.43 (-26%) | $0.52 (-8%) |

Audio: people x 60 min x 14/13 x 1,500 tokens x $2.00 per million ($0.194 an hour per person), less the estimated share
removed. Text: 183 words a minute for the whole call (the sample's rate) x 14/13 x 1.3 tokens x $12.00 per million =
$0.18 an hour, the same for both sizes and all columns. The $1.20 in the Problem used the price page's speaking rate for every
microphone. One runaway answer (Results) adds $0.39.

The live key carries a spend cap (figures kept private). The research was a small one-off run: 4,646 answers
at the live model's rates, on the tooling key.

## Related

P1711 (automatic joins, the source of the per-person cost) · P1242 (a production silence gate that
failed open) · P1236 (live per-person transcription engine).

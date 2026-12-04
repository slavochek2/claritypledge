---
status: all-done
type: story
rank: 385
workstream: events
created_date: '2026-12-04'
tags: [calls, listening-game, copy, transcription]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related:
  - p1767
  - p1772
  - p1778
completed_at: 2026-12-04
---

# P1783: The round shows one number and says why it is the lower one; Stop asks before ending the transcript for everyone

## Problem

**Situation:** After P1767, a listening round's journey card shows, for each person, ten dots and the numbers "start → now" (for example "5 → 7"), and under them "Shared understanding 5/10". In a call, one press of the transcript's Stop ends it for everyone, with no question asked.

**Complication:** The founder's third live test (2026-12-04):

> "I don't know if these numbers are redundant or overwhelming because if there are too many numbers, then people are not paying attention. So 7 to 6, 5 to 7, maybe it's not needed. Visually it's already there and then we just need to see the shared understanding."

> "should there be an explanation how shared understanding is calculated and why with maybe a small information icon and short explanation why we take the minimum"

> "if you say for example nine and I say three can you claim that you know that I know that you know that at nine no it's always bound to the minimum number"

> "we say short answer [...] and then longer explanation with example and you can read if you want."

On transcription: "let's say there are 20 or 30 people in the webinar is that's a good thing that every one guy can stop for everybody". The founder approved a confirmation: "This stops the transcription for everyone. Stop?" (2026-12-04).

**Question:** Show one number, explain it on request, and make the shared Stop deliberate.

Live position updates on a point (also raised in this test) are already in P1772, not here.

## Appetite

Blast radius: low to medium. The journey card shows in every round; the Stop control shows in every transcribed call. Reversibility: high, client code and copy only. Decision density: low; the founder approved the short line and the Stop question; the long text and the watcher's line need a wording check.

## Solution

1. **One number.** Each person's row in the journey keeps their label and ten dots; the "start → now" numbers are no longer shown. For a screen reader each row reads "{label}: started at {start}, now {now} out of 10". The only number on screen is "Shared understanding N/10". This holds wherever the shared line sits (on a short 320 px phone it is first in the card, elsewhere last).
2. **Why the lower number.** An ⓘ button (at least 40 px to tap, its label "What is shared understanding?") sits next to "Shared understanding". The shared line becomes a container that can hold a button. It opens a small popover:
   - First the short answer. For the Speaker and the Listener (founder-approved, 2026-12-04): "The lower of your two numbers. Understanding is only shared as far as you both believe it." For someone watching the round (founder-approved as drafted, 2026-12-04): "The lower of their two numbers. Understanding is only shared as far as they both believe it."
   - Under it a "Why?" button. Pressing it adds the longer text below the short one and turns into "Less". Closing the popover and opening it again starts from the short answer.
   - Longer text (founder-approved as drafted, 2026-12-04):
     "Assumed shared understanding is when we each think we understand. Verified shared understanding is when we have checked: you explained, I confirmed, and we both saw it. Then you know that I know that you know, and so on. If you say 9 and I say 3, neither of us can claim we both know it at 9. We can only claim 3. So the shared number is always the lower one."
   - Escape, a tap outside, or the ⓘ again closes it, and focus goes back to the ⓘ. It opens on the side with more room and scrolls inside itself if the longer text does not fit, so it never runs off the screen at 320x640.
3. **Stop asks first.** Every Stop that ends a transcript for everyone (the call's Stop, the room's capture bar and the transcript room page) first asks "This stops the transcription for everyone. Stop?" with `Cancel` and `Stop`. Founder change after the first test (2026-12-04): it asks only when someone else is still in the transcript. Alone, or with an agent (which never takes a seat), Stop stops at once; if who else is there cannot be read, it asks. This covers every Stop that ends a shared transcript: the call's Transcribe button and pill, the room's capture bar (full and short) and the transcript room page.
4. **One-on-one calls use the pill.** A one-on-one call shows the same transcription pill as a meeting call (founder, 2026-12-04), on its own row above the name, instead of the page's blue capture bar. The pill keeps what the bar told people (founder chose "pill with warnings, now", 2026-12-04): the starter's name ("Anna is transcribing") on every screen, a warning in red on every screen when something is wrong (Mic lost, No sound, Not recording, Audio not reaching us, Live text stalled, Paused), and Reconnect mic when nothing is being recorded. Meeting calls get the same.
   - Focus starts on `Cancel`. Escape or `Cancel` leaves the transcript running.
   - Pressing `Stop` disables both buttons and shows "Stopping…" until the stop is done, then the question closes. Stop always ends your own recording at once (founder, 2026-12-04, "Stop always stops you"): if the server does not hear it, the others' recording ends within 10 minutes by the server's sweep. The message "Could not stop the transcription. Try again." shows only if the stop itself throws, which the current recorder never does.
   - If the transcript stops some other way while the question is open (someone else stopped it, or you left the call), the question closes by itself.

## Invariants

- The shared number is the lower of the two live numbers, shown as verified shared understanding; it is a fact once both numbers are in, not a "potential gap" (decisions.md 2026-11-19, "The demo film shows the check as the app does it").
- Anyone in the call can still stop the transcript for everyone; this spec only adds a question first (decisions.md, "When one person starts transcribing in a call, everyone joins with no prompt [...] anyone's Stop stops it for all").

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Without the numbers, reading the exact start means counting small dots | ACCEPT | The founder judged the dots enough; screen readers keep the numbers |
| The popover covers the slider on a short phone | MITIGATE | It opens above or below, whichever has room, and closes on tap outside |
| A second press stops twice | MITIGATE | Both buttons are disabled from the first press until the stop is done |

**Non-Goals**
- Do NOT change who may stop the transcript (host-only was discussed and not chosen).
- Do NOT change the printed cards, the game page or `/live`.
- Do NOT add live position updates; that is P1772.

## Acceptance Criteria

- [x] In an active round at 320x640, 375x667, 768x1024 and 1280x800 the journey shows no "start → now" numbers, only dots and "Shared understanding N/10"; each row's accessible name is "{label}: started at {start}, now {now} out of 10".
- [x] The ⓘ is at least 40 px to tap; it shows the short line (the watcher's wording for someone watching); "Why?" adds the longer text and becomes "Less"; Escape, a tap outside and the ⓘ close it, with focus back on the ⓘ; opened and expanded at 320x640 and 375x667 nothing runs off the screen.
- [x] In a transcribed call with two people, Stop asks "This stops the transcription for everyone. Stop?" with focus on `Cancel`; `Cancel` and Escape leave it running for both; `Stop` ends it for both. The same on the call's pill, the room's capture bar (full and short) and the transcript room page. Alone in the transcript, Stop stops with no question. *Evidence: e2e/p1711-chat-calls.spec.ts two-person run 13/13 (pill Stop asks; Cancel leaves it running for both; Stop ends it for both; both directions); focus on Cancel and Escape in p1783-confirm-dialog-alert + p1783-shared-understanding-and-stop; the bar (full, short), room page and call button in p1783/p1388/p1604/p1711 unit tests; alone stops at once in p1783-shared-understanding-and-stop.*
- [x] A one-on-one call that is transcribing shows the pill (not the blue capture bar) in the top row beside Minimise, above the name (founder, 2026-12-04: Minimise in the same row, as in meetings); the pill names who started it, shows a warning in red on every screen when the mic is lost or no sound arrives, and offers Reconnect mic when nothing is being recorded. *Evidence: e2e two-person run at 375/360/320 (name shown from 360 px, a dot below, as on the bar; no page overflow; screenshots checked); p1783-call-pill and p1711-founder-1126 unit tests for Mic lost, No sound, Not recording, Paused and Reconnect.*
- [x] While the question is open, the transcript being stopped by someone else closes it; Stop always ends your own recording, and a stop that throws shows "Could not stop the transcription. Try again." (founder, 2026-12-04).

## UI Contract

| Element | Value |
|---|---|
| Short explanation | The lower of your two numbers. Understanding is only shared as far as you both believe it. |
| Expand control | Why? |
| Stop question | This stops the transcription for everyone. Stop? |
| Buttons | Cancel · Stop (focus on Cancel) |
| Busy | Stopping… |
| Failure | Could not stop the transcription. Try again. |
| ⓘ label | What is shared understanding? |
| Expand / collapse | Why? · Less |

## Known Limitations

- If someone joins in the one network round trip between Stop's "who else is here?" check and the stop itself, Stop ends it for them without asking. Rare, nothing is lost beyond an unasked stop (review round 1, Codex/Opus).
- Stop can over-ask: a seat that has not been cleaned up yet, or someone who joined but never recorded, counts as someone else. That errs on the safe side.
- The offline bar's "Stop microphone" does not ask: offline, the server cannot be told anyway.

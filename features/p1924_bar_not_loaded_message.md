---
status: in-progress
type: bug
rank: 455
severity: low
workstream: foundation
date_reported: '2026-12-25'
created_date: '2026-12-25'
tags: [transcription, copy]
disclosure: public
delivery_stage: fix
pipeline_ran: [create-spec, reproduce, fix]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: founder
reproduce_artifact: "src/tests/p1604-provider-session-rules.test.tsx, 'a join whose recording bar will not download': reason was 'microphone'"
---

# P1924: A recording bar that cannot download is blamed on the microphone

## Problem

**Situation:** Since P1917 the recording bar loads after opening, and the microphone waits for it: nothing records without its sign.
**Complication:** If the bar's file fails to download three times, the start fails safely but says "The microphone could not be opened, so nothing is being transcribed." The microphone was never asked for.
**Question:** Say what is wrong, so the person fixes the right thing.

## Root Cause

Every failure after the join was reported with one reason, `microphone`.

## Appetite

Blast radius: small, one message. Reversibility: `git revert`. Decision density: zero, the founder chose the wording on 2026-12-25.

## Solution

A failed bar has its own reason, `connection`, and says (founder): "Could not start transcribing. Check your connection and try again." It is told whenever a microphone failure would be, also on an automatic join. The transcription room still opens for reading, as it does for a microphone failure.

## Risks / Non-Goals

- Do NOT change the message of a real microphone failure.
- Do NOT change when recording may start.
- The event room's own bar shows its own message, and is itself the file in question, so it is not touched.

## Done-When

- [ ] A bar that cannot download gives the reason `connection`, never asks for the microphone and ends the seat; the test fails without the change.
- [ ] The call and the chat show the founder's sentence for it, also on an automatic join; a microphone failure keeps its own.
- [ ] The /transcribe page says the same sentence for it, followed by its own "You can still read the chat."; a microphone failure keeps its line.
- [ ] The commit's own test run passes.

## Related

P1917 (the bar loads after opening) · P1307 (no recording without its sign)

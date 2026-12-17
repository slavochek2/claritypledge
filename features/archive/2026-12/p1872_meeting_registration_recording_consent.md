---
status: rejected
type: story
rank: 430
workstream: events
created_date: '2026-12-17'
tags: [events, consent, registration, recording]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: f3827a1fc81dd946bbf6faeae4e5264b4ba52ead5195e85ca00774b1ce7be950
spec_review_vendors: [gemini, openrouter]
---

# P1872: Meeting registration asks for recording and YouTube consent

> **Rejected 2026-12-18 by the founder after building it.** A required "recorded, transcribed, published on YouTube"
> box at registration is too big an ask at the moment people decide to sign up, and other webinars don't do it.
> Consent is the host's job: the event description says it, and the host announces it at the call. Built, reviewed
> and verified on TEST, never shipped; the TEST database change was undone. Code stays on branch
> `feature/p1872-recording-consent` until removed. See decisions.md 2026-12-18.

## Problem

**Situation:** Online roundtable events with the meeting questions switched on (`events.asks_meeting_questions`,
form `MeetingRegistrationQuestions`, server `register_with_meeting_answers`) ask about LinkedIn, how often the person leads
high-stakes meetings, and which ones. Nothing in the form asks about recording.
**Complication:** These calls are recorded, transcribed, and parts are published on YouTube. A passive notice
does not prove that a specific person agreed to YouTube publishing; a ticked box stored with their registration does.
**Question:** Add a required consent tick box as the last question, stored and enforced by the server.

> Founder brief, verbatim: "Add a required consent checkbox as the last question on the meeting registration form …
> The server must store the consent with the registration and refuse a registration without it. This reverses the
> 2026-09-10 "no checkbox" rule for these online events only, because a ticked box proves consent for YouTube publishing."

**Correction to the brief:** `docs/decisions.md` and the private log hold no 2026-09-10 ruling about a checkbox. The
no-checkbox rulings that do exist are **2026-09-15 (P1307)** (the guest terms line is "a passive notice at the point of
joining, not a checkbox") and **2026-11-26** (on `/transcribe`, "Join is the consent: no checkbox"). This spec
reverses neither of them outside this form. The brief says "events with shows_meeting_kinds", but the form is
gated by `asks_meeting_questions` (P1819 migration); this spec follows the form's own gate.

## Appetite

Blast radius: one flow (registration for meeting-question events). Reversibility: medium (additive migration plus RPC
signature change). Decision density: one (the missing-line copy, approved at /dev). The label copy and the rule are the founder's, given in the brief.

## Invariants

- The server refuses any registration through `register_with_meeting_answers` that does not carry consent. A client that
  skips the box cannot get a seat.
- The stored consent is a timestamp written by the server, never a value the client supplies.

## Solution

1. Migration: `event_meeting_answers.recording_consent_at timestamptz` (NULL allowed only for rows created before this
   change). `register_with_meeting_answers` gains `p_recording_consent boolean` with **no default** (the old signature is
   dropped). Anything but `true` raises `22023` with `HINT = 'consent'`, before anything is written. The insert **and** the
   `ON CONFLICT DO UPDATE` branch set `recording_consent_at = COALESCE(existing, now())` (first consent kept). The early `'already'` return is unchanged.
   The seat guard `_event_rsvps_need_answers` (clarity-night branch) requires an answers row **with**
   `recording_consent_at IS NOT NULL`, so a direct seat insert or a host waitlist add cannot bypass the RPC.
2. Form: a last question, after LinkedIn and before the button, with a tick box and the exact text from the UI Contract.
   Unticked submit shows the missing line and focuses the box, as the other questions do. `serverInvalid = 'consent'` is
   handled the same way. `consent` joins `MeetingQuestionKey` and `HINT_TO_KEY`, so a server refusal reopens the form at the
   box. Saved answers (pre-sign-up) carry the tick. A saved draft without it is not auto-submitted; the form opens instead.
   The server stamps the time of the submit that reaches it, not of the click.
3. `docs/decisions.md`: a [product] entry recording the narrow reversal and its reason.

## UI Contract

- Tick box label: "I'm OK with being recorded and transcribed, and with parts being published on YouTube. I can ask to be cut out after the call."
- Missing line: "Tick the box to reserve a seat." (founder approved at /dev)

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Old client cached in a browser calls the old 5-arg RPC | MITIGATE | Drop the old signature, so an old client errors instead of registering without consent |
| Earlier registrations, or seats taken before the host switched the questions on, have no consent | ACCEPT | The guard runs on new seats only. No host view is built here: the column is queryable, and the founder asks people before publishing |
| An old cached page shows a generic failure instead of the tick box | ACCEPT | Fails closed; a reload fixes it |
| Privacy policy does not mention YouTube publishing | ACCEPT | Founder at /dev: consent is the host's job, covered by the event description and this question; the policy does not change |

**Non-Goals:** do NOT add a checkbox to `/live`, `/transcribe`, hikes or any other registration. Do NOT change the
terms version.

## Acceptance Criteria

- [x] On a meeting-question event, the tick box is the last question, with the exact label text.
- [x] Submitting without the tick shows the missing line and makes no registration.
- [x] A direct RPC call without consent (or with `false`) is refused with hint `consent` and writes nothing (no seat, no answers row, no profile LinkedIn); with consent, the answers row has `recording_consent_at` set. Verified on test DB.
- [x] A direct seat insert for a person whose answers row has no consent is refused by the seat guard. Verified on test DB.
- [x] A refusal with hint `consent` reopens the form with the box marked missing.
- [x] `docs/decisions.md` records the reversal, scoped to this form, citing the 2026-09-15 and 2026-11-26 rulings.
- [x] p1819/p1858 tests are updated for the new parameter and pass; nothing else in them changes.
- [x] Browser check: the Reserve a seat form on a meeting-question event at 375 px (unticked submit) and 1280 px desktop, rendered by Playwright on TEST (`P1858_SHOTS`, e2e/p1858). The consent box is last, the label wraps in three clean lines, the missing line shows in red. The 375 x 667 fit still holds (spacing tightened from 24 to 20 px). Screenshots reviewed by the implementing session, not a separate QA agent.

## Related

P1819 (meeting questions), P1858 (own meetings), P1307 (passive terms notice).

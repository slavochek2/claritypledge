---
status: all-done
type: story
rank: 370
workstream: events
created_date: '2026-12-02'
tags: [events, host, scheduling]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
spec_review_hash: 89d06fb3e67087777e544add05a42f6cca1eccb7a2e73e38c7742b853672813a
spec_review_vendors: [gemini]
completed_at: 2026-12-02
---

# P1757: Same-day events and "Duplicate as new event" for hosts

## Problem

**Situation:** The Create and Edit event forms only let the host pick tomorrow or later (the date picker's minimum is tomorrow). The forms' own validation only requires "in the future". When an event is over, the whole host banner (Edit, Cancel) disappears.
**Complication:** Hosts want to set up something for tonight, or reuse an event that just happened.
> Founder, verbatim: "sometimes I just want to create an event right now ... We cannot create event today."
> "I have an event with a friend of mine ... we agreed on WhatsApp ... now it's over, and I have to create a new one instead of doing the old one."
**Question:** Allow same-day scheduling, and give hosts a one-click way to reuse an event, without rewriting a past event's history.

## Appetite

Blast radius: one flow (event create/edit + host banner). Reversibility: git revert, no migration. Decision density: zero, all decided 2026-12-02 (below).

## Decisions already made (founder, 2026-12-02)

- D1: Same-day allowed in **Create and Edit**. Create accepts a start up to 5 minutes in the past (the same rule the P1725 branch already carries for Create). Edit is stricter (spec review, 2026-12-02): an edit that **leaves the start unchanged** always saves (fixing a link mid-event), and an edit that **moves** the start needs a start in the future. A moved-to-the-past start would leave the update email path half-done (`handleUpdate` cancels scheduled emails and then returns early for past starts).
- D2: **No email changes.** Verified: the day-before reminder is scheduled only if 24h-before is still in the future (`send-event-emails` `isoIfFuture`), and the 15-minute "starting soon" email covers same-day events.
- D3: Editing past events is **rejected** (attendance/history integrity, re-RSVP confusion, emails already sent). Duplicate replaces it.
- D4: Duplicate shows on **every** event the host owns: upcoming → Edit · Cancel · Duplicate; ended → banner stays, with Duplicate only.
- D5: Ships independently of P1725. Whichever ships second resolves the CreateEvent date-rule overlap by keeping main's version.

## Invariants

- `hasEnded` keeps hiding the host's **destructive** controls (Edit, Cancel, Uncancel) on finished events (P1256, decisions 2026-08-21). Duplicate is non-destructive and is the only host control shown after end.
- Duplicate never creates anything by itself. Nothing exists until the host presses Create.
- A duplicated event carries no RSVPs, ratings, chat, attendance or topic votes from the source.

## Solution

1. Create + Edit forms: the date minimum becomes today (browser-local calendar date, matching how both forms already parse date+time). Create validation: start ≥ now − 5 min, copy "Event must be now or in the future". Edit validation per D1. The Edit page refuses an event that `hasEnded` (direct `/edit` URL today has no guard) and offers Duplicate instead.
2. Host banner on EventDetail gets a "Duplicate" (secondary, blue-bordered) action. Upcoming, not cancelled: Edit · Cancel · Duplicate. Ended (cancelled or not): banner shows Duplicate only. Cancelled, not ended: unchanged (Uncancel), with no Duplicate. The banner must wrap at 320px (today it is a non-wrapping row). Follow P955/P1529 button rules.
3. Duplicate opens Create prefilled with **the fields the Create form has**: title, description, meeting mode/location, duration, timezone, capacity, time of day, preparation settings (marked as host-touched so the title-based default does not overwrite them), and group (only if the host is still an organizer of it; otherwise dropped silently). **Date is left empty.** The mechanism is the implementer's call.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Series-made events (series, flow, hike details) are not settable from Create, so a duplicate becomes a plain event | ACCEPT | Create has no fields for them; series events are published via /publish-event. Revisit if hosts duplicate series events |
| Forms parse time in the browser's zone, not the selected timezone | ACCEPT | Pre-existing in both forms; not changed here |
| Overlap with P1725's CreateEvent change | ACCEPT | One trivial conflict for whoever ships second (D5) |
| Prefill misses a setting that Create supports | MITIGATE | Test enumerates every Create field against the prefill |
| New read on EventDetail breaks sibling tests via offline flag | MITIGATE | Stub it in existing EventDetail tests (decisions, P1515/P1700) |
| Timezone: "today" in host's zone vs UTC string | MITIGATE | Use the local calendar date, not `toISOString()` |

**Non-Goals**
- Do NOT change any email scheduling or the update email.
- Do NOT allow editing ended events.
- Do NOT add "invite previous attendees" to the duplicate.
- Do NOT add DB columns or migrations.

## Acceptance Criteria

- [x] Host can create an event for later today, and for a start within the last 5 minutes; a start 10 minutes ago is rejected with the error message.
- [x] Host can edit an upcoming event and move it to later today; moving a start into the past is rejected.
- [x] During an in-progress event, the host can edit the location/description without touching the start, and it saves.
- [x] Opening the edit URL of an ended event does not show the edit form.
- [x] On an upcoming hosted event, the banner shows Edit, Cancel and Duplicate.
- [x] On an ended hosted event (cancelled or not), the banner shows only Duplicate (no Edit/Cancel/Uncancel).
- [x] Non-hosts never see Duplicate.
- [x] Duplicate opens Create with every field the Create form has prefilled from the source (preparation setting kept as the source had it) and the date empty. Creating it yields a new event with zero attendees, and the source event is unchanged.
- [x] Unit/e2e tests cover the above; existing p1256 end-gating test still passes.
- [x] Verified at 375px, 320px and desktop.

## Related

P1256 (isPast/hasEnded split) · P1725 (carries a Create-only same-day change) · P1380 (starting-soon email)

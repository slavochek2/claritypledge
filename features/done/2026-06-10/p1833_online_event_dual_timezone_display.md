---
status: all-done
type: story
rank: 408
workstream: events
created_date: '2026-12-11'
tags: [events, timezone, online-events]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: anomaly
spec_review_hash: 337a7d088376b26c3e3a78689c70bd564d82ed9fd0f61a9c253cd4f87986f1a5
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-12
---

# P1833: Online events show visitor time and host time, and are reliably detected as online

## Problem

**Situation:** P953 made online events show the visitor's browser-timezone time. Two components decide "online" differently: `EventDetail` uses `eventLocationState()` (`EventLocationRow.tsx:31`), which is true for `meetingMode` `online_cp`/`online_external` **or** a meeting-platform URL; `EventRowCompact.tsx:22` uses only `classifyLocation(event.location).type === 'virtual'`, which is true only for a URL on the listed meeting hosts.
**Complication:** The founder sees online events (a planned roundtable) "always showing what we selected". An online event whose link is not yet set, or is on an unlisted platform, localizes on its detail page but shows host time in every list row. A viewer in the host's own zone also sees no change, which looks identical to "not localized". And neither surface tells the viewer what the host's time is.
**Question:** How do we make online-event times correct for every viewer, and unambiguous about which zone they are in?

> Founder framing, verbatim: "shouldn't it be changed, for example, for specifically online meetings … localize, basically, I don't know how to do it, but probably best practice is how to localize the time zone of the thing, especially for online events, like for a roundtable event"

Founder approved the recommendation ("ok lets do it"): browser timezone (not IP), dual display, explicit zone on non-localizable surfaces.

## Appetite

Blast radius: normal (event time display on two components). Reversibility: git revert, no schema. Decision density: low; format decided in conversation.

## Solution

1. **One online predicate.** `EventRowCompact` uses the same online test as `EventDetail` (`eventLocationState().isOnlineEvent`, which reads `meetingMode` plus the location URL). Do not widen `classifyLocation` or `VAGUE_PATTERNS`.
2. **Dual display** on both components for online events when the visitor's UTC offset at the event instant differs from the host's (compare offsets, not IANA strings, so `Asia/Saigon` vs `Asia/Bangkok` shows one time): visitor time first, labelled `your time`, then host time, e.g. `8:00 AM your time (2:00 PM Bangkok, host time)`. When the host's calendar date differs from the visitor's, the host part carries its weekday (`2:00 AM Sat Bangkok`). On `EventDetail` the start-end range keeps working: visitor range first, host start time in the parenthesis.
3. **Same offset** → one time with the existing zone label, no "host time" part.
4. **Missing host timezone** (`event.timezone` null/empty) → no dual display; show visitor time only. Never print a made-up host zone (today's `America/Los_Angeles` fallback must not appear as "host time").
5. **Detection stays browser-based** (`Intl.DateTimeFormat().resolvedOptions().timeZone`), never IP.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Long dual string wraps badly at 320px | MITIGATE | Host part may wrap to its own line; checked in the browser at 320/375 |
| Online events with location text only (`Online`) and `meetingMode` unset still show host time | ACCEPT | `meetingMode` is the authoritative field; widening text matching breaks Maps hrefs and P941 RSVP gating |
| Emails, calendar invites, promo copy print host time without localizing | DEFER | Audit as a follow-up note; they cannot localize, only label |

**Non-Goals**
- Do NOT add IP geolocation or a timezone picker.
- Do NOT change in-person event display, the events schema, or `classifyLocation`.
- Do NOT touch email/edge-function time formatting in this spec.

## Acceptance Criteria

- [x] Online event (host `Asia/Bangkok`, 2:00 PM) viewed with browser zone Europe/Berlin shows `8:00 AM your time (2:00 PM Bangkok, host time)` on the detail page and the list row
- [x] An online event with `meetingMode` set and no meeting link shows the same dual time in its list row (today it shows host time only)
- [x] When host date differs from visitor date, the host part shows its weekday
- [x] Viewer whose offset equals the host's sees one time, no "host time" part
- [x] In-person events and events with no host timezone show no "host time" part
- [x] Unit tests cover the cases above; browser check at 320px, 375px and desktop with an emulated non-host timezone (detail page: Berlin visitor, Bangkok host, via patched response; scratchpad screenshots, no overflow at 320/375)
- [x] Browser check owed: event detail page of an online event whose host zone differs from the visitor's, desktop and 320px. Seen 2026-12-12: a real online TEST event (Berlin host, Bangkok visitor; deleted afterwards) read `4:00 PM - 5:00 PM your time (10:00 AM Berlin, host time)` at desktop; at 320px (patched response) no horizontal overflow and the host part on its own line

**Correction 2026-12-12:** "list row" in this spec means `EventRowCompact`, which no page renders (only tests import it), so its criteria are proven by component tests only and no user sees them. The cards on `/events` are `EventCard`, untouched here; filed as P1839.

## Related

- P953 (done): visitor-tz for virtual events, origin of the gate this extends
- P1476 (done): timezone label daylight-saving fix (`getTimezoneLabel`)

## Open Questions

1. The roundtable event isn't in the public events list (likely a draft), so its `meetingMode`/`location` are unchecked. Confirm during `/dev` that it lands in a case this spec fixes.

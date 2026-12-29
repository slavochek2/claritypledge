---
status: all-done
type: bug
rank: 485
severity: medium
workstream: clarity-chat
date_reported: 2026-12-29
date_resolved: 2026-12-29
root_cause: "The host's name had its own older clean-up instead of the shared one"
resolution: "The host's name goes through safeText(), like the meeting's name; the older routine is gone"
created_date: 2026-12-29
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [meetings, email, naming]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: supabase/functions/meeting-invite/handler.test.ts
  root_cause: "buildMeetingInvite tidies the host's name with its own older routine instead of the shared safeText()"
  confidence: high
  surfaces_in_scope: [meeting-invite-subject, meeting-invite-html, meeting-invite-text]
  surfaces_deferred: []
  reproduced_at: 2026-12-29
spec_review_hash: 9973d0992af77c19d312a93dd1361f131b2e5eca181f0cc9095b79666afe6c44
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-29
---

# P1959: The host's name in a meeting invitation is tidied the same way as the meeting's name

## Summary

The meeting invitation email shows two things a person typed: the meeting's name and the host's name.
P1947 gave the meeting's name the shared text clean-up. The host's name still uses an older, separate
routine from P1748, so the two are treated differently in the same sentence.

## Root Cause

`buildMeetingInvite()` has its own small clean-up for the host's name. P1947 added the shared
`safeText()` for the meeting's name only and left the older routine in place.

Confirmed 2026-12-29: before the change, three of the four new tests failed (same clean-up in all three
places, same result for the same words, "Someone" when nothing readable is left). The fourth, ordinary
names, passed before and after.

## Invariants

- Any words a person typed that appear in this email go through `safeText()`. No second routine beside it.
- The email's wording does not change.

## Reproduction Steps

1. Build the invitation email with the same unusual text as the host's name and as the meeting's name.
2. Compare how the two come out in the subject, the HTML body and the plain text.

**Reproduction rate:** 100%

## Expected Behavior

Both names come out the same way, in all three places. Ordinary names look exactly as the person wrote them (exceptions: Known limitation).

## Actual Behavior

The meeting's name is tidied by the shared routine, the host's name only partly.

## Affected Files

- `supabase/functions/meeting-invite/email.ts` (`buildMeetingInvite`)
- `supabase/functions/meeting-invite/handler.test.ts` (tests)

## Severity

**Medium**: the email works, but it goes to people who may not know us, so it should be consistent.

## Fix Approach

Use `safeText()` for the host's name and delete the older routine. Keep "Someone" when nothing readable is
left. Only this email is in scope.

Known limitation, the same as for the meeting's name:

- A dot followed directly by two or more letters gets brackets: "St.John", "M.Sc.". "St. John" and "J.R." do not.
- A few characters are replaced by their plain form: "ª" becomes "a", an accent key typed as an apostrophe
  (´) becomes a loose accent, joined emoji come apart, and the invisible joiner in some Persian and Sinhala
  names is dropped.
- A very long name is cut at 140 characters with "…" (before: 100, with no mark).

None of the 294 names on production on 2026-12-29 is changed by any of these.

## Acceptance Criteria

- [x] The host's name comes out the same way as the meeting's name in the subject, the HTML body and the plain text: `handler.test.ts`
- [x] Ordinary names, including accents, apostrophes and titles such as "Dr. Anna", come out unchanged (exceptions: Known limitation): `handler.test.ts`
- [x] A host's name with nothing readable in it shows as "Someone": `handler.test.ts`
- [x] The rest of the email is word for word as before: the existing tests for its wording pass.
  One older test about the host's name has a new expected result, because that result is what this changes

## Related

P1748 (meeting invitations) · P1947 (meeting names)

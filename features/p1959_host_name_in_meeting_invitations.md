---
status: week
type: bug
rank: 485
severity: medium
workstream: clarity-chat
date_reported: 2026-12-29
created_date: 2026-12-29
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [meetings, email, naming]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1959: The host's name in a meeting invitation is tidied the same way as the meeting's name

## Summary

The meeting invitation email shows two things a person typed: the meeting's name and the host's name.
P1947 gave the meeting's name the shared text clean-up. The host's name still uses an older, separate
routine from P1748, so the two are treated differently in the same sentence.

## Root Cause

`buildMeetingInvite()` has its own small clean-up for the host's name. P1947 added the shared
`safeText()` for the meeting's name only and left the older routine in place.

## Invariants

- Any words a person typed that appear in this email go through `safeText()`. No second routine beside it.
- The email's wording does not change.

## Reproduction Steps

1. Build the invitation email with the same unusual text as the host's name and as the meeting's name.
2. Compare how the two come out in the subject, the HTML body and the plain text.

**Reproduction rate:** 100%

## Expected Behavior

Both names come out the same way, in all three places. Ordinary names look exactly as the person wrote them.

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

## Acceptance Criteria

- [ ] The host's name comes out the same way as the meeting's name in the subject, the HTML body and the plain text: `handler.test.ts`
- [ ] Ordinary names, including accents, apostrophes and titles such as "Dr. Anna", come out unchanged: `handler.test.ts`
- [ ] A host's name with nothing readable in it shows as "Someone": `handler.test.ts`
- [ ] The rest of the email is word for word as before: the existing tests for its wording pass unedited

## Related

P1748 (meeting invitations) · P1947 (meeting names)

---
status: week
type: bug
rank: 416
severity: medium
workstream: foundation
date_reported: '2026-12-14'
created_date: '2026-12-14'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [calls, deploy, store-app]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1851: The first call after a site update can fail with "The call could not start."

## Summary

A page that was opened before a site update can fail its first call with "The call could not start."
The call screen gives no hint that reloading may help.

## Root Cause

**Hypothesis, not proven.** The call engine is downloaded only when a call joins (P1749). A page opened
before an update asks for the old engine file, which the new deploy no longer serves.

- Seen once, 2026-12-14: the Android app had been open since 14:34, the site was updated about 14:56, and
  the next call failed while the app showed "New version available". A later call connected.
- Checked: an engine file name that does not exist returns 404 on claritypledge.com.
- Checked in code: a failed engine load ends the join with the reason `failed`, which is that exact text.
- Not checked: that the engine file was the one that failed in that call. Other failures give the same text.

**Cheapest disproof:** load a page, make the engine file return 404, place a call. If the text differs, the
hypothesis is wrong.

## Invariants

- The engine stays out of the app shell (P1749, size gate).
- A failed engine load must not use up extra metered call passes (`passWithEngine`).
- A reload must not drop a ringing or accepted call without the person knowing.

## Reproduction Steps

1. Signed in, open Chats and leave the page open. Make no call.
2. Deploy a build in which the call engine file has a new name.
3. On the still open page, place or accept a call.
4. Observe: "The call could not start."

**Reproduction rate:** seen once; not reproduced on purpose yet.

## Expected Behavior

The call connects, or the person is told the page is out of date and gets a way to reload and join.

## Actual Behavior

The call ends with "The call could not start." If the hypothesis holds, trying again on the same page asks
for the same missing file.

## Affected Files

- `src/lib/calls/call-loader.ts`: `loadCallRuntime`, `passWithEngine`
- `src/lib/calls/use-call.ts`: the join turns an engine failure into `failed`
- `src/app/pages/chat/call/call-room-copy.ts`: the text
- `src/components/chunk-error-boundary.tsx`: pages already handle a missing old file; the call join catches its own error
- `src/lib/app-update-check.ts`: already tells whether a newer build is live

## Severity

**Medium.** The call fails, but a reload should get past it. It can affect anyone with a page open across an update.

## Fix Approach

Reproduce first with a missing engine file. Then pick one: load the engine early when a newer build is
found, or give this failure its own reason and offer a reload that returns to the call. New wording is a
founder decision. `call_join_failed` (P1847) records the reason, so check how often `failed` occurs.

**Checked 2026-12-29 (read from the code, not reproduced).** The first option cannot work: a newer build is only found once it is live, and by then the server no longer has the old engine file. The service worker keeps such a file only after its first use (`shellPrecache.manifestTransform`, `vite.config.ts`). A failed engine load already makes the app look for a newer build at once and offer the update after the call (`vite:preloadError`, P1587). What is left is the second option: tell the person, and reload back into the call.

[FOUNDER DECISION: the words shown when a call cannot start because the page is older than the site.]

## Acceptance Criteria

- [ ] A test with a missing engine file fails on today's code and passes after the fix.
- [ ] On a page older than the deploy, a placed call and an accepted call each connect, or offer a reload that leads back to the call.
- [ ] An offline failure is not reported as an old page.
- [ ] No extra call passes are requested compared with today.

## Related

P1749 (the engine loads at join) · [P1847](done/2026-06-10/p1847_direct_call_waits_for_hidden_window.md) · [P1849](done/2026-06-10/p1849_android_app_never_rings_in_background.md)

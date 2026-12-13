---
status: week
type: bug
rank: 412
severity: high
workstream: growth
date_reported: '2026-12-14'
created_date: '2026-12-14'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [android, upgrade, pricing, google-play]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
related: [p1822, p1738]
---

# P1840: The Android app shows "Upgrade to Premium", which leads nowhere and breaks Google's payment rule

## Summary

The upgrade messages P1822 added show inside the Android store app too. The button opens `/pricing`, which the app sends to the home page, and an invitation to pay outside Google Play is not allowed in the app.

> Founder, 2026-12-14: *"will it be part of our android app autoamtically or we cant and once release d for android would have to create sucbsicriotns"*

## Root Cause

`UpgradePrompt` never checks `isStoreApp()`. P1738 hid every payment button in the app (D7, D15) and guarded `/pricing`, `/offers` and `/donate`. P1822 was built alongside it and added a new payment button that this guard does not cover. P1738 D20 records the rule: no "links, messaging, advertisements, or other calls to action" that lead to payment outside Google Play (read 2026-12-10; re-read it when fixing).

Found by reading the code on `main` on 2026-12-14. Not yet seen on a phone.

## Invariants

- Nothing shown inside the store app offers, links to or suggests a payment on the website (P1738 D7, D20).
- A person who already pays on the website keeps Premium in the app. The plan belongs to the account, not the device (P1822 D0).

## Reproduction Steps

1. In the Android store app, sign in as a verified person on the Free plan, with the plan limits on.
2. Start a group call, and have two more people join.
3. Observe the line about the third person, ending "upgrade to Premium", and the "Upgrade to Premium" button.
4. Tap the button. Expected from the code: the app leaves the call screen for the home page. Check what happens to the running call.

The transcription limit notice and the Mirror monthly limit show the same button.

**Reproduction rate:** expected every time, from the code.

## Expected Behavior

In the store app the person is told what the limit is and when the call ends for someone, with no upgrade button and no mention of upgrading. Browsers are unchanged.

`[FOUNDER DECISION: the app wording. Proposal for the call line: "The call will end for {name} in 5:00." The transcription and Mirror lines already work without the button.]`

## Actual Behavior

The app shows the upgrade text and a button that goes to the home page.

## Affected Files

- `src/app/components/plans/upgrade-prompt.tsx`: the one button all three places use
- `src/app/components/calls/call-plan-banner-model.ts`: the call line's text says "upgrade to Premium"
- `src/app/components/plans/TranscriptionLimitNotice.tsx`, `src/app/pages/chat/MirrorReplyState.tsx`: the other two users
- `src/lib/store-app.ts`: `isStoreApp()`, the existing check

## Severity

**High**: it blocks sending the app to Google. Today only internal testers have the app.

## Fix Approach

Hide the button in `UpgradePrompt` when `isStoreApp()`, and give the call line an app version without the upgrade sentence. Check every other text P1822 added for the same wording. The site loads live inside the app, so the fix reaches installed apps with the next website push, without a new app version.

Selling Premium inside the app through Google Play billing is separate work and not part of this bug.

## Acceptance Criteria

- [ ] In the store app, none of the three limit messages shows an upgrade button or the word "upgrade" (unit tests with `isStoreApp()` true)
- [ ] In a browser, all three are unchanged (unit tests with it false)
- [ ] A test fails if a new component links to `/pricing` without the store-app check
- [ ] Looked at inside the Android app on a phone

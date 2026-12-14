---
status: all-done
type: bug
rank: 412
severity: high
workstream: growth
date_reported: '2026-12-14'
date_resolved: '2026-12-14'
root_cause: "New payment links (P1822 limit messages, P1828 Pricing menu item) did not use the store-app check"
resolution: "The upgrade button, the upgrade sentence and the Pricing menu item are hidden in the app; a test fails on a payment link in a file without the check"
created_date: '2026-12-14'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [android, upgrade, pricing, google-play]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
related: [p1822, p1738]
reproduce_artifact:
  test_file: src/tests/p1840-store-app-no-upgrade.test.tsx
  root_cause: "UpgradePrompt and the call line text never checked isStoreApp(), so the P1822 payment offer showed inside the Android app"
  confidence: high
  surfaces_in_scope: [call-grace-line, call-length-line, transcription-limit, mirror-limit, pricing-menu-item]
  surfaces_deferred: []
  reproduced_at: 2026-12-14
  fix_shape: decided
completed_at: 2026-12-14
---

# P1840: The Android app shows "Upgrade to Premium", which leads nowhere and breaks Google's payment rule

## Summary

The upgrade messages P1822 added show inside the Android store app too. The button opens `/pricing`, which the app sends to the home page, and an invitation to pay outside Google Play is not allowed in the app.

> Founder, 2026-12-14: *"will it be part of our android app autoamtically or we cant and once release d for android would have to create sucbsicriotns"*

## Root Cause

`UpgradePrompt` never checks `isStoreApp()`. P1738 hid every payment button in the app (D7, D15) and guarded `/pricing`, `/offers` and `/donate`. P1822 was built alongside it and added a new payment button that this guard does not cover. P1738 D20 records the rule: no "links, messaging, advertisements, or other calls to action" that lead to payment outside Google Play (read 2026-12-10; re-read it when fixing).

Found by reading the code on `main` on 2026-12-14. Confirmed the same day by a test that renders each message with the store-app check on: the button showed in all four (the call has two lines), and the third-person line said "upgrade to Premium". Not yet seen on a phone.

## Invariants

- Nothing shown inside the store app offers, links to or suggests a payment on the website (P1738 D7, D20).
- A person who already pays on the website keeps Premium in the app. The plan belongs to the account, not the device (P1822 D0).

## Reproduction Steps

1. In the Android store app, sign in as a verified person on the Free plan, with the plan limits on.
2. Start a group call, and have two more people join.
3. Observe the line about the third person, ending "upgrade to Premium", and the "Upgrade to Premium" button.
4. Tap the button. Expected from the code: the app leaves the call screen for the home page. Check what happens to the running call.

The transcription limit notice and the Mirror monthly limit show the same button.

The website menu inside the app also lists "Pricing" (added by P1828), which goes to the home page. Found during the fix, by a parallel session.

**Reproduction rate:** expected every time, from the code.

## Expected Behavior

In the store app the person is told what the limit is and when the call ends for someone, with no upgrade button and no mention of upgrading. Browsers are unchanged.

App wording: the call line is "The call will end for {name} in 5:00.", the approved browser line without its upgrade sentence. The transcription and Mirror lines stay as they are, without the button. Built on the founder's instruction of 2026-12-14 to finish this without asking; the wording itself was the agent's proposal.

## Actual Behavior

The app shows the upgrade text and a button that goes to the home page.

## Affected Files

- `src/app/components/plans/upgrade-prompt.tsx`: the one button all three places use
- `src/app/components/calls/call-plan-banner-model.ts`: the call line's text says "upgrade to Premium"
- `src/app/components/plans/TranscriptionLimitNotice.tsx`, `src/app/pages/chat/MirrorReplyState.tsx`: the other two users
- `src/app/components/layout/navigation-menu-items.tsx`: the menu with the Pricing item
- `src/lib/store-app.ts`: `isStoreApp()`, the existing check

## Severity

**High**: it blocks sending the app to Google. Today only internal testers have the app.

## Fix Approach

Hide the button in `UpgradePrompt` when `isStoreApp()`, and give the call line an app version without the upgrade sentence. Check every other text P1822 added for the same wording. The site loads live inside the app, so the fix reaches installed apps with the next website push, without a new app version.

Selling Premium inside the app through Google Play billing is separate work and not part of this bug.

## Acceptance Criteria

- [x] In the store app, none of the three limit messages shows an upgrade button or the word "upgrade" (unit tests with `isStoreApp()` true)
- [x] In the store app, no menu links to a pricing page (unit tests over each menu form, signed in and signed out)
- [x] In a browser, all of them are unchanged (unit tests with it false)
- [x] A test fails if a new component links to `/pricing` without the store-app check
- [x] Looked at with the app marker set, in Chrome at phone and desktop widths, 2026-12-14: the limit messages had no link (the same page without the marker had four) and the open menu had no Pricing. Not seen in the installed app, which loads the live site. [post-deploy] Look at the menu inside the Android app on a phone

## Known Limits

- The guard test matches known payment paths and wording in `.ts` and `.tsx` files. It misses a second link added to a file that already has the check, an address built from a variable origin, billing words it does not list, and text in JSON or markdown.

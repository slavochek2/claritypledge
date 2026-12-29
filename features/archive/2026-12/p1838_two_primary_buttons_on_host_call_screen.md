---
status: rejected
type: bug
rank: 410
severity: low
workstream: growth
date_reported: '2026-12-12'
created_date: '2026-12-12'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [calls, meetings, upgrade, design-system]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
rejected_reason: "already fixed by P1857: the card holds no filled button any more"
---

# P1838: A Free meeting host can see two filled blue buttons at once during a call

> **Closed 2026-12-30, already done:** P1857 gave the card's button the blue-bordered style at all times (`MeetingReadyCard.tsx`, test D110 in `p1748-meeting-new.test.tsx`), so only "Upgrade to Premium" can be filled.

## Summary

When an upgrade message (P1822) appears while the "Your meeting's ready" card (P1748, P1820) is still open, the host's call screen shows two filled primary buttons: "Upgrade to Premium" and the card's add-people button. The house rule is one primary action per view (P955).

This exists only where P1822 is present, so this spec ships on P1822's branch.

## Root Cause

Each component picks the primary style without knowing about the other. `MeetingReadyCard` uses the default `Button`; `CallPlanBanner` renders `UpgradePrompt` with its own filled button. The banner already shows one Upgrade button when it has several lines, but that logic covers only its own lines.

## Reproduction Steps

1. On TEST, sign in as a person on the Free plan, with the plan limits switch on.
2. Start a meeting, and leave the "Your meeting's ready" card open.
3. Have two more people join the call.
4. Observe on the host's screen: the line about the third person with "Upgrade to Premium", and the card with its filled add-people button.

**Reproduction rate:** expected every time while the card is open, from the code. The two buttons were seen together in P1822's browser check on TEST.

## Expected Behavior

One filled button at a time. While an upgrade message shows, "Upgrade to Premium" is the primary action because it is time-limited, and the card's button uses the blue-bordered secondary style. With no upgrade message, the card looks as it does today.

## Actual Behavior

Both buttons are filled blue and compete.

## Affected Files

- `src/app/pages/chat/meeting/MeetingReadyCard.tsx`: the add-people `Button` has no variant, so it is filled
- `src/app/components/calls/CallPlanBanner.tsx`: holds the plan state that decides whether an Upgrade button shows
- `src/app/components/plans/upgrade-prompt.tsx`: the filled Upgrade button

## Severity

**Low**: cosmetic. Both buttons work.

## Fix Approach

Let the card know whether the banner is showing an Upgrade button, and switch the card's button to `variant="outline"` (blue-bordered) while it is. Reuse the banner's existing plan read; do not add a second 15-second poll. Check the host's "wants to join" popup (P1825) for the same clash.

## Acceptance Criteria

- [ ] With an upgrade message and the card both showing, only "Upgrade to Premium" is filled
- [ ] With no upgrade message, the card's button is filled as before
- [ ] No extra plan-state requests per call
- [ ] Looked at in a browser at 320, 375 and 1280 pixels wide

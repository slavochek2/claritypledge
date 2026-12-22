---
status: all-done
type: story
rank: 443
workstream: growth
created_date: '2026-12-22'
tags: [android, pricing, plan-limits, google-play]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related: [p1738, p1840, p1892, p1894, p1899]
spec_review_hash: ef81e3fbc2fe37e5176a7579ddf94be1c599d7feb164ef6b16ca970c65a75509
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-22
---

# P1897: Support in the Android app says where plans are managed

On 2026-12-22 the pricing page and the plan notices (Part B below) moved to P1899, which waits for P1892 and P1894. This task is Part A, Support.

## Problem

**Situation:** The Android app sells nothing. `/pricing` opened in the app goes to the home page with no explanation (P1738 D15), and a plan limit shows no way forward (P1840).
**Complication:** The app is public since December 2026. A person who reaches a limit there, or opens a shared pricing link, cannot tell that plans exist or where to manage them.
**Question:** What can the app say within Google's rules?

> Founder, 2026-12-22: *"what happens if they go to slash pricing we need to tell them go on open in Chrome or what?"* The recommendation below was approved the same day: *"yes lets do it follow you rrecomemdnaitons"*.

## Appetite

Blast radius: normal (one page state, the plan notices and Support's plan answers, in the Android app only; a wrong wording risks a Google policy warning). Reversibility: git revert, live on the next site deploy. Decision density: zero, the wording is approved.

## Invariants

- Nothing in the Android app links to, or has a button for, a payment or a page that leads to one (P1738 D7, D20).
- The app shows no price, and no plan is sold in it.
- **Changed from P1840:** its invariant said nothing in the app "suggests" a payment on the website. The one approved text below is now the only exception.
- A plan bought on the website keeps working in the app (P1840).

## Solution

The approved text, used word for word everywhere:

> Plans can't be bought in the app. You can manage your plan on our website.

**Part A, now: Support.** Support's guide tells people how to buy Guided start and where the plans are, and the server does not know when a question comes from the app. The app hides only the link button (found in review, 2026-12-22; live today).

1. The app tells the server that the question comes from the app. A question there about plans, prices or buying is answered with the approved text and no buying steps. This is enforced outside the model's own judgment, not only by an instruction to it. The rest of Support is unchanged.
2. Older answers in the chat that contain buying steps are not shown in the app; the approved text stands in their place. Answers read in a browser are unchanged.

**Part B, the pricing page and the notices:** moved to P1899.

In both parts "our website" is plain text: no address, not tappable. The text is one shared constant.

**Policy basis** (read 2026-12-22, [Google's payments FAQ](https://support.google.com/googleplay/android-developer/answer/10281818)): apps that sell nothing inside "may choose to provide additional information about purchasing options without direct links", with the example "Go to our website to upgrade your subscription to Premium". Read it again when building.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Google reads the text as a call to action | MITIGATE | It is milder than Google's own example, with no link, address or price |
| P1840's guard misses wording such as "Buy a plan on our website", and a second link in a file that already has the check | MITIGATE | Tests render each place in the app and compare its full text |
| Some people will not find the website by themselves | ACCEPT | A link is not allowed under the general rule. Regional exceptions need Google's programmes |

**Non-Goals**
- Do NOT add Google Play billing. Reconsider when people who reach a limit in the app regularly do not upgrade on the website.
- Do NOT put Pricing back in the app's menu.
- Do NOT change `/donate`, or anything in a browser.

## Acceptance Criteria

- [x] In the app, asking Support "How much is Premium?", "How do I buy Guided start?" and "Where are the plans?" gives the approved text, with no price, link or buying steps. An older answer with buying steps does not show them. (18 questions to the live model on the final code, 2026-12-22: every plan question got the text, every other one its normal answer. Older answers: e2e/p1897-support-in-app.spec.ts, 6 passed at 320, 375 and 1280 px.) `[post-deploy]` ask the production server the same three.
- [x] In a browser, Support is the same as on main just before this change. (same e2e run, browser half; src/tests/p1897-support-in-store-app.test.tsx)

## Done-When

- [x] Server tests show the app answer for plan questions, and the unchanged answer for a browser. (src/tests/p1897-support-in-store-app.test.tsx, support-agent/handler.test.ts)

## Related

- P1738 (D7, D15, D20), P1840, P1845 (who is offered an upgrade), P1892 (notices, Usage page), P1894 (Team plan).

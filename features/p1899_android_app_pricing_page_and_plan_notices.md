---
status: blocked
type: story
rank: 1
workstream: growth
created_date: '2026-12-22'
tags: [android, pricing, plan-limits, google-play]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related: [p1738, p1840, p1892, p1894, p1897]
blocked_by: [p1892, p1894]
---

# P1899: The Android app's pricing page and plan notices say where plans are managed

Split from P1897 on 2026-12-22, so its finished Support part could ship. The text and the scope are the founder's decisions recorded there. Build after P1892 and P1894 ship: P1892 replaces the notices and adds the Usage page, P1894 renames the plan.

## Problem

**Situation:** The Android app sells nothing. `/pricing` opened in the app goes to the home page with no explanation (P1738 D15), and a plan limit shows no way forward (P1840).
**Complication:** The app is public since December 2026. A person who reaches a limit there, or opens a shared pricing link, cannot tell that plans exist or where to manage them.
**Question:** What can the app say within Google's rules?

> Founder, 2026-12-22: *"what happens if they go to slash pricing we need to tell them go on open in Chrome or what?"* The recommendation below was approved the same day: *"yes lets do it follow you rrecomemdnaitons"*.

## Appetite

Blast radius: normal (one page state and the plan notices, in the Android app only; a wrong wording risks a Google policy warning). Reversibility: git revert, live on the next site deploy. Decision density: zero, the wording is approved.

## Invariants

- Nothing in the Android app links to, or has a button for, a payment or a page that leads to one (P1738 D7, D20).
- The app shows no price, and no plan is sold in it.
- **Changed from P1840:** its invariant said nothing in the app "suggests" a payment on the website. The one approved text below is now the only exception.
- **Changed from P1738 D15 and D20:** `/pricing` no longer goes to the home page in the app. `/donate` still does.
- A plan bought on the website keeps working in the app (P1840).

## Solution

The approved text, used word for word everywhere. It is the constant `STORE_APP_PLAN_LINE` that P1897 added:

> Plans can't be bought in the app. You can manage your plan on our website.

1. **`/pricing` in the app** (`/program` and `/offers` already redirect to it) shows the text under the title "Pricing". The page keeps its present header and menu. The browser page's description, which names prices, is not used.
2. **One rule for everything else:** wherever a browser shows this person an Upgrade button, the app shows the text instead. That includes the early warning, the recording panel, and the Usage page if it offers Upgrade in a browser. Where a browser shows no Upgrade (a paid member, a guest who cannot act, a plan that could not be read), the app adds nothing.
3. **In a call notice** the text appears once, below all lines and outside their scrolling area, at every width.

"Our website" is plain text: no address, not tappable.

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

- [ ] In the app, opening `/pricing`, `/program` or `/offers` shows the approved text, with no price and no link or button to a payment, and the menu works.
- [ ] In the app, a Free member at each limit or warning where a browser offers Upgrade sees the message and the approved text, with nothing to tap in the text.
- [ ] In the app, a paid member and a guest who cannot act on the limit do not see the text.
- [ ] In a browser, the pricing page and every notice are the same as on main just before this change.

## Done-When

- [ ] Tests render the pricing page and every place that offers Upgrade in a browser, in the app and in a browser. In the app they compare the full text and find no payment link.
- [ ] Those tests are seen to fail when a payment link, "Buy a plan on our website" or "Get Team" is added to a place that already has the app check.
- [ ] The P1738 test that expects the pricing page to go home in the app is changed to expect the text, naming this spec.
- [ ] Pictures at 320 and 375 px of the page, and of a call notice with two lines at 360x643, show the text covering no call control.
- [ ] On a real Android phone: a shared `/pricing` link opens the text and the menu leads away; a Free host at a limit sees the text; a paid member does not. This uses a test build. `[post-deploy]` repeat the first check in the store app.

## Related

- P1897 (Support part, and the shared text), P1738 (D7, D15, D20), P1840, P1845 (who is offered an upgrade), P1892 (notices, Usage page), P1894 (Team plan).

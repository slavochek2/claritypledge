---
status: all-done
type: story
rank: 1
workstream: growth
created_date: '2026-12-22'
tags: [android, pricing, plan-limits, google-play]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related: [p1738, p1840, p1892, p1894, p1897]
spec_review_hash: acd693c01fd071ff40410f53940ca5061570c42f9041b881baa167c141acf4ba
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-26
---

# P1899: The Android app's pricing page and plan notices say where plans are managed

Split from P1897 on 2026-12-22, so its finished Support part could ship. The text and the scope are the founder's decisions recorded there. P1892 (the notices, the Usage page) and P1894 (the plan) have shipped.

**Text changed 2026-12-26 (founder):** the sentence of 2026-12-22 said "You can manage your plan on our website", which tells nobody that upgrading is possible or where. Founder: *"maybe we should say open the clartiyplege.com and login in your browser rather then on our webiste? - more straighforard"*. A new text was approved the same day and replaces the old one everywhere, Support included. During the build the founder asked to name the page too: *"or we say open pricing page on clarityplege.ocm ?"*. The text below does; the founder sees it in the pictures before it goes live. The full address `claritypledge.com/pricing` was considered and left out: it is no link, but it names the page where people pay, and none of Google's examples does that.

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

The approved text, used word for word everywhere, Support in the app included. It is the constant `STORE_APP_PLAN_LINE` that P1897 added, now in `supabase/functions/_shared/store-app-plan-line.ts`:

> Plans can't be bought in the app. To upgrade or manage your plan, open the Pricing page on claritypledge.com in your browser and log in.

1. **`/pricing` in the app** (`/program` and `/offers` already redirect to it) shows the text under the title "Pricing". The page keeps its present header and menu. The browser page's description, which names prices, is not used.
2. **One rule for everything else:** wherever a browser shows this person an Upgrade button, the app shows the text instead. That includes the early warning, the recording panel, and the Usage page if it offers Upgrade in a browser. Where a browser shows no Upgrade (a paid member, a guest who cannot act, a plan that could not be read), the app adds nothing.
3. **In a call notice** the text appears once, below all lines and outside their scrolling area, at every width.

The address is plain text and never tappable: no link, and no full address of the pricing page. On Android a tapped link to our site can open the app again, so the text says "in your browser".

**4. Support** uses the new text through the same constant. An answer saved with the old text is shown with the new one in the app, and is still left out of what the model reads in a browser.

**Policy basis** (read 2026-12-22 and again 2026-12-26, [Google's payments FAQ](https://support.google.com/googleplay/android-developer/answer/10281818)): apps that sell nothing inside "may choose to provide additional information about purchasing options without direct links", with the example "Go to our website to upgrade your subscription to Premium". Another of its examples names the site: "any movie you rent through our website.com will be immediately available". "Directly linking to a webpage that could lead to an alternate payment method" is forbidden, also in the phone's browser. The US and EEA exceptions need Google's programmes.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Google reads the text as a call to action | MITIGATE | It says what Google's own examples say ("Go to our website to upgrade"), with no link and no price. "Open the Pricing page ... in your browser and log in" is our addition, not one of the examples |
| P1840's guard misses wording such as "Buy a plan on our website", and a second link in a file that already has the check | MITIGATE | Tests render each place in the app and compare its full text |
| A notice about one more person in a call says when it ends for them, not that the plan is the reason (the browser's reason says "upgrade to Premium") | ACCEPT | Changing it needs new wording from the founder |
| Some people will not type the address | ACCEPT | A link is not allowed under the general rule. Regional exceptions need Google's programmes |

**Non-Goals**
- Do NOT add Google Play billing. Reconsider when people who reach a limit in the app regularly do not upgrade on the website.
- Do NOT put Pricing back in the app's menu.
- Do NOT change `/donate`, or anything in a browser.

## Acceptance Criteria

- [x] In the app, opening `/pricing`, `/program` or `/offers` shows the approved text, with no price and no link or button to a payment, and the menu works. (e2e/p1899 at 320, 360 and 375 px, all three addresses, and the menu opened to Usage)
- [x] In the app, a Free member at each limit or warning where a browser offers Upgrade sees the message and the approved text, with nothing to tap in the text. (src/tests/p1899 and p1840, whole text compared in each place)
- [x] In the app, Support answers a question about plans with the new text, also where an older answer holds the old one, and the address in it cannot be tapped. (src/tests/p1897, handler.test.ts, e2e/p1897)
- [x] In the app, a paid member and a guest who cannot act on the limit do not see the text. (src/tests/p1899, p1840)
- [x] In a browser, the pricing page and every notice are the same as on main just before this change. (the browser cases of the same tests; a notice keeps its row layout)

## Done-When

- [x] Tests render the pricing page and every place that offers Upgrade in a browser, in the app and in a browser. In the app they compare the full text and find no payment link. (360 unit tests passed)
- [x] Those tests are seen to fail when a payment link, "Buy a plan on our website" or "Get Team" is added to a place that already has the app check. (three changes at once, 5 tests failed; the early warning card is now compared whole as well)
- [x] The P1738 test that expects the pricing page to go home in the app is changed to expect the text, naming this spec. (done, names P1899)
- [x] Pictures at 320 and 375 px of the page, and of a call notice with two lines at 360x643, show the text covering no call control. (e2e/p1899 measures the notice against every call control; sideways 740x340 measured by hand)
- [x] On a real Android phone: a shared `/pricing` link opens the text and the menu leads away; a Free host at a limit sees the text; a paid member does not. This uses a test build. `[post-deploy]` repeat the first check in the store app. (2026-12-26, Galaxy S25 Ultra, test app on the test site built from this branch: the link opened the text in the app; the menu opened from it and led to Usage; a Free host with 5 of 5 hours used was refused by the real server and read the text; a Premium member did not see it on Usage; signed out, the page has its header and a menu without Pricing)

## Related

- P1897 (Support part, and the shared text), P1738 (D7, D15, D20), P1840, P1845 (who is offered an upgrade), P1892 (notices, Usage page), P1894 (Team plan).

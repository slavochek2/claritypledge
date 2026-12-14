---
status: all-done
type: story
rank: 413
workstream: growth
created_date: '2026-12-14'
tags: [pricing, plans, copy, landing]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
related: [p1794, p1822, p1840]
spec_review_hash: b97e8854900c7d51a21672df0d330915489a4f42db46bea24c5dc25f107ef103
spec_review_vendors: [gemini]
completed_at: 2026-12-14
---

# P1841: The pricing page says who each plan is for and which one you have

## Problem

**Situation:** `/pricing` (P1794) compares Free, Premium and Custom row by row. Compared on 2026-12-14 with Google's AI plans page, our exact numbers read better than Google's wording.
**Complication:** The page never says who a plan is for or what the product does: the headline is "Pricing". A Premium member still sees "Subscribe for $29/month" and learns they already have it only after clicking. The page does not say that guests of a paying host pay nothing, "Cancel any time" is the last sentence of the VAT note, the Custom card has an empty space where the price goes, and "Mirror agent messages" is never explained.
**Question:** Which words and which signed-in state close these gaps without changing the offer?

> Founder, 2026-12-14: *"should we get inspired and imporve our /pircing in any way in temrs of ux ui and copyright? and what we list there and how"*. After seeing the proposed changes and copy: *"ok lets do it"*.

## Appetite

- **Blast radius:** normal. One public page, but it carries the buy button; hiding Subscribe from someone who is not Premium loses a sale.
- **Reversibility:** high, a git revert.
- **Decision density:** zero left. The founder approved the copy below on 2026-12-14.

## Solution

Copy is verbatim and founder-approved.

1. **Header:** H1 "Make sure you understood each other"; under it "Start free. Pay when you host groups." The browser title stays "Pricing | Clarity Pledge".
2. **One line under each plan name:** Free "For one-on-one conversations"; Premium "For people who host group calls"; Custom "For companies training whole teams".
3. **Custom's price slot** reads "Let's talk". Still no price.
4. **Yearly** keeps "$290/year" and adds "about $24 a month" ($290 / 12 = $24.17). Monthly shows no extra line.
5. **Under the Subscribe button:** "Cancel any time. Your guests join free." The sentence about cancelling leaves the VAT note, so the cards and notes say it once (the thank-you banner after checkout keeps its "Manage or cancel" link). The line shows only with the Subscribe button, not with "Manage subscription". On desktop the other two cards keep the same empty space under their buttons, so the three buttons stay in line; on phones no empty space is added.
6. **The Mirror row**, on both cards, gets a second line: "an AI that helps you put your thinking into words".
7. **Signed-in visitors see their plan,** read from the existing `my_plan()`:
   - On Premium: the Premium card is marked "Your plan" and its button is "Manage subscription", opening the Stripe customer portal. That button is blue-bordered, not filled, since there is nothing left to buy; the card keeps its blue ring. Its click is tracked with the destination "portal", so it is not counted as a purchase attempt.
   - On Free: the Free card is marked "Your plan". Subscribe is unchanged.
   - Any signed-in visitor, whatever the plan read says, sees "Open chats" on the Free button (it already goes to `/chats`); signed out it stays "Start free".
   - "Your plan" sits beside the plan name, outside the heading, so the heading still reads "Free" or "Premium".
   - While the plan is loading, or if the read fails: no mark, and Subscribe works as today.

## Invariants

- If the plan is unknown, the buy button stays available. Only a confirmed Premium answer replaces it.
- At most one filled primary button in the page content (P955, P1794). Buttons stay after the plan rows, at the bottom of each card (decisions.md 2026-12-10); only the short line of Solution 5 sits below one.
- Free and Premium list the same rows in the same order (decisions.md 2026-12-10).
- Nothing here shows in the Android store app: `/pricing` redirects there (P1738 D7).
- A signed-in buyer's checkout is created on the server, never through a Payment Link (P1822 D2).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The plan read is slow or fails and hides Subscribe | MITIGATE | Unknown plan behaves as today; unit-tested |
| A person on the exempt list reads as Premium but has no Stripe subscription to manage | ACCEPT | Today that list is the founder only (P1822 D9); the portal asks for an email and finds nothing |
| The new wording does not raise sales | ACCEPT | UNTESTED; the case is removing confusion. Falsifier: Subscribe and Start free clicks per pricing visit do not rise |

**Non-Goals**
- Do NOT change prices, limits, plan names, card order or button position.
- Do NOT add a "Recommended" label or a benefits section (decisions.md 2026-06-23).
- Do NOT name job titles in the copy (decisions.md 2026-08-19).
- Do NOT change the database, the checkout function or the Stripe setup.

## Acceptance Criteria

- [x] A visitor sees the new headline and subline, one "For…" line on each card, and "Let's talk" on Custom.
- [x] Choosing Yearly shows "$290/year" with "about $24 a month"; Monthly does not show that line.
- [x] "Cancel any time. Your guests join free." sits under the Subscribe button, and cancelling is mentioned nowhere else in the plans' notes.
- [x] The Mirror row on Free and Premium explains what it is.
- [x] A signed-in Premium member sees "Your plan" on Premium and "Manage subscription" instead of Subscribe.
- [x] A signed-in Free member sees "Your plan" on Free, "Open chats", and a working Subscribe button.
- [x] If the plan cannot be read, Subscribe still shows and works.
- [x] No sideways scroll at 320, 375, 1024 and 1440 px, no text cut off in the screenshots, and at 1024 and 1440 px the three buttons share the same top edge.

Evidence: `src/tests/p1841-pricing-current-plan.test.tsx`, `src/tests/p1794-pricing-plans.test.tsx`, `e2e/p1794-pricing.spec.ts` (widths, button tops at 1024 and 1440, a real new account marked Free); screenshots signed out, Free and Premium (the Premium answer stubbed in the browser) at phone and desktop widths, with a separate visual check.

## Known Limitations (from the /finish review, set aside)

- A Premium member sees Subscribe for a moment until the plan is read; the cards then shrink slightly. The buy button must stay while the plan is unknown.
- If that read fails and a Premium member presses Subscribe, the card says "You're already on Premium" with a manage link, but the button stays. No second charge is possible.
- Button alignment is measured automatically only when signed out; the signed-in states were checked by screenshot.

## Related

- P1794 (the page), P1822 (plans, limits, `my_plan()`), P1828 (menu link), P1840 (the app's upgrade prompt; separate surface).

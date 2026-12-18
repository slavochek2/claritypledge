---
status: all-done
type: story
rank: 427
workstream: monetization
created_date: '2026-12-16'
tags: [pricing, offer, copy]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: 940f70a5763e0704a0d976ef240917d79cf7a1914c228ad42dc3b7a9a384f891
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-17
superseded_by: p1878
---

# P1866: The pricing page leads with a guided start

## Problem

**Situation:** `/pricing` shows Free, Premium and Custom. Its line under the headline is "Start free. Pay when you host groups." Founder help is named only under Custom, "For companies training whole teams".
**Complication:** People get stuck alone. In a first try of the practice in December 2026, the other person kept asking what to do next. The page sells the software as the way in and help as something for companies, so a single leader who needs help finds nothing to buy.
**Question:** How does the page say "start with help, then carry on by yourself", with a price a person can check?

> Founder, 2026-12-16: "it seems right now that people can start as free and upgrade the premium and my help is optional i don't know how to avoid that idea because i think it communicates that idea". On showing the price: "then it's cool to have it visible because they can check the pricing it's official pricing".

## Appetite

- **Blast radius:** normal. One public page, but it carries the buy button.
- **Reversibility:** high, a git revert.
- **Decision density:** none open. The start of the guarantee was settled on 2026-12-16.

## Solution

Copy is verbatim and founder-approved (2026-12-16, changed 2026-12-17 after the founder saw the first two layouts).

> Founder, 2026-12-17, on the first layout (a wide card above the plans): "if it's a package it should be among the three". On the second: "They don't start with the first session", "maybe get it start has to be in the middle", "there is two weeks money-back guarantee ... you put it like super super small but it's actually a big thing". On a separate questions link under the button: "They can see below that a custom offer there is a big button 15 minutes. We don't need to repeat it again."

1. **Header.** The headline stays "Make sure you understood each other". The line under it becomes "Start by getting guided help directly from the founder, then carry on by yourself." The description search engines show names Guided start too.
2. **Three cards in a row: Free, Guided start, Premium.** Guided start sits in the middle, with the blue ring and the page's only filled button. Custom, for companies, is a full-width strip below the three. There is no monthly/yearly switch over the page: under Premium's price a link reads "or $290 a year, 2 months free" (and "or $29 a month" once yearly is chosen), so the three prices stay on one line and the choice plainly belongs to Premium.
3. **Guided start card:**
   - "Guided start", "For leaders of high-stakes meetings", "$1,200 for 3 months"
   - A badge under the price: "Two-week money-back guarantee"
   - Above the rows, as a plain line and not a feature row: "Everything in Premium included"
   - Rows: "Personal coaching" 6 x 45 min, with the founder, every two weeks; "Group training" 6 x 60 min, with the founder, every two weeks
   - Button: "Work with the founder", which opens the Stripe payment link. A signed-in buyer's profile id rides along as `client_reference_id`, as the Premium link did before P1822; the founder matches payments by hand. No second link under it: Custom's "Book 15 minutes" is right below.
   - When the link is unset or not a Stripe link, the button reads "Checkout temporarily unavailable" and an error goes to Sentry, as for Premium.
   - After paying, Stripe returns the buyer to `/pricing?subscribed=1&plan=guided_start`, which says "Thank you for starting Guided start. The founder will email you to book your first session."
4. **Premium card:** "Keep going after Guided start". Note under the button: "Cancel any time. Your guests join free, up to 30." Rows, price and checkout unchanged.
5. **Custom strip:** "For companies training whole teams", then a plain list: Training, Coaching, Custom features and integrations, Certification. Its list sits in two columns, and "Book 15 minutes →" to `/intro` is a text link, not a fourth plan button.
6. **Signed in, the Free card shows no button.** Everyone signed in already has Free, so the old "Open chats" button is gone; "Your plan" marks it when the plan is known. Signed out, it stays "Start free".
7. **The guarantee.** **Founder decision, 2026-12-16: the two weeks start at the first of the six paid sessions,** so a late first date does not use them up, and a buyer who changes their mind before that session is covered too. The Terms page gets the rule (wording drafted by the agent, the founder reads it before release): "For Guided start, if it is not for you, you can ask for a full refund until two weeks after the first of your six personal sessions. A refund also ends the Premium included with Guided start." The terms version does not change for this: it only adds a rule for a new offer, and version bumps wait for the quarterly terms review (2026-09-14, P1307).
8. **Codes.** The payment link calculates VAT, takes a VAT ID and accepts codes. Any first-customer terms are kept in the private notes, never on the page.
9. **Premium for a buyer** comes through the normal Premium checkout, with a second, personal code that makes three months free. The buyer signs in, subscribes monthly on `/pricing` and enters the code. The founder then sets that subscription in Stripe to end after the three months, so nothing is charged unless the buyer chooses to continue.
   - This was chosen over adding the person to the list of accounts that have Premium without paying: there the Subscribe button is hidden, nothing ends by itself, and the monthly limits do not apply.
   - To continue, the buyer tells the founder or presses the keep-subscription button in the Stripe portal, if the test shows that it works with a set end date.
   - A refund of Guided start also ends this subscription, by hand, the same day (the 2026-12-12 rule). A subscription the buyer had before Guided start is not ended: only the code comes off it.
   - Someone who already pays for Premium is handled before they pay for Guided start: the founder puts the code on their existing subscription, or takes the unused part of a yearly one off the price.

## Invariants

- One filled button in the page content (P955, P1794). It moves to "Work with the founder", and so does the blue ring around the card; "Subscribe" becomes blue-bordered.
- The public page shows the list price only (2026-06-15).
- Every code is limited to the one product it is meant for: Premium's checkout accepts codes, so an unrestricted one would work there too. The three-month code takes $29 off each of three months (a fixed amount, not a percentage) and works once per person. Stripe limits codes by product, and monthly and yearly Premium are one product, so on yearly it takes $29 off once instead of giving a free year.
- Free and Premium keep the same rows in the same order (2026-12-10). Prices, limits and plan names do not change.
- The Android store app shows none of this: `/pricing` sends people home there (P1738 D7), and Stripe returns a Guided start buyer to `/pricing?subscribed=1`, already on the list of links the app hands back to the browser.
- The page makes no claim that a guide works better than starting alone. Nothing measured supports one yet.

## Earlier rulings this touches

- **2026-06-15** put personal work with the founder on ladischenski.com, off this site. The founder reverses that for Guided start.
- **2026-11-02** rejected offers that come down to founder hours as the business. Guided start is founder hours. It stands as a test of that ruling's own falsifier (people who pay for founder-run sessions and then keep using the app without the founder), not as the business. After ten customers the founder decides whether the card stays on the page.
- **2026-06-23**: no benefits section on `/pricing`. Kept.

## Pre-deploy Checklist

- [x] Stripe test mode: Guided start product, $1,200 one-off with VAT added on top, and a payment link that calculates VAT, takes a VAT ID, accepts codes and returns to `/pricing?subscribed=1&plan=guided_start` (agent, founder approved 2026-12-17)
- [x] Stripe live: the same product and link, pasted into `GUIDED_START_URL` in `plans-config.ts` (agent, founder approved 2026-12-17: "create it then properly"; link returns HTTP 200)
- [x] Stripe test mode: the first-customer Guided start code, that product only (agent, founder approved 2026-12-17)
- [x] Stripe live: the first-customer Guided start code, that product only (agent, founder approved 2026-12-17), and the three-month Premium code, Premium only, refused on Guided start in test mode (2026-12-17)
- [x] On release day, `LEGAL_LAST_UPDATED` in `src/app/content/copy.ts` is set to that day, since the Terms text changes (agent; set to December 17, 2026)
- [x] Live check with a one-use 100% code on the Guided start link, as decided on 2026-12-14 — [post-deploy] the founder runs one live checkout with a one-use 100% code on the live site

## Cost Budget

One analytics event per click on "Work with the founder". At 1,000 pricing visits a month that is at most 1,000 events, 0.1% of the 1M monthly allowance. No other metered service is used.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| $1,200 scares visitors away from Free | ACCEPT | UNTESTED. Falsifier: clicks on "Start free" per pricing visit drop by half in the four weeks after release |
| Fewer than three buyers, so no real group call | MITIGATE | The founder says before payment that a personal session replaces it |
| The founder forgets to set the end date, and the card is charged $29 after three months | MITIGATE | It is set the same day the buyer subscribes; the steps are written down with the codes |
| A buyer must enter a card for a free three months | ACCEPT | They just paid by card, and the end date is set |

**Non-Goals**

- Do NOT build a server-side checkout for Guided start. Its Stripe payment link is the checkout.
- Do NOT change the checkout function, the webhook or the database structure.
- Do NOT mention a code or a crossed-out price on the page.

## Acceptance Criteria

- [x] A visitor sees Free, Guided start and Premium in that order, Guided start in the middle with its price and guarantee badge, Custom as a strip below, on desktop and on a phone (375 and 320 px), with nothing cut off and the three buttons level side by side.
- [x] "Work with the founder" is the only filled button and opens the Guided start Stripe payment link; with no link set it says checkout is unavailable and alerts Sentry.
- [x] A buyer returning from Stripe sees the Guided start thank-you line.
- [x] Signed in, the Free card shows "Your plan" when known and no button; signed out it shows "Start free".
- [x] Premium reads "Keep going after Guided start" and "Cancel any time. Your guests join free, up to 30."; Subscribe opens checkout when signed in, and sign-in first when signed out, as today. A Premium member still sees "Your plan" and "Manage subscription".
- [x] Custom lists Training, Coaching, Custom features and integrations, Certification, with no "Everything in Premium".
- [x] In Stripe test mode, a code made for Guided start is refused on Premium (2026-12-17: Stripe answers "This coupon cannot be redeemed because it does not apply to anything in this order"; on Guided start the same code applies).
- [x] The Terms page says when the refund weeks start, in the wording of Solution 7.
- [x] The founder has seen the page and read the Terms wording before release (2026-12-17, on localhost: "great lets bring it ship").

**Moved to a follow-up (agent's call, founder put the agent in charge 2026-12-17):** the test-clock run of the three-month Premium code (nothing charged for three months, then $29). The code itself exists in test and live and is refused on Guided start; the founder sends it to each buyer by hand. Live checkout with the founder's one-use test code reached a small non-zero total (2026-12-17; Stripe refuses a one-time payment brought to $0). [post-deploy] the founder completes that purchase and sees the thank-you line.

## Related

- P1794, P1841: the current pricing page
- P1822: what Premium switches on, and how Stripe tells us who has it
- P1864: the roundtable slides, which carry no price

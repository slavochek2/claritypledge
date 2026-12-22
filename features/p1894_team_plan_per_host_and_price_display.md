---
status: week
type: story
rank: 442
workstream: growth
created_date: '2026-12-22'
tags: [pricing, plans, stripe]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: f9d8bfdc0e8cf19ffdc405576e01773ab4215b19aaad61c8345ed3774c3e4492
spec_review_vendors: [gemini, openrouter]
---

# P1894: Team plan priced per host, yearly price shown per month, Guided start shown per month

## Problem

**Situation:** The pricing page sells Premium at $29 a month or $290 a year, as a per-person plan where guests join free, and Guided start at $1,200 for three months.
**Complication:** With all 30 monthly meeting hours used and transcribed (P1892), the cost of a host's calls and transcription is a large share of the $29 a month, and for a host who mostly holds larger meetings it is more than the whole price (figures in the private notes). "Premium" reads like a personal upgrade, although what is sold is that a team's meetings stop getting stuck. The first price a visitor reads for Guided start is $1,200, and the line under each plan's name does not say clearly who it is for.
**Question:** Which name, price and display let one host start alone, let a team grow without losing us money, and read clearly?

> Founder, 2026-12-22, verbatim, on a flat team price: *"so if all 10 people are on premium and they all have a lot of meetings then they are fucked, right? ... 149 per month for a team up to 10 people but then one person would never buy"*
>
> On showing the yearly price per month: *"This is very smart. I think it's better than what we do"* and *"i like the build annually but display it monthly but then they can change the monthly and then the price slightly increases"*
>
> On Guided start: *"guided start show per month yes so 400 per month for three months yeah makes sense we keep it in the middle"*

## Appetite

- **Blast radius:** normal. The pricing page, checkout, and every place that says "Premium". Nobody pays today.
- **Reversibility:** medium. Copy reverts with git. Stripe prices are created, never edited, so the old ones stay available.
- **Decision density:** none left on price; the words marked *(draft)* are confirmed at QA.

## Decisions (founder, 2026-12-22)

| # | Decision |
|---|---|
| D1 | The paid plan is called **Team** and is priced **per host**. Guests join free. Who is covered does not change (per person since P1822). It answers the team price put off on 2026-12-17 "until the first teams pay": still one price per host, no flat team price. |
| D2 | **$99 per host a month when paid yearly ($1,188 a year)**, or **$119 when paid monthly**. Replaces $29 and $290 (decisions.md 2026-12-16). |
| D3 | The annual price, shown per month, is what the visitor sees first. They can switch to monthly on the card. |
| D4 | Guided start is shown as "$400 / month" and directly under it "paid upfront for 3 months ($1,200 total)". In the price block the three months are said once. It stays the middle card and still includes the paid plan for the buyer. |
| D5 | Lines under the names. Free: "Try it in your next high-stakes one-on-one". Guided start: "Get past the awkward start, with the founder". Team: "For hosts of high-stakes meetings". |

## Solution

1. **Team card.**
   - Large: "$99".
   - Beside it: "per host / month, billed annually".
   - Under it, in small type: "$1,188 a year, plus VAT where it applies", and a link "or $119 a month, month by month" *(draft)*. The link stays under the price, as P1866 decided.
   - After choosing the link: large "$119".
   - Beside it then: "per host / month, billed monthly", with a link back to the yearly price.
   - The button names the charge: "Subscribe for $1,188/year" or "Subscribe for $119/month".
   - Under the button: "Start with one host. Your guests join free, up to 14 people in a call. Cancel any time; your plan runs to the end of the paid period." *(draft)*
2. **Guided start card.** "$400" with "/ month"; directly under it, readable and not grey, "paid upfront for 3 months ($1,200 total)", then in small type "plus VAT where it applies". The included line becomes "Team for one host included" *(draft)*. The sessions note loses "your team's habit": "For you and your team (up to 6 people). Spread them over the 3 months as you like. See why checking understanding pays off for each of you and for the team." *(draft)* The cards' dividers and buttons still line up.
3. **The plan inside Guided start must cost the buyer nothing.** Today they subscribe monthly with a personal code that takes a fixed $29 off for three months. At the new price that would leave $90 a month to pay, or $1,159 at once on yearly. The code becomes $119 off for three months, and the buyer gets a link that opens the monthly choice. Stripe limits a code to a product, not to a period, so checkout offers the code field only on monthly. As today, the founder sets that subscription to end after the three months.
4. **The page opens on yearly, and every link says which.** Today a missing choice means monthly in four places: the page, the sign-in link, Stripe's way back and the app's upgrade links. All four always write `?period=monthly` or `?period=yearly`, so the default matters only for a bare address.
5. **The name and the prices change everywhere a person reads them:** notices, the Usage page, settings, checkout, receipts, Terms, the search description of the pricing page, and the support guide with the support agent's copy of it. Stored values such as `premium` in the database stay.
6. **Never a charge that differs from the page.** The page sends the amount it shows. Checkout compares amount, currency and period with the price in Stripe and refuses if anything is missing or different: "The price has changed. Reload the page." Old open tabs are covered the same way.
7. **Old prices end.** The webhook marks a subscription on any price it is not configured with as cancelled. So the old prices are replaced only after the founder has seen in Stripe that nobody is subscribed at $29 or $290, and the two old public payment links are switched off. If someone is, stop: they need their own rule first.
8. **A private cost alert.** The monthly cost report leaves calls and live transcription out of its per-person figures, which are the costs that matter here. It gets a figure per host: P1892's hours and stored microphone seconds times the rates, plus Mirror. It names, for the founder only, each paying host whose figure is above $99 (yearly) or $119 (monthly), and lists Guided start hosts separately. Its fixed $29 and $24.17 are replaced.

## Invariants

- The full amount before VAT, how often it is charged, and that VAT may be added are visible before the button, for both Team and Guided start.
- The amount on the Team button, and the $1,200 on the Guided start card, equal the amount Stripe charges before VAT and before a code.
- Every limit on the page equals the enforced one. P1892 changes them and ships first; until then its current text is on the branch `feature/p1892-call-minutes`.
- The Android store app shows no offer (P1738 D7).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| $99 is untested and more than three times today's price | ACCEPT | Nobody has bought at $29. Falsifier: people who finish Guided start and want to go on refuse because of the price. |
| "Team" puts off someone who works alone, such as a consultant | MITIGATE | "Start with one host" under the button and the line about hosts. |
| "$400 a month" reads as a subscription | MITIGATE | "paid upfront for 3 months ($1,200 total)" stands directly under the price, and Stripe shows one payment of $1,200. The button keeps "Work with the founder". |
| EU consumers may have to be shown prices including VAT | DEFER | Already open since 2026-12-10. The founder gets an answer before the first sale to a consumer. |
| A buyer wants to pay for several hosts at once | DEFER | Each host subscribes separately. Built when the first customer asks. |

**Non-Goals**
- Do NOT build team accounts, seats or shared billing.
- Do NOT add a page-wide monthly/yearly switch (rejected 2026-12-17); the choice belongs to the Team card.
- Do NOT change any limit (P1892) or the Guided start guarantee.

## Acceptance Criteria

- [ ] The page opens with $99 per host a month and $1,188 a year both visible. Switching shows $119 a month, and the button follows.
- [ ] Checkout in Stripe's test mode shows the amount and period named on the button, for both choices, before VAT and codes. One address with VAT shows it as a separate line.
- [ ] A chosen period survives sign-in and Back from Stripe, for both choices.
- [ ] A page that shows an old amount, or sends none, is refused before Stripe opens.
- [ ] A purchase of each new price gives the plan.
- [ ] Guided start shows "$400 / month" with "paid upfront for 3 months ($1,200 total)" directly under it, both visible without scrolling the card, and checkout charges $1,200 once. With the new code, that buyer's first three Team invoices are $0, and yearly checkout has no code field.
- [ ] A search of the source for "Premium", "$29", "$290" and "$1,200 for 3 months" finds only stored values, tests and old decisions, each listed. The support agent answers with the new name.
- [ ] The guard that keeps offers out of the Android store app also catches "Get Team", shown by adding one and watching it fail.
- [ ] The three lines under the names read as in D5. Pictures at 320, 375, 1024 and 1280 px, unbroken, dividers and buttons aligned.
- [ ] The cost report names a seeded host whose cost above the price comes from calls and transcription, and not a second host just below it.

## Pre-deploy Checklist

- [ ] Founder, in Stripe: nobody is subscribed on an old price; two new prices and the new product name, in test and live mode, also in the customer portal; the new Guided start code; the two old payment links switched off.
- [ ] Order: page and checkout first, then `STRIPE_PRICE_MONTHLY` and `STRIPE_PRICE_YEARLY`. In between, checkout refuses instead of charging a wrong amount.
- [ ] Terms: a clause for Team with name, prices, yearly billing, renewal, cancelling and refunds. Founder approves the text.

## Related

- [P1892](p1892_call_minutes_warn_explain_and_show_usage.md): the limits this page shows; ships first
- [P1742](p1742_cheaper_call_transcription.md): lowers the biggest cost behind the price
- [P1866](done/2026-06-10/p1866_pricing_page_leads_with_guided_start.md): Guided start in the middle, and the rejected page-wide switch
- [P1822](done/2026-06-10/p1822_plan_record_limits_and_upgrade_prompts.md): checkout and who is on the plan

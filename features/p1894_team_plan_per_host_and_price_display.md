---
status: qa
type: story
rank: 442
workstream: growth
created_date: '2026-12-22'
tags: [pricing, plans, stripe]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: f9d8bfdc0e8cf19ffdc405576e01773ab4215b19aaad61c8345ed3774c3e4492
spec_review_vendors: [gemini, openrouter]
---

# P1894: Premium priced per host, yearly price shown per month, Guided start shown per month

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
| D1 | The paid plan keeps the name **Premium** (D6; first decided as "Team") and is priced **per host**. Guests join free. Who is covered does not change (per person since P1822). It answers the team price put off on 2026-12-17 "until the first teams pay": still one price per host, no flat team price. |
| D2 | **$83 per host a month when paid yearly ($996 a year)** (founder 2026-12-22, was $99: the yearly total stays under $1,000 and yearly saves 30%), or **$119 when paid monthly**. Replaces $29 and $290 (decisions.md 2026-12-16). |
| D3 | The annual price, shown per month, is what the visitor sees first. They can switch to monthly on the card. |
| D4 | Guided start is shown as "$400 / month" and directly under it "paid upfront for 3 months" (D7). In the price block the three months are said once. It is the third card, after Premium, so the price grows from left to right; it keeps the highlight (founder 2026-12-22, reverses "in the middle"). It still includes the paid plan for the buyer. |
| D5 | Lines under the names. Free: "Try it in your next high-stakes one-on-one". Guided start: "Get past the awkward start, with the founder". Premium: "For hosts of high-stakes meetings". |
| D6 | Same day, after seeing the page: **the name goes back to Premium**, because one person, the host, pays. |
| D7 | **Each card says less.** VAT is said once, below the plans; cancelling is not mentioned on the page (founder: obvious; Stripe and the Terms say it); nothing is said about guests. "$996 a year" and "($1,200 total)" leave the price block; the button says only "Subscribe". The page does not show the yearly total ($996) at all (founder: "They will see it"); the Terms and Stripe do. The billing period stands under the price like "paid upfront for 3 months". The other period is a link, "Switch to monthly billing", with its public price. The course material loses its note, and the coaching sessions keep only who and when. The price says "/ month", because "For hosts" stands above it. The guarantee's note comes first and is marked *, transcription **; no cross. |
| D8 | Shorter lines under the names, replacing D5: Free "Try it in your next one-on-one", Guided start "Make it normal in your team to admit “I don’t understand”", the homepage's headline ("resistance" was tried and read as blame), Premium "For hosts of group meetings". The headline already says high-stakes. **Guided start costs $1,800**, shown as "$600 / month" (was $1,200, "$400 / month"). The name Guided start stays unless the founder decides otherwise. The line under the headline loses "Start with the founder as your guide, then carry on by yourself." The Premium line on Guided start says "Premium for you included" (founder 2026-12-22). |
| D9 | **This task edits the limit rows after all** (founder, after seeing the page without them): "Meetings each month" 5 hours on Free (founder, was 7.5 in P1892, which must enforce 5) and 30 on Premium, "up to 14 people", no transcription row, and the ** note on how hours count. P1892 had planned them and not started. The numbers are P1892's, so the page still cannot ship before P1892 enforces them. |
| D10 | **Subscribe while signed out opens checkout right after sign-in** (founder 2026-12-22). Before, the buyer came back to the page and had to press Subscribe again, which read as "leads nowhere". Once only: Back, a refresh or a copied address does not open it again. |
| D11 | **Guided start is sold through our own checkout, like Premium** (founder 2026-12-22, "ok yes b"), not a Stripe payment link. A payment link shows some buyers their local currency first, with a conversion fee, and Stripe does not let a link switch that off. The buyer signs in first, sees $1,800 in US dollars, and the amount is compared with the page like Premium's. How the included Premium starts: D12. |
| D12 | **Guided start switches Premium on by itself, and Premium continues by itself** (founder 2026-12-24: *"after 3 month it continues with premium autoamticlaly right? ... so they dont need to switch anyhting"*). One checkout: $1,800 now, and monthly Premium whose first $119 comes three calendar months later. The card says so before buying, Stripe says it with the day above the pay button, and the Terms say it. During the three months the page shows Guided start as "Your plan" with the day, and nothing can be bought again. $119 a month and not $996, so nobody meets a large charge they did not choose. Someone already on Premium would pay for two, so their button is "Ask us to add it" and the founder arranges it. Replaces the personal code and the start by hand. |
| D13 | **What follows, and when, stands where the price is** (founder 2026-12-25: *"I don't see the end date"*, *"say when the renewal comes ... both on the usage and near your plan"*). Guided start: "paid upfront for 3 months, then Premium at $119 / month until you cancel" directly under $600; the buyer reads their day in the same place. A Premium subscriber sees the price they pay and "Renews <day>" (or "Ends <day>") instead of the billing switch. The Usage page shows the same day under the plan's name, without a price because the store app shows that page too; the monthly allowance "resets", so "renews" means only the subscription. |
| D14 | **Manage subscription opens the person's own page at Stripe at once** (founder 2026-12-25: *"if they are logged in already, why do we ask them for their email"*). Our server opens it for the customer recorded for their login, never for one named in the request. Stripe's email sign-in stays only as the way out when that fails. There they can switch between monthly and yearly: during Guided start's three months the switch costs nothing that day and the new price starts when they end; from yearly to monthly it waits for the paid year to end. |

> Founder, 2026-12-22, on seeing the page: *"no need to repeat, right?"* (VAT) · *"paid up front for three months is clear enough"* · *"built annually should be in the same point below as paid up front for three months ... just for consistency"* · *"one person, the host paying, so maybe it's premium. Indeed."*

Where the text below still says "Team", "$400" or "$1,200" or shows the longer price lines, D6 and D7 win. Solution 3 (the personal code) is replaced by D12.

## Solution

1. **Team card.**
   - Large: "$83".
   - Beside it: "per host / month, billed annually".
   - Under it, in small type: "$996 a year, plus VAT where it applies", and a link "or $119 a month, month by month" *(draft)*. The link stays under the price, as P1866 decided.
   - After choosing the link: large "$119".
   - Beside it then: "per host / month, billed monthly", with a link back to the yearly price.
   - The button says "Subscribe" (D7).
   - Under the button: "Start with one host. Your guests join free, up to 14 people in a call. Cancel any time; your plan runs to the end of the paid period." *(draft)*
2. **Guided start card.** "$400" with "/ month"; directly under it, readable and not grey, "paid upfront for 3 months ($1,200 total)", then in small type "plus VAT where it applies". The included line becomes "Team for one host included" *(draft)*. The sessions note loses "your team's habit": "For you and your team (up to 6 people). Spread them over the 3 months as you like. See why checking understanding pays off for each of you and for the team." *(draft)* The cards' dividers and buttons still line up.
3. **The plan inside Guided start must cost the buyer nothing.** Today they subscribe monthly with a personal code that takes a fixed $29 off for three months. At the new price that would leave $90 a month to pay, or $1,159 at once on yearly. The code becomes $119 off for three months, and the buyer gets a link that opens the monthly choice. Stripe limits a code to a product, not to a period, so checkout offers the code field only on monthly. As today, the founder sets that subscription to end after the three months.
4. **The page opens on yearly, and every link says which.** Today a missing choice means monthly in four places: the page, the sign-in link, Stripe's way back and the app's upgrade links. All four always write `?period=monthly` or `?period=yearly`, so the default matters only for a bare address.
5. **The name and the prices change everywhere a person reads them:** notices, the Usage page, settings, checkout, receipts, Terms, the search description of the pricing page, and the support guide with the support agent's copy of it. Stored values such as `premium` in the database stay.
6. **Never a charge that differs from the page.** The page sends the amount it shows. Checkout compares amount, currency and period with the price in Stripe and refuses if anything is missing or different: "The price has changed. Reload the page." Old open tabs are covered the same way.
7. **Old prices end.** The webhook marks a subscription on any price it is not configured with as cancelled. So the old prices are replaced only after the founder has seen in Stripe that nobody is subscribed at $29 or $290, and the two old public payment links are switched off. If someone is, stop: they need their own rule first.
8. **A private cost alert.** The monthly cost report leaves calls and live transcription out of its per-person figures, which are the costs that matter here. It gets a figure per host: P1892's hours and stored microphone seconds times the rates, plus Mirror. It names, for the founder only, each paying host whose figure is above $83 (yearly) or $119 (monthly), and lists Guided start hosts separately. Its fixed $29 and $24.17 are replaced.

## Invariants

- How each plan is billed stands under its price, and the note below the plans says that VAT may be added. Stripe shows the full amount before payment.
- The price Premium shows (yearly: twelve times $83), and three times the $600 on the Guided start card, equal the amount Stripe charges before VAT and before a code.
- Every limit on the page equals the enforced one. P1892 changes them and ships first; on main since 2026-12-24, checked number by number against `_plan_limits()` and `_chat_call_limits()`.
- The Android store app shows no offer (P1738 D7).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| $83 is untested and nearly three times today's price | ACCEPT | Nobody has bought at $29. Falsifier: people who finish Guided start and want to go on refuse because of the price. |
| "Team" puts off someone who works alone, such as a consultant | MITIGATE | "Start with one host" under the button and the line about hosts. |
| "$400 a month" reads as a subscription | MITIGATE | "paid upfront for 3 months ($1,200 total)" stands directly under the price, and Stripe shows one payment of $1,200. The button keeps "Work with the founder". |
| EU consumers may have to be shown prices including VAT | DEFER | Already open since 2026-12-10. The founder gets an answer before the first sale to a consumer. |
| A buyer wants to pay for several hosts at once | DEFER | Each host subscribes separately. Built when the first customer asks. |

**Non-Goals**
- Do NOT build team accounts, seats or shared billing.
- Do NOT add a page-wide monthly/yearly switch (rejected 2026-12-17); the choice belongs to the Team card.
- Do NOT change any limit (P1892) or the Guided start guarantee.

## Acceptance Criteria

- [x] The page opens on the yearly price, with its billing period under it. Switching shows the monthly price.
  - Evidence: `p1794-pricing.spec.ts` (e2e run of 33 on the branch rebased onto P1892, 2026-12-24, all passed).
- [x] Checkout in Stripe's test mode shows the amount and period the page names, for both choices, before VAT and codes. One address with VAT shows it as a separate line.
  - Evidence: both amounts shown and paid ($996 a year, $119 a month). With a temporary Estonian test registration and Estonia chosen on Stripe's page, "VAT (24%)" is its own line on all three: $996 + $239.04, $119 + $28.56, $1,800 + $432. The registrations of the live account are still to be checked.
- [x] A chosen period survives sign-in and Back from Stripe, for both choices.
  - Evidence: `p1794-pricing.spec.ts` (real email link) and `p1822-checkout.spec.ts` (Back), both periods (e2e run of 33 on the branch rebased onto P1892, 2026-12-24, all passed).
- [x] Subscribe while signed out leads through sign-in straight to Stripe at the price shown, and Back does not open it again.
  - Evidence: `p1822-checkout.spec.ts`, both periods (e2e run of 33 on the branch rebased onto P1892, 2026-12-24, all passed).
- [x] A page that shows an old amount, or sends none, is refused before Stripe opens.
  - Evidence: `handler.test.ts`: every mismatch and a missing amount refused before a session is made.
- [x] A purchase of each new price gives the plan.
  - Evidence: `p1822-checkout.spec.ts` pays with the test card and reads the plan record, both periods (e2e run of 33 on the branch rebased onto P1892, 2026-12-24, all passed).
- [x] Guided start shows "$600 / month" with "paid upfront for 3 months" directly under it, both visible without scrolling the card, and checkout charges $1,800 today. Yearly Premium checkout has no code field.
  - Evidence: `p1822-checkout.spec.ts` buys it from signed out to the thank-you, in dollars at $1,800; `handler.test.ts` pins the amounts, local currency off and refusal of any other amount; no code field on yearly; pictures.
- [x] Buying Guided start makes it the buyer's plan without a reload, and it cannot be bought twice (D12).
  - Evidence: `p1822-checkout.spec.ts` pays with the test card, sees the plan and its end day appear, finds no buy button, and gets 409 on a second request sent straight to the server.
- [x] After three months Premium continues at $119 a month with no action, and someone who cancelled before is not charged (D12).
  - Evidence: Stripe's test clock, 2026-12-24, three subscriptions of this shape moved four months forward. Normal: $1,800, then $119, then $119. With the 20% code: $1,440, then $119, then $119. Cancelled: $1,800 and nothing more. The plan record followed by itself, `trialing` to `active`, through this branch's webhook.
- [x] The later price and its day are said before paying, on the card and on Stripe's page, and checkout refuses if the later price is not the one shown.
  - Evidence: `p1866-guided-start.test.tsx`, `p1822-checkout.spec.ts`, `handler.test.ts`.
- [x] The day a subscription renews or ends is shown under the price of the person's plan and on the Usage page, apart from the day the monthly limits reset (D13).
  - Evidence: `p1866-guided-start.test.tsx`, `p1892-usage-ui.test.tsx`; signed in as a Guided start buyer and as a monthly subscriber, both pages at 320, 375 and 1280 px, no overflow (2026-12-25).
- [x] A signed-in member reaches their subscription without giving their email again, and can switch to yearly without losing the included months (D14).
  - Evidence: `handler.test.ts`, `p1841-pricing-current-plan.test.tsx`, `p1822-checkout.spec.ts`; Stripe's test page, 2026-12-25: a subscription in its three months switched from $119 monthly to $996 yearly, $0.00 due that day, still trialing, next charge $996 on its end day.
- [x] A search of the source for "$29", "$290" and "$1,200 for 3 months" finds only stored values, tests and old decisions, each listed. The support agent describes Premium as priced per host.
  - Evidence: only tests that refuse old prices: `p1555-support-agent.test.ts`, `p1794-pricing-plans.test.tsx`, `p1897-support-in-store-app.test.tsx`. The support guide says Premium is priced per host.
- [x] The guard that keeps offers out of the Android store app catches "Get Premium", shown by adding one and watching it fail.
  - Evidence: a temporary component with "Get Premium" failed `p1840-store-app-no-upgrade.test.tsx` (1 of 28); removed, it passes.
- [x] The three lines under the names read as in D8. Pictures at 320, 375, 1024 and 1280 px, unbroken, dividers and buttons aligned.
  - Evidence: pictures at the four widths; dividers and buttons aligned, nothing cut off.
- [x] The cost report names a seeded host whose cost above the price comes from calls and transcription, and not a second host just below it.
  - Evidence: `scripts/test-p1823-cost-report.sh` case 15, for the yearly and the monthly price; with calls and transcription taken out of the sum, 5 of its checks fail. The query ran on TEST.

## Pre-deploy Checklist

- [x] The live Stripe key may write customer portal sessions; without it Manage subscription falls back to the email login. **Done:** saved 2026-12-25, read back on the key: Customer Portal, write.
- [x] The live default customer portal has the settings proven in test mode: switching between the two Premium prices on, `trial_update_behavior: continue_trial`, `proration_behavior: always_invoice`, `shortening_interval` scheduled at the period end, cancelling at the period end. The secret `STRIPE_PORTAL_CONFIGURATION` is not needed while that portal is the default. **Done:** Set and saved in the live dashboard 2026-12-25: both Premium prices, trials not ended by a change, invoiced at once, yearly to monthly at the period end, cancelling at the period end.
- [x] P1892 is live, not only on main: its database columns are in production (reported live 2026-12-24 by the rollout session; look again right before the release). **Done:** 2026-12-25: all four P1892 migrations are recorded on production.
- [x] Not needed to go live, but at the first sale: the paid call-provider plan and the raised app-wide limits (INBOX-624). A Premium host may hold 30 hours, more than the free provider plan carries for a group. **Done:** N/A for this release; INBOX-624 holds it.
- [x] Stripe's reminder email before a trial ends is switched on in the live account, so a Guided start buyer hears about the first $119 in advance. **Done:** On since 2026-12-25 (7 days before), read back after a reload.
- [x] The live Guided start product's description matches the card (6 sessions of 60 minutes, no group training). **Done:** Saved 2026-12-25.
- [x] Founder, in Stripe: nobody is subscribed on an old price; two new prices and the new product name, in test and live mode, also in the customer portal; the two old payment links switched off. **Done:** 2026-12-25, live: 0 active on both old prices; $996 yearly and $119 monthly exist, VAT on top; the product is named Premium. [post-deploy] the two old payment links are switched off.
- [x] Order: the `stripe-checkout` function first, then the page, then `STRIPE_PRICE_MONTHLY` and `STRIPE_PRICE_YEARLY`. `STRIPE_PRICE_GUIDED_START` is new and can be set before the page. In between, checkout refuses instead of charging a wrong amount. The page before the function would sell the old price, because the old function ignores the amount. `/push` deploys functions after the page, so this function goes by hand first. Afterwards, look again for anyone subscribed at an old price. **Done:** The order is agreed and followed by hand. [post-deploy] both Premium prices set after the page, and nobody subscribed at an old price.
- [x] Guided start: a new one-time $1,800 price in Stripe (US dollars, VAT on top), its id in `STRIPE_PRICE_GUIDED_START` before the page ships, and the old $1,200 link switched off after. No payment link (D11). GUIDE20 limited to this product. **Done:** The live price exists and GUIDE20 (20%, 10 uses) covers only Guided start, 2026-12-25. [post-deploy] `STRIPE_PRICE_GUIDED_START` is set before the page, the $1,200 link is off after it.
- [x] The live Stripe account has the VAT registrations it needs. **Done:** 2026-12-25: one registration, Estonia (small seller), collecting.
- [x] Terms: the Premium clause is written and the refund sentence approved (founder 2026-12-22); the "last updated" date moves on the day it goes live. **Done:** The date reads December 25, 2026.

## Left from the review

- The Terms' "last updated" date moves when the founder approves the clause.
- `e2e/p1822-call-prompts.spec.ts` and `e2e/p1892-meeting-hours.spec.ts` now expect the Upgrade link to name the period. They need the call server, which private test lanes do not have (P1882), so they run on TEST after the merge. `p1892-usage-ui.test.tsx` checks the same link and passes.

## Related

- [P1892](done/2026-06-10/p1892_call_minutes_warn_explain_and_show_usage.md): the limits this page shows; ships first
- [P1742](done/2026-06-10/p1742_cheaper_call_transcription.md): lowers the biggest cost behind the price
- [P1866](done/2026-06-10/p1866_pricing_page_leads_with_guided_start.md): Guided start in the middle, and the rejected page-wide switch
- [P1822](done/2026-06-10/p1822_plan_record_limits_and_upgrade_prompts.md): checkout and who is on the plan

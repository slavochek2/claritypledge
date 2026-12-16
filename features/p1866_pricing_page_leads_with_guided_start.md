---
status: week
type: story
rank: 427
workstream: monetization
created_date: '2026-12-16'
tags: [pricing, offer, copy]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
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
- **Decision density:** one open point, when the two weeks of the guarantee start.

## Solution

Copy is verbatim and founder-approved on 2026-12-16 unless marked.

1. **Header.** The headline stays "Make sure you understood each other". The line under it becomes: "The first conversations are the hardest. Start with a guide, then carry on by yourself." The description search engines show names Guided start too.
2. **A wide card on top of the plans:**
   - Name and price: "Guided start", "$1,200 for 3 months"
   - Who it is for: "For one person who leads high-stakes meetings"
   - "6 personal sessions with the founder, 45 minutes each, every two weeks"
   - "6 group calls, 60 minutes each, every two weeks"
   - "Premium included for the 3 months, then $29 a month if you want to continue"
   - Button: "Book a free first session"
   - The card says what is included and has no line about teams. Custom already covers them.
3. **The guarantee, one line directly under that card,** in the look the old coaching offer used (`offers-section.tsx`: light blue band, blue border, shield icon): "Guided start: try it for two weeks. Not for you? Full refund." It names the offer because it covers nothing else on the page.
   `[FOUNDER DECISION: when do the two weeks start? Proposed: at the first of the six sessions, so a late first date does not use them up. The free session before payment never counts as one of the six.]` The same rule goes into the Terms page, which today covers only the older coaching offer.
4. **Below it,** the line "Already know how it works? Use it on your own", then the monthly/yearly switch and the three cards as they are today.
5. **The button books, it does not sell.** It opens a new page, `/first-session`, with the founder's 45-minute booking calendar. `/intro` stays the 15-minute one, for Custom.
6. **Buying happens after the talk.** The founder sends a Stripe payment link. The link does not appear on the site. Any other terms are kept in the private notes. The link calculates VAT and takes a VAT ID, like Premium's, so the VAT note on the page is true for it, and it accepts codes.
7. **Premium for a buyer** comes through the normal Premium checkout, with a second, personal code that makes three months free. The buyer signs in, subscribes monthly on `/pricing` and enters the code. The founder then sets that subscription in Stripe to end after the three months, so nothing is charged unless the buyer chooses to continue.
   - This was chosen over adding the person to the list of accounts that have Premium without paying: there the Subscribe button is hidden, nothing ends by itself, and the monthly limits do not apply.
   - A refund of Guided start also ends this subscription, by hand, the same day (the 2026-12-12 rule).
   - Someone who already pays for Premium is handled before they pay for Guided start: the founder puts the code on their existing subscription, or takes the unused part of a yearly one off the price.

## Invariants

- One filled button in the page content (P955, P1794). It moves to "Book a free first session", and so does the blue ring around the card; "Subscribe" becomes blue-bordered.
- The public page shows the regular price only. The first-customer price is never shown there (2026-06-15).
- Every code is limited to one product, because Premium's checkout accepts codes too. The three-month code works only on monthly Premium, once per person.
- Free and Premium keep the same rows in the same order (2026-12-10). Prices, limits and plan names do not change.
- The Android store app shows none of this: `/pricing` sends people home there (P1738 D7), and `/first-session` joins `/intro` on the list of links the app hands back to the browser.
- The page makes no claim that a guide works better than starting alone. Nothing measured supports one yet.

## Earlier rulings this touches

- **2026-06-15** put personal work with the founder on ladischenski.com, off this site. The founder reverses that for Guided start.
- **2026-11-02** rejected offers that come down to founder hours as the business. Guided start is founder hours. It stands as a test of that ruling's own falsifier (people who pay for founder-run sessions and then keep using the app without the founder), not as the business. After ten customers the founder decides whether the card stays on the page.
- **2026-06-23**: no benefits section on `/pricing`. Kept.

## Pre-deploy Checklist

- [ ] The 45-minute booking calendar exists in the founder's Google Calendar (founder)
- [ ] Stripe, test mode and then live: Guided start product, $1,200 one-off with VAT added on top, and a payment link that calculates VAT and accepts codes (agent, founder approves first)
- [ ] Stripe, test mode and then live: any Guided start code (that product only) and the three-month code (monthly Premium only) (agent, founder approves first)
- [ ] Live check with a one-use 100% code on the Guided start link, as decided on 2026-12-14

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| $1,200 scares visitors away from Free | ACCEPT | UNTESTED. Falsifier: clicks on "Start free" per pricing visit drop by half in the four weeks after release |
| Fewer than three buyers, so no real group call | MITIGATE | The founder says before payment that a personal session replaces it |
| The founder forgets to set the end date, and the card is charged $29 after three months | MITIGATE | It is set the same day the buyer subscribes; the steps are written down with the codes |
| A buyer must enter a card for a free three months | ACCEPT | They just paid by card, and the end date is set |

**Non-Goals**

- Do NOT build a checkout for Guided start, and do NOT put its payment link in the code.
- Do NOT change the checkout function, the webhook or the database structure.
- Do NOT mention a code or a crossed-out price on the page.

## Acceptance Criteria

- [ ] A visitor sees Guided start with its price above the three plans, on desktop and on a phone (375 and 320 px), with nothing cut off.
- [ ] The guarantee line sits directly under Guided start and names it.
- [ ] "Book a free first session" is the only filled button, and opens `/first-session`, a calendar where a 45-minute time can be picked.
- [ ] Free, Premium and Custom read as before. Subscribe opens checkout when signed in, and sign-in first when signed out, as today.
- [ ] A Premium member still sees "Your plan" and "Manage subscription".
- [ ] In Stripe test mode, a Guided start code is refused on Premium, and the three-month code is refused on Guided start.
- [ ] In Stripe test mode, a buyer who uses the three-month code has Premium, is charged nothing after the end date, and can choose to continue before it without losing Premium.
- [ ] The founder has seen the page before release.

## Related

- P1794, P1841: the current pricing page
- P1822: what Premium switches on, and how Stripe tells us who has it
- P1864: the roundtable slides, which carry no price

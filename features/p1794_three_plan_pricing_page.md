---
status: week
type: story
rank: 390
workstream: growth
created_date: '2026-12-04'
tags: [pricing, stripe, plans, landing]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
---

# P1794: A three-plan pricing page (Free, Subscription, Custom offer); the current page moves under /tree

## Problem

**Situation:** `/pricing` (P1087, `src/app/pages/offers-page.tsx` + `src/app/components/landing/offers-section.tsx`) sells the program from the physical-events period: a monthly membership and a one-off partnership package, each through a live Stripe Payment Link held in source (P954), and a Custom tier whose button "Book 15 minutes" opens `/intro`. Nothing in the app links to it (grep of `src/app`: only the `/program` and `/offers` redirects and the nav's path list; `nav-links.ts` records Pricing removed from the menu on 2026-10-07), but it is public: listed in `public/sitemap.xml`, prerendered (`scripts/prerender/pages.ts`, `scripts/prerender/entry.tsx`, `vercel.json` rewrite to `/filled/pricing.html`) and marked `public` in `scripts/lib/search-visibility.ts`.

**Complication:** The product is now software people use on their own: one-on-one and group calls, online event meetings for up to 90 people (P1746, `event_people_per_call` in `_chat_call_limits()`), room transcription and the Mirror agent. Outreach for the first public online session (15 December 2026) starts now, and people who come will ask what it costs. The page answers a question nobody is asking any more. On 2026-12-04 the founder set a new shape: a free plan for one-on-ones, a cheap per-user subscription for people who host groups and events, and a custom offer for companies; the Android app (P1738) free.

> Founder framing, verbatim (2026-12-04): *"Let's pick it out and the current pricing page will be moved to [/tree], right? - as part of it"* · *"Custom integraiton, training, coaching and ceritifciaiton? - or custom what? custom offer incl.. ?"* · *"later the Android app - this one is free"* · *"we can we have stripe"*

**Question:** What does the new page show and sell, and what must exist so that a person who pays gets what the page promises?

**Findings that shape the answer:**
- Nothing in the product distinguishes a paying person. There is no Stripe webhook (`supabase/functions/`: none), no paid, plan or seat column in any migration (grep `stripe|is_member|paid_until|entitlement` over `supabase/migrations/`: none), and calls are open to every signed-in person (P1750, decisions.md 2026-12-03).
- The app's own call caps apply to every account whatever it pays: the shared monthly pool (`month_minutes` 4,500) and the per-person monthly limit (`person_minutes` 450; P1787 exempts only the founder). A 90-person event uses the whole shared pool in 4,500 / 90 = 50 minutes, so a paying host cannot run a full-size event today, on either LiveKit plan, until `month_minutes` is raised.
- So a Subscription bought today gets the same access as a free account, and two of its headline promises (events up to 90, larger allowances) cannot be delivered. See Founder Decision 1.

## Appetite

- **Blast radius:** medium. One public page with a checkout; a broken buy button is a silent revenue outage (P951/P1087), and charging for a promise the product cannot keep is worse.
- **Reversibility:** high for the page (the old page is moved, not deleted); low for money taken, since a refund is the only undo.
- **Decision density:** high. **`/dev` starts only after the founder decisions in the Solution are answered and recorded here**; the page's content is mostly those answers.

## Solution

1. **Move the current page under `/tree`.** The current `OffersPage` keeps rendering, unchanged, at `/tree/pricing-champions-program`, a DEV-only route registered with the other `import.meta.env.DEV` routes in `src/app/tree/tree-routes.tsx` (which already mounts landing pages inside `ClarityLandingLayout`). It is unreachable in production; its lazy chunk still deploys as dead code, as for every `/tree` route (that file's header). P987's Non-Goal ("do NOT delete OffersPage", decisions.md) holds: moved, not deleted.
2. **`/pricing` renders a new page with three plans**, side by side on desktop and stacked on mobile, in the order Free, Subscription, Custom offer. `scripts/prerender/entry.tsx` maps `/pricing` to the new page, so the prerendered HTML shows the new plans, not the old offer.
   - **Free:** one-on-one calls only, with limited call minutes, transcription minutes and Mirror agent use. `[FOUNDER DECISION: the Free limits. Founder's proposals 2026-12-04: calls of about 60 minutes; transcription and Mirror limited; "whatever you can dream it up". Whether 60 means per call or per month is open. Set them after the P1742 cost figures are read (Cost Budget).]`
   - **Subscription:** per user per month; host group calls and online events, larger allowances, the Mirror agent. `[FOUNDER DECISION: the published price, currency, and whether VAT is shown as excluded (as the current page does, with VAT-ID reverse charge at checkout) or included. The internal ceiling is recorded privately in .private/docs/business/pricing-decisions.md 2026-12-04.]` `[FOUNDER DECISION: which allowances and limits the card names, including the event size it promises (see Decision 1), and whether command line and MCP access appear as "later".]`
   - **Custom offer:** integration, training, coaching and certification for a company; no published price; the button opens `/intro`, the booking page the current Custom tier already uses. `[FOUNDER DECISION: confirm these four as the offer's contents (the founder's message ended "or custom what? custom offer incl.. ?"), and the button text. Proposal: "Talk to us".]`
   - The Android app is free, on every plan. `[FOUNDER DECISION: whether the page mentions it before P1738 ships.]`
   - `[FOUNDER DECISION: guests are always free (a person invited into a call or event pays nothing) and community organizers host free. Proposed in the 2026-12-04 conversation, not yet confirmed.]`
   - `[FOUNDER DECISION: card copy. The founder's P1087 rule (offers-section.tsx, UAT round 3) was "what we need there is benefits", not feature lists. Plan cards conventionally list allowances. Decide: allowances, outcomes, or one outcome line above the allowances.]`
   - `[FOUNDER DECISION: the page title (browser tab and link previews) and its one-line description.]`
3. **One filled primary button in the page content**, the Subscription's (P955; decisions.md 2026-08-19 rejected three competing primaries). Free and Custom offer carry secondary buttons. The signed-in nav's session button stays on `/pricing`, as P1087 ruled (`simple-navigation.tsx`: a signed-in visitor must keep a route to the product), and the logged-out marketing button stays hidden there (`PRICING_PATHS`).
4. **Subscription checkout, if Decision 1 sells it:** a Stripe Payment Link held in source with the env-var override for test mode (P954, decisions.md 2026-06-19). The new page carries both halves of today's guard: the fail-loud button when the link is missing or not an https `buy.stripe.com` link, and its own Sentry alert on mount (today that alert lives in `OffersSection`'s effect, not in `PaidCta`, so reusing the button alone loses it).
   - **Seats.** `[FOUNDER DECISION: what one "user" is and who buys it.]` Recommend: **quantity fixed at 1, bought by the person who will host**, because nothing can assign seats to other people (no team or seat model exists); teams buy through the Custom offer. Rank: correctness, a quantity-three purchase would bill for two people the product cannot provision.
   - **Matching a buyer to an account.** A signed-in visitor's buy link carries Stripe's `client_reference_id` set to their opaque profile id, so the later plan record can match payment to account without relying on the billing email; a logged-out visitor is sent to sign in first, then to checkout. No email or name goes into the URL.
   - `[FOUNDER DECISION: refund and cancellation terms shown on the page (the current month-one refund applies to the old membership only), and where checkout returns after payment.]`
5. **The Free button:** a logged-out visitor goes to sign-up; a signed-in visitor goes into the app. `[FOUNDER DECISION: the button text.]`
6. **Founder rule 2026-12-05: no limits are enforced until usage needs them.** Founder, verbatim: "right now we treat every user as if they are paid until some start hitting limits then we throttle them to free version with notifications .. until then we don't need to throttle them nobody uses it". So the Free card's limits describe what applies once usage grows; this spec builds no enforcement, and a later spec adds throttling with a notification when the shared call minutes start running out.
7. **Founder Decision 1: what the Subscription button does before the product can deliver it.** Today a buyer gets the same access as a free account, is held to the same per-person limit, and cannot run a 90-person event (Problem, Findings). Options:
   - **(a) Sell now, enforce later.** Checkout goes live; a separate spec builds the plan record (Stripe webhook, paid status per person, Free limits, hosting gates, and caps that follow the plan). Honest only if the card promises nothing the product cannot do today: no 90-person events, no larger allowances, until the plan record and call capacity exist.
   - **(b) Price now, checkout later.** All three plans and the Subscription price are published; the Subscription button collects interest (a sign-up for news, or `/intro`) instead of payment until the plan record exists and the app can carry the promised event size (LiveKit Ship plan and a higher `month_minutes`). Outreach on 15 December can still name the price.
   - **(c) Build the plan record in this spec.** The page waits for the webhook, the new table and the gates on calls and events.

   Recommend **(b)** because of correctness and user outcome: nobody pays for something they already have or cannot use, and the 15 December outreach still has a price to quote. (a) is the alternative if the founder wants revenue now and accepts a card that promises only today's product. `[FOUNDER DECISION: a, b or c.]`

## Acceptance Criteria

- [ ] A visitor on `/pricing` sees three plans named Free, Subscription and Custom offer, in that order, each with what it includes, and exactly one filled primary button in the page content (the Subscription's).
- [ ] The Free button sends a logged-out visitor to sign-up and a signed-in visitor into the app.
- [ ] The Custom offer button opens `/intro`.
- [ ] **If Decision 1 is (a) or (c):** the Subscription button opens a Stripe checkout for one seat at the monthly price; for a signed-in visitor the checkout carries their opaque profile id as the reference; a logged-out visitor is asked to sign in first. With the link missing or invalid, the button shows the visible failure state and the page sends its Sentry alert (verified with a unit test on the alert call; Sentry itself only runs in production).
- [ ] **If Decision 1 is (b):** the Subscription button collects interest as decided, and no Stripe link is reachable from the page.
- [ ] `/program` and `/offers` still land on `/pricing` (`e2e/p1764-search-settings.spec.ts`), and the prerendered `/pricing` HTML (`/filled/pricing.html`) carries the new plans and the decided title, not the old offer.
- [ ] At 375 px, 320 px, 1024 px and 1440 px wide there is no horizontal scroll and no clipped text, and the plans read in the order Free, Subscription, Custom offer.
- [ ] Inside the Android store app, no card purchase button shows on `/pricing`; in Chrome and the home-screen web app on the same phone it does (if checkout is live). This is the agent's reading of P1738 D7 ("the Stripe membership and donation buttons are hidden", extended there to the partnership button as "the same kind (a card purchase)") applied to the new button. It needs P1738's store-app check, which does not exist yet: whichever of P1738 and this spec ships second wires the new button into that check.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The page states Free limits the product does not enforce yet | ACCEPT | A free person gets more than stated, never less; the plan record closes it |
| A buyer pays and gets nothing a free account lacks, or is cut by the shared or per-person call caps | MITIGATE | Decision 1 (recommended b); under (a) the card promises only today's product |
| A full 90-person event exhausts the app's monthly pool in 50 minutes and stops calls for everyone | MITIGATE | The page does not promise 90-person events until the LiveKit plan and `month_minutes` are raised (P1787 deferred that decision) |
| The old monthly membership and partnership Payment Links keep accepting new purchases, and any active subscription keeps charging, after the page moves | MITIGATE | Payment Links live on Stripe, independent of the app's routes. Blocking Pre-deploy item below |
| Stripe sends a buyer's payment with no link to their account | MITIGATE | `client_reference_id` for signed-in buyers; logged-out buyers sign in first (Solution 4) |
| The old page's tests and wiring assert the old content: `src/tests/p1087-offers-section.test.tsx`, `e2e/p951-pricing-routing.spec.ts`, `e2e/p1351-header-contexts.spec.ts` (pricing header cases), `e2e/filled/helpers.ts` (the `/pricing` title at line 19 and page map at line 167), `scripts/prerender/entry.tsx` | ACCEPT | The old page's component tests move with it to its `/tree` route; tests of the public route (`/pricing` header behaviour, redirects, prerendered title) are kept and rewritten for the new page, deliberately, with the proof `.claude/rules/tests.md` asks for; never edited only to turn green |
| Plan names, prices or limits change after outreach quotes them | ACCEPT | A change is a page edit; prices are recorded here and in the private log |

**Non-Goals**
- Do NOT build the plan record, Stripe webhook, seats or Free-plan limits here, unless Decision 1 is (c).
- Do NOT change call limits; P1787 owns them (every call up to 180 minutes, founder 2026-12-04). A shorter Free call is a plan limit for the plan-record work, not an edit to `_chat_call_limits()`.
- Do NOT publish the custom offer's internal anchor price or the Subscription's internal ceiling.
- Do NOT name job titles in page copy (decisions.md 2026-08-19), and do NOT add a separate benefits section beside the plans (decisions.md 2026-06-23).
- Do NOT delete `OffersPage` or its Stripe constants.
- Do NOT add a nav item for Pricing; linking it is a separate founder call.

## Invariants

- Public Stripe Payment Links live in source with an env-var override only for test mode (decisions.md 2026-06-19, P954: env-var-only links caused a silent production checkout outage).
- A paid button with no valid link fails loud and alerts; it never silently routes elsewhere (P951/P1087).
- No card purchase button inside the Android store app (P1738 D7).
- At most one filled primary button in the page content (P955); the signed-in nav's session button stays (P1087).
- No personal data (email, name) in a checkout URL.

## Cost Budget

The page itself makes no metered calls. The plans decide what free and paying people may spend, so the figures below set the limits the founder picks. Sources: `docs/technical/metered-services.md` (LiveKit Build and Ship rows), `_chat_call_limits()` (`month_minutes` 4,500 shared by every account; `person_minutes` 450; `event_people_per_call` 90).

| Measure | Arithmetic | Result |
|---|---|---|
| One Free one-on-one of 60 min | 2 people x 60 min | 120 participant-minutes |
| Free one-on-ones the shared monthly pool holds | 4,500 / 120 | 37.5 a month, for all accounts together |
| One Subscription host, weekly 60-min group call, 8 people | 8 x 60 x 4.3 weeks | 2,064 participant-minutes a month; the host's own 60 x 4.3 = 258 of their 450 |
| Same host on the Ship plan, share of the included allowance | $50 / 150,000 x 2,064 | $0.69 a month |
| Same host on the Ship plan, beyond the allowance | 2,064 x $0.0005 | $1.03 a month |
| One full online event, 90 people, 90 min | 90 x 90 | 8,100 participant-minutes |
| That event against the shared monthly pool | 8,100 / 4,500 | 1.8 x the month; the pool runs out at 4,500 / 90 = 50 minutes |
| That event on the Ship plan, beyond the allowance | 8,100 x $0.0005 | $4.05 (needs `month_minutes` raised too) |

Transcription and Mirror use are billed per Gemini token (`metered-services.md`, Gemini row); the cost per transcribed minute or Mirror reply is UNVERIFIED here and is read from the P1742 measurements before the Free allowances are set.

Test runs: unit and e2e tests render the page with no Stripe call; checkout is verified with a Stripe test-mode link (no charge).

## Pre-deploy Checklist

- [ ] Founder decisions in the Solution are answered and recorded in this spec with their dates (before `/dev`).
- [ ] P1742's cost per transcribed minute and per Mirror reply is shown to the founder before the Free allowances are set.
- [ ] If checkout is live (Decision 1 a or c): founder creates the Subscription product, the monthly price (quantity 1, unless the seat decision says otherwise) and a Payment Link in Stripe, with the decided tax setting and return page, and gives the link (a public URL) for the source constant.
- [ ] Founder decides, in Stripe, for the old membership and partnership Payment Links: deactivate them (stops new purchases) and, for any active subscription on the membership, cancel with notice or keep. Blocking: the old links keep working after the page moves.

## Done-When

- [ ] The current page renders at `/tree/pricing-champions-program` on localhost and returns the not-found page at that path in production.
- [ ] If Decision 1 is (a) or (b), the plan-record spec (webhook, paid status per person, seats as decided, Free limits, hosting gates, caps that follow the plan) is filed with a status and rank and linked here.
- [ ] The tests and wiring named in Risks are moved or rewritten as described there, and the unit suite and the pricing e2e specs pass.

## Related

- P1087 (the current page), P951/P954 (checkout guard, links in source), P955 (one primary), P987 (OffersPage kept), P1351 (header on pricing).
- P1183 (membership levels and gated events, backlog): the earlier design for a paid level that leaving cannot erase; the plan-record spec starts from it.
- P1738 (Android app; D7 no card purchases in the app; builds the store-app check), P1750 (calls open to every signed-in person), P1787 (call lengths and caps), P1742 (cheaper transcription), P1746 (online event meetings).
- decisions.md 2026-08-19 [product] (one offer, not three; no job titles), 2026-06-23 [product] (no benefits list), 2026-06-19 [technical] (P954). This spec reverses the 2026-08-19 "one offer, not three" ruling at the founder's request (2026-12-04): the three plans are now three products, not one product shown three ways.
- Private: `.private/docs/business/pricing-decisions.md` 2026-12-04 (internal ceiling, custom-offer anchor, reasoning).

---
status: all-done
type: story
rank: 390
workstream: growth
created_date: '2026-12-04'
tags: [pricing, stripe, plans, landing]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: a945bd5b83e65f1278520d5dfa5a5accc2a7c25499a25b2522048ae822534c55
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-10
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
- So a Subscription bought today gets the same access as a free account. The founder accepts this (Solution 6, 7): payment starts now, enforcement and upgrade prompts follow in a separate spec.

## Appetite

- **Blast radius:** medium. One public page with a checkout; a broken buy button is a silent revenue outage (P951/P1087), and charging for a promise the product cannot keep is worse.
- **Reversibility:** high for the page (the old page is moved, not deleted); low for money taken, since a refund is the only undo.
- **Decision density:** low after 2026-12-09. The shape, prices and limits are decided (Solution); the remaining marks are wording, and `/dev` asks for them at the UAT gate rather than waiting.

## Solution

1. **Move the current page under `/tree`, cold-stored, not deleted.** The current `OffersPage` keeps rendering, unchanged, at `/tree/pricing-champions-program`, a DEV-only route registered with the other `import.meta.env.DEV` routes in `src/app/tree/tree-routes.tsx` (which already mounts landing pages inside `ClarityLandingLayout`). It is unreachable in production; its lazy chunk still deploys as dead code, as for every `/tree` route. P987's Non-Goal ("do NOT delete OffersPage") holds. Founder, 2026-12-09: keep it because a cheap group-coaching offer may come back later ("instead of just dumping it fully, you still can keep it").
2. **`/pricing` renders a new page with three plans**, side by side on desktop and stacked on mobile, in the order Free, Subscription, Custom offer. `scripts/prerender/entry.tsx` maps `/pricing` to the new page, so the prerendered HTML shows the new plans, not the old offer.
   - **Free (decided 2026-12-09):** one-on-one calls only, up to 60 minutes per call; group calls and recording are paid; 2 hours of transcription a month (founder decision 2026-12-09, over the 5 hours also floated); 50 Mirror agent replies a month.
   - **Subscription (decided 2026-12-09): $29 a month, or $290 a year (two months free).** Host group calls of up to 8 people and online event meetings of up to 20 people, recording, 20 hours of transcription a month counted per microphone (the card says so: a one-hour call with four microphones uses four hours), 300 Mirror agent replies a month. Concrete limits, never "unlimited". Founder: "lets start with $29 a month (we can always go lower right? hard to go higher..)". Prices are shown in USD (founder brief 2026-12-09: "$29 a month or $290 a year"; the old page sold in EUR). VAT display follows the current page: VAT excluded, VAT-ID reverse charge at checkout, unless the founder says otherwise at UAT.
   - **Custom offer (decided):** the B2B offer for a company: integration, training, coaching, certification and governance; no published price; button "Talk to us" opens `/intro`. The internal anchor is private (`.private/docs/business/pricing-decisions.md`) and never published.
   - **Guests and organizers (decided):** a guest in a paying host's call pays nothing ("the guests are free if the host is the paying one"); community organizers host events free.
   - The Android app is out of scope for this page; its subscriptions use Play billing in a separate spec. The page does not mention the app until it ships.
   - `[FOUNDER DECISION at UAT: card copy (founder's P1087 rule "what we need there is benefits": one outcome line above the allowances is the default), the page title and description, and the Free button text. Defaults `/dev` uses until then: title "Pricing | Clarity Pledge", description "Free for one-on-ones. $29 a month to host groups and events.", Free button "Start free", one outcome line per card above its allowances.]`
3. **One filled primary button in the page content**, the Subscription's (P955). Free and Custom offer carry secondary buttons. The signed-in nav's session button stays on `/pricing` (P1087), and the logged-out marketing button stays hidden there (`PRICING_PATHS`).
4. **Subscription checkout is live from the start (Founder Decision 1 = (a), 2026-12-09).** Founder: "for business it's super easy to set up payments. We did it, so why wouldn't we?" Two Stripe Payment Links, monthly and yearly, held in source with the env-var override for test mode (P954). `/dev` builds and tests against Stripe test-mode links; the live links replace them in source before deploy (Pre-deploy Checklist), so `/dev` is not blocked on them. A monthly/yearly toggle on the Subscription card chooses the link; monthly is the default. The new page carries both halves of today's guard: the fail-loud button when a link is missing or not an https `buy.stripe.com` link, and its own Sentry alert on mount (today that alert lives in `OffersSection`'s effect, not in `PaidCta`).
   - **Seats:** quantity fixed at 1, bought by the person who will host; teams buy through the Custom offer.
   - **Matching a buyer to an account:** a signed-in visitor's link carries Stripe's `client_reference_id` set to their opaque profile id; a logged-out visitor is sent to sign in first and returns to `/pricing` with the chosen period kept in the return URL (`?period=yearly`), then presses the button again. `/pricing` joins `ALLOWED_REDIRECT_PREFIXES` in `src/auth/redirect-allowlist.ts` (the list the sign-in landing page reads; `RETURN_ONLY_PREFIXES` would not be honoured there) so the return works, with the allowlist's unit test covering it; the allowlist's existing path checks still apply. No email or name in the URL.
   - **Return page and refunds:** checkout returns to `/pricing?subscribed=1`, which shows one line of thanks; cancellation any time via the Stripe customer portal link in the receipt. No refund promise beyond Stripe's default unless the founder adds one at UAT.
5. **The Free button:** a logged-out visitor goes to sign-up; a signed-in visitor goes to `/chats`.
6. **Founder rule 2026-12-05: no limits are enforced until usage needs them.** Founder, verbatim: "right now we treat every user as if they are paid until some start hitting limits then we throttle them to free version with notifications .. until then we don't need to throttle them nobody uses it". This spec builds no enforcement.
7. **What a buyer gets on day one.** Until the enforcement spec (Related) ships, a subscriber gets the same access as everyone, which is everything; the page's limits describe what applies once usage grows. The card promises nothing the product cannot do today: group calls of up to 8 fit the call limits (`people_per_call` = 8 for every account, the founder's included; founder decision 2026-12-09: "8 now, 12 later", the card and the call limit change together); event meetings of up to 20 fit `event_people_per_call` = 90 and use 1,200 of the 4,500 shared minutes per hour; 90-person events are not promised. The Free card's 60-minute call length is a stated plan limit, not enforced until the enforcement spec (Solution 6).
8. **Margin target (founder asked, 2026-12-09):** variable cost per paying user at most about 30% of price, about $8.70 at $29. Cost Budget shows the heaviest allowed subscriber.

## Acceptance Criteria

- [x] A visitor on `/pricing` sees three plans named Free, Subscription and Custom offer, in that order, each with what it includes, and exactly one filled primary button in the page content (the Subscription's). Evidence: `src/tests/p1794-pricing-plans.test.tsx` (order, one filled primary), `e2e/p1794-pricing.spec.ts`.
- [x] The Subscription card shows $29 a month and $290 a year with a monthly/yearly choice and group calls of up to 8 people; Free shows one-on-one calls up to 60 minutes and 2 hours of transcription a month; Custom offer shows no price. Evidence: unit test ($290 a year on Yearly); rendered page text on localhost:6600 (2026-12-10) shows $29, up to 8, 60 minutes, 2 hours, no Custom price.
- [x] The Free button sends a logged-out visitor to sign-up and a signed-in visitor to `/chats`. Evidence: unit tests (signup / `/chats`).
- [x] The Custom offer button ("Talk to us") opens `/intro`. Evidence: unit test (routes `/intro`).
- [x] The Subscription button opens a Stripe checkout for one seat at the chosen period's price; for a signed-in visitor the checkout carries their opaque profile id as the reference; a logged-out visitor is asked to sign in first and, once signed in, lands back on `/pricing` with the chosen period still selected (tested with yearly, the non-default). With a link missing or invalid, the button shows the visible failure state and the page sends its Sentry alert (unit test on the alert call; Sentry itself only runs in production). Evidence: unit tests (monthly and yearly hrefs with `client_reference_id`, fail-loud state and Sentry call for blank, scheme-confused and slugless links), e2e yearly sign-in round trip. `[post-deploy]` founder opens the live links once pasted (Pre-deploy Checklist); no Stripe test-mode links existed during the build.
- [x] `/pricing?subscribed=1` shows the thank-you line. Evidence: unit test.
- [x] `/program` and `/offers` still land on `/pricing` (`e2e/p1764-search-settings.spec.ts`), and the prerendered `/pricing` HTML (`/filled/pricing.html`) carries the new plans and title, not the old offer. Evidence: `e2e/p1764-search-settings.spec.ts` + pricing e2e, 54 passed 2026-12-10; prerender e2e `/pricing` checks passed (signed-in js-on failures are TEST CORS, filed in the task inbox).
- [x] At 375 px, 320 px, 1024 px and 1440 px wide there is no horizontal scroll and no clipped text, and the plans read in the order Free, Subscription, Custom offer. Evidence: `e2e/p1794-pricing.spec.ts` WIDTHS [320, 375, 1024, 1440]; screenshots at 1280/768/390 passed a separate visual QA (one finding, the pale toggle, fixed).
- [x] Inside the Android store app, no card purchase button shows on `/pricing`; in Chrome on the same phone it does. Needs P1738's store-app check: whichever of P1738 and this spec ships second wires the new button into it; if P1738 has not shipped when this spec closes, tick with the clause `[post-P1738]` and the check moves to P1738's Done-When. `[post-P1738]` P1738 has not shipped; the check moves to P1738's Done-When.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The page states limits the product does not enforce yet | ACCEPT | Founder rule (Solution 6): everyone gets more than stated, never less, until the enforcement spec |
| A subscriber pays and gets nothing a free account lacks today | ACCEPT | Founder decision 1 = (a), 2026-12-09; the upgrade prompts in the enforcement spec make the difference visible |
| A heavy subscriber transcribes group calls and costs more than the margin | MITIGATE | Transcription counted per microphone, 20 hours a month (Cost Budget); the monthly cost report replaces estimates |
| The old Payment Links keep accepting purchases after the page moves | MITIGATE | Founder deactivates them in Stripe as part of shipping (Pre-deploy Checklist) |
| Stripe sends a payment with no link to an account | ACCEPT | `client_reference_id` for signed-in buyers is recorded on the Stripe payment but read by nothing until the enforcement spec's webhook, and a visitor can edit it; until then the founder matches payments by hand |
| The old page's tests and wiring assert the old content: `src/tests/p1087-offers-section.test.tsx`, `e2e/p951-pricing-routing.spec.ts`, `e2e/p1351-header-contexts.spec.ts` (pricing header cases), `e2e/filled/helpers.ts` (the `/pricing` title and page map), `scripts/prerender/entry.tsx` | ACCEPT | Component tests move with the old page to `/tree`; tests of the public route are rewritten for the new page deliberately, with the proof `.claude/rules/tests.md` asks for |
| Prices or limits change after outreach quotes them | ACCEPT | A page edit; easier to lower than raise (founder) |

**Non-Goals**
- Do NOT build the plan record, Stripe webhook, limit enforcement or upgrade prompts here; the enforcement spec owns them (Related).
- Do NOT change call limits; P1787 owns them. A 60-minute Free call is a plan limit for the enforcement spec, not an edit to `_chat_call_limits()`.
- Do NOT publish the custom offer's internal anchor price.
- Do NOT name job titles in page copy (decisions.md 2026-08-19), and do NOT add a separate benefits section beside the plans (decisions.md 2026-06-23).
- Do NOT delete `OffersPage` or its Stripe constants.
- Do NOT add a nav item for Pricing.
- Do NOT build Android (Play billing) subscriptions.

## Invariants

- Public Stripe Payment Links live in source with an env-var override only for test mode (decisions.md 2026-06-19, P954: env-var-only links caused a silent production checkout outage).
- A paid button with no valid link fails loud and alerts; it never silently routes elsewhere (P951/P1087).
- No card purchase button inside the Android store app (P1738 D7).
- At most one filled primary button in the page content (P955); the signed-in nav's session button stays (P1087).
- No personal data (email, name) in a checkout URL.

## Cost Budget

The page makes no metered calls; the plans set what people may spend. Per-unit costs (estimate 2026-12-09):
- Transcription: $0.005 per microphone-minute (`docs/technical/metered-services.md`, Gemini transcribe row; matched by a test call on 2026-10-27).
- Mirror reply: figure in .private/ (`.private/docs/usage/p1615-2026-11-04.md`, measured on a small sample; a fraction of a cent per reply).
- Clarify draft: never measured, UNVERIFIED; a few cents assumed (the code caps the per-draft reservation).
- Calls: the project is on LiveKit's free Build plan (5,000 participant-minutes a month, a hard cap; P1787 keeps it there until minutes run out in practice). The rows below price calls at the Ship plan ($0.0005 per participant-minute after 150,000 included in the $50/month base), the plan a growing number of subscribers would need.

| User | Allowance used in full | Cost |
|---|---|---|
| Free | 2 h transcription (120 x $0.005) + 50 Mirror (50 x $0.0033) + calls | about $0.77 (calls fall inside LiveKit's included minutes, counted $0; 5 h transcription would be $1.67) |
| Subscriber, heaviest allowed | 20 h transcription (1,200 x $0.005 = $6.00) + 300 Mirror ($1.00, p90 $2.05) + 10 h of 4-person calls (2,400 x $0.0005 = $1.20) | about $8.20 to $9.25: at the 30% target for monthly ($8.70), about 35% to 38% on the yearly plan ($24.17 a month; target $7.25). Accepted for now; the monthly cost report decides whether yearly allowances drop |

Other per-user costs: Stripe fees (about 2.9% + $0.30, about $1.15 a month at $29), VAT collected and passed on, and fixed infrastructure (database, hosting, email) spread over all users.

Test runs: unit and e2e tests render the page with no Stripe call; checkout is verified with a Stripe test-mode link (no charge).

## Pre-deploy Checklist

- [x] Founder creates in Stripe the Subscription product with two prices ($29 monthly, $290 yearly), quantity 1, the tax setting, the return page `/pricing?subscribed=1` and the customer portal, and gives the two Payment Links (public URLs) for the source constants. Done 2026-12-10 via the Stripe API: product "Clarity Premium", $29/month and $290/year prices (tax exclusive), two Payment Links with automatic tax, VAT ID collection and return to `/pricing?subscribed=1`, pasted into `plans-config.ts`. Customer portal settings not checked.
- [x] Founder deactivates the old membership and partnership Payment Links in Stripe, and decides for any active membership subscription: cancel with notice or keep. Done 2026-12-10 (founder approved): Partnership Clarity Package, Clarity Champions and both Co-Founder Program links deactivated (reversible); donation links kept. No active Clarity membership subscriptions exist (the 21 active ones are "InGuro Subscription"). Customer portal link activated; cancel at period end.

## Done-When

- [x] The current page renders at `/tree/pricing-champions-program` on localhost and returns the not-found page at that path in production. Evidence: e2e on localhost; route is `import.meta.env.DEV`-gated on the same line. `[post-deploy]` confirm not-found on prod.
- [x] The enforcement spec (plan record and Stripe webhook, limits, upgrade prompts, promotion codes) is filed with a status and rank and linked here. Filed: P1822 (backlog, rank 341).
- [x] A monthly cost-per-user report is filed as a follow-up (a Sonnet subagent collecting Gemini and LiveKit usage), so measured costs replace the Cost Budget estimates before limits are enforced. Filed: P1823 (backlog, rank 342).
- [x] The tests and wiring named in Risks are moved or rewritten as described there, and the unit suite and the pricing e2e specs pass. Evidence: pre-commit unit suite green on b9405c187; pricing e2e 54 passed.

## Known Limitations (from the /finish review, set aside)

- For a moment after page load, a signed-in visitor sees the sign-in link; a click then costs one sign-in round trip. No payment is misrouted.
- After `?subscribed=1` the Subscribe button stays the primary action, with no path into the product. `[FOUNDER DECISION at UAT]`
- A signed-out buyer presses Subscribe again after signing in (deliberate, Solution 4).
- The routing e2e accepts the unavailable state until live links are pasted; the Pre-deploy Checklist covers the paste.
- The yearly price shows no monthly equivalent; the transcription bullet is long. `[FOUNDER DECISION at UAT: card copy]`
- Click analytics and the once-per-load alert have no direct test.

## UAT Changes (founder, 2026-12-10)

These supersede the copy above where they differ; the code is the record.

- Plans are named **Free, Premium, Custom**. Custom shows no price line.
- One comparison list, same rows in the same order on Free and Premium; a dash marks what Free lacks. Buttons sit at the bottom of each card.
- Rows: letters, canvas, groups, events (both); one-on-one calls up to 45 min (Free) / up to 3 hours, the server's call limit (Premium); group calls up to 20 people (Premium; replaces "8 now, 12 later" and the separate event-room row); video recording (Premium); audio transcription 2 h/mo / 20 h/mo; Mirror agent messages 50/mo / 500/mo.
- Custom: integration, training and coaching, clarity certification for teams and facilitators, custom features; "Book 15 minutes".
- Transcription footnote and the full VAT note sit once below the cards. The period toggle is one Monthly/Yearly pair above the cards with a "2 months free" tag; the chosen period is bordered and ticked, never filled, so Subscribe stays the only filled button.
- **P1822 must enforce these numbers:** 45 min free calls, 20-person group calls, 500 Premium messages.
- Cost at 500 messages: heaviest Premium user about $10.50 to $12.50 a month; yearly runs about 43% to 52% of price, above the 30% target. Accepted until P1823 measures real usage.

## Related

- P1087 (the current page), P951/P954 (checkout guard, links in source), P955 (one primary), P987 (OffersPage kept), P1351 (header on pricing).
- P1183 (membership levels and gated events, backlog): the earlier design for a paid level that leaving cannot erase; the plan-record spec starts from it.
- P1738 (Android app; D7 no card purchases in the app; builds the store-app check), P1750 (calls open to every signed-in person), P1787 (call lengths and caps), P1742 (cheaper transcription), P1746 (online event meetings).
- decisions.md 2026-08-19 [product] (one offer, not three; no job titles), 2026-06-23 [product] (no benefits list), 2026-06-19 [technical] (P954). This spec reverses the 2026-08-19 "one offer, not three" ruling at the founder's request (2026-12-04): the three plans are now three products, not one product shown three ways.
- **Follow-up P1822: limit enforcement and upgrade prompts.** Founder design 2026-12-09: a third person joining a free call gets 5 minutes, then the host sees an upgrade prompt ("this person will be kicked out in five minutes because you didn't pay. If you want to pay, you can pay now and upgrade"); the same for recording, transcription minutes and Mirror credits running out; gift codes for event attendees via Stripe promotion codes. Needs the plan record (webhook, paid status per person).
- **Follow-up P1823: monthly cost-per-user report** (Done-When).
- Private: `.private/docs/business/pricing-decisions.md` 2026-12-04 (custom-offer anchor, reasoning).

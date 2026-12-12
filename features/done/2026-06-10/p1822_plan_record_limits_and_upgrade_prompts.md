---
status: all-done
type: story
rank: 341
workstream: growth
created_date: '2026-12-09'
tags: [pricing, stripe, limits, upgrade]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
completed_at: 2026-12-12
---

# P1822: Know who pays, and turn the pricing page's limits into upgrade prompts

## Problem

**Situation:** P1794 puts a three-plan page on `/pricing`: Free (one-on-one calls up to 45 minutes, 2 hours of transcription and 50 Mirror agent messages a month), Premium at $29 a month or $290 a year (one-on-one calls up to 3 hours, group calls up to 30 people, video recording, 20 hours of transcription a month counted per microphone, 500 Mirror messages), and a Custom offer. Signed-in buyers' checkouts carry their profile id as Stripe's `client_reference_id`.

**Complication:** Nothing reads that id. There is no Stripe webhook and no paid status on any account, so a subscriber gets exactly what a free account gets, and the page's limits apply to nobody. The founder accepted this for launch and set the next step.

> Founder, 2026-12-05, verbatim: *"right now we treat every user as if they are paid until some start hitting limits then we throttle them to free version with notifications .. until then we don't need to throttle them nobody uses it"*

> Founder, 2026-12-09, verbatim (design for the prompts): a third person joining a free call gets 5 minutes, then the host sees *"this person will be kicked out in five minutes because you didn't pay. If you want to pay, you can pay now and upgrade"*; the same for recording, transcription minutes and Mirror credits running out; gift codes for event attendees via Stripe promotion codes.

**Question:** What record says a person pays, how does Stripe keep it current, and how does each stated limit turn into a prompt the host can act on instead of a silent refusal?

## Appetite

- **Blast radius:** high. Every call, transcription and Mirror reply path gains a plan check; a wrong check throttles a paying customer.
- **Reversibility:** medium. The plan record and webhook are additive; enforcement can be switched off; money taken is undone only by refund.
- **Decision density:** several founder decisions, marked below.

## Founder Decisions (2026-12-11, in /dev)

- **D0 — per-person plan, its own record** (not a membership level, not on membership rows). The 2026-08-19 community-rung ruling is not changed by this; Premium here is a personal account plan.
- **D2 — server-created Checkout Session** for signed-in buyers (the edge function in item 2).
- **D5 — limits are ON from ship.** Founder, verbatim: *"after we ship it, they turn on ... what are we waiting for?"* The 2026-12-05 "treat everyone as paid" rule is superseded by the 2026-12-11 "hard limits, generous numbers" decision. The switch stays only as an emergency off, default ON. This replaces invariant 1 and item 5's "off by default".
- **D6 — prompt wording:** plain, Meet/Zoom-style, never "kicked out" or "because you didn't pay". Draft for the third person: *"The call will end for {name} in 5:00. To keep them in group calls, upgrade to Premium."* Other limits follow the same shape: what ends, when, one Upgrade action.
- **D9 — no organizer exemption.** Every user hits the limits; the only exception is an explicit exempt list (today: the founder only). Replaces item 9's organizer clause; the paying-host guest rule (P1794) stays.
- **D10 (replaced 2026-12-12) — the founder cancels by hand after a refund or dispute** (founder, after review round 21 hit the round limit: "You end it"). Earlier D10 had the webhook cancel the subscription automatically on a full refund or dispute; that path held most late review findings (a pending refund that later fails, voids that fail, other products' invoices). Now: when refunding in Stripe the founder also clicks Cancel subscription; for a dispute, Stripe emails the founder, who cancels. The webhook records the resulting `customer.subscription.deleted`; refund and dispute events change nothing.
- **D11 — Premium checkout takes cards only** (founder, in /dev after review round 16: "Cards only"). Card, Apple Pay and Google Pay; no bank transfer or direct debit. A card payment confirms at once, so nobody holds Premium before paying, pays twice while a transfer settles, or is stuck unable to retry; the few buyers who pay only by bank transfer cannot buy.

## Solution

**Decided (founder, 2026-12-11): start now, while P1823 runs; hard limits with generous numbers.** Hitting a limit means "upgrade to go on" (the 2026-12-09 design), but the first numbers sit well above P1794's cards (for example double), so only heavy users meet a limit while the numbers are still estimates. Once P1823 reports measured costs, tighten them to the real numbers. This answers "build now or wait for P1823": build now; P1823 sets the final numbers, not the start date.

0. **Decide first, before any migration:** `[FOUNDER DECISION: is the $29 Subscription a per-person account plan, or the paid membership level of P1183 inside a community (decisions.md 2026-08-19 [product])? And, if a per-person record: on membership or beside it (P1183 Solution 1 leaves this open)?]` Everything below assumes a per-person record and is re-read once this is answered.
1. **A plan record per person.** It holds the Stripe customer and subscription ids, the plan, the period, the status, when it ends and the last Stripe event applied. Readable by its owner; written only by the webhook and the reconcile job (item 3).
2. **Buyer identity the visitor cannot edit.** A Payment Link's `client_reference_id` comes from the address bar, so anyone can buy onto another person's account. Replace the signed-in Subscribe button's link with a Stripe Checkout Session created server-side for the signed-in person (an edge function that sets `client_reference_id` itself). Payment Links stay only as the logged-out fallback, which signs in first anyway. `[FOUNDER DECISION: accept the edge function, or keep Payment Links and have the founder confirm each new subscriber by hand?]`
3. **A Stripe webhook** (new edge function, signing secret) that verifies the signature, then for every event re-reads the subscription from Stripe's API and writes that state, so out-of-order or repeated events cannot roll a record back. Events handled (all must be enabled on the Stripe webhook endpoint): checkout completed, subscription created, updated (including monthly to yearly), deleted, invoice paid and invoice payment failed. Refunds and disputes are handled by the founder cancelling in Stripe (D10). Premium starts only once the first invoice is paid (a guard kept although D11 rules out the bank transfers that need it). A checkout whose reference is not a real profile, or a profile that already holds an active plan under a different Stripe customer, is recorded unmatched and reported to the founder (the daily `/day` report), never applied. A **daily reconcile** compares every record with Stripe's subscription list and repairs drift.
4. **Usage counters** for what the cards limit, per person per calendar month (UTC), reset on the 1st: transcription minutes counted per microphone (one connected microphone for one minute = one minute, whoever's call it is, charged to the host), Mirror replies, and recording use. Calls already have their per-call and monthly counters (`_chat_call_limits()`); this spec reads them, it does not change them.
5. **Enforcement behind one switch, off by default** (founder rule 2026-12-05): a single server-side setting the founder flips. `[FOUNDER DECISION: a manual switch only, or also an automatic one at a usage threshold such as a share of the shared monthly call minutes?]`
6. **Upgrade prompts instead of refusals**, one per limit on P1794's cards: Free: a third person in a call (one-on-one only), a call past 45 minutes, recording, 2 hours of transcription, 50 Mirror messages. Premium: a 31st person in a call (item 8), 20 hours of transcription, 500 Mirror messages. Each prompt links to `/pricing` with the period kept. `[FOUNDER DECISION: final prompt wording; the 2026-12-09 quote is the draft]`
7. **The third-person grace, enforced by the server:** the host is the person who started the call; a third person in a Free host's call may stay 5 minutes, the host sees the prompt as the person joins (the founder's wording counts down "kicked out in five minutes"), and the server ends that person's connection when the 5 minutes run out. Leaving and rejoining does not restart the 5 minutes within the same call. A paid host upgrading during the grace removes the limit at once.
8. **Group size 30.** Superseded 2026-12-10: P1827 set every call (chat call and event meeting) to at most 30 people, and the pricing card says "up to 30 people". Any later change moves the call limit and the card in the same release.
9. **Who is never prompted:** a guest in a paying host's call (P1794), and a community organizer hosting a community's event (P1794: "community organizers host events free"). `[FOUNDER DECISION: who counts as an organizer: an organization admin from P1183/P1060?]`
10. **Promotion codes** for event attendees: Stripe promotion codes enabled on checkout; no code system of our own.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A paying customer is throttled because an event was missed | MITIGATE | Every event re-reads Stripe's state; daily reconcile; enforcement off until the founder turns it on |
| A buyer pays onto another person's account | MITIGATE | Server-created Checkout Session for signed-in buyers (item 2); unmatched or conflicting checkouts are reported, never applied (item 3) |
| The per-person plan conflicts with the 2026-08-19 ruling that the paid rung is a level inside a community | MITIGATE | Founder decision 0, before any migration |
| The free LiveKit plan's hard monthly cap ends calls for everyone regardless of plan | ACCEPT | P1787 keeps the free plan until minutes run out in practice; P1823's report informs the switch |

**Non-Goals**
- Do NOT change prices, plan names or page copy; P1794 owns them.
- Do NOT change the call limits themselves (P1787), except the group size together with the card (item 8); P1827 already set it to 30.
- Do NOT build Android Play billing (P1738).
- Do NOT build our own code system; Stripe promotion codes only.

### Known limitations (accepted in review, P1822)
- If a meeting host's account is erased within about two minutes of the meeting's Free deadline and the sweep runs late, the meeting can end on the old deadline although its starter is Premium.
- A direct call just answered carries the regular length on its first pass until the next sweep cuts it to the Free length; the sweep still ends the call on time.
- A third person in a Free host's call can be removed in the moment between someone else leaving and the next sweep (the sweep counts the seats from its last snapshot); they can rejoin at once, since a seat is open.
- A graced person who later holds an open seat loses their grace record, so if seats change hands again they can get a second 5 minutes in the same call. Bounded by people leaving and returning; no money or Premium access is involved.
- An unmatched entry is a prompt, not a verdict: before refunding, the founder checks the subscription in Stripe. Example: a person cancels and pays again within seconds through a checkout opened earlier; the new subscription can land on the list while it becomes their live plan.
- Unmatched entries are closed only by the founder (set `resolved_at` after refunding or deciding not to); nothing closes them automatically. An account erased while subscribed appears there the same day for the founder to cancel in Stripe.

- Operating rule: never edit a Premium subscription by hand in the Stripe dashboard (no added items, no switching another product's subscription to Premium or back, no mid-period billing changes). Refund or cancel only. Premium means a subscription whose every item is a Premium price (what our checkout makes); a hand-edited mixed subscription is recorded as not Premium, is never cancelled by a refund or dispute, and stops the another-customer guard from seeing it.
- Two checkout tabs paid before the first webhook lands can make two subscriptions; the second goes to `plan_unmatched` for a refund by hand.
- Design, not a defect: a renewal keeps Premium while Stripe retries a failed card payment (including the first paid month after a free promotion month) (status past due, Stripe's retry schedule), so a customer can use part of an unpaid period; Premium ends when Stripe gives up and cancels.
- After all of a person's subscriptions have ended, the nightly reconcile may leave the record pointing at an older ended one (no access either way).
- Webhook deliveries that interleave can apply an older state until the next event or the nightly reconcile.
- A retried transcription slice is charged twice (a few seconds).
- A voice note past the Mirror allowance shows "failed"; Try again then shows the upgrade prompt.
- Two graced guests can be removed in the same sweep.
- A Free event host arriving after two RSVP guests already started can leave three people seated until the call ends at the Free length.
- A saved Stripe customer deleted in Stripe makes checkout answer 502 until the row's customer id is cleared.
- A paused subscriber who tries to buy sees "You're already on Premium" with the portal link (wording is a founder decision).

## Invariants

- No limit is enforced while the emergency switch is off; the switch defaults ON (D5).
- The webhook verifies Stripe's signature before writing anything; an unverified request writes nothing.
- A record changes only to the state Stripe reports now, never to the state an old event carried.
- A guest in a paying host's call is never charged or prompted (P1794).

## Done-When

- [x] Founder decisions 0, 2, 5, 6 and 9 are recorded in this spec.
- [x] A test-mode checkout by a signed-in person creates their plan record with the right plan and period, verified on TEST. `e2e/p1822-checkout.spec.ts` on TEST 2026-12-12: signed in, Subscribe, Stripe hosted checkout with test card 4242, returned to /pricing?subscribed=1, active monthly record with a period about a month out. 1 passed.
- [x] A checkout carrying another person's profile id is reported unmatched and changes nobody's plan, verified on TEST. Verified on TEST 2026-12-12 with Stripe test mode: a subscription naming a profile that does not exist was recorded in plan_unmatched as 'unknown profile' and applied to nobody.
- [x] Open payments needing a hand refund (`plan_unmatched` rows not yet resolved) appear in the founder's daily `/day` report as check `cp.payments` (founder approved 2026-12-11: "do it all"; committed to main).
- [x] Replaying an older subscription event after a newer one leaves the record at the newer state (test). Covered by the webhook test 'an older event replayed after a newer one still writes what Stripe reports now' (every event re-reads the subscription from Stripe).
- [x] Cancelling and a failed payment in Stripe test mode each end or flag the record as Stripe reports, verified on TEST. Verified on TEST 2026-12-12: buy recorded active, cancel recorded canceled, a declined card recorded incomplete (no Premium).
- [x] With the emergency switch off, a free account can do everything a paid one can (regression test). `scripts/test-p1822-switch-off.sh` on TEST, rolled back: switch on limits a free account (call cap, Mirror), switch off lifts every limit. PASS 2026-12-12.
- [x] With the switch on, each limit in item 6 shows its upgrade prompt instead of a refusal, and the third person is disconnected after 5 minutes by the server, rejoining included (e2e). Server half verified on TEST 2026-12-12 by `scripts/test-p1822-grace.sh` (grace 300 s, sweep removes after it, pass refused CC030, rejoin does not reset, switch off removes nobody); it found and 20261212021101 fixed P1805's re-created pass function dropping the grace. Browser half: `e2e/p1822-call-prompts.spec.ts` on TEST 2026-12-12, 5 passed: third person admitted with their own countdown (no Upgrade), host sees them graced with Upgrade to /pricing, second person sees nothing, host 90-minute notice; screenshots at 1280/375/320 looked at.

## Pre-deploy Checklist

- [x] TEST: a Stripe test-mode webhook endpoint pointing at TEST's function, its test signing secret set on TEST, and test-mode Payment Links or prices for the e2e checks (founder creates them in Stripe). Done 2026-12-12: test product with $29/$290 prices, webhook endpoint on TEST with the six handled events, secrets in TEST functions.env.
- [x] Prod: live Stripe webhook endpoint created with the six handled events; the live key, signing secret, two price ids and reconcile secret set on prod, and the reconcile's vault entries written (names confirmed on prod 2026-12-12). `[post-deploy]` the two functions deploy with the push, then an unsigned webhook call must answer 400.
- [x] Prod: promotion codes are accepted at checkout. The checkout function sets `allow_promotion_codes` itself (handler test), so no Stripe setting is needed; the founder creates a code when one is wanted.
- [x] Prod: existing Premium subscribers to carry over: none. Read from live Stripe 2026-12-12: no subscription uses either Premium price, so no metadata edits are needed.

## After deploy (cannot run before it)

1. Founder, in Stripe: deactivate the two P1794 Premium Payment Links. They grant nothing once this is live, because the webhook does not trust the buyer named in a link.
2. Claude: list live subscriptions on the Premium prices again. Anyone who bought through a link in between gets their profile id added to the subscription's metadata, then the reconcile runs.
3. Founder: one live checkout of the cheapest price. Claude checks that the plan record appears. Founder then refunds it and cancels the subscription (D10).
4. Claude: check the webhook's errors in the first hour.

## Cost Budget

- Webhook and Checkout Session functions (edge invocations). Per new subscriber: 1 checkout request + about 4 webhook events (checkout completed, subscription created, updated on activation, invoice paid) = 5. Per subscriber per month after that: 2 renewal events (subscription updated, invoice paid) plus rare failed-payment, refund or dispute events, about 3. The daily reconcile: 30 per month whatever the number of subscribers. At an assumed 10 new and 20 existing subscribers a month: 10 × 5 + 20 × 3 + 30 = 140 invocations a month, well inside the 500,000 included on the Supabase plan (metered-services.md row); at 10x (100 new, 200 existing): 500 + 600 + 30 = 1,130, still under 0.3% of it. Prod edge functions run on Supabase; TEST is self-hosted and unbilled.
- The re-read of Stripe's subscription on each event and the daily reconcile are Stripe API calls, which Stripe does not charge for.
- Transcription is charged per slice, not per minute batch: one `plan_transcribe_charge` RPC inside each transcribe-slice invocation (no extra edge invocation). each slice carries 13 s of new audio (P1307 D5), so 3,600 ÷ 13 ≈ 277 RPCs per microphone-hour, about 554 for a two-mic hour, and the meter charges each slice's new audio (its length less the 1 s lead-in, at most 13 s). Failure path (rule 5): a failing charge RPC lets the slice through and logs one error line per slice, about 277 log lines per microphone-hour while it fails; edge logs are kept 1 day and not billed per line on self-hosted. Self-hosted TEST and prod Postgres do not bill per query; the slice function already makes several database calls per slice, so this adds one row update to each.
- Mirror replies: the allowance check reads `mirror_jobs` once per reply request (no new request).
- The daily reconcile reads Stripe (unbilled) and writes once: one batch RPC (`_plan_apply_subscriptions`) per day, whatever the number of subscribers (metered rule 1).
- The in-call plan banner reads `chat_call_plan_state` every 15 seconds only while the call tab is visible (rule 3): 240 reads per visible call-hour per person, PostgREST requests on self-hosted, unbilled. Written reason for polling (rule 2): the grace countdown and call cap change on the server's clock with no client event to push; a 15 s read keeps a 5-minute countdown honest without a realtime channel.
- Test runs use Stripe test mode (no charge).

## Related

- P1794 (the pricing page and its limits), P1823 (monthly cost report), P1183 (membership levels and gated events), P1060 (events linked to organizations), P1787 (call lengths and caps), P1750 (calls open to every signed-in person), P1738 (Android, no card purchases in the app).
- P1809 (meeting guests as held accounts): guests count toward the host's call size and draw on the host's allowance (founder D5, 2026-12-10); this spec bills that to the host's plan.
- decisions.md 2026-08-19 [product] (the paid rung is a membership level inside a community).

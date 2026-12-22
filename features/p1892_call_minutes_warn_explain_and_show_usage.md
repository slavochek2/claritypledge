---
status: week
type: story
rank: 440
workstream: growth
created_date: '2026-12-22'
tags: [calls, limits, usage, pricing]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 8223975fa47ed9ba260ac32b1dba767fa97ffa624e33d4cfed830c5c5065bec5
spec_review_vendors: [gemini, openrouter]
---

# P1892: Monthly call share: say why a call was cut, warn before it happens, show what you used

## Problem

**Situation:** The server gives each person a monthly share of calls, two limits enforced as one: `person_minutes` (450 call minutes) and `person_mb` (a data share; camera-heavy calls can use it up first, P1787 Solution 5). Both are refused as `share_used` (CC006), at entry by `chat_call_issue_pass` and mid-call by the sweep (`chat_call_sweep_call`, which removes the person and leaves the call running). The founder's production account is exempt through `chat_call_share_exempt` (P1787, founder 2026-12-04); TEST has no row for it. P1845 warns once at 80% of the transcription and Mirror allowances (`UsageKind = 'transcription' | 'mirror'`), and the call screen already counts down the per-call length.

**Complication:** On 2026-12-22 the founder's TEST account reached its monthly share in the middle of a two-person test call. What happened:
1. The call screen said only "You were removed from the call." with no reason. A single person removed mid-call carries no reason to the browser: `endMessage` names a reason only when the whole call ended (`serverEnds`, read from the call row).
2. Only the next screen, after OK, said "You have used your calls for this month." (the refused re-entry).
3. Nothing warned before the cut. The monthly call share has no early warning.
4. No page shows how many call minutes, transcription hours or Mirror messages a person has used.
5. The pricing page lists one-on-one call length (free up to 45 min, Premium up to 3 hours) and group size, but never the monthly call share.

> Founder, 2026-12-22, verbatim: *"Nobody removed anybody. This guy was just removed. What? Why? ... it didn't explain why he was removed. And he was not warned. I thought we implemented the feature that warns people."*
>
> *"We never say that in the pricing. So maybe we should introduce one more row in pricing"*
>
> *"there are different points where a person should be reminded about different limits and, you know, motivated to, nudged to upgrade ... when in a meeting it's close, it's very close to running out or transcription"*
>
> *"where do you see how many minutes you used it's kind of a billing page or similar ... usage page ... like in Claude"*

**Question:** At every point a person can run into their own monthly limit, do they get warned first, are they told the reason when it happens, and can they see their usage? Where a plan would lift the limit, does the warning offer the upgrade?

## Appetite

- **Blast radius:** normal. The call screen's warning and end states, the call pass's answer, one server record of why a person was removed, one new page and one row on the pricing page. Who may call, and when the server cuts, keep their rules.
- **Reversibility:** medium. The copy, the page and the countdown revert with git. The removal reason and the pass's new field are server changes (a migration and the `call-pass` function), additive and readable only by the person concerned.
- **Decision density:** a few. The warning points, the pricing words, where the page lives, and whether Premium raises the share (below).

## Solution

**The limit points, and which ones this spec adds.** "Exists" means shipped. This spec covers only limits on the person's own month; the shared pool (`month_used`, `budget`), the per-call length, the group size and the rate limits are out of scope.

| Limit | Warned before? | Reason shown when hit? | On the usage page |
|---|---|---|---|
| Call length per call (45 min free, 3 h Premium) | Exists: the in-call countdown (P1845, P1787) | Exists: "it reached its time limit" | No (not monthly) |
| **Monthly call share: minutes and data** (this spec) | **New** | **New** | **New** |
| Transcription hours a month (own) | Exists: 80% warning (P1845) | Exists (P1845) | **New** |
| Mirror messages a month (own) | Exists: 80% warning (P1845) | Exists (P1845) | **New** |

1. **The removal says why, on the first screen.** When the sweep removes a person because their share is used up, it records the reason for that person, and the removed person's screen shows it at once: "This month's calls are used up" *(draft)*, never the generic removal first. A short local fallback is allowed: if the reason cannot be read within a few seconds, the screen shows the generic line and replaces it when the reason arrives. P1865 records host removals the same way and keeps today's screens for every other removal; this spec changes that one case (share used). Whichever of the two lands second builds on the other's record. P1865's rule stands: a person removed for a limit never sees the sentence about the host.
2. **A warning in the call before the cut.** Each call pass also returns how much of the share is left: minutes left, and a minutes-equivalent for the data share (data left divided by the rate the person is being credited, at most what the minutes allow). The call screen counts down locally from the smaller of the two. At `[FOUNDER DECISION: warning point; recommended 10 minutes left]` one notice says roughly how long is left ("about 10 minutes of calls left this month" *(draft)*). It uses the P1845 notice pattern: drawn inside the call screen, reachable by keyboard, and it never pushes the call buttons off a phone. A pass refresh during the call updates the countdown and never shows the warning a second time. When the call's own length limit (the per-call countdown) will cut sooner, only that countdown shows; one notice at a time, the earlier cut first. Starting a call with less than the warning point left shows one notice (point 3), not two.
3. **A note as the call starts when close.** If less than `[FOUNDER DECISION: recommended 30 minutes]` is left on the first pass of a call, a notice says how much remains as the call starts. It doesn't block the join. Refreshed passes in the same call never repeat it.
4. **A usage page.** For this month it shows the person's call share (minutes and data, each as a used amount with a bar), transcription and Mirror, plus the reset date (the 1st, UTC). While the enforced transcription and Mirror limits differ from the pricing page (P1823 open), the page shows used amounts and bars but no limit numbers for those two. An exempt account, or one whose limits are not enforced (`my_plan().enforced` false), sees "No monthly limit on this account" *(draft)*, never a number. The page is linked from the monthly-share notices (1 to 3) and from P1845's own-allowance warning and limit notices, not from the host's limit (`HOST_LIMIT_COPY`) or anything about the shared pool. `[FOUNDER DECISION: location and name; recommended a "Usage" entry next to the plan in settings, like Claude's usage page.]`
5. **Pricing names the monthly call share.** One row on the pricing table, with a footnote that it counts per person, as transcription's footnote does. Guided start's sessions are checked against it, so the page never promises more call time than the share allows. `[FOUNDER DECISION: the row's words and numbers, e.g. "Calls per month: up to 7.5 hours", and how to state the data share, or not at all.]`
6. **Upgrade only where it helps.** A warning or end screen offers Upgrade only for a limit that Premium raises. Today the monthly call share is the same on both plans, so its warning offers the usage page and no Upgrade. `[FOUNDER DECISION: keep the monthly call share equal on both plans, or raise it for Premium? Raising it is what would make an Upgrade button honest here.]`

**Already decided (founder, 2026-12-22):** TEST keeps counting call minutes like production, so the founder sometimes meets the limit and can improve it. When a test account is blocked, its month is reset by hand: an UPDATE of this month's credited minutes and data, never a DELETE. The first reset ran on 2026-12-22.

## Invariants

- The monthly share is enforced by the server, at entry and by the sweep. Warnings, countdowns and the usage page only inform; nothing in the browser decides whether a person may call (P1787).
- A removal reason is readable only by the person removed, and by nobody else in the call.
- The founder's production exemption stays private. Never name the account in public files (P1787 Solution 5).
- A notice during a call is drawn inside the call screen and is reachable by keyboard. Test it together with the other cards that can be open, at the phone's measured visible area, 360x643 (decisions.md 2026-12-14, P1845).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The countdown drifts from the server's cut, which follows the sweep's crediting (about a minute) and, for data, how many cameras are on | ACCEPT | The warning says "about". The server still cuts at the real line, and the removal now says why. |
| The data share's minutes-equivalent is wrong when cameras switch on mid-call | ACCEPT | Each pass refresh recomputes it. The warning is advice. |
| A person in two calls on two devices sees two countdowns | ACCEPT | Rare. Each refresh reads the server's sum. |
| A new pricing row breaks the 320 px table | MITIGATE | Screenshots at 320, 375 and 1280 before ship. |

**Non-Goals**
- Do NOT change any limit number, the shared monthly pool (`month_minutes`), per-call sizes or how the sweep credits minutes and data. A Premium share (decision 6) is applied in its own migration only after the founder answers.
- Do NOT align the enforced transcription and Mirror limits with the pricing page. That is P1823.
- Do NOT build billing history or invoices.

## Acceptance Criteria

Thresholds and words below are the founder's answers once given, otherwise the recommended values.

- [ ] A person removed mid-call because their share is used up sees a screen naming that reason within a few seconds, and never the generic removal then a second screen. Proven by a call test that seeds the person's credited minutes, then data, just under the share on TEST, so the sweep removes them during the call.
- [ ] At the warning point one in-call notice says about how much is left. It is reachable by keyboard, leaves the call buttons fully visible at 360x643 together with the other cards that can be open (the meeting card, a P1845 notice), and doesn't come back after a pass refresh; with the per-call countdown also running, only the earlier cut shows.
- [ ] Starting a call with less than the start threshold left shows how much remains, once per call.
- [ ] The usage page shows the call share (minutes and data), transcription and Mirror for this month, with the reset date, and no transcription or Mirror limit number while P1823 is open. An exempt or not-enforced account sees the no-limit line. Pictures at 320, 375 and 1280 px.
- [ ] The monthly-share notices and P1845's own-allowance notices link to the usage page; the host's limit and the shared pool's messages don't.
- [ ] The pricing page shows the monthly call share in the founder's words, unbroken at 320 px.
- [ ] No notice offers Upgrade for a limit Premium does not raise.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Extra `call-pass` requests | 0: the share left rides on passes already requested (one more sum over the person's month of `chat_call_seen` rows inside the pass) | 0 | 0 |
| Removal reason read | at most 1 per share removal, rare by nature | about 0 | 1 per removal test |
| Usage page reads (self-hosted, unbilled) | 1 per page visit, no timer: the person's month of call rows summed, plus the existing `my_plan()` | at most a few per active person | 1 per page test |

1. Fits today: at 100 people visiting the page 10 times a month, 100 x 10 = 1,000 reads a month, unbilled, each summing at most a few hundred rows (the founder's busiest TEST account had 100 in December).
2. At 10x: 10,000 reads, still unbilled.
3. A hidden tab makes no request. The countdown is local, and nothing retries.

## Related

- [P1787](done/2026-06-10/p1787_calls_and_event_meetings_long_enough.md): the per-person share, minutes and data, and the founder's exemption (Solution 5)
- [P1845](done/2026-06-10/p1845_plan_limit_notices.md): the 80% warnings and the in-call notice pattern
- [P1822](done/2026-06-10/p1822_plan_record_limits_and_upgrade_prompts.md): plans and upgrade prompts
- [P1841](done/2026-06-10/p1841_pricing_page_says_who_each_plan_is_for.md): the pricing page's row-by-row table
- [P1865](p1865_host_mutes_and_removes_people_in_a_call.md): host removals (open); records a removal's reason, keeps today's screens for the rest
- P1823: aligns the enforced limits with the pricing page
- P1857: the calm call screen, where the founder met this

---
status: all-done
type: story
rank: 414
workstream: growth
created_date: '2026-12-14'
tags: [plans, limits, calls, mirror]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
related: [p1822, p1838, p1840, p1841]
completed_at: 2026-12-14
---

# P1845: Say it once before a plan runs out, and never sell Premium to Premium

## Problem

**Situation:** P1822 put monthly limits on transcription and Mirror messages, and notices on calls. `my_plan()` already returns the plan, what is used and the limit.
**Complication:** (1) Transcription and Mirror say nothing until the allowance is gone. (2) The notices at the limit never read the plan, so a Premium member who hits their own limit is offered Premium. Transcription is charged to the host, so a guest can also be offered an upgrade that would not help. (3) The host's in-call notice stacks two centred paragraphs over one button, with the countdowns mid-sentence and "90 / minutes" split across lines on a phone.
**Question:** What is the calmest notice that tells the right person in time?

> Founder framing, verbatim, 2026-12-14: *"warn people once before transcription or Mirror messages run out (with "Not now"), never offer Premium to Premium members, and make the host's call notice readable"*

> Founder intent, 2026-12-14 (from the handover): people should understand their plan limits before and when they hit them, without feeling pushed or confused. Keep it calm and short.

## Appetite

- **Blast radius:** normal. Notices only; no limit, charge or call changes.
- **Reversibility:** high, a git revert.
- **Decision density:** low. The founder moved ahead with one warning at about 80%, "Not now" and "Upgrade". Final wording is the founder's.

## Solution

1. **One early warning** per person, per allowance, per calendar month (UTC), when 80% or more but not all is used. In the app only. Nothing stops.
   - Transcription is checked after a slice is accepted, at most every 5 minutes. Mirror is checked after a reply, at most once a minute.
   - It is remembered on the device when shown, so it does not come back on reload, and the reads stop for that month. Someone warned on Free who then buys Premium is not warned again that month.
   - It sits near the top, under the recording bar, so it covers neither Stop and Pause nor the call controls. Reaching the limit removes it.
   - In a call, this notice and the transcription limit notice are drawn inside the call screen, at the top, so they are visible there and reachable by keyboard.
   - Free: "Upgrade to Premium" (blue-bordered, not filled) and "Not now". Premium, and the Android app: "OK" only.
2. **At the limit**, the notice reads the person's plan first:
   - Free, own allowance used up: as today.
   - Premium, own allowance used up: no upgrade; it says when the allowance starts again.
   - Transcription refused while the person's own allowance is not used up: it says the host's time is used up, with no upgrade.
   - Plan loading or unreadable: today's message without the button.
3. **The host's call notice** is one panel: what ends and when in bold, the reason below it in smaller text, one Upgrade button. Beside the text on desktop, under it on a phone. "90 minutes" never splits. Several lines at once (more than one extra person, or a person and the call's end) stack in the same panel, the call's end first, and the reason about group calls is said once. The extra person's own line keeps its text.

### Copy

[FOUNDER DECISION: final wording. Built with the drafts below; the sentences marked "today" are unchanged.]

| Where | Text |
|---|---|
| Warning, transcription | You've used most of this month's transcription time. Your allowance starts again on January 1. |
| Warning, Mirror | You've used most of this month's Mirror messages. Your allowance starts again on January 1. |
| Limit, Free | This month's transcription time is used up. / You've used this month's Mirror messages. (today) |
| Limit, Premium | The same sentence, then: Your allowance starts again on January 1. |
| Limit, host's allowance | The host's transcription time for this month is used up. |
| Call, third person | **The call will end for Ben in 4:32.** To keep them in group calls, upgrade to Premium. (today) |
| Call, length | **This call ends in 7:00.** Free calls end after 90 minutes. (today, order swapped) |

The date is the 1st of the next UTC month, which is when the count restarts.

No early warning or allowance notice states a number of minutes or messages: the enforced limits are double the pricing page's until P1823 sets the final ones.

## Invariants

- No one whose plan reads as Premium, or whose plan is unknown, is shown an upgrade in these three notices (transcription, Mirror, early warning). The call notice already depends on the server's `host_limited`, which is false for Premium.
- No upgrade wording or button in the Android store app (P1738 D7, P1840).
- A failed plan read never stops a capture, a reply or a notice.
- Nothing is warned about while limits are switched off (`enforced` false).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A second device warns once more | ACCEPT | Avoiding it needs a table; the cost is one extra dismissal |
| A host who does not record is not warned by their guests' use | ACCEPT | Only a recording device checks; the limit notice still appears |
| A Free person whose plan read fails at the limit sees no button | ACCEPT | Rare, and the alternative offers Premium to Premium |
| A person on the exempt list is warned although never stopped | ACCEPT | Today that is the founder only |
| A guest whose own allowance is also used up is told it is theirs | ACCEPT | The server does not say who pays; both sentences are then true of someone in the call, and fixing it needs a database change |
| In a group chat with no call or event, the first person in the room pays, and others are told "the host's" time is used up | ACCEPT | Wording is the founder's call; the server does not say who paid |
| A notice left open still offers Premium after buying it in another tab or device | ACCEPT | Needs a purchase elsewhere while it is open; a reload clears it |
| A warning feels pushy | MITIGATE | Once, dismissable, no filled button |

**Non-Goals**
- Do NOT change limits, prices, charging or the database.
- Do NOT add email or push notices.
- Do NOT fix the two filled buttons on the host's screen (P1838).
- Do NOT touch the pricing page's recording claim (P1799).

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| `my_plan()` requests (self-hosted, unbilled) | Until warned: 1 per Mirror reply, and 12 per recorded hour (60 / 5). After the warning: 0 that month. Plus 1 per limit notice | at most 60 Mirror + 12 transcription = 72 | 0, the read is stubbed |
| Egress | about 0.3 KB per read; 72 x 0.3 = 22 KB an hour at most | 22 KB | 0 |
| Log lines | 0 on success; at most 1 Sentry event per page load when the read fails | 1 | 0 |

1. Fits today: at 100 people each using the full Free allowance (100 replies, 4 recorded hours), 100 x (100 + 48) = 14,800 small reads a month, unbilled.
2. At 10x: 148,000, still unbilled reads of one row each.
3. A hidden tab makes no request (rule 3); nothing retries.

## Acceptance Criteria

- [x] At 80% of transcription or Mirror use a person sees one warning, can dismiss it ("Not now" on Free, "OK" on Premium and in the Android app), and does not see it again that month after a reload. Evidence: p1845-plan-usage-warning.spec.ts (Free and Premium, reload); p1845 unit tests (Android app, both allowances).
- [x] Below 80%, at 100%, or with limits switched off there is no early warning. Evidence: p1845 unit tests: 79, 80, 99, 100 and 120 of 100, and limits off.
- [x] Hitting a limit on Free shows today's message and "Upgrade to Premium". Evidence: p1845-plan-usage-warning.spec.ts for Mirror; p1845 unit test for transcription.
- [x] A Premium member never sees "Upgrade to Premium", at the warning or at the limit. Evidence: p1845-plan-usage-warning.spec.ts and unit tests for both allowances, warning and limit.
- [x] A guest stopped by the host's used-up allowance is told it is the host's, with no upgrade. Evidence: p1822-call-prompts.spec.ts shows it over a real call (signal raised by the test, not by a real refusal); unit tests for Free and Premium guests.
- [x] In the Android app none of these notices mentions upgrading or Premium. Evidence: p1840-store-app-no-upgrade and p1845 unit tests; not run in the Android app itself.
- [x] The host's call notice reads clearly at 320, 375 and 1280 px: each countdown in a bold line of its own, "90 minutes" unbroken, one button. Evidence: screenshots of a real three-person call at 320, 375 and 1280 px. Real phone (Samsung, Chrome, 360x643 visible, signed-in host in a three-person call): passes after the fix in the next criterion.

- [x] On a phone, the call buttons stay whole when the "Your meeting's ready" card and both notice lines are up at once. The card shrinks and scrolls instead. Evidence: the real-phone check found the button row cut off by about 9 px, then passed on the same phone after the fix (row at 583-631 of 643, card scrolls by touch); p1822-call-prompts.spec.ts fails without the fix and passes with it at 360x643 and 375x553. Not checked on a phone: the "wants to join" popup (p1825-meeting-admission.spec.ts passes at desktop and phone sizes), an iPhone, Samsung Internet.

## Related

- P1822 (limits and prompts), P1840 (Android), P1841 (pricing page's plan read, reused here), P1838 (two filled buttons, same screen).
- decisions.md 2026-12-10 (plan names and cards).

---
status: week
type: story
rank: 371
workstream: product
created_date: '2026-12-03'
tags: [safety, android, chat, stories]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related: [p1738]
---

# P1763: A Report button for posts and people

## Problem

**Situation:** People can block someone in chat. To report something they must find the Terms and write
an email (`src/app/content/tos.md`, Reporting Content). No Report button was found in `src/app`
(searched 2026-12-03).
**Complication:** Google Play asks apps that show people's posts for an in-app way to report posts and
people, and for action on reports ([Google](https://support.google.com/googleplay/android-developer/answer/9876937),
read through a helper 2026-12-03). The Android app (P1738) would risk refusal without it.
**Question:** What is the smallest report path that is real, meaning someone reads it and can act?

> Founder, 2026-12-03: *"we don't control what people see ... So we don't want to be sued"*, and, to
> planning the button: *"ok lets do it all"*

## Appetite

Blast radius: high (a new table, access rules, and a control on many screens). Reversibility: medium (the
migration). Decision density: a few, listed below.

## Invariants

- The app never tells the reported person who reported them, by any notice, email, reply or data. A
  removal shows as "removed by Clarity Pledge", and a block can be noticed, so either may let them guess.
- The saved report is readable only by the founder's admin account. The reporter gets only the status.
- A missing item and an item the reporter cannot see get the same reply.
- Reporting never reveals something the reporter could not already see: the server checks access
  to the thing reported.
- The Terms promise stays true: every report is reviewed and the reporter is told the decision.

## Solution

1. **Where Report appears,** for signed-in people, in each item's existing menu: a profile, a story, a
   point, a letter, a chat message, a direct chat (the person), and an agent's post. The build first
   lists every place people's words appear (including canvas, groups, live sessions, rooms, event pages,
   explain-backs and badges) as in or out, with the reason, for the founder to approve. Places without a menu
   (known: letters as the recipient reads them) get one.
2. **The form:** a reason from a short list, an optional note, and, for a person, an offer to block them.
   `[FOUNDER DECISION: button, reason list and confirmation wording]`
3. **The record:** one row per reporter and item, while a report is open, so a repeat press adds nothing; after a
   decision a new report is allowed. The server, never the browser, copies the text in the same step that
   checks access. The note and the copy have size limits and are shown as plain text.
4. **The review:** a founder-only list, gated in the database like the existing admin pages, with three
   outcomes: no action, restrict, or remove, defined per kind of item and reversible. The founder gets one
   email a day while reports are open, with no content in it. `[FOUNDER DECISION: review deadline; proposed 7 days]`
   `[FOUNDER DECISION: is remove one press, or done by hand at first?]`
5. **The answer:** `[FOUNDER DECISION: in the app (assumed below) or by email]`
6. **Signed-out visitors** keep the email address in the Terms, linked from public pages.
   `[FOUNDER DECISION: which public pages show it]`
7. **Limits:** a cap on reports per person per day, checked in the database.
   `[FOUNDER DECISION: the cap; proposed 20]`
8. **Privacy, before launch.** The policy says we open chats only when the law requires it, and that deleted
   text is gone. A saved report breaks both, so both passages are rewritten with the legal basis.
   `[FOUNDER DECISION: may a report copy a private message?]`
   `[FOUNDER DECISION: retention; proposed 12 months after the decision, with a daily job that deletes]`
   `[FOUNDER DECISION: when the reported person deletes their account, is the copied text deleted at once (proposed) or kept?]`

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Reports used to harass | MITIGATE | Daily cap, one per item, no automatic removal |
| Copying reported private text widens who can read it | MITIGATE | Only reports of things the reporter can see; admin-only; retention limit; policy line first |
| Nobody reads the reports | MITIGATE | Email on arrival, and an open count in the daily run |
| Account deletion | MITIGATE | When a reporter leaves, an open report stays with no name on it. Reports about a leaver follow the decision above. Both tested |
| Recorded audio and calls can also break the rules | DEFER | Reporting the person covers them; reporting one clip waits for demand |

**Non-Goals**
- Do NOT add automatic or AI moderation.
- Do NOT change how blocking works.
- Do NOT add public strike counts or trust scores.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 write per report and 1 status read per visit to it: `20 x 2 = 40` a day (proposed cap); founder list: `1` read per open | Opening a menu sends nothing: `0` | `7 surfaces x 2 cases = 14` writes |
| Egress (bytes) | one small reply per report, at 1 KB: `20 x 1 KB = 20 KB` a day | `0` otherwise | `14 x 1 KB = 14 KB` |
| Log lines | `0` | no cap on refusals; each is counted, not logged one by one | `3` refused cases |
| Emails | `0` | at most 1 a day in all | `0` (stubbed) |

## Acceptance Criteria

- [ ] Each surface in Solution 1 has Report, and sending one shows a confirmation.
- [ ] Reporting the same item twice creates one report.
- [ ] Reporting a person offers Block, and Block works from there.
- [ ] A person who cannot see an item cannot report it, tested by calling the server directly.
- [ ] A signed-in person who is not the admin cannot read any report made by someone else.
- [ ] The founder sees the report and decides, and the reporter gets the decision.
- [ ] After remove, the item is gone for other viewers; after undo it is back.
- [ ] The reported person gets no row, live event, email or notice about a report.
- [ ] Two simultaneous reports at the cap: only one is kept.
- [ ] The report past the daily cap is refused with a plain message.
- [ ] The menus and form fit at 320 px, 375 px and desktop.

## Done-When

- [ ] Each place on the approved list is opened in a test and its Report is used.
- [ ] Expired reports are deleted by the daily job, tested.
- [ ] Founder decisions above are recorded here, and the policy line is approved.
- [ ] Access rules are tested for the reporter, the reported person, an unrelated person and a signed-out visitor.

## Alternatives Considered

| Option | Verdict |
|---|---|
| Keep the email address only | Rejected: it is not an in-app report |
| A "Report" link that opens an email | Rejected: no access check, no record, and it needs a mail app |
| Report in chat only | Rejected: stories, points and profiles are public |

## Related

- P1738 (Android app, D17). Terms, Reporting Content.

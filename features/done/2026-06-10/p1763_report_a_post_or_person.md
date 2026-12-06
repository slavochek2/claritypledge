---
status: all-done
type: story
rank: 371
workstream: product
created_date: '2026-12-03'
tags: [safety, android, chat, stories]
disclosure: public
pipeline_ran: [create-spec, inline, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related: [p1738]
completed_at: 2026-12-06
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
- The saved report is readable only by the founder's admin account. The reporter gets only the reference number, reason, date and status.
- A missing item and an item the reporter cannot see get the same reply.
- Reporting never reveals something the reporter could not already see: the server checks access
  to the thing reported.
- The Terms promise stays true: every report is reviewed and the reporter is told the decision.

## Solution

1. **Where Report appears,** for signed-in people, in each item's existing menu: a profile, a story, a
   point, a letter, a chat message, a direct chat (the person), and an agent's post. The build first
   lists every place people's words appear (including canvas, groups, live sessions, rooms, event pages,
   explain-backs and badges) as in or out, with the reason, for the founder to approve; with it, what is copied for each kind (text only, never files or images, whose id is kept instead), and what remove and restrict mean for it. Before a place is marked out, it is checked against Google's rule for shown posts and for blocking their author. Places without a menu
   (known: letters as the recipient reads them) get one.
2. **The form:** a reason from a short list, an optional note, and, for a person, an offer of today's chat block, unchanged. If the check against Google's rule finds chat blocking is not enough, that becomes its own spec before release.
   `[FOUNDER DECISION: button, reason list and confirmation wording]`
3. **The record:** one row per reporter and item, while a report is open, so a repeat press adds nothing; after a
   decision a new report is allowed. The server, never the browser, copies the text in the same step that
   checks access. The note is at most 1,000 characters and the copy 5,000 (longer is cut and marked), shown as plain text.
4. **The review:** a founder-only list, gated in the database like the existing admin pages, with three
   outcomes: no action, restrict, or remove, defined per kind of item and reversible. The founder gets one
   email a day while reports are open, with no content in it. Every report is decided within 7 days (founder, 2026-12-03).
   Remove and restrict are done by hand at first (founder, 2026-12-03): the founder presses one tested, reversible
   step per report, which acts and records the decision together (agent, 2026-12-04; founder told). Undo updates the decision too. One state per item records what is in force; undoing one decision leaves it while another still applies.
   The daily email holds only counts, and how many days are left on the oldest.
5. **The answer:** the reporter sees the decision in the app (founder, 2026-12-03), in a "Your reports" list in
   Settings with a dot when a decision is new, showing only a reference number (also in the confirmation), reason, date and status, through a function that returns nothing else.
6. **Signed-out visitors** keep the email address in the Terms, linked from public pages.
   `[FOUNDER DECISION: which public pages show it]`
7. **Limits:** a cap on reports per person per day, checked in the database.
   The cap is 20 a day (founder, 2026-12-03). Every attempt counts the same: new, repeat, missing or not visible,
   so the cap reveals nothing. The attempt is counted even when the report is refused (a refusal returns a reply, it does not roll back). A repeat checks access again.
8. **Privacy, before launch.** The policy says we open chats only when the law requires it, and that deleted
   text is gone. A saved report breaks both, so both passages are rewritten with the legal basis.
   A report may copy only the private message being reported (founder, 2026-12-03).
   The privacy policy text (privacy.md, "Reporting" and the two edited passages) is approved (founder, 2026-12-05, "ok").
   Reports are kept 12 months after the decision, then a daily job deletes them (founder, 2026-12-03).
   When the reported person deletes their account, the copied text is deleted at once (founder, 2026-12-03),
   and so is the note, which may quote it. For an agent's post, the owner is the reported person. A report being
   sent at that moment cannot recreate the copy. An undecided report is kept until it is decided; if its subject is deleted, the daily job closes it as "already gone".

### Placement (founder, 2026-12-03; replaces the list in Solution 1 where they differ)

The main places, hidden in a menu that already exists; never a visible button. Agent: the exact menus.

| Place | Where Report sits |
|---|---|
| Story, point (feed, profile, own page) | the card's existing three-dots menu, below Share, on other people's items |
| Chat message | the existing message menu (right click on a computer, long press on a phone) |
| A person, from a direct chat | the chat's existing More menu, beside Block |
| A person, from a profile | the existing Share menu on the profile, if it shows on other people's profiles |
| A letter as received | its existing menu if there is one; otherwise one small three-dots menu |

Notices (founder, 2026-12-03, "ok" to the recommended option): `/day` shows how many reports are waiting and
the days left on the oldest, never contents. A daily backup email with the same numbers goes to the ops inbox.
The founder reads reports on the admin page.

Remove and restrict (founder, 2026-12-03, "ok" to the recommended options; exact wording still to approve):
- Remove replaces the text with "Removed by Clarity Pledge" for everyone, the author included. The original goes to
  a private store only the founder reads; undo puts it back, and it is deleted when the author deletes their account.
  Pictures and recordings get the same, and so do copies (versions, forwards, quotes, sent letters) that can still
  be linked to it. A missed copy is a known limit: whoever sees it can report it (founder, 2026-12-04, replaces
  "all copies"). A profile's name, bio,
  picture and links are replaced the same way.
- Restrict: the person can still sign in, read, export and delete their account; they cannot post, send messages or
  letters, or edit their profile. Undo gives it back.

Profile: out. No Share menu shows on other people's profiles (the spec's condition), so a person is reported from a
direct chat; recheck if a profile menu is added (agent, 2026-12-05).

Kept originals are deleted by the daily job 12 months after the last Remove decision that holds them; the item keeps
the notice and stays removed for good: its author still cannot edit it, and it leaves the admin's Undo list, because
nothing is left to bring back (agent, 2026-12-05, from the 12-month rule; the founder is told).

Out: calls and live sessions (founder: no need), badges (founder: not made by users yet).
Events and groups: founder left to the agent. Left out of this build, because they have no general
menu now; the Terms email covers them. Recheck against Google's rule before release.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Reports used to harass | MITIGATE | Daily cap, one per item, no automatic removal |
| Copying reported private text widens who can read it | MITIGATE | Only reports of things the reporter can see; admin-only; retention limit; policy line first |
| Nobody reads the reports | MITIGATE | One email a day while reports are open |
| Account deletion | MITIGATE | When a reporter leaves, open and decided reports stay with the reporter's id and note removed. Reports about a leaver follow the decision above. Both tested |
| Recorded audio and calls can also break the rules | DEFER | Reporting the person covers them; reporting one clip waits for demand |

**Non-Goals**
- Do NOT add automatic or AI moderation.
- Do NOT change how blocking works.
- Do NOT add public strike counts or trust scores.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 write per report and 1 status read per visit to it: `20 x 2 = 40` a day (proposed cap); founder list: `1` read per open | Opening a menu sends nothing: `0` | `7 surfaces x 2 cases = 14` writes, plus the daily-cap test's `19 + 2 = 21` sends, so `14 + 21 = 35` writes |
| Admin page | `0` for users; each open `1 + 2 = 3` reads, each decision `1 write + 2 = 3` requests, each undo `1 write + 2 = 3` | only when the admin presses; a failed press adds `3` reads | `3 + 3 + 3 = 9` (stubbed) |
| Remove, restrict | `1` table lookup per guarded write; one log line per refused write, two per refused letter mail (database + mail function), no cap | `refused writes x 1 + refused mails x 2` log lines | `242` checks in one rolled-back run |
| One Remove or Undo of a message | `0` | only when the founder presses: `1` forward lookup per copy (indexed) `+ 1` read of the messages holding a quoted thread (indexed, `66` of `6,560` on TEST) `+ 1` update per copy found; measured on TEST 2026-12-04: `17 ms + 10 ms = 27 ms` (`26 + 18 = 44 ms` before the indexes) | `1` removal in a rolled-back run |
| Test accounts | `0` | `0` | each full run of the three P1763 test files makes and deletes `6 x 2 + 3 + 3 = 18` TEST accounts; at about `4` auth requests each (create, profile, sign-in, delete) that is `18 x 4 = 72` requests on the self-hosted TEST server, no hosted quota |
| Daily job | `0` | 1 run a day, in the database: `1 / 24` | `1` direct call |
| Egress (bytes) | one small reply per report, at 1 KB: `20 x 1 KB = 20 KB` a day; the founder's list at most `500 rows x 6 KB = 3 MB` per open (copied text up to 5 KB plus 1 KB of fields), in practice a few KB | `0` otherwise | `35 x 1 KB = 35 KB` |
| Log lines | `0` | no cap on refusals; each is counted, not logged one by one | `3` refused cases |
| Emails | `0` | at most 1 a day in all | `0` (stubbed) |

## Acceptance Criteria

- [x] Each surface in Solution 1 has Report, and sending one shows a confirmation. *(evidence 2026-12-05: src/tests/p1763-report-ui.test.tsx (placements, reference shown), p1763-letter-report, p1763-detail-report; e2e/p1763-report-screens sent state)*
- [x] Reporting the same item twice while the report is open creates one report; after a decision a new one is allowed. *(evidence 2026-12-05: p1763-db-schema 'a visible item is reported once')*
- [x] Reporting a person offers Block, and Block works from there. *(evidence 2026-12-05: p1763-report-ui 'offers the existing block after the report and calls it'; blocking itself unchanged)*
- [x] A person who cannot see an item cannot report it, tested by calling the server directly; a missing item gets the same reply, and a repeat after losing access does too. *(evidence 2026-12-05: p1763-db-schema first test; the repeat is shown with a deleted point, not a lost chat)*
- [x] A signed-in person who is not the admin cannot read any report row, including their own, by direct read or live event; the reporter gets only the reference number, reason, date and status. *(evidence 2026-12-05: p1763-db-schema 'nobody but the admin' (reporter, reported, unrelated, signed out) and 'no live event' (control: chat events arrive))*
- [x] The founder sees the report and decides, and the reporter gets the decision. *(evidence 2026-12-05: p1763-report-decisions roundTrip (my_reports status), p1763-report-pages admin list)*
- [x] For each kind, after remove or restrict the approved effect is seen by other viewers, and undo reverses it and updates the status. *(evidence 2026-12-05: p1763-report-decisions: story, point, profile, letter, chat message, restrict)*
- [x] The reported person gets no row, live event, email or notice about a report. *(evidence 2026-12-05: p1763-db-schema my_reports empty for them, no live event; the email goes to the ops inbox with counts only)*
- [x] Two simultaneous reports at the cap: only one is kept. *(evidence 2026-12-05: p1763-db-schema 'two at the cap keep only one')*
- [x] The report past the daily cap is refused with a plain message. *(evidence 2026-12-05: p1763-report-ui 'says the daily limit plainly')*
- [x] The menus and form fit at 320 px, 375 px and desktop. *(evidence 2026-12-05: e2e/p1763-report-screens asserts no sideways overflow at 320, 375, 1280)*

## Done-When

- [x] Each place marked in is opened in a test and its Report is used; each place marked out shows none. *(evidence 2026-12-05: unit placement tests render the real menus; profile is out, see Placement)*
- [x] The daily email shows the days left on the oldest report, before the 7 days end, tested. *(evidence 2026-12-05: scripts/test-p1763-open-reports.sh 26/26)*
- [x] If the decision write fails after the step ran, the report stays open and can be decided again. *(evidence 2026-12-05: p1763-report-decisions 'if the step fails')*
- [x] A mix of new, repeat, missing and not visible attempts uses up the same 20. *(evidence 2026-12-05: p1763-db-schema 'all use up the same 20')*
- [x] Account deletion, of reporter and of reported person, leaves no id, note or copy that should be gone, tested with a report sent at the same moment. *(evidence 2026-12-05: p1763-db-schema 'real account deletion' (erase_my_account, concurrent report))*
- [x] Expired reports are deleted by the daily job, tested. *(evidence 2026-12-05: p1763-db-schema daily job; p1763-report-decisions '12 months after the decision' for kept originals)*
- [x] Founder decisions above are recorded here, and the policy line is approved. *(evidence 2026-12-06: kept-originals line added to privacy.md "Reporting", approved by founder 2026-12-06, "Approve as written")*
- [x] Access rules are tested for the reporter, the reported person, an unrelated person and a signed-out visitor. *(evidence 2026-12-05: p1763-db-schema 'nobody but the admin')*

## Alternatives Considered

| Option | Verdict |
|---|---|
| Keep the email address only | Rejected: it is not an in-app report |
| A "Report" link that opens an email | Rejected: no access check, no record, and it needs a mail app |
| Report in chat only | Rejected: stories, points and profiles are public |

## Related

- P1738 (Android app, D17). Terms, Reporting Content.

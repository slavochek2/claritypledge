---
status: in-progress
type: story
rank: 447
workstream: infrastructure
created_date: '2026-12-24'
tags: [kanban, outreach]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: 5789366ed00f2ce56059f70e301b37c5fdcad8a69f70c92251576d97f1cd585b
spec_review_vendors: [gemini, openrouter]
---

# P1911: The Campaigns page shows every campaign as a board, by status

## Problem

**Situation:** The Kanban's Campaigns page (P1873) shows the campaigns the private command reports. The command reports
only those that run in the LinkedIn sending app, because only those have replies and numbers.

**Complication:** Campaigns that are being prepared, paused, or sent another way are not on the page at all. The founder
cannot see what is waiting, and cannot open the target list of a campaign that has not started.

**Question:** How does the page show every campaign and where each one stands, without giving the Inbox campaigns that
have no replies?

> Founder, verbatim: "Make the page list every [campaign config] as a board with columns by status: Draft, Ready,
> Running, Paused, Done. Map the existing values: active becomes Running, parked becomes Paused, draft stays Draft. Each
> card shows the title and opens target_list_url. Linked Helper campaigns keep their current detail view."

## Appetite

- **Blast radius:** normal. A founder-local, read-only page. It shares its data call with the Inbox, so a malformed board
  must not break the Inbox.
- **Reversibility:** git revert. The new contract field is optional.
- **Decision density:** zero open. The founder set the columns, the mapping and what a card opens (2026-12-24).

## Solution

**Contract addition.** One optional top-level list beside `campaigns`. The contract's `version` stays 1.

| Field | Meaning |
|---|---|
| `board`: list of `{ campaign, title, stage, target_list_url }` | Every campaign that has a config file, whatever it is sent with. |
| `campaign` | The id. Without a valid one the entry is skipped. The first entry with an id wins; later ones are skipped. |
| `title` | Text. Missing, empty or not text: the id is shown. |
| `stage` | `draft`, `ready`, `running`, `paused` or `done`. Any other value, or none, reads as "not known". |
| `target_list_url` | Text. Anything `safeLink` refuses counts as no link. |

No value in `board`, whatever its type, may fail the view. An absent `board`, or one that is not a list, reads as empty.

`board` is separate from `campaigns` because the Inbox reads `campaigns` for its filter, its "last checked" line and its
Send rules. A campaign without replies must not appear there.

**The command (private work).** It lists every campaign folder with a config file and maps the stored status, so the
mapping has one home: `active` is `running`, `parked` is `paused`, `closed` is `done`; the five stage names stand for
themselves. `closed` is an existing value of the same field that the founder's list did not name. The config files are
not rewritten. The title is the configured title, else the heading of the campaign's strategy file, else the folder name.
The command's config reader must drop a comment behind a value: today `status: x  # why` reads as the whole line. For
campaigns in the sending app, `meta.status` carries the stage too, so that their detail page and the board agree.

**The page.** Five columns in the order Draft, Ready, Running, Paused, Done, each with its count, in the look of the
Inbox board. All five are always shown.

- **Which cards.** One per entry of `board`, in its order, then one for every entry of `campaigns` that `board` lacks, with
  its own title, status and link. So a campaign shown today cannot disappear, whatever `board` holds. Where both have it,
  title and stage come from `board`.
- **The status is the column.** The cards carry no status label; the detail view keeps its own.
- **A campaign in the sending app** (it is in `campaigns`) opens today's detail view, which already links to the target list. Its card keeps
  "Written to, Replied" and the missing-messages line.
- **Any other campaign** opens its target list in a new tab. Without a usable link its card is not clickable and says "No
  target list link".
- **Stage not known:** the card stands in Draft and says "Status not recognised". It is never left out.
- People invited by hand stay off this page (decisions.md 2026-12-18, P1883), also if `board` names them.
- No campaign at all still says "No campaigns yet".
- On a phone the columns stand under each other, as on the Inbox board.

**Links.** `safeLink` gains one more place: `https://claude.ai/artifact/<id>`, because a target list can be a page there.
Exactly that host, and an id after `/artifact/`, checked on the parsed URL like the others.

## Invariants

- Carried from P1873, P1880 and P1883: no real campaign name, person, message or link in any tracked file; the page
  writes nothing; a malformed optional field never breaks the view; only `safeLink` results become clickable.
- `board` never influences the Inbox: not its filter, its badge, its "last checked" line, or Send.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The status in a config file is out of date, so the board shows a finished campaign as running | ACCEPT | The board shows what the file says. Seeing it is how it gets corrected. |
| The board code runs before the command sends `board` | MITIGATE | The campaigns shown today still get cards. Their raw status may read as not known until the command follows; both ship together. |
| `claude.ai/artifact` links widen what replies can link to | ACCEPT | `safeLink` also guards links in lead data, but those go through the LinkedIn-only checks (`profileLink`, `chatLink`). |

**Non-Goals**

- Do NOT add drag and drop or any other way to change a status from the page.
- Do NOT rewrite the config files, or change the email engine's own status check.
- Do NOT add campaigns without replies to the Inbox.
- Do NOT list campaign folders that have no config file.

## Acceptance Criteria

- [ ] The page shows five columns, Draft, Ready, Running, Paused, Done, with counts, also when some are empty.
- [ ] With the real command, every campaign with a config file has exactly one card, in the column of its status: `active`
      in Running, `parked` in Paused, `draft` in Draft, `closed` in Done, also when a comment follows the value in the file.
- [ ] A click on a campaign outside the sending app opens its target list in a new tab. Without a usable link the card
      says so and is not clickable.
- [ ] A click on a campaign in the sending app opens the same detail view as before, and Back returns to the board.
- [ ] A campaign with an unknown or missing status is visible in Draft with "Status not recognised".
- [ ] The Inbox's campaign filter lists the same campaigns as before.

## Done-When

- [ ] Tests cover the contract (missing, malformed and partly malformed `board`; the round trip through the server), the
      link check including look-alike hosts and paths, and the page's cards. Private tests cover the mapping, the comment
      behind a value, the title order, and that a folder without a config file is left out.
- [ ] A browser test opens the board with invented data at 1440, 375 and 320 px: five columns in order, side
      by side at 1440 and under each other on a phone, and no page-wide sideways scroll.
- [ ] The existing Inbox tests, unit and browser, pass.

## Related

P1873, P1880, P1883 (the pages and the contract this extends).

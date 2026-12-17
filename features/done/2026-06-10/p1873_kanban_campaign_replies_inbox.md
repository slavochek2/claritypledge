---
status: all-done
type: story
rank: 430
workstream: infrastructure
created_date: '2026-12-17'
tags: [kanban, outreach, privacy]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
spec_review_hash: 28110d2f4f0b345cd44f6ca4c01d86d7bbb08f6a99cb381982294846d8fe8f10
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-17
---

# P1873: Kanban Inbox for outreach campaign replies, and a Campaigns page, with all data kept private

## Problem

**Situation:** Outreach campaigns send messages. Replies arrive only in the founder's messaging inbox.
**Complication:** A reply can wait for days unseen. The founder approved a design (in a private
repo, 2026-12-17) for answering replies from the Kanban: an Inbox with one status per lead, and a
Campaigns page with numbers.
**Question:** Build the public, generic half: the Kanban pages and routes. Every name, message,
number, model call and sending rule stays behind a private command.

> Founder, verbatim: "one status per lead (To answer, Answered, Meeting, Closed), list and board
> views, a campaign page with numbers only plus links to the target list (Google Sheet) and the copy
> (Google Doc)."

## Appetite

Blast radius: medium. It adds two pages and their routes to the founder's local Kanban. A route can
ask the private command to send a message, so the routes carry the Day page's request guards.
Reversibility: git revert. Decision density: zero. The design was approved on a prototype, and the
product decisions live in the private spec.

## Solution

**Enable switch.** If `.private/kanban.env` exists, `scripts/kanban.sh` reads it with `set -a` (so every
variable it sets is exported). The file is gitignored and sets `KANBAN_CAMPAIGNS_CMD`, the absolute path of
a private executable. A public clone never has the file, so the setting stays unset there. When it is unset or
not an executable file, `/api/config` reports `repliesEnabled: false` (beside the existing `dayEnabled`), the
sidebar shows neither page, and every route below answers 404. No public file holds the command's path.

**The command contract (public, versioned).** The server never reads a database and never calls a
model. It runs `KANBAN_CAMPAIGNS_CMD <verb> [campaign] [lead] [value]` with `execFile`: no shell, an argument
list. Every argument passes a pattern or allowlist that cannot start with `-`. The child runs in its own
process group, and a timeout kills the whole group. Verbs come from a fixed set:

| Route | Verb |
|---|---|
| `GET /api/replies` | `view` |
| `POST /api/replies/check` | `fetch` |
| `POST /api/replies/:campaign/:lead/status` `{status}` | `set-status` → `{ok, lead}` |
| `POST /api/replies/:campaign/:lead/type` `{type}` | `set-type` → `{ok, lead}` |
| `POST /api/replies/:campaign/:lead/draft` `{text}` | `draft` (text on stdin) → `{ok, lead}` |
| `POST /api/replies/:campaign/:lead/ask` `{text}` | `ask` (text on stdin) → `{ok, entries}` |
| `POST /api/replies/:campaign/:lead/send` `{text}` | `send` (text on stdin) → `{ok, state: sent \| not-confirmed \| refused, reason}` |

Wire values: status `answer | answered | meeting | closed` (shown as To answer, Answered, Meeting, Closed);
type `positive | neutral | negative | notnow`. A failure from any verb is `{ok: false, error}` on stdout with a
non-zero exit code.

- **Argument checks.** `campaign` must match `^[a-z0-9][a-z0-9-]{0,63}$` and `lead` must match `^[0-9]{1,12}$`.
  `status` and `type` come from the wire values above. Free text goes on stdin only. Over 5,000 characters
  (JavaScript string length) gets 413; nothing is cut.
- **Output.** The command prints JSON on stdout. `view` returns `{version: 1, ok, campaigns: [...]}`. The page
  reads only the fields listed in a TypeScript type in `tools/kanban/src/lib/replies.ts`. Each lead carries its
  thread, its saved draft and its assistant history, so a reload loses nothing. A response that does
  not match that shape is shown as "Could not read replies", never as an empty inbox. `capabilities.send:
  true` in `view` is what turns Copy / Open chat into Send.
- **Tests** run against a fake command in `tools/kanban/server/__tests__/fixtures/`, with invented people only.

**Request guards** (copied from the Day page, `server/day.ts` `fromBoard`/`isJson`):
- Checks run in this order: 404 when disabled, then 403 unless the Origin is the board's own page, then 415
  unless the body is JSON, then 400 for a bad argument. A refused request never starts the command.
- Only one `fetch` runs at a time. A second one gets 409 "already checking", and the page shows that as a note,
  not as the failure banner.
- Timeouts: 240 s for `fetch`, 120 s for `send`, 60 s for the rest. Output is capped at 16 MB.
- **A send is never retried by the board.** A `send` that times out or fails is shown as "Not confirmed. Check the
  chat in LinkedIn before sending again", and Send stays disabled for that lead until the page is reloaded
  (a send killed mid-way records nothing, so no later `view` can release it). The private command records each send before making it and refuses a second one while the first is not
  confirmed.
- On failure the route returns a fixed error code and message. It never returns the command's stderr or output.
- Nothing about a lead or a message is logged: logs carry the verb, the exit code and the time taken only.
  This is the rule `server/inbox.ts` states at its top ("nothing derived from a store's content is logged").

**Inbox page.** The sidebar label is "Inbox", from the approved screen. This is a different thing from the
Board page's task-inbox column (P1317), and the code uses `replies` throughout. The current page and view are
remembered with the existing `readPref`/`writePref`; no hash routing.

- **List:** grouped by status. Three panes: the people list; the chat; and on the right, the person with the
  assistant under them.
  - At ≥1200 px the page itself never scrolls: only the people list, the chat thread and the assistant log do.
  - From 740 to 1199 px: two panes, list beside the chat. Under 740 px: the list, then one lead on its own
    with "← All replies".
- **Board:** four columns, To answer · Answered · Meeting · Closed. Dragging a card sets its status.
- **Header:** campaign filter, "Checked <time>" with **Check now**, and an amber banner when the command reports
  the replies as stale or failed.
- **Chat:** the status menu and the type menu (positive, neutral, negative, not now; a correction calls
  `set-type`). The draft is saved 1 s after typing stops. Send, or opening another lead, saves or cancels any
  pending save first, so a late save can never bring back text that has been sent. **Send** is shown when `capabilities.send` is true;
  otherwise **Copy** and **Open chat**.
- **Assistant:** a question box. Each answer can carry a proposed text with **Put in draft**. It has no send
  control.

**Campaigns page.** One card per campaign. The detail shows four tiles (written to, replied, positive, meetings),
results by message, the target-list and copy-document links, and "See replies in the inbox". No message texts.
Moving a lead to Meeting is handled entirely by the private command, including any Pipeline card it creates;
this page never writes Pipeline data.

## Invariants

- No real name, message, campaign name or link in any tracked file, test, fixture, screenshot, commit message
  or branch name. Tests use invented people. A real name once leaked through a Kanban test fixture (private
  ruling).
- No private path in a public file. The command's location lives only in the gitignored `.private/kanban.env`.
- Every POST: board origin + JSON, or the command does not run (precedent: `server/day.ts`).
- Everything people wrote, and everything the assistant wrote, is rendered as plain text, never as HTML.
- Links are parsed with `URL`, and only `https:` links on an allowed host and path are clickable:
  - `www.linkedin.com` or `linkedin.com`, with a path that starts `/in/` or `/messaging/`;
  - `docs.google.com`.

  They open with `rel="noopener noreferrer"`. Links inside message text are not made clickable.
- The board imports only presentational cp components. The import walk is `tools/kanban/server/boundary.ts`
  (P1445, decisions.md 2026-10-09).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The command is slow (a fetch reaches a remote machine) | MITIGATE | Page reads `view`; only Check now runs `fetch`, single-flight, with a spinner |
| Running vite inside a worktree creates `tools/kanban/node_modules` and blocks the dependency symlink | MITIGATE | UAT runs the board from main, or the created folder is removed before commit (private ruling) |
| Two tabs change a status at the same time | ACCEPT | Last write wins; the private command writes under its own lock |
| The command's JSON changes shape | MITIGATE | `version: 1` plus the shape check; a mismatch shows "Could not read replies" |

**Non-Goals**
- Do NOT implement reading, classification, drafting or sending here. They are private.
- Do NOT change the Pipeline, Day or Board pages.
- Do NOT show message texts on the Campaigns page.

## Cost Budget

The board itself spends nothing. Inside the private command, the `ask` verb calls a paid model **only when the
founder presses Ask**, and `fetch` classifies each new reply once.
- Ask, at the model's list price ($3 per M input, $15 per M output): about 8,000 input + 500 output tokens =
  $0.024 + $0.0075 ≈ $0.03. For example, 30 asks in a day would cost about $0.95.
- Classifying one reply: about 300 tokens, under $0.002.
- Nothing calls the model on a timer.

## Acceptance Criteria

- [x] With no `.private/kanban.env`, neither page is in the sidebar and every route above answers 404.
- [x] A POST with a foreign Origin gets 403, a non-JSON POST gets 415, and in both cases the fake command
      records no run.
- [x] `campaign` = `--help` or `lead` = `1;x` gets 400, and the command is not run.
- [x] A draft or question with shell characters and newlines reaches the fake command's stdin byte for byte.
- [x] A second Check now while one runs gets 409, and the fake command records one `fetch`.
- [x] A `send` that times out shows "Not confirmed" and Send stays disabled for that lead; the fake command
      records exactly one `send`.
- [x] A 5,001-character draft gets 413 and the command is not run.
- [x] A command that hangs, and a child process it started, are both killed at the timeout. A command that fails returns the fixed error, and none of
      its output appears in the response or in the log.
- [x] At 1440×900 the list view has no page scroll (`document.documentElement.scrollHeight` equals its `clientHeight`). The people list, thread
      and assistant log scroll. The Send or Copy button stays on screen with 50 invented leads and a long thread.
- [x] At 768 and 375 px nothing is cut off and nothing scrolls sideways. At 375 px, "← All replies" returns to the list. Verified 2026-12-17: Inbox content fits at both widths; at 375 the existing
      Kanban header (worktree menu) makes the whole page 432 px wide, on every page including Pipeline — not this change.
- [x] A status set in the chat menu or by dragging on the board shows in both views after a reload.
- [x] A stale or failed report shows the amber banner, never "No replies yet". A response of the wrong shape shows
      "Could not read replies".
- [x] `<b>x</b>` and `<script>` in a reply or an assistant answer show as literal text. A link on
      `www.linkedin.com.evil.example`, `javascript:` or `http:` is not clickable.
- [x] Put in draft fills the draft box. The assistant offers no way to send. Send appears only when
      `capabilities.send` is true.
- [x] The Campaigns detail shows the four tiles, results by message and the two links, and no message text.
- [x] Before the branch is shipped, the founder's private names check runs over `git diff main...` of the branch,
      its commit messages and its name. The result is recorded in the private spec; the list stays private.

## Known Limitations

Found in the build review and kept on purpose (2026-12-17):

- A send the page could not confirm keeps Send off for that person until the page is reloaded. A send that
  times out kills the command, so no later view can say what happened; holding Send off is the safe side.
- If a campaign disappears while the Inbox is filtered to it, the Inbox shows "No replies yet" until the
  filter is changed.
- A draft save and a re-read of the page data that overlap can leave the page holding the older draft; reopening
  that person then shows the older text until it is typed again. The save takes milliseconds, so the window is
  narrow (review round 3, written down at the finish verdict).
- Smaller, written down at the same verdict: the assistant box stays editable while it answers; an empty campaign
  list says "Not checked yet"; repeated "Already checking" re-reads are not de-duplicated; a dropped card shows
  no saving sign; a campaign with neither link leaves an empty row.
- The assistant answers from the last saved draft: text typed less than a second before pressing a chip or Ask
  is not yet in what it sees (review round 5).
- A Check now that fails after the page has loaded gives no message; the "Checked" time simply stays the same.
- Board cards drop the browser focus ring, Copy is offered on an empty draft, and Google Docs links are allowed on
  any docs.google.com path (round 5, small).
- The page tests render markup and test the logic as pure helpers. Typing, timers and clicks are checked in
  the browser, because the board has no DOM test library (adding one is a dependency decision).

- Written down at review rounds 6 and 7: "Put in draft" pressed while a send is still running is cleared when
  that send succeeds; at 740 to 1199 px the person card and assistant sit below the chat with only a scrollbar as
  a cue; an assistant answer can show twice if a reload lands while an ask runs; list rows, chips and view buttons
  have no focus ring of their own (the board card's button has one).

## Related

- P1610 / P1399: the Day page, the precedent for a page enabled by a private setting and for its request guards.
- P1317: the board's task inbox (`server/inbox.ts`), a different thing.

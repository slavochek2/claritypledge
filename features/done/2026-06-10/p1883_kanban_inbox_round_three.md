---
status: all-done
type: story
rank: 436
workstream: infrastructure
created_date: '2026-12-18'
tags: [kanban, outreach, privacy]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: d74ee2fc699e3ba8a62aa97ca85702fe66dd0d513971057e7cda8b0a1e682c34
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-18
---

# P1883: Kanban Inbox round three: the same buttons for everyone, cards that keep their place, Dropped instead of Closed

## Problem

**Situation:** P1880 gives the Inbox delivery ticks, a suggested answer and a real chat link. The private command
behind it can now send, and for each person it says why Send is held.

**Complication:** The founder looked at the P1880 demo (2026-12-18):

- The buttons under the draft change from person to person: Send for one, Copy for another, and Open chat beside
  either of them only when there is a chat link. It looks as if they depend on the status. They depend on whether an
  earlier answer is unconfirmed and on whether the command can send at all (`ChatPane.tsx`: `showSend = canSend && !held`).
- Cards cannot be put in an order within a column, as they can on the feature board.
- "Closed" does not say what the column means.
- On a phone the chat opens at its oldest message (seen at 375 px, 2026-12-18), although `ChatPane` scrolls to the end
  when it is built. Probably it is built while still hidden; not confirmed.
- Going back from a person opened on the board lands in the list: opening a card switches the page to the list.

- A refused Send shows the command's code as it is. The founder met "Not sent: check-the-first-answer-first" on two
  people, read it as an error and answered in LinkedIn instead (2026-12-18, first real use).

> Founder, verbatim: "for some people it's copy or open chat, why so ... don't you think it's weird" · "I think it's
> not closed, it's rejected or something"

Two more gaps come from the command's sender. After the very first answer it refuses every other one until the founder
has seen that answer in LinkedIn, and an answer that stays unconfirmed must be settled by the founder. Today both can
only be done by typing a command.

**Question:** What the board shows and stores so that Send behaves the same for every person, and the founder never
needs a terminal to go on answering.

## Appetite

- **Blast radius:** normal. Founder-local Kanban pages. The sensitive surface is Send: a wrong "you can send" could
  answer a person twice.
- **Reversibility:** git revert. New contract fields are optional; the new commands are only called from new controls.
- **Decision density:** zero open. The founder settled the name, the texts and the side menu on 2026-12-18.

## Solution

**Contract additions.** All optional. They use the lenient readers P1880 introduced (a wrong type counts as absent), except
`send_hold`, which fails closed. The contract's own `version` stays 1.

| Where | Field or command | Meaning |
|---|---|---|
| `Lead` | `send_hold`: a code | Why Send is held for this person. Absent or null: no reason from the command. Any other value, known or not, text or not, holds Send. |
| `Lead` | `reply_version`: string | Which of their messages the page shows. Absent or null: Send goes without it. Any other type holds Send, like an unknown `send_hold`. |
| `Lead` | `card_order`: number | The card's place, smallest first. Not `position`: that field is the person's job title. |
| `Campaign` | `direct`: true | Not a campaign: people the founder invited by hand. Shown in the Inbox, left out of the Campaigns page. It carries every field of a campaign, with counts of zero. Any other value reads as absent. |
| `Campaign` | `numbers.mismatches`: `{ beeper_lacks, app_lacks }` | Messages one source still lacks after 24 hours. Counts only. |
| top level | `first_send`: `{ campaign, lead }` | The first answer waits for the founder to check it. Absent: nothing to check. |
| command | `send ... --version <version>` | The command refuses if they wrote again since. |
| command | `move <campaign> <lead> <status> <number> --from <status>` | Stores status and place in one write. `--from` is the column the page showed the card in: when it is the same, the status is left as stored, also when the page is out of date. |
| command | `first-send-checked` | The founder saw the first answer in LinkedIn. |
| command | `resolve-send <campaign> <lead> sent or not-sent` | Settles an unconfirmed answer. |

The command already has `send_hold`, the mismatch counts, `send --version`, `first-send-checked` and `resolve-send`.
It still needs to emit `reply_version`, `first_send` and `direct`, and to gain `card_order` with `move`. That part is private work.
The board's work includes its own routes for `move`, `first-send-checked` and `resolve-send`, the reply version passed
through its send route, and the fake command its tests use.

**1. The same actions in the same place.** Every person has **Send**, **Copy** and **Open chat**, in that order, whatever
their status. Send is the one filled button. When it is held it stays in its place, disabled, with the reason in one
line beside it. Open chat is left out only when there is no chat link, as in P1880.

- Held means any of: `send_hold` is set; P1880's hold rules; the command cannot send at all.
- An unknown or malformed value shows the general reason. It never turns Send on.

| Code group | Reason shown |
|---|---|
| `already-answered` | You have answered. Move the person back to To answer to write again. |
| `check-the-first-answer-first` | Check your first answer in LinkedIn first. |
| `earlier-answer-not-confirmed` | Your last answer is not confirmed. Check the chat in LinkedIn. |
| `your-own-message-just-arrived` | A message from you just arrived in this chat. Check again in a minute. |
| the chat cannot be used (`chat-not-in-beeper`, `two-chats-in-beeper`, `chat-is-read-only`, `reply-not-in-beeper`) | This chat can only be answered in LinkedIn. |
| `they-wrote-again` (only after a click) | They wrote again. Read the new message first. |
| anything else, or the command cannot send | Sending is not possible right now. Copy the answer and send it in LinkedIn. |

The founder approved these texts on 2026-12-18, except the `they-wrote-again` row, added in the review of the same day: the
general text would send the founder to LinkedIn for nothing. [FOUNDER DECISION: wording of that row.] A refusal that arrives after the click uses the same table: a code is never
shown as it is.

One reason at a time, the first that applies: an answer is not confirmed (`send_hold`, `send_state`, a `delivery`, or the
page's own timed-out send); `already-answered`; the command cannot send; the first answer waits for its check; any other
`send_hold`. Someone already answered must not be answered a second time by hand, so that comes before "cannot send". The
unconfirmed answer comes first, because "copy it and send it in LinkedIn" over an answer that may have arrived would
double it, and because a first answer that never arrived needs the "not in the chat" button. An answer still on its way
(`sending`) shows the not-confirmed reason without the two buttons of Solution 3.

**2. Send names the message it answers.** The board passes the `version` it shows. If they wrote again in the meantime,
nothing goes out, the page reads the view again, and the draft stays.

**3. Settling the first answer and an unconfirmed one.** Where the reason is shown, the two cases that only the founder
can settle get their controls:

- **First answer.** Until it is checked, Send is held for everyone, the first person included. The line names who got the
  first answer, links to that chat when it has a link, and has one button that says it arrived. One click releases
  everyone, because the check is about the sending route, not about one person. The person is looked up in all campaigns,
  whatever the filter; when they cannot be found, the line has no name and the button still works.
- **Unconfirmed answer.** Two buttons: it is in the chat, or it is not. Choosing "not" puts the unconfirmed text back into
  the draft box if the box is empty; text typed since is never overwritten. The text is the held message in the thread, and
  it is saved like any other draft. After "in the chat" the person counts as answered, so Send stays held.
- **The page's own hold.** A timed-out send is also held by the page itself (`unconfirmed` in `InboxPage`). Settling clears
  that mark only when the command reports that it settled an answer. If it had nothing to settle, the hold stays.
- **No second answer by mistake.** Before any send the command reads the chat again, and an answer that was called
  "not in the chat" but is there counts as an answer, so the send is refused as `already-answered`.

Each click runs one command and then reads the view again. The buttons say "It arrived", "It is in the chat" and "It is not in the chat"
(approved by the founder, 2026-12-18).

**4. Cards keep their place.** A card can be dropped between two others, within its column or in another one, and is
there after a reload. The list view uses the same order as the board.

- The command stores the place beside the status, because the board keeps no state of its own and the command's store
  already has one writer at a time. A drop into another column changes status and place in one write.
- A person without a stored place is ordered by their newest message (`at`), newest first. Today this holds within one
  campaign only; across campaigns it is new. Written as a number this is
  minus the time of that message, so stored places and times share one scale, also across campaigns. A dropped card takes
  the number halfway between its two new neighbours; at the top, one minute less than the first card; at the bottom, one
  minute more than the last. Neighbours are the cards on screen, so with a filter on they are that campaign's.
- A new message from a person already moves them back to To answer. It now also drops their stored place, so they stand
  at the top. One exception, kept by the command: a reply that is only emoji, after the founder has answered or sorted
  that person, is shown in the chat and changes neither status nor place (founder, 2026-12-18).
- A drop inside the same column is not a status change: it must never reopen an answered person for sending.

**5. "Dropped" instead of "Closed"** (founder, 2026-12-18). Only the label changes, in every place it is shown; the stored
value stays `closed`.
It covers two cases: they said no, or the founder stops pursuing them.
"Not now" stays what it is: the kind of reply they gave, not the column they are in.

**6. The chat opens at its newest message,** on a phone as on a desktop, also when it is opened from a board card. Going
back from a person opened on the board returns to the board. The back button exists on a phone only; choosing List or
another person in the list ends this.

**7. On a phone the side menu starts folded** (founder, 2026-12-18), on every Kanban page, because all pages share the menu.
Today it takes about half the width at 375 and 320 px and hides the names in the list. It can still be opened by hand. On
wider screens nothing changes.

**8. The mismatch counts on the Campaigns page,** one quiet line on the campaign's card, only when a count is above zero.
Each count is read by itself, so one malformed count does not hide the other.

**9. People invited by hand** (founder, 2026-12-18) come as one more entry in `campaigns` with `direct: true`. The Inbox
treats them like everyone else: filter, list, board, chat, Send. The Campaigns page leaves the entry out, because it has no
campaign numbers. Who belongs there is the command's decision.

## Invariants

- Carried from P1873 and P1880: no real name, message, campaign or link in any tracked file; text renders as plain text;
  the board never retries a send; the assistant cannot send; a malformed optional field never breaks the view.
- P1880's hold rules stay. `send_hold` can only add a hold, never lift one.
- The first-answer check and the settling of an unconfirmed answer happen only on the founder's click, never by a timer,
  by the assistant or as a side effect of another action.
- The command must store an answer as `sending` before it sends it (decisions.md 2026-12-18, P1880).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The founder clicks "It is not in the chat" while it is, and answers twice | MITIGATE | Open chat stands beside the two buttons, and the command reads the chat again before any send (Solution 3). What is left: an answer that reaches LinkedIn only after that read. |
| A disabled Send reads as a dead control | MITIGATE | It is disabled only with its reason beside it, and Copy and Open chat always work. |
| The board ships before the command emits the new fields | ACCEPT | Optional fields: without them Send follows P1880's rules and the order is today's. |
| Two open tabs move the same card | ACCEPT | One founder; the last drop wins. |
| Halving between the same two cards runs out of numbers | ACCEPT | More than 10 drops in a row into the same gap of a minute still leave distinct numbers; equal numbers fall back to the newest message. |

**Non-Goals**

- Do NOT change the stored status values or add a fifth status.
- Do NOT let the board decide by itself that sending is possible.
- Do NOT change the Pipeline, Day, Content or feature board pages, apart from the folded side menu on a phone.
- Do NOT add a bulk send.

## Acceptance Criteria

- [x] With people in all four statuses, held and not held, Send and Copy stand in the same place for each one, followed by
      Open chat for everyone who has a chat link. A held Send is disabled and its reason is shown as text, not only as a
      tooltip.
- [x] Each code in the table shows its reason. `send_hold: "something-new"`, `42` and `{}` each load the view, show the
      general reason and keep Send off. `send_hold: null` with a P1880 hold still holds.
- [x] Pressing Send passes the reply version on screen. With a newer message in the command's store nothing is sent, the new
      message appears and the draft is still there.
- [x] After the first answer, nobody can be sent to, and the line names who got it, with a link when that chat has one. One
      click on the confirmation releases everyone who has no other reason. Without the click Send stays off after a
      reload and after Check now.
- [x] An unconfirmed answer can be settled both ways from the page, also when the same page saw the send time out. "Not in
      the chat" fills an empty draft box with the text, leaves a typed one alone, and releases Send; the other choice marks
      the answer confirmed. If the command had nothing to settle, Send stays held.
- [x] A card dropped between two others, also of two different campaigns or in another column, is there after a reload, in
      the board and in the list. After a new message from a person with a stored place, that person is at the top of To
      answer. The person's job title still shows.
- [x] The word "Closed" is shown nowhere in the Inbox; people stored as `closed` appear under "Dropped".
- [x] No refusal code is ever shown as it is: each one, also an unknown one, shows a sentence from the table.
- [x] At 375 px, opening a person with 30 messages shows the newest one, from the list and from a board card. Going back
      from a person opened on the board shows the board.
- [x] People of a `direct` entry are in the Inbox, in the list and on the board, and can be filtered. The Campaigns page does
      not show the entry. `direct: "yes"` loads the view and counts as a normal campaign.
- [x] The Campaigns page shows the mismatch line for counts above zero and nothing for zero or absent.
- [x] At 1440, 768, 375 and 320 px, nothing is cut off and nothing scrolls sideways. At 375 and 320 the side menu starts folded
      and can be opened.
- [x] Before ship, the private names check runs over the diff, commit messages and branch name.

Evidence, 2026-12-18: `p1883-round-three.test.tsx`, `server/__tests__/replies.test.ts`, `e2e-inbox/p1883-inbox.spec.ts` (16 tests, with
P1880's 15) and the command's own tests. Also opened with the real view at 1440, 768, 375 and 320 px, on a copy of the
store with sending switched off. Not seen live: a send, and the settling of a real unconfirmed answer.

Known limits: cards are dragged with a mouse, not by touch or keyboard (the status menu in the chat works everywhere). Cards with
the same time to the millisecond cannot be separated by a drop.

## Related

- P1880: delivery ticks, hold rules, lenient readers. P1873: the Inbox and Campaigns pages.
- decisions.md 2026-12-18 "Inbox round three" (rides with P1880).
- Private spec for the command.

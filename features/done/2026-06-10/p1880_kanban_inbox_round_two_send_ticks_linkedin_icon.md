---
status: all-done
type: story
rank: 434
workstream: infrastructure
created_date: '2026-12-18'
tags: [kanban, outreach, privacy]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 232352fac26b61c131e32fd24765df54c755de8e48205045051b928c0df49fad
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-18
---

# P1880: Kanban Inbox round two: Send with delivery ticks, LinkedIn icon, real chat link, suggested first answer, the person's local time

## Problem

**Situation:** P1873 shipped the Kanban Inbox and Campaigns pages (the public half). A private command
supplies the data and does the reading, drafting and sending. The founder used the Inbox on real replies on
2026-12-18.

**Complication:** In that first real use:

- No answer was suggested.
- An answer the founder had already sent in LinkedIn did not show up after Check now.
- "Open chat" and "View profile" open the same page. This was checked: the command never sends a chat link,
  so the page falls back to the profile.
- The button says Copy where the founder expects Send.
- Board cards carry a status dropdown although cards can be dragged.
- The person's time zone appears nowhere, so neither the founder nor the assistant can name it in an answer.

> Founder, verbatim (2026-12-18): "I don't see an assistant suggesting anything [...] supposedly assistant
> must take that into account and suggest a way to answer, right? And take into account, for example, the
> time zone of the person to make sure my answer contains the time zone." · "Open chat is the same as view
> profile. Didn't we say that view profile should be like a LinkedIn icon near the name?" · "I think instead
> of copy, we want send, right? And it will be sent via beeper, so we need to make sure that there is a
> check, like double checks, like in WhatsApp, if it was delivered" · "should they be able to drag and drop
> because right now there is like a drop down I don't know if we need drop down"

**Question:** What the board needs so that the private command's next round (sender, second read source,
suggested first answers, time zone) shows up correctly. The private half is recorded in the private spec,
not here.

## Appetite

- **Blast radius:** normal. Founder-local Kanban pages only. The one sensitive surface is how a send's
  outcome is shown, because a wrong tick could make the founder believe an answer went out when it did not.
- **Reversibility:** git revert. Every new contract field is optional, so the private command and the board
  can ship in either order.
- **Decision density:** zero open. The founder chose each change in the quotes above. The delivery-tick mapping
  below follows the WhatsApp reference the founder named.

## Solution

**Contract additions.** All new fields are optional. A missing field means "not known" and changes nothing
from today's behaviour. `version` stays 1: the shape check copies only the fields it names, so an older page
ignores the new fields.

| Where | Field | Meaning |
|---|---|---|
| `ThreadMessage` | `delivery`: `sending \| sent \| confirmed \| read \| not-confirmed` | Only on our own answers sent from the board. |
| `Lead` | `location`: string | As the profile states it. |
| `Lead` | `timezone`: IANA name, e.g. `Europe/Berlin` | Only when the command could derive it. |
| `AssistantEntry` | `suggested`: true | The command proposed it unasked, for a new reply. |

**The new fields must not use the throwing readers.** Today the shape check is all-or-nothing: one field of the
wrong type in any lead makes the whole view "Could not read replies". So each new field is read by a reader
that never throws: a wrong type or an unknown value is treated as absent.

- **`delivery` is honoured only where it belongs.** It is read only on `author: me` messages with `step: null`.
  On a received message or a campaign step it is ignored.
- **Both parsers.** The same lenient readers apply to the assistant entries returned by `ask`, so a
  `suggested` label survives an ask.

**1. LinkedIn icon instead of "View profile".** The person pane shows a LinkedIn icon right after the name,
linking to `profile_url`. It has an accessible name ("LinkedIn profile of <name>"). The "View profile" text
link is removed.

- **Icon rule.** The icon is a link only when `profile_url` is https on `linkedin.com` / `www.linkedin.com` with an
  `/in/` path. Today's shared allowlist also accepts `/messaging/` and `docs.google.com`, so the icon needs this
  narrower check. With no valid URL, no icon is shown.

**2. Open chat only when there is a real chat.** "Open chat" is shown only when `chat_url` is https on
`linkedin.com` / `www.linkedin.com` with a `/messaging/` path. The fallback to `profile_url` is removed: the icon
now covers the profile. Open chat is shown beside Send too, not only beside Copy, because "check the chat in
LinkedIn" is the advice for an unconfirmed send.

**3. Send with delivery ticks.** Today Send shows when `capabilities.send` is true and the lead is not held
(`showSend = canSend && !notConfirmed`); that stays. New: each of our board-sent answers in the thread carries a
small mark after its time.

| `delivery` | Mark | Text for screen readers and tooltip |
|---|---|---|
| `sending` | clock | Sending |
| `sent` | one grey tick | Handed to Beeper, not yet seen in the chat |
| `confirmed` | two grey ticks | Seen in the LinkedIn chat |
| `read` | two blue ticks | Read |
| `not-confirmed` | amber warning | Not confirmed. Check the chat in LinkedIn before sending again |

- **Every mark is set by the command.** The board never adds an answer to the thread on its own and never shows
  a better state than the command reported.
- **During a send.** While the send request runs, the button says "Sending" and is disabled, as today. The
  answer appears in the thread when the page re-reads the view after the send returns; it already does that
  re-read.
- **Hold rule, widened.** Send is held for a lead when any of these is true:
  - the P1873 condition (`send_state: not-confirmed`, or a timed-out send in this page);
  - any of our thread messages is `sending` or `not-confirmed`.

  The widening means a stuck or unconfirmed answer can never be sent twice from the board, whichever of the two
  fields the command filled in.
- **`read` is optional.** It is shown only if the command can report it. Whether the private side can read
  LinkedIn read receipts is UNVERIFIED, and the board does not depend on it.

**4. Board cards without the dropdown.** The status dropdown on board cards is removed. On the board, dragging
is the only way to change status. Keyboard and screen-reader users still have a path:

- Enter on a card opens that person in the list, and focus moves to the chat's status menu.
- The card button carries the accessible description "Opens the conversation, where you can change the
  status".

**5. Suggested first answer.** An assistant entry with `suggested: true` keeps its place in the log, so the
order stays chronological. It carries the label "Suggested answer" above its proposed text.

- **What counts.** Only `who: ai` entries with a non-empty proposed text (`draft`) are proposals. A `suggested`
  flag on anything else is ignored.
- **Copy on every proposal.** Every proposal, suggested or not, offers **Put in draft** and now also **Copy**.
  Copy copies the proposed text and gives the same "Copied" / "Could not copy. Select the text and copy it"
  note the chat's Copy gives.
  - Copying is not sending, so the P1873 ruling "the assistant has no send control" holds.
- **Draft box untouched.** A suggestion never fills the draft box by itself: the founder's typed draft is never
  overwritten.

**5b. No ready-made questions.** The "Make it shorter" and "Answer their question" buttons above the ask box are
removed (founder, after looking at the demo, 2026-12-18: "This makes no sense"). The ask box stays.

**6. The person's location and local time.** The person pane shows `location` when present, and the local time
when `timezone` is valid, each independently. The time line is written as "14:05 their time (UTC+1)":

- 24-hour time, `hourCycle: 'h23'`;
- the offset written as `UTC+1`, `UTC+5:30` or `UTC`, never `GMT`;
- computed in the browser with `Intl` and refreshed each minute.

**7. Answers sent outside the board.** Answers the founder typed in LinkedIn render as our messages
(`author: me`) with no delivery mark. Getting them into `view` is private work: a second read source.

**Private half (recorded in the private spec, not built here):**

- Beeper as a second read source, including the founder's own outbound messages.
- `chat_url` from Beeper.
- The sender and its delivery states (`confirmed` only after read-back finds the message in the chat).
- A suggested first answer generated at `fetch` for each new reply.
- `location` and `timezone` from the profile, also given to the assistant so drafts can name the time zone.
- Creating the message-texts Google Doc and setting `copy_doc_url`.

## Invariants

- Carried from P1873: no real name, message, campaign or link in any tracked file, fixture, screenshot or
  commit. All text people or the assistant wrote renders as plain text. Links are parsed with `URL` against the
  LinkedIn / Google Docs allowlist. The board never retries a send. The assistant has no send control.
- A delivery mark is never better than what the command reported, and the board never adds a message to the
  thread itself.
- A missing or malformed optional field degrades to "not shown". It never turns the view into "Could not read
  replies" and never into an empty inbox.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The founder trusts ticks that the private side set too early | MITIGATE | The tooltips say what each state means ("Handed to Beeper, not yet seen", "Seen in the LinkedIn chat"). The private spec sets `confirmed` only after read-back. |
| A board-sent answer whose `delivery` the command dropped looks like one typed in LinkedIn | ACCEPT | Both render as our message without a mark. The hold rule still keys on `send_state`. |
| Removing the board dropdown leaves no one-step keyboard status change on the board | ACCEPT | Enter, then the status menu, with focus moved there. The board is founder-only. |
| The local time is wrong because the profile's location is ambiguous | ACCEPT | Shown only when the command supplies `timezone`, with the location beside it when known. |
| The extra person lines squeeze the assistant log at 1440×900 | MITIGATE | AC below sets a minimum height for the log with every field filled. |

**Non-Goals**

- Do NOT implement reading, sending, classification, drafting or time-zone derivation in the board.
- Do NOT bump `version` or make any new field required.
- Do NOT auto-fill the draft box from a suggestion, and do NOT reorder the assistant log.
- Do NOT change the Campaigns page, Pipeline, Day or Board pages.

## UX Notes

- **Sending:** the button shows "Sending" while the request runs. The answer, and its mark, appear after the
  re-read.
- **Not confirmed:** the amber mark and the P1873 hold line appear together when both fields are set. No retry
  button, and Open chat stays visible.
- **No suggestion yet:** the assistant pane looks as today. There is no "generating" placeholder, because
  suggestions arrive with Check now.
- **Visual reference:** the prototype has the LinkedIn icon (a filled badge after the name; corrected during the
  build, 2026-12-18) and no ticks or suggestion label. Those two use its colour and size tokens: grey and blue
  from its palette. Visual QA compares the unchanged parts
  side by side against the prototype screenshots (decisions.md 2026-12-17, P1873).

## Acceptance Criteria

- [x] The person pane shows a LinkedIn icon right after the name, opening the profile in a new tab. No "View
      profile" text link exists anywhere on the page. With `profile_url` absent, on a `/messaging/` path, or on
      `docs.google.com`, there is no icon.
- [x] With `chat_url` absent, "Open chat" is not shown. With a LinkedIn `/messaging/` `chat_url`, it opens that
      chat, both next to Send and next to Copy. A `chat_url` on an `/in/` path or on `docs.google.com` is not
      shown.
- [x] With the fake command reporting `capabilities.send: true` and nothing held, Send shows and Copy does not.
      Each `delivery` value renders its mark and text from the table.
- [x] `delivery` set to `"bogus"`, `42`, `null` or `{}`, and `location` or `timezone` set to a number, still
      load the view; the affected mark or line is absent. The same holds for `suggested: "true"` in a `view` and
      in an `ask` answer.
- [x] `delivery: confirmed` on an `author: them` message or on a campaign step shows no mark.
- [x] Send is held, and Open chat stays visible, when a thread message is `sending` or `not-confirmed` with
      `send_state: null`. Clicking Send twice fast sends one request.
- [x] Sending never adds a message to the thread before the command's view contains it. With the fake command
      keeping an answer at `sending` across three Check nows, it still shows only the clock.
- [x] Board cards have no dropdown. Dragging a card to another column changes its status, and the change
      survives a reload. Pressing Enter on a focused card opens that person in the list with focus on the
      status menu. The card button's accessible description reads "Opens the conversation, where you can change
      the status".
- [x] An assistant entry with `suggested: true` appears in its log position, labelled "Suggested answer".
      Put in draft fills the draft box. Copy puts exactly the proposed text on the clipboard and shows "Copied".
      An entry with `suggested: true` and an empty proposed text shows no label and no buttons. Opening the
      person never changes a draft the founder typed.
- [x] The assistant pane has no ready-made question buttons, only the ask box.
- [x] With the clock fixed at 2026-12-18 13:05 UTC:
  - `timezone: "Europe/Berlin"` shows "14:05 their time (UTC+1)";
  - `timezone: "Asia/Kolkata"` shows "18:35 their time (UTC+5:30)";
  - `timezone: "UTC"` shows "13:05 their time (UTC)";
  - `timezone: "Mars/Olympus"` shows no time line, and the view loads.
- [x] With `location: "Berlin, Germany"` and no `timezone`, only the location shows. With `timezone` and no
      `location`, only the time line shows.
- [x] A thread message `author: me` with no `delivery` renders as our message with no mark.
- [x] Today's private command output, which has none of the new fields, renders as before with exactly these
      differences: no board dropdown, the icon instead of "View profile", and no Open chat (it has no
      `chat_url`).
- [x] At 1440×900 with every person field filled and a long about text, the page does not scroll and the
      assistant log is at least 120 px tall. At 768 and 375 px nothing is cut off and nothing scrolls sideways.
- [x] Before ship, the private names check runs over the branch diff, commit messages and branch name, and the
      result is recorded in the private spec.

## Known limitations

Written down at the review finish (2026-12-18), not fixed:

- An answer stuck at `sending` also shows the "Not confirmed" line. It has not been confirmed, and the line is
  what stops a second send by hand.
- Opening a board card with the mouse also moves focus to the status menu. "Copied" stays under each proposal
  that was copied. The LinkedIn icon's 40 px target touches the end of the name.
- An assistant entry whose proposed text is not text still fails the whole view: that field is P1873's and strict.
- Dragging was tested in Chromium only. A column may keep its highlight when a drag is cancelled with Escape.

## Related

- P1873: the public Inbox and Campaigns pages this extends. Its invariants and known limitations stand.
- Private spec for the command (the private half above).

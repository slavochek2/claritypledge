---
status: week
type: story
rank: 492
workstream: infrastructure
created_date: '2027-01-02'
tags: [kanban, inbox, outreach]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related: [p1873, p1880, p1883, p1991, p1992]
spec_review_hash: 4f40033671e4c1227c009f8d4b397248f30b148182023c689e470d0afb430200
spec_review_vendors: [gemini, openrouter]
---

# P1993: Inbox sends run in the background: they survive a page switch, wait their turn, and say how they ended

## Problem

**Situation:** The Inbox page keeps running sends (P1880) and questions to the assistant (P1991) per person.
**Complication:** Opening another Kanban page closes the Inbox page, and what it kept is lost: the founder no longer
sees that a send is running or how it ended. The send itself goes on in the server. And the private command sends one
answer at a time: a second one pressed meanwhile is refused with `another-answer-is-being-sent`.
**Question:** How can the founder press Send and go on working anywhere in the Kanban, without one answer going out
twice or to someone who has written again?

> Founder, 2027-01-02: "If I send to a second person while one is going out, it waits its turn and then goes. Show it as
> waiting, and let me cancel it while it waits." · "If a send is refused or fails, my text is back in that person's box
> and the mark says so, wherever I am in the Kanban." · "If Beeper or Linked Helper stops answering, waiting messages
> stop, each text stays in that person's box, and the page says why. They never go out later by themselves. I press Send
> again." · "Never send twice, retry a send by itself, or send if that person has written again since."

## Appetite

Blast radius: normal. Founder-local Inbox page, and one mark in the side menu. The sensitive surface is Send: it writes
to real people. Reversibility: git revert. Decision density: none open, except the short texts marked below.

## Solution

**1. The state moves above the pages.** What the Inbox page knows about sends, questions, typed questions, the running
check and the view is kept by a provider around the whole app, as long as the browser tab lives. The page's own choices
(list or board, who is open) stay with the page. Opening the Inbox still reads the view first, as today.

**2. The queue lives in that provider, in memory only.** Not in the server and not in browser storage: closing or
reloading the tab ends it. It is also emptied on `pagehide`, so a page that is being closed, or brought back by the
browser's Back button, sends nothing that waited; that is looked at once more right before the request. One whose request has
gone out cannot be called back. Every press saves the text as the person's draft first, with a request that outlives the page,
so it is in the box after a reload. Brought back by the Back button, the page reads the view again.

**3. One at a time, in the order pressed.** The provider, not the chat panel, decides: pressing Send registers the answer
at once, before anything is awaited, so two clicks make one. When a send has ended, its draft has been put right and the
view has been read again, the next one goes. Before a waiting answer goes:

- it must still be waiting: Cancel works until that moment, and not after;
- it carries the reply version that was on screen **when Send was pressed**, never a newer one, so the command's own
  `they-wrote-again` check covers the time it waited;
- the board compares as well: another version, or, for a person without a version, any difference in
  the times or texts of their messages, means it is not sent. The next one then gets its turn.

**4. When a source stops answering, the queue stops.** All that wait become "Not sent", each text stays in its box, and a
line at the top of the page says how many and why. It stands until the next press on Send, or until none of them is "Not
sent" any more. The queue stops when

- a send is refused because Beeper or Linked Helper did not answer or could not be read (the five refusals of P1992);
- the view cannot be read before the next turn;
- any view says Beeper is away, or a Check now finds that Linked Helper failed.

Nothing of this goes out later by itself, also not when Beeper comes back (P1992): the line beside Send then says to press Send again.

**5. Waiting.** The button reads "Waiting", the text is locked, one line says why, and "Cancel" stands below. Cancel gives
the text back to the box. While an answer waits or goes out, the box shows its text, also when the person is reopened,
and "Put in draft" is off for that person.

**6. Marks,** in the people list and on the board, in the style of the assistant's:

| Mark | When | Ends |
|---|---|---|
| Waiting to send | it waits | it goes, stops or is cancelled |
| Sending | it is going out, or the view says so | the send ends |
| Not sent | refused, stopped, or not sent by the board | its line has been on screen in the chat |
| Check in LinkedIn | not confirmed, by this page or by the view | it is settled, or a view shows it arrived |

The side menu's Inbox entry carries a small amber count of this tab's "Not sent" and "Check in LinkedIn" outcomes, on
every Kanban page. An outcome enters the count once. It leaves it when its line beside Send has been on screen (the
observer of P1991: in the window, not behind the list or below the fold), or when it is over: sent again, settled, or shown as
arrived. The mark "Check in LinkedIn" goes only when it is over.

**7. A refused or failed answer.** The text is in the person's box again, whatever was open, and is saved as the draft.
Nothing can have been typed there meanwhile, because the box was locked. Beside Send stands "Not sent." and the reason
from the tables of P1883 and P1992, until the founder types or sends again.

**8. Not confirmed stays as P1880 and P1883 made it.** Send is held for that person until the founder settles it; the text
is kept in the box. This includes a second press for the same person from another tab while one runs, as today. Because
the page's own hold now outlives a page switch, it ends by itself in one case: a later view shows, as `confirmed` or
`read`, one more answer with exactly that text than when Send was pressed, and nothing else holds as unconfirmed. An
unconfirmed answer does not stop the others that wait.

**Texts** [FOUNDER DECISION: wording]

| Where | Text |
|---|---|
| while it waits | Waits until the answer before it is out. |
| `another-answer-is-being-sent` (a second tab, or after a reload) | Another answer is being sent. Try again when it is out. |
| the view could not be read | The replies could not be read first. Try again. |
| Beeper is back after a stop | Not sent. Press Send again. |
| top of the page | 2 answers were not sent. Linked Helper did not answer. |

## Invariants

- Each press on Send leads to at most one `send` request. Nothing is ever sent again without a new press.
- A waiting answer never goes out with a newer reply version than the one on screen when Send was pressed.
- Nothing that waits is stored anywhere that could send it without this open page.
- Carried: the hold rules of P1880 and P1883; the page never adds an answer to the thread; no real name or message in
  any tracked file, log or browser storage.

## Alternatives Considered

- **A queue in the board's server.** It would survive closing the browser, which is exactly what must not happen.
- **Keeping the Inbox page mounted but hidden.** "Seen" could not be told from "drawn", and every page would carry it.
- **Letting the command wait for its lock.** The wait could then not be shown or cancelled.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The founder answers a waiting person by hand in LinkedIn | MITIGATE | The command reads the chat before each send and refuses `already-answered` |
| The founder moves a waiting person to another column | ACCEPT | The answer still goes: it was pressed, it shows as waiting, and Cancel is there |
| Two tabs each have a queue | ACCEPT | The command lets one through; the other is "Not sent" with its reason |
| The connection to the board breaks while the command still sends | ACCEPT | That person is "Check in LinkedIn". The view cannot be read then, so the queue stops |
| The very first answer ever holds all others until it is checked | ACCEPT | P1883's rule. A waiting one comes back as "Not sent" with that reason |
| For a person without a reply version, they write between the board's look and the command's | ACCEPT | The command reads the chat itself and looks again a moment before it posts |

**Non-Goals**

- Do NOT change the private command, the server's routes or the contract.
- Do NOT add a bulk send, a resend button, or a notification outside the Kanban.
- Do NOT run a real send in any test. Only `e2e-inbox/fake-inbox-cmd.mjs`.

## Acceptance Criteria

- [ ] A send started in the Inbox shows "Sending" after a switch to another Kanban page and back, and its answer is in the
      chat when it ended meanwhile. One `send` ran
- [ ] A question to the assistant does the same: "Thinking" on return, its answer or its failure when it ended meanwhile
- [ ] The list and the board show each of the four marks for the right person
- [ ] A second and a third send wait, and go in the order pressed, never two at once, also while another Kanban page is open
- [ ] A waiting answer can be cancelled: nothing goes out, and the text is in the box, also after a reload
- [ ] A waiting answer is not sent when the person wrote again, also when a Check now brought the new message into the page
      before its turn, and also for a person without a reply version. The text is back, the mark says "Not sent", and the
      next one still goes
- [ ] A refused send gives the text back and is marked when another person, or another Kanban page, was open. The side menu
      counts it on every page until it has been looked at. Nothing is sent again by itself
- [ ] When a send is refused because Linked Helper or Beeper did not answer, when a check finds one of them gone, or when
      the view cannot be read, all that wait stop, keep their text, and the page says why. None goes out when Beeper is
      back. Pressing Send again sends it once
- [ ] Not confirmed: marked "Check in LinkedIn", held after a page switch, settled as before; the next waiting one still goes
- [ ] Reload, and leave and come back with the browser's Back button, while one waits: it is never sent, and its text is
      the person's draft
- [ ] Two fast clicks on Send make one send, also when it has to wait
- [ ] At 1440, 768, 375 and 320 px the marks, the waiting line, Cancel and the side menu's count are not cut off

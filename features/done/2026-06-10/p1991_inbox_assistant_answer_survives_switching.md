---
status: all-done
type: bug
rank: 437
workstream: infrastructure
created_date: '2027-01-02'
tags: [kanban, inbox, ux]
disclosure: public
pipeline_ran: [create-bug, fix, finish, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
related: [p1873, p1880, p1883]
completed_at: 2027-01-02
---

# P1991: The Inbox assistant keeps answering when I open another person, and is big enough to work in

## Problem

> Founder, 2027-01-02: "assistant in inbox in Kanban if I switch to another person it stops generate the reply also
> there is no send button it says ask which is weird. It's a bit small, so should we improve something about
> usability? If so, go forward and improve it."

**Root cause (confirmed in code and in the board's log).** The running question, its "Thinking" line and its answer
are state of `LeadPanel`, which is rebuilt for every person (`key={leadKey(selected)}`). Opening someone else destroys
them. The command itself is not stopped: it finishes and stores the answer (logged asks ended with exit 0 after 9 to
46 s), but the page has nowhere to put it, so it shows nothing until the next full read.

**Reproduce:** ask the assistant about one person, open another before it answers, come back: no "Thinking", and no
answer when it arrives.

## Appetite

Blast radius: the founder-local Inbox page, right column and people list. Reversibility: git revert. Decision density:
none open.

## Solution

- `InboxPage` owns the questions per person, as it already owns sends (P1880). An answer is put into the page's view,
  once, and a read that began before the answer arrived is dropped and repeated.
- The people list says who the assistant is thinking about, and where an answer waits unseen or did not come.
- The question appears in the conversation at once. A failed one goes back into the box, before
  anything typed since, with a line that says so.
- A send button (arrow) always stands in the question box, in place of the "Ask" button that appeared only after typing.
  It is named "Send to assistant", because the "Send" under the draft writes to the real person.
- The assistant's header names the person.
- Wider column, chat-sized text, a taller question box that grows, and a long "about" folded to three lines.

**Added the same day, after the founder's second look.** The board went blank (`tag.split is not a function`): P771 has
the tag `409`, which YAML reads as a number. And: "it has always this banner for search ... the inbox is not very
optimized in terms of height ... also other pages".

- The server gives tags as text, whatever YAML made of them. A page that cannot be drawn says so; the menu still works.
- The row above every page is gone. The board's name stands in the side menu; search, Refresh and the worktree picker
  stand in the header of the pages they act on (Board, Focus; the picker also on Content and Pipeline).
- The person card leaves out a job title equal to the headline, and puts place, time and connections on one line.

## Risks / Non-Goals

- The assistant still never sends to a person: it proposes text only (P1873).
- Leaving the Inbox page for another board page still drops the "Thinking" line. The answer is stored and shows on return.
- No change to the private command or to the routes.

## Acceptance Criteria

- [x] A question asked about one person is answered there when I open another person meanwhile, without a reload
- [x] "Thinking" is still there when I come back before the answer
- [x] Two people can be asked at the same time, and each gets their own answer once
- [x] A Check now that began before the answer does not hide it, and no answer shows twice
- [x] The list marks a person whose answer is being written, waits unseen, or failed; opening the person clears it
- [x] A failed question can be tried again, also after switching people
- [x] The send button is visible before typing, and no button in the assistant reads "Ask" or plain "Send"
- [x] At 1440×900 the assistant column is at least 440 px wide and its text at least 15 px; nothing is cut off at 1200, 768, 375 and 320 px
- [x] A numeric, date or boolean tag does not stop the board from drawing
- [x] A page that fails shows a message, and the side menu still opens the other pages
- [x] The Inbox has no search box and begins at the top of the window; the search still filters the board
- [x] The list can be sorted as on the board (as before), by newest, waiting longest (since their first message that was not answered) or positive first; the choice is kept, and the board keeps its own places
- [x] Nothing shows above the "To answer" line while the list scrolls
- [x] One small line by "Check now" says when the last check ran and how many chats it did not refresh; the bar is gone

## Evidence (2027-01-02)

- `e2e-inbox/p1991-assistant.spec.ts`: 8 of 8 failed before the change; all pass after it. The other Inbox browser
  tests pass (42). Cut-off at 768, 375 and 320 px is covered by the P1880 layout test, 1200 px by the new one.
- Reviewed by one code reviewer and one screenshot-only visual reviewer. Three code findings fixed: a failed question
  could be lost, a failure line could outlive its answer, and focus was lost on send.
- Not exercised with the real command: that would write into a real person's conversation.
- Older and not from this change: the P1883 test "a drop in a column that is out of date" fails now and then (5 of 12
  runs on main), and three server tests fail on main.
- Second part: `e2e-inbox/p1991-shell.spec.ts` and `server/__tests__/p1991-tags.test.ts`; the Day page's 198 browser
  tests pass with the new frame.
- Known limitations, left on purpose: a 5,000-character question that fails while a follow-up is typed goes over the
  limit and must be shortened by hand; each key typed in the assistant's box redraws the Inbox page.
- Also left: a question sent again right after a dropped connection, whose first attempt had been answered, may stop
  showing "Thinking" early. Both answers still arrive.
- Third part (founder, 2027-01-02): the bar and the date contradicted each other. The date was that of the oldest chat,
  not of the check. Tests: `p1991-list.test.ts`, and the sort test in `p1991-shell.spec.ts`. Inbox browser tests pass,
  except the drag test in `p1883-inbox.spec.ts` that also fails on main about every second run.
- Also left: on a phone the "Assistant answered" mark ends once the top of the assistant's box is on screen.
- Also left: Reload after a page failure loses a question typed to the assistant and not sent.
- Found in review and fixed on the way: on Content and Pipeline, switching the folder left the old folder's cards open
  to move until the new ones came; a failed Check now said nothing.
- Also left: once a check has brought an answer early, the next question is ignored until the first request ends.

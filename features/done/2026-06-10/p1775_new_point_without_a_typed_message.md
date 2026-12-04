---
status: all-done
type: story
rank: 379
created_date: '2026-12-03'
tags: [chat, clarify, calls]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
related: [p1631, p1711, p1722, p1632]
spec_review_hash: 0a5e72fa8e10a93b7685a5a0813831343fa6319a866b711ce85e90c787b9cefa
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-04
---

# P1775: New point works in a chat or call where nobody has typed

## Problem

**Situation:** In a DM, group or event chat, and in a call's chat panel, + → "New point" opens a Clarify thread in the Mirror. The owner's own words there start the draft.
**Complication:** The + shows only when the chat holds a typed top-level message from anyone (`canAnchorPoint`, `ConversationPane.tsx`). In a call where people only spoke, it is missing. `clarify_start_chat` also returns `empty` when it finds no message to hang the thread on, except in the Mirror (P1722).
**Question:** How does a person make a point from their own words in any chat or call, with nothing typed there first?

> Founder, 2026-12-03: "i kind of wonder if a person wants to create a point not from the transcript inside a meeting can he do it right now he cannot right ... should he be able to do that like with a plus button"

The founder approved the gap as a separate follow-up: "ok create it and give me prompt to execute in seprate ession" (2026-12-03).

## Appetite

Blast radius: normal (New point in every chat kind, and the start of Clarify threads). Reversibility: medium (client change and a function migration). Decision density: zero.

## Invariants

- The point's card publishes to the chat where New point was pressed, not to the Mirror's main chat (P1722's Mirror rule is for a Mirror source only).
- Nothing reaches the source chat before Publish. The press and the owner's words stay in the owner's Mirror.
- Access to the source chat is checked at the press, at each reply, when a run starts and at Publish. A person removed in between is refused. (Today a reply doesn't check it: `clarify_message` and `clarify_another` check only the thread's owner, so this adds it for these threads.)
- In a thread made without an anchor, the model reads only the owner's words in that thread. It reads no line of the source chat, spoken or typed, including lines sent after the press, and cites none. (Points already published in that chat are still passed as "already made", as today.)
- The thread's copy holds nobody's words when no message was copied, as now (`new_point` snapshot).

## Solution

1. **Screen.** The + with "New point" shows in every DM, group and event chat where Clarify is available, whatever the chat holds. The call's chat panel uses the same `ConversationPane` and gets the change with it. No new control and no new words.
2. **Server, the press (`p_draft` false).** Outside the Mirror, a transcribed line is never an anchor for New point, in any chat kind (today it can be in a DM or group). When no anchor is left, the thread root is made **in the owner's Mirror** (P1722's branch inserts into the pressed chat, which is only right when that is the Mirror) and only the Mirror's `last_message_at` moves. The root copies no message. The thread row holds the source chat's id, and the server refuses to make one without it. A DM's title carries its erase reference, as in the copied-message path. A chat that has a typed anchor keeps today's path unchanged.
3. **Server, the owner's reply.** `clarify_message` and `clarify_another` use the owner's reply as the source words and the recorded chat as the source chat. `_clarify_begin` skips its re-anchoring and its surrounding-chat read for these threads, and doesn't compare the reply's date with the source chat's join date. `clarify_publish` posts to the main chat, never a thread (its thread lookup starts from the source message, which here sits in the Mirror). The Public warning follows P1722's rule: it shows only if someone else's words, or transcribed words, were read. `/dev` derives every reader by grep first, including `get_clarify_thread`, cited rows, Retry, retention, erase of the owner, and erase of the other person in a DM. If the source chat is deleted, the thread stays readable and Publish is refused.
4. **Clarify on a whole chat (`p_draft` true)** keeps `empty`: there is nothing to clarify.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A reader that expects the source message inside the source chat fails or leaks | MITIGATE | Derived list of readers; a test per reader and a second-account read test |
| The card posts to the wrong chat | MITIGATE | Publish test for each chat kind, with and without an anchor |
| A lone claim is refused as "no disagreement" | DEFER | P1632 changes that rule; "Make one anyway" works today |
| Publishing in a call a card that was already published opens the call's chat but does not scroll to that card (the in-call message list has no jump target; outside a call the chat page jumps via ?m=) | DEFER | Follow-up: pass messageId to the in-call panel's message list |
| Publish is pressed in a call, and the call ends before the request returns: the card posts, but the person is not taken to it | ACCEPT | Known limitation. The request takes about a second; a guard for it needed three review fixes and was removed. An ended call (leaving, failed, idle) offers no in-call handler, so a Publish pressed after it ends goes to the chat page |
| P1632 edits the same functions | MITIGATE | Whichever ships second rebases on the other's function bodies and reruns both test sets |

**Non-Goals**
- Do NOT change how the Mirror opens in a call (P1711): beside the call on a computer; on a phone as today.
- Do NOT use the transcript as the source. Clarify on a recording already does that.
- Do NOT add a story half here (P1632).
- Do NOT change the Clarify prompt.
- Do NOT open the chat panel for the other people in the call when someone publishes. Only the publisher's panel opens, on the card. The others see it the way they see any new message: the unread count on the call's Chat button and the in-call chat notice. Founder agreed (2026-12-04): opening it would cover their video mid-conversation, and they can open it themselves.

## Acceptance Criteria

- [x] In a DM, a group and an event chat with no messages at all, + → New point opens the Mirror thread, and the owner's reply produces a draft.
- [x] The same works in a call's chat panel (DM, group and event calls) where people only spoke and nothing was typed, on a computer and on a phone, both while the call runs and after its spoken lines have been posted. The spoken lines are not sent to the model.
- [x] Publishing that draft posts the card in the chat where New point was pressed, for each of the three chat kinds. Public and private both work.
- [x] Before Publish, a second member of the chat sees nothing new in it and can't read the owner's thread.
- [x] A person removed from the chat after the press is refused at the reply and at Publish, and nothing is posted.
- [x] Someone types in the source chat between the press and the owner's reply: that line is not sent to the model.
- [x] Deleting the only draft in such a thread and asking again works, and so does Retry after a failed run.
- [x] A chat that has typed messages behaves as before: the existing P1631 and P1722 tests pass.
- [x] Erasing the owner's account removes the thread, its stored chat id and its drafts. Erasing the other person in a DM removes their name from the thread.
- [x] Clarify in the menu of an empty chat's row in the chat list still says there is nothing to clarify.

## Cost Budget

| Row | Number |
|---|---|
| Requests per press | 1 function call (unchanged) |
| Model calls | 1 per owner reply (unchanged); same per-person daily limit as every Clarify run. No timer, loop or retry is added |
| Test traffic per run | `p1775-new-point-no-anchor.test.ts` on TEST only: 19 test users created, signed in and deleted, plus about 200 function and table calls. No model call (results are hand-written), no prod traffic |
| New daily cost | The press is reachable in more chats, but the per-person limit in `_clarify_*` caps it, so the worst case per person is unchanged |

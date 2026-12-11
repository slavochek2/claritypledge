---
status: week
type: bug
rank: 409
severity: medium
workstream: chat
date_reported: '2026-12-11'
created_date: '2026-12-11'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [chat, edit, flaky-test, ci]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1836: Saving a chat edit remounts the message's content, and CI caught the test in that window

## Summary

Saving an edit to your own chat message unmounts and remounts the message's content block. On CI this made
`src/tests/p1512-chat-ui.test.tsx` › "edit and delete call the service" fail and blocked a `/push`
(staging run 48796363819, 2026-12-11): `findByText('better words')` found the edited text, then
`toBeInTheDocument()` failed because that node had already left the page.

## Root Cause

`MessageRow.tsx` renders the body in two branches of different shape:

- while editing: `<><MessageContent note={null} /><EditBox … /></>`
- otherwise: `<MessageContent note={noteEl} />`

A Fragment and a bare `MessageContent` are different element types at the same position, so when `draft` goes
from a string to `null`, React discards the `MessageContent` subtree and mounts a new one. `save()` updates the
server row (via `actions.edit`) before it calls `setDraft(null)`, in separate steps after an `await`. So for a moment
the edited words are on screen inside the subtree about to be thrown away. A query that lands in that window holds
a detached node. Locally the two steps land together and the test passes (3/3 alone, 8/8 in parallel). CI is slow
enough to separate them.

The branch shape came from P1813 (`336b40a70`), which is already on origin/main, so this predates the blocked push.

The same remount reloads a photo message's grid after every caption edit, so a user can also see it.

## Reproduction Steps

1. Open a 1:1 chat with one of your own messages.
2. Menu on your message → Edit, change the words, Save.
3. Observe: the content block (body, and a photo grid if any) is a fresh mount, not an update.

**Reproduction rate:** the remount is 100%; the test failure is timing-dependent (seen once on CI).

## Expected Behavior

Saving an edit updates the message in place: the content block that showed the old words shows the new ones.

## Actual Behavior

The content block is unmounted and remounted when the edit box closes.

## Affected Files

- `src/app/pages/chat/MessageRow.tsx` — line ~323, the `draft !== null` ternary.

## Fix Approach

Render `MessageContent` at the same position in both cases and add the `EditBox` after it only while editing:
`<MessageContent server={server} note={draft !== null ? null : noteEl} />{draft !== null && <EditBox … />}`.
Same output, no remount. Canary: hold the content node while editing, save, and assert the same node is still
in the document and now reads the new words.

## Acceptance Criteria

- [ ] After Save, the message content node that was on screen during the edit is still in the document and shows the new words (regression test in `src/tests/p1512-chat-ui.test.tsx`, red before the fix)
- [ ] A photo message's grid is the same node before and after a caption edit
- [ ] `src/tests/p1512-chat-ui.test.tsx` passes, and the full unit suite passes

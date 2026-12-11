---
status: all-done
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
pipeline_ran: [create-bug, fix]
completed_at: 2026-12-11
---

# P1836: Saving a chat edit remounts the message's content, and CI caught the test in that window

## Summary

Saving an edit to your own chat message unmounts and remounts the message's content block. On CI this made
`src/tests/p1512-chat-ui.test.tsx` › "edit and delete call the service" fail and blocked a `/push`
(staging run 48796363819, 2026-12-11): `findByText('better words')` found the edited text, then
`toBeInTheDocument()` failed because that node had already left the page.

## Root Cause

Two separate things, found while reproducing (the first account here, that the saved words landed in a remounted
node, was wrong and is corrected):

1. **The CI failure is a test race.** While the edit box is open, `findByText('better words')` matches the edit
   **textarea**, whose text content is the typed draft. On a slow runner the query ran before Save closed the box,
   found the textarea, and the box then closed, so `toBeInTheDocument()` saw a detached node. Locally the box closes
   first and the query finds the saved message. Proof: logging the node `getByText` returns during an edit prints the
   `<textarea aria-label="Edit message">`.
2. **A real remount, found on the way.** `MessageRow.tsx` rendered the body as `<><MessageContent/><EditBox/></>`
   while editing and `<MessageContent/>` otherwise. Different element types at one position, so closing the edit box
   remounted `MessageContent` and with it a photo message's `PhotoGrid` (from P1813, `336b40a70`, already on origin).

Neither came from the 113 commits whose push it blocked.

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

Done: the test waits for the edit box to close before looking for the saved words; `MessageRow` renders one
`MessageContent` in both states and adds the `EditBox` after it while editing.

## Acceptance Criteria

- [x] The edit test cannot be satisfied by the edit field: it waits for the box to close, then finds the saved words. Proof: with the edit update removed from `use-conversation.ts`, it fails "Unable to find … better words"
- [x] A photo message's grid is the same node before and after a caption edit (`P1836:` test, red without the `MessageRow` change, green with it)
- [x] Browser check owed: /chats in a signed-in 1:1 with your own photo message, Edit then Save — box and photos look as before — founder: ship unseen, [post-deploy] look on prod
- [x] `src/tests/p1512-chat-ui.test.tsx` passes (218/218), and the full unit suite passes (1422 files, 20211 tests, 0 failed)

## Known limitations (written down from review, not fixed)

- A clarify message's edit box opens above its quote card, while its note normally sits below it. Unchanged by this fix (same position before and after).
- Cancel leaves a previous save error in place for the next edit. Unchanged by this fix.
- The Cancel path is not asserted for photo-grid identity; it goes through the same JSX as Save, which is.

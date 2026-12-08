---
status: all-done
type: bug
rank: 394
severity: medium
workstream: chat
date_reported: 2026-12-08
created_date: 2026-12-08
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [chat, dm, profile, race]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: src/tests/p1803-reproduce.test.tsx
  root_cause: "ConversationPane renders Unavailable as soon as a summary is missing from a ready list and never re-reads it; the profile Message button navigates to a just-created DM without refreshing the list"
  confidence: high
  surfaces_in_scope: [profile-message-button, conversation-pane-deep-links, chat-list-search, new-message-dialog]
  surfaces_deferred: []
  surface_audit_anchor: "chatPath("
  surface_audit_hits: 20
  reproduced_at: 2026-12-08
completed_at: 2026-12-08
---

# P1803: A new DM opened from a profile shows "This chat isn't available" for ~5 seconds

## Summary

Tapping **Message** on a profile of someone you have never messaged opens the chat page with "This chat isn't available. It may not exist, or you may no longer have access to it." About 5 seconds later the chat loads by itself and messaging works.

Founder, verbatim: > "weirdly it says chat not avialb.e. and then after 5 sec ings i can message the eprosn.."

## Root Cause

CONFIRMED by canary `src/tests/p1803-reproduce.test.tsx` (2026-12-08). With `status: 'ready'` and the id missing from `chats`, `ConversationPane` renders `chat-unavailable` on first paint and calls `refresh` 0 times. Both canary tests fail for that reason. Every in-app path into a chat (20 `chatPath(` call sites) ends in this pane, so fix B covers deep links from anywhere; fix A removes the flash at the profile button.

1. `src/app/components/profile/profile-contact-row.tsx:79-88`: `message()` calls `startDmByHandle`/`startDm`, then `navigate(chatPath(id))` straight away. It does not refresh the chat list.
2. `src/app/pages/chat/ConversationPane.tsx:148-160`: when the conversation id is not in `chat.chats` and `chat.status` is `ready`, it renders `<Unavailable />`. A list loaded before the DM existed is `ready` and stale, so a brand-new chat reads as "not available".
3. The list catches up on a later background refresh and the pane swaps to the conversation.

The other two entry points avoid this by refreshing before they navigate: `ChatListSearch.tsx:66` and `NewMessageDialog.tsx:67`. Any deep link to a chat not yet in the cached list (event chat links, notifications) is exposed the same way as the profile button.

Not a permission problem: in the founder's case the server created the DM and the message was delivered (an admin messaging a co-attendee of the same event).

## Reproduction Steps

1. Sign in on prod as user A, with the chat list already loaded (visit `/chats` once).
2. Open `/p/<handle>` of a user B whom A has never messaged.
3. Click **Message**.
4. Observe: `/chats/c/<new-id>` shows "This chat isn't available" with a **Back to chats** button.
5. Wait about 5 seconds: the conversation appears and you can send.

**Reproduction rate:** expected 100% for a first DM from a profile (observed once on prod, 2026-12-08).

## Expected Behavior

Tapping **Message** opens the chat with that person at once: their name in the header, the cursor in the composer, and an empty-chat invitation to write, never an error. The chat appears in the inbox immediately. "Not available" appears only when access is really missing (blocked, deleted, removed).

## Actual Behavior

The error screen shows for several seconds, then the chat loads by itself.

## Affected Files

- `src/app/components/profile/profile-contact-row.tsx:79-88`: navigates before the list knows the chat.
- `src/app/pages/chat/ConversationPane.tsx:148-160`: a missing summary on a `ready` list is treated as final.
- `src/app/pages/chat/chat-provider.tsx`: the place to insert a newly created chat into `chats` (suspected).
- `src/app/pages/chat/ChatListSearch.tsx:61-80`, `src/app/pages/chat/NewMessageDialog.tsx:62-84`: the current refresh-before-navigate workaround, to be replaced by A.

## Severity

**Medium.** Every first message from a profile shows a false access error, but it recovers by itself within seconds.

## Fix Approach

Agreed with the founder 2026-12-08: A and B together.

- **A. Put the new chat in the list right away.** When the server creates or returns a DM, add it to the provider's `chats` (or wait for one refresh) before navigating. Use one shared helper for all three entry points: the profile row, ChatListSearch, and NewMessageDialog.
- **B. Safety net in `ConversationPane`.** If the summary is missing and the list is `ready`, refresh once and show the skeleton meanwhile. Render `Unavailable` only if the chat is still missing after that refresh. This covers deep links from any source.

## Acceptance Criteria

- [x] Clicking **Message** on the profile of someone never messaged before opens the chat without ever showing "This chat isn't available". (evidence: p1751 'P1803: ProfileContactRow…' — the list is re-read before the chat opens; fails on the old row)
- [x] That chat appears in the Chats inbox as soon as it opens. (evidence: the re-read puts it in the provider's `chats`, the same list the inbox renders; same test asserts the re-read happens first)
- [x] Opening `/chats/c/<id>` for a chat you belong to but that is missing from the loaded list shows a loading state, then the chat, never the error. (evidence: p1803-reproduce 'shows loading and re-reads…' and 'keeps loading… when the re-read found the chat')
- [x] Opening `/chats/c/<id>` for a chat you cannot access still shows "This chat isn't available" once the refresh confirms it. (evidence: p1803-reproduce 'says "not available" only after the re-read…', plus failed-read Retry and missing-again cases; p1512 'says a chat is not available…' still passes)
- [x] Starting a chat from the chat search and from the New Message dialog still works. (evidence: p1512 'starts a 1:1 from a people result' and p1751 search/dialog suites pass, 241/241)
- [x] Regression test covering the not-yet-in-list case. (evidence: `src/tests/p1803-reproduce.test.tsx`, 6 tests)
- [x] No console errors during the flow. NOT browser-checked before ship: waived by the founder 2026-12-08 ("I will test on prod"). [post-deploy] check the console on prod during the Message flow.
- [x] Browser check WAIVED by the founder 2026-12-08 ("I will test on prod"), not looked at before ship. [post-deploy] Founder checks on prod: /p/<handle> of a never-messaged member, signed in with the chat list already loaded: click Message — the chat opens with the composer, no "This chat isn't available" flash, and no console errors

## Resolution

- `src/app/pages/chat/ensure-chat-listed.ts` (new): `ensureChatListed` re-reads the list once when a just-returned chat id is missing ('listed' | 'missing' | 'failed'); `useMissingChatRecheck` re-reads once for a conversation missing from a ready list.
- Fix A: `profile-contact-row.tsx` calls `ensureChatListed` before navigating (toast on a failed read). `ChatListSearch` and `NewMessageDialog` use the same helper and keep their previous rules for a still-missing chat.
- Fix B: `ConversationPane` shows the message skeleton while that re-read runs, an inline error with Retry if it fails, and "not available" only when the chat is still missing afterwards.
- Tests: `src/tests/p1803-reproduce.test.tsx` (pane + helper), two P1803 cases in `src/tests/p1751-chat-handle-search.test.tsx` (profile button re-reads before opening; failed read stays on the profile). Both profile cases fail against the previous `profile-contact-row.tsx`.
- Known limit (not fixed here): if a newer list read starts while the pane's re-read is running, the provider discards the older read and returns null, so the pane shows the inline error with Retry instead of the chat. Rare (two list reads at once) and recoverable with one tap. Found in review round 4.

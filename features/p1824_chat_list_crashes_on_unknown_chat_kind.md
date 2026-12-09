---
status: week
type: bug
severity: high
rank: 403
workstream: chat
created_date: '2026-12-09'
date_reported: '2026-12-09'
tags: [chat, crash, test-env]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
driver: anomaly
---

# P1824: The chat list crashes when a chat has a kind it does not know

## Problem

`/chats` shows "Something went wrong" on app-test and on localhost, for every signed-in person who has a chat of a kind the code does not know.

Console: `TypeError: Cannot read properties of undefined (reading 'localeCompare')` in `sortByActivity` (`src/app/pages/chat/chat-view-model.ts`).

**Root cause (verified):** the test database holds 8 `chat_conversations` rows of kind `circle`, added by the P1748/P1820 meeting migrations, which are applied to test while their code is still on a branch. `chatTitle()` switches over `dm | group | event | mirror` only, so for `circle` it returns `undefined`, and the sort calls `localeCompare` on it. One unknown row takes down the whole page.

The same shape recurs whenever a migration adds a chat kind before the frontend that knows it is deployed, in either order.

## Solution

- The list drops chats whose kind this build does not know (it cannot render them correctly), before sorting.
- `chatTitle()` always returns a string, so nothing else that calls it can throw on an unknown kind.

## Done-When

- [ ] A unit test feeds the list a chat of an unknown kind and it neither throws nor shows that chat.
- [ ] `/chats` on app-test loads the list again with this build.

## Non-Goals

- Showing `circle` chats. That is P1748's work.

---
status: qa
type: story
rank: 457
workstream: chat
created_date: '2026-12-26'
tags: [chat, ui, archive]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: 33d03d60490050d7b14405f674c08a760a7e6b1512572d9441e2e4f1d8873fd0
spec_review_vendors: [gemini, openrouter]
---

# P1929: Archived chats sit at the top of the chat list

## Problem

In Chats, the "Archived (n)" section is the last thing in the list, under every active chat. The longer the list, the further a person scrolls to reach it. WhatsApp and Telegram, compared side by side on the founder's phone, both put it first, right under the tabs.

> Founder, 2026-12-26: "archived is not at the bottom of all chats, but actually at the top. Should we do the same? If so, please take it on. Let's orient ourselves on one of them, whatever is best fitting in terms of design"

## Appetite

Blast radius: low, one section of one component (`ChatList.tsx`). Reversibility: git revert, no data change. Decision density: zero left open; the founder delegated which app to follow.

## Solution

Follow WhatsApp: one slim, quiet row above the first chat. Telegram's version is a full-height row with a message preview and a badge, which competes with real chats.

- The row is the first thing in the scrolling list, above every active chat, in every tab that has archived chats. Closed, it scrolls away with the list.
- Left to right: an archive-box icon centred in the same column as the chat avatars, the word "Archived" starting where chat names start, the number of archived chats as plain grey text, and a small chevron.
- Tapping it opens the archived chats in place, directly under the row, as today; tapping again closes them. It starts closed when Chats is opened, and keeps its open or closed state across tabs, as today.
- While open, the row stays pinned to the top of the list until its last archived chat has scrolled past, so closing a long archive never needs a scroll back up. It is opaque: chats scrolling under it never show through. Closing it returns the list to the top, with the row in view. The archived chats have a light grey background, behind the rows, so the open chat's blue tint still shows, and a line under the last one, so they are not mistaken for the active chats that now follow them.
- With no archived chats in the tab, there is no row and no gap.
- With only archived chats in the tab, today's empty line (or the empty Chats screen) comes after the row, and after the archived chats when they are open.

## UI Contract

| Element | Value |
|---|---|
| Label | `Archived` (unchanged word) |
| Count | total archived chats in this tab, grey text, no blue badge |
| Accessible name | `Archived (n)` (unchanged, set as the button's label since the brackets are no longer drawn) |
| Row height | at least 44px, shorter than the chat rows (68px minimum) |

## Alternatives Considered

- **Telegram's full row with preview:** rejected, too heavy for something people set aside on purpose.
- **A separate Archived screen (what both apps do on tap):** not in this change. It needs its own phone Back behaviour, and on desktop it must not close the open chat. Opening in place already works.
- **WhatsApp's count (archived chats with unread messages):** rejected. Our number has always been the total, and changing its meaning was not asked.

## Invariants

- The Archived row comes first, then the active chats (P1503 ruled this for the prototype; production has it last until this ships). The order of the active chats does not change.
- Unread totals (the Unread tab badge and the Home entry) keep ignoring archived chats.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Opening a long archive pushes active chats down | MITIGATE | Starts closed; the pinned row closes it from anywhere in the archive |
| Archiving the first chat adds a row at the top and moves the list down by one slim row | ACCEPT | Happens once, and shows where the chat went |

- Do NOT change what can be archived, the row menus, search, or the tabs.
- Do NOT pin or re-sort active chats.
- Do NOT add a route or a setting.

## Done-When

- [x] With archived and active chats, the Archived row comes before the first active chat; the test for it fails on the current code
- [x] Opening shows the archived chats between the row and the first active chat; closing hides them
- [x] A tab with no archived chats shows no Archived row
- [x] A tab whose only chats are archived shows the row, then its empty line; opened, the archived chats come between the two
- [x] The existing archive and unarchive tests pass unedited
- [x] In a real browser at 320px, 375px and 1280px: the icon's centre is within 1px of the avatars' centre and the label starts within 1px of the chat names; with 20 archived chats open, the row stays at the top of the list while they scroll, and closing it there returns the list to the top

## Evidence (2026-12-26)

- `src/tests/p1929-archived-row-at-top.test.tsx`: 5 of the first 6 tests failed on the old code; all 7 pass now. `src/tests/p1512-chat-ui.test.tsx` passes unedited.
- `e2e/p1929-archived-row-at-top.spec.ts`: 3 of 3 (320, 375, 1280), with the chat list's answer replaced by 20 archived and 12 active chats.
- Separate visual review of the screenshots: no defect in the Archived row. The edge between the last archived and the first active chat was then looked at in its own screenshots (320, 375).
- Known limitation (code review, LOW, not fixed): with the archive open, a tab without archived chats keeps 44px of keyboard-scroll margin at the top.

## Related

- P1512 built the chat list and the bottom section. P1503 set the "Archived row first" order for the prototype.

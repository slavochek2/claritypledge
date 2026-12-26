---
status: all-done
type: story
rank: 457
workstream: chat
created_date: '2026-12-26'
tags: [chat, ui, archive]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: 33d03d60490050d7b14405f674c08a760a7e6b1512572d9441e2e4f1d8873fd0
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-26
---

# P1929: Archived chats sit at the top of the chat list

## Problem

In Chats, the "Archived (n)" section is the last thing in the list, under every active chat. The longer the list, the further a person scrolls to reach it. WhatsApp and Telegram, compared side by side on the founder's phone, both put it first, right under the tabs.

> Founder, 2026-12-26: "archived is not at the bottom of all chats, but actually at the top. Should we do the same? If so, please take it on. Let's orient ourselves on one of them, whatever is best fitting in terms of design"

> Founder, 2026-12-26, after trying the first version (which opened the archive in place): "it cannot expand if they can have like many many chats so it's a separate page"

## Appetite

Blast radius: low, the list column of Chats and one new address under it. Reversibility: git revert, no data change. Decision density: zero left open; the founder chose a separate page and delegated the rest.

## Solution

Follow WhatsApp: one slim, quiet row above the first chat, which opens a page of its own. Telegram's row is full height with a message preview and a badge, which competes with real chats.

**The row**
- First thing in the Inbox list, above every active chat; it scrolls away with the list. Other tabs do not show it: the page behind it holds every archived chat, not one tab's.
- Left to right: an archive-box icon centred in the avatars' column, the word "Archived" starting where chat names start, the number of archived chats as plain grey text, a small chevron.
- With nothing archived there is no row and no gap. With only archived chats, today's empty line (or the empty Chats screen) comes after it.

**The Archived page**
- A Back arrow and the title "Archived" in place of search, tabs and list; under it one grey line, then every archived chat, newest activity first, with the same rows and row menus as the list.
- With no chat open it is an address, `/chats/archived`. Back (the arrow, and the browser's or phone's own) goes archived chat, Archived, Chats. Opened directly by its address, the arrow goes to Chats.
- On desktop it fills the list's column. Beside an open chat the address keeps naming that chat, so opening or closing the archive never closes the chat. A chat opened from the archive keeps the archive beside it.
- A double press on the row opens the page only; the second press never opens a chat in it.
- When the last chat is unarchived the page stays and says it is empty.

## UI Contract

| Element | Value |
|---|---|
| Row label and count | `Archived`, total of all archived chats, grey text, no blue badge |
| Row accessible name | `Archived (n)` |
| Row height | at least 44px, shorter than the chat rows (68px minimum) |
| Page title / Back name | `Archived` / `Back to chats` |
| Line under the title | `These chats stay archived when new messages arrive.` |
| Empty page | `No archived chats.` |

## Alternatives Considered

- **Opening in place under the row** (built first): rejected by the founder, a long archive does not fit in a list.
- **WhatsApp's "Keep chats archived" setting:** not built. Ours already behaves as that switch turned on: only Archive and Unarchive change a chat's archived mark (`set_chat_state`), a new message never does, and archived chats send no message alerts. The line under the title says so. Turning it off would be new behaviour nobody has asked for.
- **Telegram's full row with preview:** rejected, too heavy for something people set aside on purpose.
- **WhatsApp's count (archived chats with unread messages):** rejected. Our number has always been the total.

## Invariants

- The Archived row comes first, then the active chats (P1503 ruled this for the prototype). The order of the active chats does not change.
- Unread totals (the Unread tab badge and the Home entry) keep ignoring archived chats.
- `/chats/archived` counts as the list in the history rules (`routeLevel`) and for the list's own refresh timer.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Archiving the first chat adds a row at the top and moves the list down by one slim row | ACCEPT | Happens once, and shows where the chat went |
| Desktop: the archive opened beside a chat is not in the address, so a reload shows the list | ACCEPT | The open chat, which the address names, is what must survive |

- Do NOT change what can be archived, the row menus, search (it still finds archived chats), or the tabs.
- Do NOT add a setting, or search inside the archive.

## Done-When

- [x] With archived and active chats, the row comes first in the Inbox; it is absent in other tabs, while searching, and with nothing archived
- [x] Pressing it opens the page with every archived chat and no active one; Back returns to the list
- [x] The browser's own Back goes archived chat, Archived (at the same scroll position), Chats
- [x] Desktop: with a chat open, opening and closing the archive leaves that chat open
- [x] The archive refreshes on the list's timer
- [x] In a real browser at 320px, 375px and 1280px: the row's icon and word align with the avatars and names within 1px; with 20 archived chats the last one can be reached and the Back arrow stays on screen

## Evidence (2026-12-26, the separate page)

- `src/tests/p1929-archived-row-at-top.test.tsx`: 10 of the 14 rewritten tests failed on the first version; all 15 pass now. `src/tests/p1512-chat-ui.test.tsx` passes with one new test (the refresh timer) and one changed: its two lines that expected the archive to open in place (`aria-expanded`) now expect the page, as the founder decided.
- `e2e/p1929-archived-row-at-top.spec.ts`: 6 of 6 (320, 375, 1280). The double press opened a chat at every width before the fix.
- Separate visual review of the screenshots: no defect in the row or the page. Not checked on a real phone.
- Known, not fixed (LOW): after the last chat is unarchived, Back leaves the keyboard focus nowhere; the browser's Forward into Archived puts it on the Back arrow; an archive opened beside a chat closes when that chat is archived or marked unread.

## Related

- P1512 built the chat list and the bottom section. P1503 set the "Archived row first" order for the prototype.

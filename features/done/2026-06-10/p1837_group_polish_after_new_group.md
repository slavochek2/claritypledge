---
status: all-done
type: story
rank: 409
workstream: chat
created_date: '2026-12-11'
tags: [chat, groups, ux, polish]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
completed_at: 2026-12-12
---

# P1837: Group polish after New group (P1800)

## Problem

P1800 shipped New group (name it, add people, Create), and it works: the founder ran a live
two-device check. A review and a comparison with WhatsApp and Telegram left a list of small
gaps. Each one is minor, but together they make groups feel less finished than the apps people
already know. The founder doesn't want to direct each fix one at a time:

> "It kind of works, but yeah, not sure. ... I'm sure there are small improvements, but instead of me micromanaging, surely we can do better."

## Appetite

- **Blast radius:** low. It touches the group screens only, under `src/app/pages/chat/group/`, and the
  members and leave dialogs.
- **Reversibility:** git revert. No migration is expected; if one turns out to be needed, it is out of scope here.
- **Decision density:** a few founder decisions, all about wording.

## Solution

Fix these, in order of what a person meets first:

1. **After Create, offer the invite link or QR.** Telegram does this. Today the creator lands in an
   empty chat and has to find the link in the menu.
2. **Leave confirmation names the group.** In a group it currently says "Leave chat".
   [FOUNDER DECISION: wording]
3. **Daily-limit message:** say how many people were added, and offer the invite link for the rest
   (the 20-new-chats-a-day limit stays). [FOUNDER DECISION: wording]
4. **Rename and Remove show progress and block a second tap** while the request is running. First
   check what a second Remove tap does today.
5. **Add people after a "full" refusal:** say the group is full, instead of leaving the dialog at no places
   with nothing to tell the person. [FOUNDER DECISION: wording]
6. **The Add people dialog closes itself, with a short note, when everyone picked has already joined.**
7. **Members list:** show a member count ("n of 30") and mark the creator.
8. **Visual polish:**
   - a group icon that is not the video camera;
   - a group icon in the mobile header;
   - long names in the person chips show in full (by wrapping or a tooltip) instead of being cut off;
   - a visible focus ring on the person checkboxes.
9. **Optional group photo at creation.** This is the largest item, size M. Build it last, and only if storage
   for chat avatars already exists. Otherwise drop it from this spec.

Source: the comparison report from this session. The Telegram creation flow and invite-link
behaviour are sourced. The WhatsApp creation steps and mute behaviour on both apps are
UNVERIFIED (written from memory), so do not build from them.

## Invariants

- These P1800 and P1748 decisions stand: only the creator manages the group, the creator can remove people,
  and the size cap is read from `people_per_call` (30).
- Every add goes through the server's checked add path, with the daily budget, pair locks and the bar list.
  Polish must not add a client-side shortcut around it.
- New members see the full history (decisions.md 2026-12, the full-history entry). Nothing here re-bounds it.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Group photo needs storage and moderation | DEFER | Only if chat avatar storage already exists; otherwise a separate spec |
| Showing the link after Create adds a step for people who don't want it | MITIGATE | One dismissible sheet, not a forced step |

**Non-Goals**
- Do NOT add admins, member permissions, mute or disappearing messages.
- Do NOT change the daily limit or the cap.
- Do NOT touch direct chats or the meeting flow beyond shared components.

## Acceptance Criteria

- [x] Right after Create, the creator sees the group's invite link or QR and can dismiss it
- [x] Leaving a group shows a confirmation that names the group, not "chat"
- [x] When the daily limit holds people back, the message says how many were added and offers the invite link
- [x] Rename and Remove show progress, and a second tap during the request does nothing extra
- [x] Adding to a full group says it is full; the dialog does not sit empty with no explanation
- [x] Picking only people who already joined closes Add people, with a short note
- [x] Members shows "n of 30" and marks the creator
- [x] Group icon is not a video camera and appears in the mobile header; long chip names are readable; checkboxes show a focus ring
- [x] Group photo at creation: either built, or dropped with a one-line reason recorded here — dropped: the only browser-written bucket (`avatars`, P1418) lets each user write only under their own folder; chat avatars need a new bucket, RLS and moderation, a separate spec.
- [x] Browser check at 320px, 390px and desktop of every changed screen — Seen 2026-12-12 by the agent in Playwright (Chromium, local site, TEST data), `e2e/p1837-group-polish.spec.ts` screenshots at 1280, 390 and 320px. The daily-limit, full-group and already-in notes were not rendered in a browser; unit tests cover them.
- [x] Browser check owed: /chats → New message → New group, signed in, desktop + 390px + 320px — after Create the Invite link sheet (link + QR) opens over the new chat and closes with X; long names in chips wrap inside the pill; Tab onto a person checkbox shows a blue ring — Seen 2026-12-12 by the agent in Playwright (Chromium, local site, TEST data), `e2e/p1837-group-polish.spec.ts` screenshots at 1280, 390 and 320px: sheet, X, wrapped chips and blue ring all as described.
- [x] Browser check owed: a group chat's menu, signed in as its creator, 390px + 320px — the people icon shows left of the name in the header; Members reads "Members · n of 30" with "Creator" beside you; Remove shows a spinner; Rename's Save shows a spinner; Leave group says Leave "<name>"? — Seen 2026-12-12 by the agent in Playwright (Chromium, local site, TEST data), `e2e/p1837-group-polish.spec.ts` screenshots at 1280, 390 and 320px: all as described, after fixing two defects the look found ("Creator" cut off at 320px, confirm title under the X).

## Related

- P1800 (New group, the predecessor) and P1748 (meeting = group chat). Ruling: decisions.md 2026-12-08, "A meeting is a group chat made by people".

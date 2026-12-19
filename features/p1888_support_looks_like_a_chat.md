---
status: in-progress
type: story
rank: 438
workstream: clarity-chat
created_date: '2026-12-19'
tags: [support, chat, onboarding]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev, finish]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: f337908187883c530b375c11a1a46cd8bfa78b4392b5bd409580877be6c8a699
spec_review_vendors: [gemini, openrouter]
---

# P1888: Support looks like a chat and shows stories, points and videos as cards

## Problem

**Situation:** ClarityPledge Support ([P1555](done/2026-06-10/p1555_clarity_agent_speaks_for_claritypledge.md)) is live for the founder only. Its page has its own plain rows: the member has a name but no picture, and everything Support recommends is a text button.

**Complication:** With [P1879](p1879_switch_support_on.md), Support recommends stories, videos and the points behind the nine stories. As buttons they say nothing about what is behind them, and a person cannot take a position without leaving the chat. Support is announced to all members once, so this is what they will first see.

**Question:** How does Support get the look of a normal chat and show what it recommends, without letting anything private into a chat the team reads?

> Founder framing, verbatim (2026-12-19): "right now it just doesn't look good. If I chat in a normal chat, if I chat, it has as many things. For example, it just looks good. Like I see myself, you know, as a picture and so on." And: "it can embed points and stories inside, you know."

## Appetite

- **Blast radius:** normal. The Support page, seen by the founder only until P1879 opens it, and the team's view of it.
- **Reversibility:** high. Client code and picture files only.
- **Decision density:** low. The scope below was agreed on 2026-12-19.

## Invariants

- **Nothing a member has in another chat can enter this one.** No forward, attachment, photo, voice note or Clarify (P1555 Invariants). A card shows only an item named by a link id of Support's guide.
- **Support stays a machine to the eye:** square mark and the `AGENT` label on every answer (P1555 Invariants).
- **The team's view (/admin/support) shows no cards.** A card acts for whoever is signed in, so there it would take a position as the team member. It shows the text and today's link buttons, the member's name with initials instead of the picture, and no retry or send control.
- **A card never blocks the answer.** If its item is missing, fails, is offline or takes longer than 8 seconds, its link button shows instead.

## Solution

1. **Rows as in a normal chat.** The member's own picture, name and time; Support's square mark, name, `AGENT` label and time. Every message has its own header, as a first message does. Without a picture, the chat's initials show. The opening line and the "AI is off" line are not messages and carry no time; "Sent to the team on ..." stays as it is. The same sizes, spacing and colours as a normal chat message, from the chat's own parts, not a copy.
2. **The message box as in a normal chat,** without attach, voice, tags and Clarify.
3. **Cards under an answer,** cards first in the order Support gave them, then the buttons with "Ask the team" last. Each item is read with the viewer's own access. What a link is follows from its address (`/story/`, `/point/`, YouTube):
   - a story link shows the app's story card without its points, so Support shows one belief at a time;
   - a point link shows the app's point card, where the member can take a position without leaving the chat. The position is an ordinary public one. The card itself does not say so, so one line under it does: "Your position on a point is public." (founder, 2026-12-19). Neither card offers anything else: no "Add a story", "Add a point" or ⋯ menu;
   - a video link shows its picture and the link's label, and opens YouTube. The pictures are files of ours, so YouTube is contacted only when the person opens the video;
   - every other link stays a button.
   At most one card per kind; a second one of that kind stays a button, so an answer on a phone does not become a feed. A card that cannot load becomes its button; the second one is not promoted.
4. **What a member answers in words** ("I agree, because...") stays a message to Support. Taking a position on the card does not send a message.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The chat's parts expect a chat conversation around them | MITIGATE | Use only parts that work without one; where one does not, split it rather than copy it |
| Cards push the answer out of view on a phone | MITIGATE | One card per kind, and a new answer scrolls to its first line; checked at 320 and 375 px |
| A position taken here surprises someone by being public, in a chat only the team reads | MITIGATE | The line under the card |
| Support cannot see the position the member took | ACCEPT | It reads only this chat (P1555); the member can say it |
| A video's picture would contact YouTube before anyone presses it | MITIGATE | Own copies of the pictures; a test fails when a guide video has none |

**Non-Goals**
- Do NOT add voice or dictation: the privacy text must name it first. After launch.
- Do NOT let members send their own points or stories. After launch, as its own decision.
- Do NOT add Support to the chat list, search, unread counts or alerts (P1555).
- Do NOT change what Support says or knows; that is P1879.

## Acceptance Criteria

- [x] On /support a member sees their own picture, name and the time on their messages, and the square mark, `AGENT` label and time on Support's. (e2e p1888 + unit, 320/375/1280)
- [x] In screenshots beside a one-to-one chat at 320, 375 and 1280 px, the picture, name, time and text have the same computed size, line height and colour, and the same gap between picture and text. (e2e p1888 measures both pages)
- [x] An answer that recommends a story, a point and a video shows one card of each, then the rest as buttons. The point card has the line "Your position on a point is public." under it, and no card has a menu or an "Add" button. (e2e p1888 + unit)
- [x] A position taken on a point card in Support shows on that point's own page after a reload, and adds no message to the chat. When saving fails, the card says so as it does in the feed. (e2e p1888 (saved, and refused by the server))
- [x] With a story that cannot be loaded, the answer and a working link still show. (e2e p1888 + unit (missing, failed, offline, 8 s))
- [x] The team's view of the same chat shows the text and links, and no card, position button or "Try again". (unit, on the real team page)
- [x] Opening /support with a video card makes no request to YouTube or its picture server. (e2e p1888 records every request)
- [x] The message box offers no way to attach, forward, record, tag or Clarify. (e2e p1888)
- [x] The existing Support tests pass: the opening line word for word, "Ask the team", the daily limit and "Try again". (p1555 e2e 16/16 and unit)

## Related

[P1555](done/2026-06-10/p1555_clarity_agent_speaks_for_claritypledge.md) (the build) · [P1879](p1879_switch_support_on.md) (the launch, waits for this)

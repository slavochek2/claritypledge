---
status: week
type: story
rank: 401
workstream: clarity-chat
created_date: '2026-12-09'
tags: [chat, history, access]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
---

# P1817: New members of a group or event chat see its whole history

## Problem

**Situation:** In Clarity Chat a group member sees messages from the moment their membership was
accepted, and an event registrant from the moment they registered (P1512 D3/D4; `_chat_access_since`
returns `membership.accepted_at` and `event_rsvps.rsvped_at`; the event host sees everything). Direct
messages and the Mirror are unaffected. The same rule decides who can read what is shared into a
chat: points (`point_chat_shares`, decisions.md P1631 entry), voice notes (P1576) and, later, media
(P1813).

**Complication:** Hike rides move into the event chat (P1811). A driver posts "2 free seats" on
Monday, and a rider who registers on Wednesday never sees it. The founder has also hit this outside
rides:

> Founder, verbatim (2026-12-09): *"We can say from the moment when the person joins the chat, they
> see all of the previous history. And I don't think it's a bad thing. You know, it's a group, people
> join, they can see the history. What's the problem?"* … *"I think it's just a global setting to just
> not maintain so many different rules, you know, exceptions and so on. Why not? … Because I know
> WhatsApp doesn't do it in that way, but I don't understand why. And I see issues with that.
> Sometimes I say, look in the chat history and people can't. And that's an issue. So I don't think
> it's a feature."*

**Question:** Should every member of a group or event chat read its whole history, and what has to
change so that nothing else breaks?

**Decision (founder, 2026-12-09, after hearing the case against):** yes, for all group and event
chats, one rule. This reverses P1512 D3 for groups and events.

## Appetite

- **Blast radius:** high. Every group and event chat, and everything shared into them.
- **Reversibility:** high in code (one rule). But anything a later member has read cannot be unread.
- **Decision density:** decided; one copy call.

## Solution

### 1. Reading: whole history for members

For group and event chats, a current member reads every message from the chat's start. Who is a
member does not change: an accepted group member; an event registrant, with today's limit that a
registration after the event's grace window gives no access; the event host. Direct messages and the
Mirror are unchanged.

Everything derived from the reading rule follows automatically: shared points, voice notes, media
(P1813), threads and reactions. A later member can read and play them like everyone else.

### 2. Unread: only what arrived after you joined

Unread counts are bounded by the reading rule today (`get_my_chats` counts messages from the access
time). With full history that would show a new member every past message as unread. **A member's
unread count, the Inbox and the jump-to-unread start at their join time**, as today. The history is
there to scroll, not unread.

### 3. Alerts: only what arrived after you joined

Message alerts (P1810 email, P1812 phone) are never sent about messages written before a person
joined.

### 4. Editing and deleting your own messages

Today editing checks the message against the reader's access time. With full history, a member can
edit or delete their own message whenever they are a member. A person who cancelled and registered
again can edit their old post again.

### 5. Telling people

The chat's empty-state and info text, if it says history starts at joining, changes.
[FOUNDER DECISION: copy, if any such text exists; UNVERIFIED whether it does.]

## The case against, and why it was overruled

Recorded so it is not argued again:

- **Messages written under the old rule.** People wrote knowing later members would not see them.
  Event chats are logistics, and group chats are small teams; the founder judged the exposure
  acceptable. ACCEPT.
- **Anyone can register for a public event and then read its chat.** True of every future message
  today as well; the host can remove people. ACCEPT.
- **Why WhatsApp hides history:** mainly because its messages are end-to-end encrypted to the members
  present when each was sent, so a new member's phone holds no key for older ones. That is a property
  of its encryption, not a judgment that hiding history is better. Telegram, Slack and Discord show
  history to new members by default. (General product knowledge, not re-checked for this spec.)
  Clarity Chat is not end-to-end encrypted, so the reason does not apply.

## Invariants

- **Only current members and the event host read a group or event chat.** This spec changes from
  when a member reads, never who is a member.
- **Blocks still apply** to every message, old or new.
- **Nothing written before a person joined counts as unread for them or triggers an alert.**
- **Direct messages and the Mirror keep their rules.**
- **A person who leaves or is removed loses access to the whole history at once.**

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A function bounds something by the access time and now covers all history (unread, alerts, last message, search) | MITIGATE | Every reader of the rule (105 migration files mention it; the live definitions are fewer) is listed and each one classified as "reading" or "counting" before the change; counting ones use the join time |
| Reading history is slower for long chats | ACCEPT | Messages already load in pages |
| Messages written under the old rule become visible | ACCEPT | Founder decision above |

**Non-Goals**
- Do NOT change direct messages or the Mirror.
- Do NOT add a per-chat "hide history" setting.
- Do NOT change who can join a group or register for an event.

## Dependencies

- None. **Blocks P1811** (ride posts must be visible to later registrants).

## Acceptance Criteria

- [ ] A person who registers for an event after messages were posted reads all of them, including
      shared points and voice notes, in a test with three members joining at different times.
- [ ] The same holds for a group member accepted later.
- [ ] Their unread count is 0 right after joining, and counts only messages after that.
- [ ] No alert email or push is created for a message written before the recipient joined.
- [ ] A person who left or was removed reads nothing of the chat.
- [ ] A blocked pair still cannot read each other's messages.
- [ ] A registrant whose registration came after the event's grace window still has no access.
- [ ] Direct messages and the Mirror behave exactly as before (existing tests pass unchanged).
- [ ] A member can edit and delete their own messages written before a cancel and re-register.

## Related

- **P1512** D3/D4 (the rule this reverses for groups and events).
- **P1811** hike rides in the event chat (blocked by this).
- **P1810 / P1812** alerts (never about history). **P1813** media. **P1576** voice notes.
- decisions.md, P1631 point shares ("derived from the chat's own history rule").

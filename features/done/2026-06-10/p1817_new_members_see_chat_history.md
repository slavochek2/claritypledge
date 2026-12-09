---
status: all-done
type: story
rank: 401
workstream: clarity-chat
created_date: '2026-12-09'
tags: [chat, history, access]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: a69f7841cc70d7626228fa159d5c70376ab7f7a37ffbb6bb4b10a148c541e3eb
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-09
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
- **Decision density:** decided; the copy call fell away at /dev (no such copy exists, §5).

## Solution

### 1. Reading: whole history for members

For group and event chats, a current member reads every message from the chat's start. Who is a
member does not change: an accepted group member; an event registrant, with today's limit that a
registration after the event's grace window gives no access; the event host. Direct messages and the
Mirror are unchanged.

Everything derived from the reading rule follows automatically: shared points, voice notes, media
(P1813), threads and reactions. A later member can read and play them like everyone else. This
also covers, by the same rule (named at /dev so the decision is explicit): call transcripts posted
into the chat, finished listening rounds and their records (including a decline reason), stories
shared with a point, and the chat's past calls (which were never time-bounded).

**The chat list:** the preview line and the list order still start at the join time, as today: a
chat you just joined shows no old message as its preview and sorts by when you joined. Opening it
shows the whole history.

### 2. Unread: only what arrived after you joined

Unread counts are bounded by the reading rule today (`get_my_chats` counts messages from the access
time). With full history that would show a new member every past message as unread. **A member's
unread count and the Inbox start at their join time**, as today (there is no jump-to-unread code,
§6). The history is
there to scroll, not unread.

### 3. Alerts: only what arrived after you joined

Message alerts (P1810 email, P1812 phone) are never sent about messages written before a person
joined.

### 4. Editing and deleting your own messages

Today editing checks the message against the reader's access time. With full history, a member can
edit or delete their own message whenever they are a member. A person who cancelled and registered
again (within the grace window, so they are a member again) can edit their old post again. Delete
checks only authorship today and is unchanged.

### 5. Telling people

The chat's empty-state and info text, if it says history starts at joining, changes.
**Verified at /dev (2026-12-09): no such user-facing text exists** (grep of `src/` for "joined",
"history starts", "earlier messages"; the only hit is a code comment in `chat-service.ts`, which is
updated). No copy decision is needed.

### 6. How it is built (verified against the live TEST definitions at /dev, 2026-12-09)

Every reader goes through one function, `public._chat_access_since(conversation, uid)`. RLS on
`chat_messages`, `chat_conversations`, `chat_calls`, listening rounds and opt-ins reads it through
`chat_my_access()` → `_chat_my_conversations()`; point and story shares read it through
`_my_chat_shared_point_ids()` / `_my_chat_story_points()`; about 75 RPCs call it directly.

Two meanings, two functions: **`_chat_joined_at`** says *when* you joined (for counting) and
**`_chat_access_since`** says where you may *start reading* (`-infinity` for any member). The
migration (`20261209101907_p1817_chat_full_history.sql`) leaves `get_my_chats` untouched, because
several unshipped branches re-create it (P1748, P1813) and a second definition from this one would
be overwritten by whichever shipped last. That happened on TEST during this build: a P1813 apply
replaced an earlier draft's `get_my_chats`, which is what led to this shape.

- **`_chat_access_since` is renamed to `_chat_joined_at`** (guarded: skipped if it already exists).
  The live body moves unchanged, whatever it is on the target database: the join time
  (`membership.accepted_at`, `event_rsvps.rsvped_at` within the grace window), `-infinity` for the
  host, a DM, the Mirror and (where P1748 is applied) a circle member, NULL for a non-member.
  Nothing is bound to the function by OID (`pg_depend` empty, no `BEGIN ATOMIC` bodies), so every
  caller resolves the name at run time and reaches the new function below. Both are explicitly
  revoked from `PUBLIC`, `anon` and `authenticated`.
- **A new `_chat_access_since`** = `CASE WHEN _chat_joined_at(c, u) IS NOT NULL THEN '-infinity'
  END`. Who is a member is therefore decided by the same code as before, by construction; only the
  start point changes. About 75 readers follow (messages, threads, reactions, shares, voice,
  rounds, transcripts, Mirror context, forward/clarify source, edit). DMs, the Mirror and circles
  already returned `-infinity`. The public self-only `chat_access_since` now answers `-infinity`
  for a member; its only caller is a test.
- **`_chat_my_conversations` reports the join time as `since`.** One call in it is renamed
  (`_chat_access_since(cand.cid, p_uid)` → `_chat_joined_at(cand.cid, p_uid)`), patched in place
  from the live definition and asserted to occur exactly once, so P1748's circle branch is kept.
  Its three readers: **`get_my_chats`** therefore keeps counting from joining with no change of
  its own (unread, `members_since`, the last-message preview, the P1545 "never opened" 1);
  **`chat_my_access`** and **`search_my_messages`** are reading and are re-pointed below.
- **`chat_my_access` returns `-infinity`** for every chat it lists. Every chat RLS policy
  (`chat_messages`, `chat_conversations`, `chat_calls`, listening rounds, opt-ins) and
  `chat_shared_point_ids`, `list_chat_points`, `chat_calls_mine` read it: a member reads the whole
  history.
- **`search_my_messages` searches the whole history** of the caller's chats (its `>= since` bound
  is removed; membership still comes from `_chat_my_conversations`).
- **Classification** of every live caller (query on `pg_proc.prosrc` for `_chat_access_since`,
  `_chat_my_conversations`, `chat_my_access`, `unread`, `last_read_at`): the only counting ones are
  `get_my_chats`' four above. `chat_calls` RLS was never time-bounded. `mark_chat_read` marks up to
  a message the member can read, and `last_read_at` only ever moves forward.
- **`_transcribe_root_time` (P1596)** copies the old event rule inline: it moves a transcript
  thread's root time to after the latest in-window RSVP so every registrant could see it. Under
  full history it is no longer needed for visibility; it is kept unchanged, because it also makes
  the root count as unread for those registrants and removing it is a separate behavior change.
  Not a reader of `_chat_access_since`, so the classification above holds for it as well.
- **Existing tests that assert the reversed rule** are changed, and only those assertions:
  `e2e/integration/p1512-chat-read-canary.spec.ts` (group: D cannot see history before joining;
  rejoining does not restore history; event: history from RSVP time only) and
  `e2e/integration/p1512-chat-write-canary.spec.ts` (a replayed send/forward after rejoining was
  refused; now it returns the stored row, and a replay while *not* a member is still refused,
  newly asserted). The server-stamped `accepted_at`/`rsvped_at` checks stay: they still decide
  membership and the grace window.
- **Client unread.** No client code bounds unread by time: `chat-unread.ts` decides only whether a
  newly arriving live message counts (own messages and call lines do not), and a live message is
  always after joining. There is no divider or jump-to-unread code in `src/app/pages/chat/`
  (grep). The count comes from `get_my_chats`.
- **Overlap with P1748 (unshipped, w11).** P1748 re-creates `_chat_access_since` and
  `_chat_my_conversations`. If P1748 ships first, this migration patches its versions (rename and
  one-call patch match its body: the call occurs once there, as in prod's). **If P1748 ships after
  P1817 unchanged,** its older-dated `20261208135956` re-creates `_chat_access_since` (join time)
  and `_chat_my_conversations` together, so unread stays on the join time, but `chat_my_access` and
  `search_my_messages` (not in that file) keep serving the whole history while about 75 RPCs fall
  back to the join time. That is a mixed state, never wider access: a new member would see an old
  voice note they cannot play, or a message they cannot react to. So P1748 must be rebased first:
  keep its circle branch inside `_chat_joined_at`, leave `_chat_access_since` as this wrapper, and
  have `_chat_my_conversations` call `_chat_joined_at` (filed as INBOX-488).
- **P1813 (unshipped, w14)** re-creates `get_my_chats`; this migration no longer touches it, so
  there is no conflict in either order.
- **Alerts (§3):** no message alert is on `main`. P1810 (unshipped, w15, applied on TEST) already
  requires its own join time, `_message_alert_joined_at`, when it picks the messages to send
  (`20261209101815_p1810_message_alerts.sql`, header and the candidate query), so full history does
  not widen what it alerts about in either ship order. Its live re-check just before sending
  (`message_alert_email_items_live`) bounds only by `_chat_access_since`, so after P1817 it no
  longer re-applies the join time: a person who leaves and rejoins between the pick and the send
  could still be sent an item picked under the earlier membership. That window belongs to P1810
  (filed as INBOX-489). P1812 is not built; its spec now states the bound.

## The case against, and why it was overruled

Recorded so it is not argued again:

- **Messages written under the old rule.** People wrote knowing later members would not see them.
  Event chats are logistics, and group chats are small teams; the founder judged the exposure
  acceptable. ACCEPT.
- **Anyone can register for a public event and then read its chat.** True of every future message
  today as well; the host can remove people. ACCEPT.
- **Anyone signed in can join a public group and then read its whole history** (found in the /dev
  review: the `membership` insert policy admits any account to any public org, and most orgs are
  public). The same open-entry case as public events above, and the decision says "all group and
  event chats"; recorded here so the scope is explicit. Founder confirmation asked at /dev handoff.
- **Why WhatsApp hides history:** mainly because its messages are end-to-end encrypted to the members
  present when each was sent, so a new member's phone holds no key for older ones. That is a property
  of its encryption, not a judgment that hiding history is better. Telegram, Slack and Discord show
  history to new members by default. (General product knowledge, not re-checked for this spec.)
  Clarity Chat is not end-to-end encrypted, so the reason does not apply.

## Invariants

- **Only current members and the event host read a group or event chat.** This spec changes from
  when a member reads, never who is a member.
- **Blocks are unchanged** (they govern direct-message sending and calls, not group reading).
- **Nothing written before a person joined counts as unread for them or triggers an alert.**
- **Direct messages and the Mirror keep their rules.**
- **A person who leaves or is removed loses access to the whole history at once.**

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A function bounds something by the access time and now covers all history (unread, alerts, last-message preview) | MITIGATE | Every reader of the rule (105 migration files mention it; the live definitions are fewer) is listed and each one classified as "reading" or "counting" before the change; counting ones use the join time |
| Reading history is slower for long chats | ACCEPT | Messages already load in pages |
| Messages written under the old rule become visible | ACCEPT | Founder decision above |

**Non-Goals**
- Do NOT change direct messages or the Mirror.
- Do NOT add a per-chat "hide history" setting.
- Do NOT change who can join a group or register for an event.

## Dependencies

- None. **Blocks P1811** (ride posts must be visible to later registrants).

## Acceptance Criteria

- [x] A person who registers for an event after messages were posted reads all of them, including
      shared points and voice notes, in a test with three members joining at different times.
- [x] The same holds for a group member accepted later.
- [x] No message written before joining counts as unread: right after joining the count is the
      P1545 "never opened" 1 (a group, or an event in its Inbox window), exactly as a new member
      sees today, and 0 once opened; after that it counts only messages that arrive later.
      (Reconciled at /dev with P1545, which the founder also set; the 1 is not history.)
- [x] No alert email or push is created for a message written before the recipient joined. (At
      /dev no alert is on `main`; met by a `_chat_joined_at` that returns the join time, tested; by
      P1810's own `_message_alert_joined_at` bound, already in its migration; and by the bound written
      into P1812's Invariants.)
- [x] A person who left or was removed reads nothing of the chat.
- [x] Blocks behave exactly as before. (Corrected at /dev: a block today stops sending and calls
      in a direct message, `_chat_assert_can_post`; it has never hidden messages in a group or
      event chat. This change touches no block logic; existing block tests pass unchanged.)
- [x] A registrant whose registration came after the event's grace window still has no access.
- [x] Direct messages and the Mirror behave exactly as before (existing tests pass unchanged).
- [x] A member can edit and delete their own messages written before a cancel and re-register
      (re-registration inside the grace window).

Evidence (TEST, self-hosted, 2026-12-09; `/private/tmp` logs are session-local): one run of
`e2e/integration/p1817-chat-full-history.spec.ts` (8 of 8: event with three registrants plus a
point and a voice note; group with a later member; unread 1 → 0 → only new; leaving; grace window;
edit/delete after re-register; `_chat_joined_at` closed to clients; DMs), the two P1512 canaries
(13 + 14, five old-rule assertions flipped as §6 lists, the block, Mirror and DM tests unedited) and
P1652 reactions (9 of 10; the miss is its Realtime arrival check, which passed in the 19-file chat
run and is not on a path P1817 changed). Two older read-canary assertions fail on `main` regardless
and are filed as INBOX-486. Dry runs before apply: a later member's visible messages went from 0
to 23 and unread stayed 1; search found all 6 matching messages for that member; an outsider
saw 0 messages, 0 search hits and no chat.

## Related

- **P1512** D3/D4 (the rule this reverses for groups and events).
- **P1811** hike rides in the event chat (blocked by this).
- **P1810 / P1812** alerts (never about history). **P1813** media. **P1576** voice notes.
- decisions.md, P1631 point shares ("derived from the chat's own history rule").

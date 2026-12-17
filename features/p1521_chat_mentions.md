---
status: in-progress
type: story
rank: 48
workstream: clarity-chat
created_date: '2026-10-20'
tags: [chat, mentions, clarity-chat, unread, notifications]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 47d3f64c9100b579af05b2ff91eb93633e0e6f527eab57b5a5122894b3e90204
spec_review_vendors: [gemini, openrouter]
---

# P1521: @mentions in chats

## Problem

In a busy group or event chat a member cannot point a message at one person, and the person meant has
no way to find it. Since 2026-12 the app can email (P1810) and push (P1812) a person about a direct
message or a reply. Both specs name an @mention as a trigger and wait for this one.

> Founder, verbatim (2026-10-20): "should we implement functionality @name of a person?" … "mentions
> lets do it" … "and on mention what happens? does it get unread? or not important for now?"

## Appetite

Blast radius: high. It adds a trigger on every chat message write and changes the shared alert rule.
Reversibility: medium. The migration is additive; stored message text stays plain, so rolling back the
client leaves readable messages. Decision density: low; the open calls are under Founder decisions.

## What already exists (checked against main `93a22154c`, 2026-12-16)

- The @ picker (`mention-picker.ts`, `MentionPicker.tsx`, P1520) lists one entry, the viewer's own
  mirror agent. Picking it switches the composer to a private ask. Its comment reserves the list for
  this spec's people.
- `message_alert_items.trigger` already allows `'mention'`. `_message_alert_candidates` (last defined
  in `20261214161348_p1812_phone_alerts.sql`) is the one rule for email and push. It covers the kinds
  `dm`, `group` and `event` only.
- Custom groups and meetings are kind `circle` (P1748, P1800). Nothing in them alerts anyone today.
- P1817: a current member reads a chat's whole history. Unread and alerts count from the join time.
- The composer's box pills (P1621) are a different thing: canvas boxes, only in a canvas draft's thread.

## Solution

1. **Who can be tagged.** In a group, event or custom group/meeting chat, and in its threads, typing `@`
   lists the people in this chat. Each word of the profile name and the profile handle (the existing
   `slug`) match from their start, accents ignored, and a query may hold up to two spaces ("@john s"). The row shows photo, name and `@handle`; the message shows the name.
   There is no nickname field. The mirror agent's entry stays first where it is offered today.
   No @ button; Enter, Tab or a tap picks, Esc closes.
2. **In the field and the message.** Picking inserts `@Full Name ` at the cursor, and Send carries it as
   a token `<@profile-id|Full Name>`. A BEFORE trigger on `chat_messages` turns each token into plain
   `@Current Name` text and records the people in `chat_messages.mentions` (`[{id, name, at}]`, `at`
   being the character position of the "@", so equal or overlapping names cannot be confused). An AFTER
   trigger writes the `chat_mentions` rows. Only words a person wrote in a group, event or custom group
   are read for tags; elsewhere a token becomes plain words. No message RPC changes signature, and every reader of the text (list preview, search,
   email, push, copy, forward, mirror) sees ordinary words.
3. **How it looks.** The tagged name is a highlighted chip that opens the profile. A message that tags
   the viewer has a light tint.
4. **The @ marker.** One row per tagged person in `chat_mentions` with `seen_at`. While a person has an
   unseen tag in a chat, its row shows an **@** beside the unread count and the chat is in the Unread tab
   and the Home count. Reading the chat clears tags in its main messages (a trigger on the read
   marker, so every path that moves it counts). Opening the thread clears tags in that thread
   (`mark_thread_mentions_seen`). "Mark as read" on the chat clears both. When the only unseen tag is in a thread, opening the chat (from the list
   or search) goes to that message in its thread.
5. **Alerts.** A tag is a personal item for P1810 and P1812, like a reply: same delays, caps, mute,
   block, opt-out and kill switches. Whether a tag is still unread is `chat_mentions.seen_at`, not the
   chat's read marker, both when an alert is chosen and again just before an email is sent. A message
   that is both a reply and a tag alerts once, as a tag. In custom
   groups and meetings only the tag alerts; their other messages stay silent as today.
6. **Edits.** The edit box opens with the message's tags marked (as tokens, like the composer) and sends the marks it
   kept, so the database keeps exactly those and never guesses them from the words (founder decision 2026-12-17). A mark
   for someone the message did not tag adds nobody, so an edit can never alert or mark anybody. An edit without marks
   (an app version from before them, or one whose marks would pass 4000 characters) falls back to finding the tags'
   names in the text.

## Review findings of 2026-10-20, resolved

| Finding | Resolution, checked against the code |
|---|---|
| high: the picker must check the caller first | `chat_mention_people(conversation)` returns nothing unless `_chat_access_since` says the caller is a member |
| high: structured tokens, list derived on the server | Adopted. Token in the text, trigger derives the list; there is no id-list parameter to abuse |
| med: a tag added by an edit cannot become unread | Closed by Solution 6: an edit never adds a tag |
| med: tags in threads | `seen_at` per tag: a thread's tags are seen by opening the thread, not the chat (Solution 4) |
| med: a member may not be able to read an older message | No longer possible: since P1817 a current member reads the whole history. A tag is recorded only for a current member |
| low: people who left; duplicates; self | Name is stored as written. One row per person and message. Tagging yourself draws the chip and marks nothing |

## Spec review of 2026-12-16 (Gemini, GLM, Opus; Codex failed on its usage limit)

| Finding | Resolution |
|---|---|
| high: the alert rule's join time knows no custom groups, and adding them would switch on reply alerts | `_message_alert_joined_at` gets the branch; both reply branches stay limited to groups and events |
| high: thread tags and alerts use different read states | Solution 5 |
| high: nothing marks a thread's tags as seen; the client skips reading when the count is 0 | Solution 4; the client also reads when only a tag is unseen |
| high: an erased account stays in other people's messages | Its `@Name` becomes "@Deleted user" and its id leaves `mentions` |
| high: one trigger cannot rewrite the text and write rows; names without positions are ambiguous | Solution 2 |
| med: tokens count toward the 4000 characters | The field's own limit gives up what the tokens take |
| med: an administrator's removal and its undo | Accepted: after an undo the name is plain words, with no chip and no marker |
| med: more than 20 people tagged | Accepted: the rest are plain words |
| low: email subject | "Anna tagged you" [FOUNDER DECISION: copy] |

## Invariants

- **Only a member can list or be recorded.** `chat_mention_people` and the trigger both use
  `_chat_joined_at`, the function reading is built on.
- **A tag never grants access** and never reveals whether a non-member's id exists: a token for a
  non-member becomes the plain text the sender typed.
- **A block is never revealed.** A blocked pair still see each other in the list and the chip, and the
  tagged side gets no marker and no alert.
- **No client writes.** `chat_mentions` is readable by its own person only; `seen_at` changes through
  the read paths.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A new client on a database without the trigger sends raw tokens | MITIGATE | The migration goes to prod before the client |
| An already open old client | ACCEPT | It shows "@Name" as plain text and no marker |
| The per-write trigger slows or breaks sending | MITIGATE | It returns at once when the text holds no token |
| Someone renames themselves | ACCEPT | Old messages keep the name as written; the chip still opens the right profile |
| Tagging many people in one message | MITIGATE | At most 20 recorded per message; the rest stay plain text |
| Phone alerts arrive late or not at all in a busy chat | ACCEPT | P1812's existing one-push-per-window rule applies |

**Non-Goals:** no @everyone or @channel; no nickname field; no tagging people outside the chat; no tags
typed by hand without picking; no change to what other messages alert; no @ in direct messages.

## Cost Budget

Inputs: L = list reads per visible tab-hour, from the 120-second poll plus one per message event; V = visible
tab-hours per month; M = messages per month; T = the share of messages with a tag.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 per list read + 1 the first time @ is typed in a chat + 1 per thread opened with an unseen tag | idle: 3,600 / 120 x 1 = 30 per visible tab; a hidden tab adds 0 | 3 tests, 2 users created and deleted once = 4 admin calls, plus about 60 page reads |
| Egress (bytes) | about 130 per unseen tag; a person in the list about 200, so 50 people = 50 x 200 = 10 KB | idle, no tags: 30 x about 400 (headers and `[]`) = 12 KB | under 1 MB |
| Log lines | 1 per request; a failed mark is tried at most 3 times, 4 s and 16 s apart (varied by a quarter), each with one list read | 30 | about 60 |
| Service unit | none: no model, no audio | 0 | 0 |

Writes: a message without `<@` runs no new function (the triggers' WHEN clause). One with n tags costs n membership
lookups and n rows, n at most 20 recorded.

1. **Fits the plan limit today?** Egress: V x 12 KB + M x T x 130 bytes against the 5 GB a month of the Supabase row.
   Each 1,000 visible tab-hours add 1,000 x 12 KB = 12 MB, 0.24% of it. Database: about 150 bytes per tag, so 1,000 tags = 150 KB of 500 MB. Fits.
2. **Fits at 10x?** 10,000 visible tab-hours = 120 MB, 2.4%. Fits.

Why the poll carries it: the tags ride on the list read that already exists; no new timer or subscription is added.

## Code review of 2026-12-16 (round 1: Gemini, GLM, Codex, Opus; round 2: Gemini, GLM, Codex; round 3: Gemini, Codex; rounds 4 to 7, 9 and 10: Gemini; round 8: Codex; all received)

Fixed: erasure with equal names, full messages and forwarded copies; deleting one of two equal names; Enter while
the list loads; tags in the call screen's thread, in unloaded replies and beside box chips; a seen tag coming back
as a reply alert; retries after a failed read; a slow tags read; hidden-tab reads.

Accepted:
- Someone who leaves and rejoins sees an old tag they never opened. It is theirs, and opening it clears it.
- A person who joined within the last minute may be missing from an already loaded list.
- A restored message that an administrator removed before an erasure shows the names in it as plain words (no chips).
- **Meeting guests (P1809) cannot tag.** A guest can be tagged by others, but cannot list people or read their own tags. Whichever
  of the two specs lands second turns the @ list off for guests on the screen; until then a guest who types @ sees a load error.
- Two people with the same name tagged in one message, and the sender later edits one name out: the tag that
  stays is the first one's. The text holds only names, so nobody new is ever tagged.
- The picker's list holds the first 500 people by name. No group is near that size.
- Anyone in a group chat can list its people by typing @, also in a private organisation, where the member
  page does not show ordinary members that list. [FOUNDER DECISION: OK as built?]

## Order with P1632

P1521 first. P1632 (worktree w4) adds an upload slot and a length prop to `Composer.tsx` (12 lines) and
one prop to `ConversationPane.tsx` (8 lines), and redefines none of the functions here. It still has
open legal and cost criteria. Whoever lands second merges both props by hand.

## Founder decisions

- [FOUNDER DECISION: who can be tagged. Built as proposed: people in this chat, found by name or handle, shown by name.]
- [FOUNDER DECISION: custom groups and meetings. Built: a tag alerts there although nothing else does.]

## Acceptance Criteria

- [x] Typing @ lists this chat's people by name word or handle, the caller excluded; an account outside the chat gets an empty list from `chat_mention_people`.
- [x] Picking puts the name in the field; the sent message shows a name chip that opens the profile; no raw token is ever shown, including while sending and after a failed send.
- [x] The tagged person sees the message tinted and the chat with an @ marker, in the Unread tab; reading the chat clears it.
- [x] A tag inside a thread marks the chat; opening the chat row goes to that message; opening the thread clears the marker, opening only the chat does not.
- [x] A crafted token for a non-member, an unknown id or yourself records no marker and no alert.
- [x] A blocked pair: the chip shows, and no marker or alert is created.
- [x] Editing the name out clears the marker; an edit that adds a token adds no tag; deleting the message clears the marker.
- [x] With alerts on (in a rolled-back test), a tag is a `mention` candidate for email and push in a group, an event and a custom group; a muted chat gives none; a reply that also tags gives one.
- [x] Ordinary messages in a custom group still alert nobody.
- [x] An erased account leaves neither its id nor its name in a message that tagged it.
- [x] Nor in a copy of it: a forward made before an edit, a clarified thread's replies, or a message an administrator removed
  and restores later (founder decision 2026-12-17). A copy's tags are kept server-side, never in what readers load.
- Accepted (founder, 2026-12-17, option A): moderation records no reader sees keep an erased name: a removed copy's kept
  original and a report's evidence copy.
- Accepted: a message forwarded, or hidden by an administrator, in the same instant an account is erased can keep that
  name (two transactions racing; the same class as the re-forward race above). So can an edit left open while the
  tagged account is erased, if its tags would take it past 4000 characters, or if a tagged name holds characters a
  mark cannot (both are then sent as plain words), or if the edit replaces the tagged name with the same words.
- Accepted: a mark the author places by hand mid-word is kept where they put it, as a new message's token is.
- Erasure also ends the Clarify text (P1632) split from a message that tagged the person, the same way P1632 ends it when the
  message is deleted: the owner's story screens stop showing it, the hourly job removes it, and a new run splits the cleaned words.
  An unpublished story draft built on it goes with it (P1632's own expiry rule). The tick list and the owner's direct read of the
  lines now refuse an expired source like P1632's other readers (8s2, 8s3). An edit that drops a tag ends the Clarify text split
  from the older words, which P1632 already stops using (8t). A message an administrator removed while it tagged the person is
  included (its tag waits in the kept original). Accepted, as the other races: a Clarify split made in the same instant as the erasure,
  and an erasure meeting an administrator's undo of the same message (the database cancels one; that person retries; nothing leaks).
- Accepted: in a field within a tag's length of full, dictation that lands inside a tagged name is held (the usual "no room" notice)
  even though removing that tag would make room. Nothing is lost; it can be retried.
- Boundary (agent call, founder to confirm): a Clarify story is new text its author writes from their own message, so a name in it
  is the author's own words, like a name typed as plain text. Erasure does not rewrite story drafts or published stories.
- [x] A photo caption with a tag works like a typed message.
- [x] At 320, 375 and 1280 px the picker, chip and marker do not overflow.

## Related

- P1512 Clarity Chat · P1520 mirror agent in the picker · P1810 email alerts · P1812 phone alerts ·
  P1817 full history · P1800 custom groups · [P1632](done/2026-06-10/p1632_mirror_drafts_linked_owner_stories.md).

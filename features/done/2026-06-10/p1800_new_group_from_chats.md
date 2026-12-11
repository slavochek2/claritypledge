---
status: all-done
type: story
rank: 337
workstream: clarity-chat
created_date: '2026-12-08'
tags: [clarity-chat, groups, p1748]
disclosure: public
depends_on: p1748
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 36749848e64eb482645448e28e763ca3bb1088bdb4ce6f8cec3888ea4f0b87e8
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-11
---

# P1800: New group from Chats: pick people, name it, Create

Promoted from the task inbox, 2026-12-08.

## Problem

**Situation:** P1748 builds a group chat made by people: "New meeting" creates one and starts its
call, and people join it through a link or an email invite (P1748 decisions 3 and 7; the object is decisions 11 and 12). Apart from
that, a chat holds either two people (a direct message) or the members of an organization or an
event (a channel), and nobody can make a chat for three friends without starting a meeting.

**Complication:** The founder, comparing WhatsApp and Telegram (2026-12-08):

> "similar like whatsapp click on plus but then instead of just there is a new group ... So then you
> say group name. And then you add members, right? And then you click on Create, and then it's done."

and on how it relates to meetings:

> "there is only chat with the meeting. And it's just ad hoc chat. So people join this ad hoc channel
> or group or whatever this entity is. And then it shows where everything else is shown."

**Question:** Add a second way to create the group chat P1748 builds: from the + menu, without a call,
choosing people by name. Plus the two things a group needs once it exists: renaming it and adding
people from inside it.

## Appetite

Blast radius: medium. It decides who can put whom into a chat, which is a consent question (an added
person did not ask to be there). Reversibility: medium; no new kind of chat (P1748's is reused), but
membership rules are a migration. Decision density: a few founder calls, listed under Open Questions,
each with a recommendation.

## Invariants

- **The same object as P1748's meeting chat, never a second kind** (P1748 decision 12). A group made
  here and a meeting chat behave identically afterwards (the checks are listed in the "same object" criterion).
- **You can add only someone you could message directly today**, checked by the server the same way
  a 1:1 is (P1751, decisions.md 2026-12-01): by the person's id where `can_message_profile` allows
  it, or by exact @handle through the handle-bound check, never by widening the id check (P1751
  rejected that); a person chosen by @handle carries that handle and the expected person to the
  server, so a handle that changed meanwhile fails closed. Agent accounts and the admin account are
  never addable (the admin can still join by link). Blocked pairs are never addable.
- **No way in puts two people who have blocked each other into one group**: adding, Let in, and
  redeeming an email invite never admit someone when the person and any current member, or anyone
  added in the same Create, have a block between them in either direction. The picker still offers
  such a person (hiding them would show the adder that a block exists); the refusal comes on
  Create and says only "{name} can't be added", never who blocked whom. A block made later, between
  two people already in a group, removes nobody; either can leave.
- **Nobody is put back into a group they left or were removed from.** They return only through the
  link, by asking to join (P1748 §5); an email invite they still hold sends them to ask to join too.
- **Adding counts toward the adder's limit of 20 new chats a day** (the P1751 cap), so a group is not
  a way around it: each added person the adder has no direct chat with counts one, as starting that
  1:1 would; people the adder already has a direct chat with count nothing.
- **It lives in the Inbox with every other chat, not in Channels.** P1503 D4/D5: "A multi-person chat
  outside any group is a group chat in the inbox." Channels stay an organization's or an event's
  space, and people still cannot create channels.
- **Every member can leave**, and leaving removes them from the member list, so they stop
  receiving the chat and cannot get a call pass for it.

## Solution

### 1. Entry: "New group" in the + menu

The + button opens New message as today. A **New group** row (a people icon) goes at the top of its
action rows, above My code, as in WhatsApp's "New chat" dialog, and behaves like those rows while
the person types a search.

### 2. Name it, add people, Create

In the founder's order (Telegram's):

1. **Name:** one field, optional, up to 60 characters, enforced by the server on Create and Rename. **Next**.
2. **Add people:** the same search and people list as New message, the @handle search always
   available, a checkbox per person, and chosen people as removable chips. Only people the
   invariants allow are offered. At most the call limit minus one can be chosen (29 today; Founder Decision 2).
   **Create** shows once at least one person is chosen: a group of two is allowed, as a one-to-one
   meeting chat is in P1748.
3. **Create** makes the chat and opens it. Anyone refused (a block, the daily limit, a changed
   handle) is named in one line shown only to the adder, never as a line in the chat; the others are
   added. If none can be added, nothing is created and the picker stays open with a message.

Unnamed, the chat shows its members' names in the list, as P1748 defines.

### 3. Inside a group chat (⋮ menu)

Rename, Add people, Let in, Remove and making a new link are the host's (the creator, or once they leave the member who joined earliest; Founder Decision 1) and
refused by the server for anyone else; every member can see and share the link and the member list.

- **Rename:** up to 60 characters; clearing the name goes back to members' names, with the line
  "{name} removed the group name".
- **Add people:** the picker from step 2.2. Current members show as "In group" and cannot be
  chosen; it offers at most the free places.
- **Invite link:** the chat's P1748 link (sign in at the door, ask to join, let in). New in this
  spec: the same link also shown as a **QR** to scan in person. People asking to join show in the
  chat as `1 waiting · Let in`, as in P1748, and in the call too if one is running. As in P1748, a
  new link stops the old one, and the link stops when the last member leaves.
- **Members:** the list; the creator also sees **Remove** next to each person (Open Question 3). A
  removed person loses the chat and, if they are in the group's call, is taken out of it.
- **Leave group.**

System lines in the chat: "{name} added {name}", "{name} left", "{name} renamed the group to {x}",
"{name} removed {name}". A person added opens the chat at the line that added them, with the
earlier history above it (P1748 decision 8).

### 4. When the creator leaves

The creator's rights (Open Question 1) pass to the member who joined earliest; people added in one
Create count in the order they were chosen. When the last member leaves, the group closes and its
link stops working.

### 5. Privacy page

`src/app/content/privacy.md` says who can add you to a group, that you can leave, and what a block
does inside a group, beside its list of the ways a direct message can start.

## UX Notes

- **No one in the list yet:** the @handle search and My code stay available; the list says "Search
  for someone by @handle, or share My code".
- **Error:** creating fails → the picker stays open with the people still chosen and a retry.

## UI Contract

All labels are placeholders. [FOUNDER DECISION: copy] "New group", "Group name (optional)", "Next",
"Add people", "Create", "In group", "Rename", "Members", "Remove", "Leave group", "Invite link",
"{name} can't be added", and the system lines in Solution §3.

## Founder Decisions (2026-12-11)

1. **Creator only** adds people, renames, lets in, removes and makes a new link; rights pass to the
   earliest member when the creator leaves (Solution §4).
2. **Group size follows the call limit** (`people_per_call`, 30 since P1827), which P1748's
   meeting chats will read too (today `_circle_cap()` is a hard-coded 8; see Build Notes). Every member can
   always join the group's call.
3. **Yes**, the creator can remove someone.
4. UI follows the WhatsApp/Telegram mobile pattern: full-screen picker, chosen people as chips on top,
   Create shown once one person is chosen.

## Build Notes (verified against code 2026-12-11, spec review round 1)

- **Reuse P1820's `circle_add_person`** (`20261209170223_p1820_add_person_review_fixes.sql`): it already checks
  host-only, barred (agent/restricted) host and target, the admin, `can_message_profile`, prior membership
  ('left'), the shared 20-a-day budget (DMs created plus people `added` by the adder with no DM, under
  `chat_start_dm:<uid>`), pair locks, blocks with members, and the cap. Create and Add people run the same checks
  per person in the order chosen; a later person with a block with an earlier-added one is refused (first chosen
  wins). The adder can infer a block from a two-person refusal: ACCEPT, as in WhatsApp.
- **`_circle_cap()` is a hard-coded 8** (its comment is wrong). Redefine it to read
  `_chat_call_limits().people_per_call`; meeting chats get the same limit.
- **Create order:** `_circle_host` breaks ties on `joined_at`, and one transaction has one `now()`, so rows added
  in one Create get `joined_at` offset by their chosen order. A creator who leaves and returns by link counts as a
  new member.
- **System lines** use new `chat_messages.system_kind` values with actor and target stored as profile ids and
  names resolved when read, so erasing an account removes the name; they are never forwarded, edited or sent to
  Clarify.
- **Remove** reuses `circle_leave`'s cleanup (rounds, opt-ins, `left_at`); the call-pass sweep takes a
  non-member out of a running room on the server.
- **Adding by @handle:** `circle_add_person` takes only an id; Create and Add people accept an optional handle per
  person and, when given, use P1751's handle-bound check (fails closed if the handle now names someone else).
- **Host order:** `_circle_host` prefers the row still `way = 'host'`, then `joined_at`; a rejoin rewrites `way` and
  resets `joined_at`, so a returning creator does not take the rights back.
- **New system lines** get an Inbox preview ("{name} added {name}" etc., resolved at read) and count as unread
  like other lines; they are excluded from the Mirror/assistant context, Clarify, forward and edit.
- An unnamed group with no other member keeps P1748's "Meeting" fallback (same object). Rename is a new host-only RPC, at most
  60 characters, with no line when the name is unchanged.

## Open Questions (answered above)

The Solution is written with each recommendation; a different answer changes the Solution and the
Acceptance Criteria before `/dev` starts.

1. **Who may add people, rename and let people in?** Recommendation: the creator only, as only the
   host lets people in for P1748; passed on when the creator leaves (Solution §4). Any member is the
   WhatsApp default for small groups. [FOUNDER DECISION]
2. **How many members?** Recommendation: 8, as a meeting, because every member can start the
   group's call and a call holds 8. Raising it is a later decision. [FOUNDER DECISION]
3. **Can the creator remove someone?** Recommendation: yes. This is a power P1748 does not have (its
   host can only let in or decline). [FOUNDER DECISION]

## Cost Budget

Applies (docs/technical/metered-services.md, "When this applies"): the migration adds functions called per request
and a trigger change, and the tests create and delete users. No timer, poll or vendor API is added.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Create a group of N: 1 `circle_group_free_places` + 1 `circle_create_group` + 1 `get_my_chats` by the creator's `ensureChatListed` + 1 debounced `get_my_chats` per member client = 3 + (N+1), plus 1 profiles read per client that opens the chat (only when visible); Add K people: 1 `circle_add_people` + 1 debounced list read per member client. A burst of K "added" lines costs 1 list read per client, not K (review r2) | Groups made per hour × (N+3); not metered separately | Integration file: 54 accounts made (53 regular + 1 agent, loops counted) and ~25 RPCs per test × 10 tests ≈ 250; browser file: 3 accounts, ~40 requests per width × 4 = ~160; P1748 cases now fill to the call limit: 6 × (30 − 8) = 132 more accounts. Account lifecycle: 189 accounts × 3 requests (auth admin create, profile insert, auth admin delete) = 567, plus P1748 member seeding ≈ 132 inserts; total ≈ 250 + 160 + 567 + 132 ≈ 1,110 requests per run |
| Egress (bytes) | `get_my_chats` row ≈ 1 KB × (N+1) clients per create | as above | ≈ 250 × 2 KB + 160 × 5 KB + 699 × 1 KB ≈ 2.0 MB |
| Log lines | Refused adds raise no error (they return in `refused`); a nothing-added Create raises 1 error line | — | ≤ 10 expected error lines (refusal tests) |
| Realtime messages | K "added" lines × M members = K·M per add (cap 30: worst case 29 × 30 = 870 for one full Create) | Groups per hour × K·M | ≈ 10 tests × ≤ 30 lines × ≤ 5 members ≈ 1,500 |

1. **Fits the plan limit today?** Fits. Realtime is the only measure near a limit: monthly = groups created per month
   × K·M; against 2,000,000 realtime messages a month, worst-case full groups (870 each) allow ~2,300 full Creates a
   month before the limit, far above the current group volume read from the registry row's usage source. Test users:
   (54 + 3 + 132) = 189 creates + 189 deletes = 378 account operations per full P1800+P1748 run × runs per month, inside the 50,000 MAU limit.
2. **At 10× users?** Fits while full-size Creates stay under ~230 a month today (10 × 230 × 870 ≈ 2,000,000); most groups are small (a 5-person Create is 4 × 5 = 20 messages), so re-read the registry usage when group creation grows.
3. **What breaks first:** realtime message volume from large groups adding many people at once.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Adding people becomes a way to message strangers | MITIGATE | Only people you could message directly; agents and blocked pairs excluded; adds count toward the daily cap. |
| Two people who blocked each other meet in a group | MITIGATE | Adding refuses it; a later block removes nobody and either can leave (ACCEPT for that case: WhatsApp behaves the same). |
| An added person does not want to be there | MITIGATE | Leave is one tap away, and nobody can put them back except through the link. |
| Two ways in at once (an add and a Let in, or an email redeem) both pass the block or cap check | MITIGATE | Every way in locks the chat first, then reads its members, then takes the P1751 lock order with pair locks in a fixed order (e.g. sorted ids). |
| A meeting chat and a group drift apart in behaviour | MITIGATE | Same object; the "same object" criterion runs on both. |

**Non-Goals**
- Do NOT create a second kind of chat; reuse P1748's.
- Do NOT add group photos, descriptions, admin roles beyond the creator, or member permissions.
- Do NOT let people create channels or organizations. That is WhatsApp's "New community", a separate
  idea.
- Do NOT add agents to groups (placeholder P1458) or build the channel settings panel (P1461).
- Do NOT build anything before P1748 has shipped.

## Acceptance Criteria

- [x] From + → New group, a person names a group, picks two people they can message (one found by
      exact @handle) and creates it; all three see it in their Inbox, can write in it and can start
      its call.
- [x] Created without a name, the group shows its members' names; after Rename every member sees the
      new name and the system line.
- [x] Not offered, and refused by the server (tested): a person with a block either way with the
      adder, an agent account, the admin account, and someone the adder could not message directly.
      Offered but refused on Create with only "{name} can't be added" (tested): a restricted account (hiding it would
      reveal the restriction), and a person with a block
      either way with any current member or with another person in the same Create.
- [x] A non-host is refused by the server for Rename, Add people, Let in, Remove and making a new
      link (tested).
- [x] An email invite never lets a blocked pair in: the invitee is sent to ask to join (as P1748 does) and Let in
      refuses them; someone who left or was removed is sent to ask to join too (tested).
- [x] Two concurrent ways in for a blocked pair, or past the last place, never both succeed (tested
      with two concurrent calls).
- [x] Add people from inside the group adds a member, who sees the earlier messages; current members
      show as "In group"; one past the call limit is refused by the server, whether added or let in by link.
- [x] Leave removes the member: the chat leaves their list, they cannot get a call pass (server-side
      refusal, tested) and cannot be re-added except by asking to join through the link.
- [x] Remove (host) takes the person out of the chat and out of a running call.
- [x] The invite link and QR open P1748's sign-in-and-ask-to-join flow; the waiting person shows in the
      group chat with Let in. When the creator leaves, the earliest member can let people in; when the
      last member leaves, the link stops working.
- [x] A group made here and a P1748 meeting chat both pass: members write and read; members get a
      call pass and non-members are refused; transcription and Clarify work in the call; the chat
      shows in each member's Inbox.
- [x] Adding someone the adder has no direct chat with counts one toward the daily limit of 20 new
      chats; adding someone they already chat with counts nothing; at the limit the rest are refused
      and named.
- [x] The privacy page describes group adds, leaving and blocks in groups.

## Done-When

- [x] Open Questions 1 to 3 answered by the founder and recorded in this spec.
- [x] Every Acceptance Criterion ticked, with the server-side refusals covered by tests.
- [x] Browser check owed: /chats in a group of two real signed-in members — both write and read, one starts the group call, the other joins, transcription and Clarify run in it (server side covered by integration tests 1, 7, 10 and P1748's suite; the two-browser call itself is unseen). — founder, 2026-12-11: tested live with a second signed-in device ("Okay, yes, it works").

## Related

- [P1748](p1748_ad_hoc_meeting_links_for_guests.md): builds the group chat made by people; this spec
  adds a second way to create it (P1748 decisions 11, 12). Depends on it.
- [P1461](../../p1461_clarity_chat_channel_members_settings.md): members and adding people for channels;
  this spec covers people-made group chats only.
- P1503 D4, D5: a multi-person chat outside any group lives in the inbox.
- decisions.md 2026-11-06 (P1556): quick groups were deferred to a later spec; the personal code
  carries consent for a 1:1.
- decisions.md 2026-12-01 (P1751): who can start a 1:1, the handle-bound check, the daily cap, the
  lock order and Block.

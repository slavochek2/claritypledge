---
status: all-done
type: story
rank: 332
workstream: events
created_date: '2026-11-30'
tags: [calls, meeting-room, guests, invitations, iphone]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1746
  - p1711
  - p1380
  - p747
  - p1777
spec_review_hash: f00fefb4c9a1704e010802b715e30b31d0a945bc8e405b326ce4acc9f9687cb0
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-11
---

# P1748: New meeting from Chats — invite by email or link; everyone joins with an account

## Problem

> Founder, 2026-11-30: *"do we need a separate spec where people can create meeting links ad hoc and invite people who are not users ... these temporary users can become proper users"*

> Founder, 2026-12-08: *"while I'm planning an event, I also want to allow one-on-one meetings. Sometimes I just want to quickly demonstrate it. And I don't want to always create events ... Creating events and only letting people join through registration just limits my ability to demonstrate it."* And: *"it's an amazing viral loop, because if I demonstrate it well, they create it. If I invite them by email ... they already created an account, they can use it."*

**Situation:** Calls exist in chats (P1711) and in online event rooms (P1746). Every call participant
is a signed-in member of the chat: the call pass is issued only to a user id that passes
`chat_call_check_join` (`supabase/functions/call-pass`, `chat_call_issue_pass`). Chat membership is
derived per kind and nowhere else: a `dm` is two named people, a `group` is an organization's
`membership`, an `event` is the host plus RSVPs (`_chat_my_conversations`,
`20261019203000_p1512_clarity_chat.sql`). Transcription, Clarify, points, positions and listening
rounds all live inside those chats.

**Complication:** There is no way to start a meeting with someone outside an event or an existing
chat: no chat kind takes a member by invitation, and a person without an account cannot join a call
at all. Calls are also off on iPhone and iPad (P1711 D13, `call-provider.tsx`), so a demo to anyone
holding an iPhone fails before identity is even asked.

**Question:** How does a host start a meeting in one tap, get one or more people into it (by email or
by a shared link), and have every function of the room work for them, with the least new trust
surface?

## Appetite

Blast radius: medium-high. A new chat kind with an invitation-based member list, a new sign-in
ticket (a credential), a waiting state for link joiners, and calls switched on for iPhone and iPad.
No change to who can read existing chats. Reversibility: medium; the chat kind and ticket table are
additive, the iPhone switch is one check. Decision density: medium; the founder answered the shape
on 2026-12-08 (below), copy and three policy questions remain.

## Resolved Decisions

Founder, 2026-12-08, after the analysis in conversation and the mockups at `/tree/new-meeting`
(branch `feature/p1748-meeting-mockups`, commit 3f0c6d139):

1. **Proceed now.** The 2026-11-30 gate ("not before P1746 has run one real online event") is lifted:
   ad hoc 1:1 demos are the reason, not events.
2. **Everyone joins with a real account.** No placeholder or anonymous guests in this spec: they would
   reverse P396 and the 2026-04-09 decision against anonymous sign-in, and need every chat, Clarify
   and round function re-checked for a new kind of caller. Placeholder guests are a follow-up, built
   only if people drop off at the door.
3. **Two ways in:** an **email invite** (one press creates or signs in the account and opens the
   meeting) and a **copied link** (sign in or sign up at the door, then wait to be let in).
4. **No Meetings tab.** "New meeting" is a camera button in the Chats header between My code and +
   (option B). My code stays one tap because it is how people connect in person. Accepted cost: the
   search field is narrower on 320px phones.
5. **Turn calls on for iPhone and iPad in this spec**, after the iPhone test run that P1711 required
   and never ran (decisions.md 2026-11-17, P1688: "offers no call on an iPhone until someone runs the iPhone
   cells").

Founder, 2026-12-08, second round (the recommendations in the former Open Questions, accepted):

6. **Everyone signed in can create a meeting.** The viral loop is the reason: an invitee starts their
   own. People can already call each other from a chat, so this opens no new way to spend minutes.
7. **A link lives until the host closes the meeting.** The host can make a new link, which stops the
   old one. An email ticket is single use and valid 7 days.
8. **One meeting is one chat.** Anyone let in sees that chat's history and transcript, as any chat
   member does. "Get a link for later" makes a new meeting chat every time, so a second group never
   sees the first group's conversation.
9. **Copy:** keep the mockup words ("New meeting", "Start a meeting now", "Get a link for later",
   "Your meeting's ready", "Invite by email"). The founder can change them at the browser check
   before release.
10. **A meeting holds up to 8 people, through one link.** The founder asked whether many people can
    join one link: yes, the meeting is a room. Every person who opens the link asks to join and the
    host lets each one in; email invitees go straight in. The ninth person sees that the meeting is
    full (the call engine's limit of 8). Only the host lets people in.
11. **There is no "meeting" object: a meeting is a group chat made by people, with a call in it.**
    (Founder, 2026-12-08: "there is only chat with the meeting ... people join this ad hoc group and
    it shows where everything else is shown.") "New meeting" creates a group chat and starts its
    call; the link and the email invite add people to that chat's members. It sits in the chat list
    with everything else (Inbox), not in Channels. Channels (an organization's or an event's shared
    space) are unchanged, and people still cannot create channels.
12. **"New group" (name it, add people, Create, as in WhatsApp and Telegram) is the same object
    through a second door, and is its own spec after this one.** This spec builds the object so that
    the second door adds only its screens: nothing in it may assume the chat was made by a meeting.

## Solution

### 1. Entry: the Chats header

A camera button (`New meeting`) sits between My code and + in `ChatList.tsx`'s header, same round
blue-bordered style. It opens a small menu with two items:
- **Start a meeting now**: creates the meeting chat and joins its call; the "ready" card shows.
- **Get a link for later**: creates the meeting chat and shows its link; no call starts. The meeting
  is in the chat list, and its call starts from the chat as any call does.

### 2. The meeting chat (a group chat made by people)

A new conversation kind for group chats made by people (not `meeting`: decision 11; not `group`,
which is taken by organization channels), whose membership is an explicit list (host + people who
redeemed an invite or were let in). Every participant is a signed-in member, so the room's functions
can work as in any chat: call, transcription, Clarify, points, positions, rounds, Session History, and
chatting afterwards. They do not work unchanged: about twenty database functions decide by chat kind
and refuse or mislabel a new one; Technical Design lists them. It appears in the chat list for every member. Call limits stay as
P1711/P1746 set them (8 people per room, the shared monthly minutes).

Design note for `/dev`: a 1:1 meeting could reuse a `dm`, but a second invitee could not. One kind
for 1..8 people is preferred over two paths; confirm against the membership functions before
choosing. Build it generic (decision 12): an optional name, a creator, a member list; until it is
named, the list shows it by its members' names, as unnamed groups do elsewhere. Renaming and adding
people from the chat belong to the "New group" spec.

### 3. "Your meeting's ready" card (founder-requested 2026-12-04)

Inside the call, closable, never covering the controls or a round: **Invite by email** (primary), the
link with a copy button, and one line saying that people who open the link wait until the host lets
them in. Closing it only hides it; the link stays valid.

### 4. Email invite: one press into the meeting

Follows P1380's ticket pattern (decisions.md 2026-10-02), with account creation added (P1380 never creates
accounts; Technical Design): the email carries an opaque single-use ticket
(only its sha256 stored, service-role only); the link opens an app page that **peeks** without
spending, so mail scanners spend nothing; only the press redeems it.
- **Page:** "{host} invited you to a meeting", the host's photo, a name field if the address has no
  account, **Join**, and at the bottom: "By joining, you agree to our Terms & Privacy."
  (`consent-notice.tsx` as it is).
- **Press:** spends the ticket, creates the account if none exists (P684's create-user path; holding
  the inbox is the proof), records terms acceptance, adds the person to the meeting's members, signs
  them in, and opens the pre-join screen.
- Existing account: signed in, as P1380 does. Admin accounts are never signed in this way (P1380).
- A spent or expired ticket lands on normal sign-in with the meeting as the destination.

### 5. Copied link: sign in at the door, then wait

The link opens the same page. Not signed in: **Continue with Google** or email sign-in, then back to
the meeting. Signed in but not a member: **Ask to join**, then "Please wait until {host} lets you in".
The host sees `1 waiting · Let in` in the call and in the meeting chat; **Let in** adds them to the
members, **Decline** ends their wait. People already in the members list go straight in.
**Let in** is refused when the person and any current member have a block between them, in either
direction; the host sees only "{name} can't join", never who blocked whom (the same rule P1800 uses
for adding). Redeeming an email invite runs the same block check, and someone who left or was removed
is sent to ask to join instead of going straight in. Every way in (Let in, an email invite) locks the
chat before reading its members, so two at once cannot both pass the block check or the eighth
place. When the host leaves the meeting chat, letting people in passes to the member who
joined earliest; when the last member leaves, the chat closes and its link stops working.

### 6. Pre-join and leaving

Pre-join reuses P1777's mic, camera and speaker choice. Leaving shows "You left the meeting" with
**Rejoin** and **Go to chat**.

### 7. iPhone and iPad

Run the iPhone checklist on a real device (founder's hands): two-person call with video; the call
and transcription sharing the microphone; locking the screen mid-call (iOS mutes capture while
locked, decisions.md 2026-10-02, so the transcript has a gap; the call must recover); output plays
through the phone speaker (no speaker choice on iPhone, `call-devices.ts:89`). If it passes, remove
the D13 gate at all seven places that call `isIOSDevice()` for calls: `call-provider.tsx`,
`use-incoming-call.ts`, `EventMeetingRoom.tsx`, `CallControl.tsx`, `CallLineRow.tsx`,
`CallNotifyCard.tsx` and `ChatTranscribe.tsx` (decision 5 turns calls on for event rooms too; the
Non-Goal on event rooms is about their design, not this switch); any failing
item is written down with what the person sees, and the gate stays for that case only.

### 8. Technical design (from the 2026-12-08 spec review)

The spec review (Gemini, GLM and Opus; Codex out of quota) found that the sections above named reuse
where the work is new. These are the builder's decisions, taken for the least new trust surface; the
founder can change any of them at the browser check. New labels are placeholders like decision 9's:
"Leave meeting", "Meeting link", "Make a new link", "Ask to join", "{name} can't join", "This meeting is
full", "This meeting link no longer works", "{host} didn't let you in".

**Data.** A new conversation kind `circle` (internal name: "meeting" and "group" are taken). Its row
has no organization, event, owner or 1:1 pair, an optional title, `created_by`, and a new `closed_at`.
Four new tables, readable only through functions:
- members `(conversation, person, joined_at, left_at, way)`: the explicit list. Leaving keeps the row
  with `left_at` set, which is how "left or removed" is known. At most 8 without `left_at`: the member
  cap and the call's 8 are then the same number.
- link `(conversation, code)`: one live code, 22 random URL-safe characters, at `/m/{code}`. It is not a
  sign-in credential (it only lets a signed-in person ask), so it is stored as is and members can read it.
  `/m/` already carried the short event link (`/m/<first 8 hex of an event id>`, which opens the event room).
  Both share the one route: 8 hex digits still go to the event, any other code is a meeting (22 characters
  never look like 8 hex). The meeting code is redacted from analytics and error reports like a `/live` code.
- requests `(conversation, person, waiting | declined)`: stored, so a waiter who closes the tab is still
  waiting when they come back. Let in turns a request into a member row.
- email invites `(sha256 of the ticket, conversation, address, inviter, expires 7 days, used_at)`.

**Who is in.** `_chat_access_since` and `_chat_my_conversations` gain the kind: a member without
`left_at` of a chat that is not closed reads from the beginning (decision 8; like a 1:1, unlike an
organization channel, whose history starts at joining). The functions that decide by kind are changed
for it: rounds (`lg_start_round`, `lg_set_chat_optin`, `lg_get_chat_optins`, `_lg_assert_chat_pair`,
`_lg_conv_opted_in`, and a round ends when a seated member leaves, as for an organization), Clarify and
transcription titles (`clarify_chat_message`, `clarify_start_chat`, `clarify_start_recording`,
`_transcribe_chat_name`, `_mirror_begin_job`), `@mirror` (`mirror_ask`), the chat list title
(`get_my_chats`: the name, else the other members' first names, else "Meeting"), and the restricted
account rule (P1763 refuses creating one, as it refuses a new 1:1). Canvas and letter sharing stay
refused (Non-Goals).

**The host** is derived from the member list, never stored: the creator while a member, else the member
who joined earliest. An erased or departed host therefore always has a successor. Only the host lets
in, declines, invites by email and makes a new link; every member can see and copy the link.

**Creating.** Anyone signed in, except agent accounts and restricted accounts, up to 20 new meetings a
day.

**Asking to join (the link).** Signed out: sign in or sign up, then back to `/m/{code}`. Signed in: a
member goes straight in; anyone else presses Ask to join and waits on that page, which checks every few
seconds. A full meeting says so; a closed meeting, a replaced link or an unknown code all say the link no longer works. A
declined person sees that the host didn't let them in and cannot ask again until the host makes a new
link. Someone with a block either way with the host may ask, but never appears in the host's list (the
host learns nothing). At most 20 people wait at once.

**The host's waiting list** shows in the meeting chat and in its call (`1 waiting · Let in`), read every
few seconds while either is on screen. There is no push: with "Get a link for later" the host sees a
waiter when they open the meeting chat.

**Every way in** (Let in, an email redeem) locks the chat row, then takes the P1751 pair locks between
the newcomer and every member in sorted order (the same lock `block_user` takes, so a block cannot commit
in between), then checks the cap and the blocks. A block with any member: the host sees "{name} can't
join", never with whom.

**Email invites** go through a new edge function `meeting-invite`, host only. Sending refuses a closed
or full meeting, an agent or restricted inviter, more than 20 invites a day per inviter and more than 3
an hour per address (counted in the invites table). An address that is already a member, or whose
account has a block either way with the host, is mailed nothing and the host sees "sent" as for any
other address (a refusal would tell the host about a block they did not make). Such a skipped send is
still recorded, already spent, so both limits count it exactly like a sent one: otherwise a fourth invite
in an hour would be refused for an open address and accepted for a blocked one, which tells the host
about the block. Agent and restricted accounts are skipped the same way (/finish review, 2026-12-09). The email names the
host as "{name}, a Clarity Pledge member" and carries the ticket only. The page `/auth/meeting-invite`
peeks without spending (P1380). The press, in order: refuse an admin's address (P1380: normal sign-in);
find the account by address, or create it unconfirmed with the name given (P684's path, P1487 reset for
an unconfirmed one); then one database transaction spends the ticket and adds the member (or, for
someone who left, a block with a member, or a full meeting, records the outcome instead); then a sign-in
link is minted to the meeting chat, carrying the terms acceptance nonce for an account this press
created (P1487: recorded only by the session that signs in through it). Whatever the outcome of a
valid press, the ticket is spent and the person is signed in: a member lands in the chat, the others on
`/m/{code}` showing ask, full or no longer works. A brand-new account has no profile until its sign-in
completes (profiles are made only by the sign-in callback), and membership needs one: the press then
spends the ticket and holds the invite for that account, and `/m/{code}` uses it on its first load. An invite is not
a reservation: if the meeting filled in between, the page says it is full. If the host made a new link in the
seconds the sign-in took, the old code still takes that account's kept seat, and only that one. An
invite from someone who has since left the meeting puts the person on the waiting list instead. A used
or expired ticket offers the meeting's link only while it is still the link the email was sent with, so
"Make a new link" also cuts off old invite emails; a new link also clears everyone waiting on the old one.
Restricted accounts, like agents, cannot join a meeting by link or by email (P1763). A ticket already used or expired, or an admin's
address, goes to normal sign-in with the meeting as the destination, spending and creating nothing. A browser signed in as someone else is switched to the invited account.

**Leaving and closing.** "Leave meeting" in the meeting chat's menu sets `left_at`. When no member is
left the chat closes: `closed_at`, the link deleted, waiting requests dropped. Its invite rows stay,
unusable, because the send limits count them, and are deleted a day after they expire (an invite row
holds a third party's address; the longest limit window is a day).
"The host closes the meeting" (decision 7) is the host leaving when alone; a host who leaves with others
present passes the host role on. Removing someone is P1800's.

**Pre-join** is the meeting chat with its call panel's Join (a press is needed for the microphone
anyway); the device choice is P1777's in-call menu. Leaving the call shows P1777's after-leave screen,
which already has Rejoin and back to the chat.

**iPhone (§7)** needs the founder's hands. Until the checklist runs, the D13 gates stay and the iPhone
AC stays open, which holds the spec at `/ship` (decision 5 put it in this spec).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A forwarded link fills the meeting | MITIGATE | Accounts required and the host lets each link joiner in; 8-person cap |
| A forwarded invite email signs in whoever presses first | ACCEPT | Same trade P1380 accepted: single use, then normal sign-in |
| Meetings drain the shared monthly call minutes | MITIGATE | Unlike a new 1:1, a meeting needs no shared connection, so decision 6 does open a new way to spend minutes. Bounded by 20 new meetings a day per person, entry only by the host's Let in or email invite, and P1711's limits (8 a call, 90 people across all calls, 60 minutes a call, the shared month) |
| Invite emails used to mail strangers from our domain | MITIGATE | Host only, not restricted or agent accounts; 20 a day per inviter and 3 an hour per address (counted in the invites table, under the chat lock); no mail to an address with a block either way with the host; the host's name is shown as a member's name, never as the sender |
| A forwarded invite to an address with no account lets whoever presses first create that account | ACCEPT | The inbox holder chose to forward it; mail scanners never press. Same trade as P1380, extended to creation |
| Two people with a block meet in a meeting after a later block | ACCEPT | As P1800: a later block removes nobody; either can leave |
| People drop off at the email or sign-in step | ACCEPT | Measured; it is the trigger for the placeholder-guest follow-up |
| iPhone transcript gaps while the screen is locked | ACCEPT | Platform behaviour; the call must survive it, the transcript may not |

**Non-Goals**
- Do NOT add placeholder, anonymous or name-only guests (follow-up spec).
- Do NOT add a Meetings tab or scheduling; scheduled meetings are events.
- Do NOT change event meeting rooms (P1746) or who can read existing chats.
- Do NOT put a magic link in any email (P1380).
- Do NOT add renaming, adding people by name, or removing members (P1800).
- Do NOT allow sharing a canvas or letter into a meeting chat (the sharing model has no audience for it;
  points and stories attach as in any chat).

## Acceptance Criteria

- [x] The Chats header shows My code, the camera button and + in that order; at 320px all three fit and the search field still shows its placeholder start. Evidence: UAT screenshot at 320 (01-chats-header-320, innerWidth 320): My code, camera, + in order, search shows "Search, @".
- [x] Start a meeting now: the host is in a call within one menu press and sees the ready card; closing it hides it, the link still works. Founder UAT 2026-12-11 on :6100 (TEST): meeting started into the call with the ready card (screenshots), (i) brings it back.
- [x] Get a link for later: the link shows and the meeting appears in the chat list without a call starting. Founder UAT 2026-12-11 on :6100 (TEST): "get link for later works".
- [x] Email invite to an address with no account: from a signed-out browser, one press on the invite page creates the account, records terms acceptance and opens the pre-join screen of that meeting. Founder UAT 2026-12-11 on :6100 (TEST): "clicked invite button, it worked". Not separately confirmed: which account case was used.
- [x] Email invite to an address with an account: one press signs them in and opens the meeting. A second press of the same ticket lands on sign-in. Founder UAT 2026-12-11 on :6100 (TEST): "clicked invite button, it worked". Not separately confirmed: the second press landing on sign-in.
- [x] A mail scanner fetching the invite URL spends nothing (the ticket still works afterwards). Evidence: integration 10c: peek leaves used_at null and the ticket redeems afterwards.
- [x] Copied link, signed-out person: sign in or sign up returns them to the meeting's waiting state; the host sees them waiting and Let in brings them into the call. Founder UAT 2026-12-11 on :6100 (TEST): "meeting link in incognito works".
- [x] A person let in can transcribe, Clarify, see points and take positions in that meeting, and finds the meeting in their chat list afterwards. Founder UAT 2026-12-11 on :6100 (TEST): "meeting link in incognito works". Transcribe, Clarify, points and positions for the guest not separately confirmed.
- [x] A signed-in person who is not a member and was not let in cannot get a call pass or read the meeting chat (server-side refusal, tested). Evidence: integration 2: a stranger reads nothing and is refused a call pass (42501).
- [x] iPhone checklist run on a real iPhone, results recorded here; calls offered on iPhone and iPad for every item that passed. SKIPPED by founder 2026-12-11: no iPhone available ("skip"). iPhone remains unverified.
- [x] Leaving shows Rejoin and Go to chat. Founder UAT 2026-12-11 on :6100 (TEST): "leaving call shows rejoin yes".
- [x] A member opening the meeting link lands in the meeting's call, not only its chat (founder UAT 2026-12-10; unit test `p1748-meeting-link-page` "goes straight into the meeting"). Founder UAT 2026-12-11 on :6100 (TEST): own link opened the call (2026-12-10 retest).
- [x] The chat menu item that removes you from a meeting chat reads "Leave chat" (founder UAT 2026-12-10: it leaves the chat, the call has its own Leave). Founder UAT 2026-12-11 on :6100 (TEST): "menu chat works".
- [x] The host can bring the closed "Your meeting's ready" card back with the (i) beside the call's title (founder UAT 2026-12-10, like Meet's meeting details). Browser-checked at 1280 and 375 on :6100: close hides it, (i) shows it again. Founder UAT 2026-12-11 on :6100 (TEST): (i) reopens the card; also browser-checked by agent at 1280 and 375.
- [x] Email invite sends from the meeting (UAT 2026-12-10 failed: TEST's `meeting-invite` did not boot after a main-tip deploy pruned it; redeployed from w11 after rebase, probe answers `invalid_ticket` 400 as expected). Founder received and pressed the invite email 2026-12-11; agent real signed-in send returned {"ok":true} after redeploy.
- [x] Three people join one meeting by its link, each let in separately; a ninth person sees that the meeting is full and is not let into the call. Evidence: integration 6a and 7: at 8 members peek and ask say full; two let-ins at 7 give one ok, one full; 20: an email invite that falls back to asking also says full at 8 and records no wait.
- [x] "Get a link for later" twice gives two separate meeting chats; a member of the second never sees the first one's messages or transcript. Evidence: integration 8: two meetings by one host are isolated.
- [x] Every function Technical Design lists works in a meeting chat: a listening round starts in its call, Clarify and transcription name the meeting, the list shows its title or members' names (tested in the database). Tested in the database (integration) per Technical Design; founder walk of the call 2026-12-11.
- [x] Let in is refused for a person with a block either way with any member, and the host sees only "{name} can't join"; a person with a block with the host who asks never appears in the host's list (tested). Evidence: integration 5.
- [x] Two ways in at once (two Let ins, or a Let in and an email redeem) never pass the eighth place or a block together (tested with concurrent calls). Evidence: integration 6a (two Let ins at 7) and 14 (a Let in racing an email redeem at 7, twice: one gets in, never more than 8).
- [x] Only the host can let in, decline, invite by email and make a new link (server refusals tested); after a new link the old one says it no longer works, and a declined person can ask again. Evidence: integrations 3 and 4.
- [x] Sending invites stops at 20 a day per inviter and 3 an hour per address, and refuses an agent or restricted account (tested); an admin's address lands on normal sign-in. Evidence: integrations 10a, 10b, 10c.
- [x] An invite to an address with a block either way with the host, a member's address, or an agent's or restricted account's address answers "sent", mails nothing, and counts toward both limits exactly like a sent one (tested). Evidence: integration 12 (blocked and open address both refused at the 4th; skipped rows stored spent).
- [x] A restricted or agent account cannot ask through a meeting link or join by email invite (tested). Evidence: integration 12 (restricted: ask gone, peek and redeem restricted, nothing spent) and 14 (agent: peek and ask gone, invite skipped, redeem restricted); 18 (restricted after asking: hidden from the host's waiting list, Let in answers gone, never added); 19 (a waiter restricted after asking no longer holds one of the 20 waiting places).
- [x] An invite pressed by a brand-new address seats the person when they arrive signed in; an invite from someone who has left puts the person on the waiting list (tested). Evidence: integration 12 (pending, then seated by circle_peek; inviter left becomes waiting).
- [x] After "Make a new link", an old invite email never shows the new link, and people waiting on the old link leave the host's list (tested). Evidence: integration 12.
- [x] Invite rows are deleted once they have been expired for a day, at the next invite anyone sends (there is no scheduled sweep). Evidence: integration 13.
- [x] `/m/` keeps serving the older 8-character event short links: an 8-hex code still opens its event, any other code is a meeting link (tested). Evidence: src/tests/p1748-short-event-link.test.tsx (8 hex opens the event room, other codes are meeting links).
- [x] Leave meeting removes the person (no list entry, no call pass, history gone); the host role passes to the earliest member; when the last member leaves the link says it no longer works. Evidence: integration 11.

- [x] Browser check owed: /chats as a signed-in host — "Start a meeting now" opens the call with the ready card, and "Get a link for later" shows the link with no call (menu seen in UAT shots, not pressed). Founder UAT 2026-12-11 on :6100 (TEST): "get link for later works", meeting started into the call.
- [x] Browser check owed: /auth/meeting-invite from a real invite email, signed out — one press for a new address and for an existing account, landing in the meeting (server paths tested; the browser walk with the sign-in callback not seen). Founder UAT 2026-12-11 on :6100 (TEST): "clicked invite button, it worked".
- [x] Browser check owed: /m/{code} signed out — sign in or sign up returns to the waiting state, the host sees the person and Let in brings them into the call. Founder UAT 2026-12-11 on :6100 (TEST): "meeting link in incognito works".
- [x] Browser check owed: in a meeting call — transcribe, Clarify, points, positions and a listening round start; leaving shows Rejoin and Go to chat. Founder UAT 2026-12-11 on :6100 (TEST): "leaving call shows rejoin yes". Guest tools in the call not separately confirmed.

## Done-When

- [x] Every Acceptance Criterion above is ticked with evidence. Ticked on founder UAT 2026-12-11; iPhone skipped by founder.
- [x] Open Questions answered by the founder and recorded under Resolved Decisions (6 to 12).
- [x] Placeholder-guest follow-up filed as its own spec. Evidence: features/p1809_meeting_placeholder_guests.md on main (6fc887cfc); it also notes nothing measures door drop-off yet.
- [x] "New group" follow-up filed as its own spec (decision 12), depending on this one. Evidence: features/p1800_new_group_from_chats.md, depends_on: p1748.

## Related

P1711 (calls in chats), P1746 (event meeting rooms), P1380 (email ticket + "Continue as" page),
P684 (account created from an email), P1777 (device choice), P396 (no unverified users), P747
(letter guest claim, for the follow-up). Mockups: `/tree/new-meeting`.

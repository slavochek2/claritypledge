---
status: backlog
type: story
rank: 332
workstream: events
created_date: '2026-11-30'
tags: [calls, meeting-room, guests, invitations, iphone]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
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
redeemed an invite or were let in). Everything the room offers today works unchanged, because every
participant is a signed-in member: call, transcription, Clarify, points, positions, rounds, Session
History, and chatting afterwards. It appears in the chat list for every member. Call limits stay as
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

Reuses P1380's shape exactly (decisions.md 2026-10-02): the email carries an opaque single-use ticket
(only its sha256 stored, service-role only); the link opens an app page that **peeks** without
spending, so mail scanners spend nothing; only the press redeems it.
- **Page:** "{host} invited you to a meeting", the host's photo, a name field if the address has no
  account, **Join**, and at the bottom: "By joining, you agree to our Terms and Privacy Policy"
  (reuse `consent-notice.tsx`).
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
through the phone speaker (no speaker choice on iPhone, `call-devices.ts:88`). If it passes, remove
the D13 gate in `call-provider.tsx`, `use-incoming-call.ts` and `EventMeetingRoom.tsx`; any failing
item is written down with what the person sees, and the gate stays for that case only.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A forwarded link fills the meeting | MITIGATE | Accounts required and the host lets each link joiner in; 8-person cap |
| A forwarded invite email signs in whoever presses first | ACCEPT | Same trade P1380 accepted: single use, then normal sign-in |
| Meetings drain the shared monthly call minutes | MITIGATE | Open Question 1; existing P1746 limits apply |
| People drop off at the email or sign-in step | ACCEPT | Measured; it is the trigger for the placeholder-guest follow-up |
| iPhone transcript gaps while the screen is locked | ACCEPT | Platform behaviour; the call must survive it, the transcript may not |

**Non-Goals**
- Do NOT add placeholder, anonymous or name-only guests (follow-up spec).
- Do NOT add a Meetings tab or scheduling; scheduled meetings are events.
- Do NOT change event meeting rooms (P1746) or who can read existing chats.
- Do NOT put a magic link in any email (P1380).

## Acceptance Criteria

- [ ] The Chats header shows My code, the camera button and + in that order; at 320px all three fit and the search field still shows its placeholder start.
- [ ] Start a meeting now: the host is in a call within one menu press and sees the ready card; closing it hides it, the link still works.
- [ ] Get a link for later: the link shows and the meeting appears in the chat list without a call starting.
- [ ] Email invite to an address with no account: from a signed-out browser, one press on the invite page creates the account, records terms acceptance and opens the pre-join screen of that meeting.
- [ ] Email invite to an address with an account: one press signs them in and opens the meeting. A second press of the same ticket lands on sign-in.
- [ ] A mail scanner fetching the invite URL spends nothing (the ticket still works afterwards).
- [ ] Copied link, signed-out person: sign in or sign up returns them to the meeting's waiting state; the host sees them waiting and Let in brings them into the call.
- [ ] A person let in can transcribe, Clarify, see points and take positions in that meeting, and finds the meeting in their chat list afterwards.
- [ ] A signed-in person who is not a member and was not let in cannot get a call pass or read the meeting chat (server-side refusal, tested).
- [ ] iPhone checklist run on a real iPhone, results recorded here; calls offered on iPhone and iPad for every item that passed.
- [ ] Leaving shows Rejoin and Go to chat.
- [ ] Three people join one meeting by its link, each let in separately; a ninth person sees that the meeting is full and is not let into the call.
- [ ] "Get a link for later" twice gives two separate meeting chats; a member of the second never sees the first one's messages or transcript.

## Done-When

- [ ] Every Acceptance Criterion above is ticked with evidence.
- [x] Open Questions answered by the founder and recorded under Resolved Decisions (6 to 12).
- [ ] Placeholder-guest follow-up filed as its own spec.
- [ ] "New group" follow-up filed as its own spec (decision 12), depending on this one.

## Related

P1711 (calls in chats), P1746 (event meeting rooms), P1380 (email ticket + "Continue as" page),
P684 (account created from an email), P1777 (device choice), P396 (no unverified users), P747
(letter guest claim, for the follow-up). Mockups: `/tree/new-meeting`.

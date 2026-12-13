---
status: all-done
type: story
rank: 403
workstream: clarity-chat
created_date: '2026-12-09'
tags: [clarity-chat, meetings, p1748]
disclosure: public
depends_on: p1748
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 189fb12f946e718df54e65760e5282cafbb565afe6535c7000600bf2124eec65
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-11
---

# P1820: Meetings start and fill like Google Meet

## Problem

**Situation:** P1748 (built, unshipped, at UAT) adds a camera button to the Chats header. It opens a small white
dropdown with "Start a meeting now" and "Get a link for later". Start now creates the meeting chat, opens it, and
then starts its call, which shows a "Your meeting's ready" card with a full-width "Invite by email" button. Get a
link for later shows a "Meeting link" dialog with Invite by email and Make a new link. The only way to bring
someone in is to type their email or send the link.

**Complication:** The founder's first UAT pass, 2026-12-09, with Google Meet screenshots side by side:

> "first the meeting starts in chat. That's weird. When I click a meeting for later, I just need a meeting. I think
> we should orient ourselves towards how Google Meet does it. And when I click … new meeting, maybe we should gray
> out the rest … and put it centrally like so I can decide meeting now or later. … this white menu is not very
> visible. And then when it starts, maybe any meeting when it starts, it should show as well. So it's not only for
> start now and later. It's also for any meeting I can add people. … I would reuse exactly what we have … forms for
> inviting people like email selectors … and icons … like in google meet. I would try to be as close to google meet
> as possible."

Screenshot notes, verbatim: on our ready card "ugly.."; on Google's menu "better icons! lets copy all ; and better
wording?"; on Google's later dialog "no need to invite for later meetning.. COPY!"; on Google's ready card "copy!
start meeting, not chat.. show it exactly as here!"; on Google's Add people dialog "copy!!"; on our Invite by
email error "doesnt work?".

**Question:** How do New meeting, the two meeting dialogs and adding people work, as close to Google Meet as our
product allows?

## Appetite

Blast radius: medium. It touches the P1748 screens, the call screen's people panel, and one new server function
that adds a person to a meeting. Reversibility: high (UI plus one additive migration; nothing reads the new
function but this UI). Decision density: low. The founder settled the direction ("copy"); one label is open (UI
Contract).

## Solution

Copy Google Meet's flow and words wherever our product has the same thing. Built on P1748's branch and shipped with
it, because every screen here is a P1748 screen that has not shipped yet.

### 1. New meeting: a centred choice over a dimmed screen

The camera button (now a camera with a plus, Google's "new meeting" icon) opens a centred dialog over a dimmed
background, on every screen size, never a dropdown. Two rows, each with its icon:

- link icon: **Create a meeting for later**
- plus icon: **Start an instant meeting**

Google's third row (Schedule in Google Calendar) has no counterpart here and is left out.

### 2. Create a meeting for later: just the link

Creates the meeting (one meeting is one chat, P1748) and shows **Here's your joining information**, with the
line "Send this to people that you want to meet with. Make sure that you save it so that you can use it later,
too." and the link with its copy button. Nothing else: no invite, no new link, no call, and the screen behind
does not move. (Make a new link stays where it is today, in the chat's ⋮ → Meeting link; only this first dialog
drops it.)

### 3. Start an instant meeting: straight into the call

The call starts as soon as the meeting exists, before the chat is opened or the chat list refreshed, so the call
screen (its joining state) is the first thing seen after the choice; the chat opens behind it (Minimise shows it,
as for every call). While the meeting is being created the choice dialog shows its row busy. If creating fails:
the existing toast, and the dialog stays. If the call fails to start: the existing toast, and the meeting chat is
open so Call can be pressed again.

### 4. "Your meeting's ready" for any meeting the host starts

New behaviour: today it shows only after Start a meeting now. It shows to the host whenever they are in their
meeting's call, however the call started (Start an instant meeting, the chat's Call button, joining a call another
member started). Closing it hides it until the host leaves that call; their next call shows it again. Layout and
words as Google's: a floating card at the bottom left over the call on a computer, above the controls on a phone.
The waiting list (P1748's "1 waiting · Let in") stays where it is, centred above the controls; the card sits to
its left and never covers the controls.

- **Your meeting's ready** and a close button
- **Add others** (person-plus icon), a compact pill, not full width
- "Or share this meeting link with others that you want in the meeting"
- the link with its copy button
- shield icon: "People who use this meeting link must get your permission before they can join."
- "Joined as {your email}" (the signed-in account's email; the line is left out when there is none)

### 5. Add people

One dialog, opened from **Add others** on the ready card, from **Add people** at the top of the call's People
panel, and from an **Add people** button inside the chat's ⋮ → Meeting link dialog, where it replaces Invite by
email. That dialog keeps the link and Copy for every member and Make a new link for the host. All three Add people
entries are host only, like every other way in (P1748).

- Title **Add people**, an **Invite** tab heading (person-plus icon), a field **Enter name or email**.
- **Suggestions:** the people New message already lists (same search, same people: shared groups, events,
  partnerships), each with avatar, name, the shared label and a checkbox. People already in the meeting show
  **In meeting** and cannot be chosen.
- Text shaped like an email adds a row **Invite {email}** with its own checkbox; choosing it sends P1748's
  email invite.
- **Add** (one primary button, shown once something is chosen) adds the chosen people one at a time, in the order
  shown, then sends the chosen emails. People added become members at once: the meeting appears in their chats
  and they can join its call. Anyone refused, for any reason including a full meeting or the daily limit, is named
  in one line, "{name} can't be added"; an email that fails shows P1748's invite message for that failure. Whoever
  went through leaves the selection (a person now shows In meeting). The dialog closes when everything went
  through and stays open, with the lines, otherwise.
- Suggestions still list people who would be refused: hiding them would reveal a block (P1800). The refusal comes
  on Add.

### 6. The server side of adding

A new host-only function adds one person to a meeting. It takes the same locks, in the same order, as Let in
(the chat row, then the pairs), and applies P1748's guards plus P1800's adding rules (2026-12-08, P1800 Solution):

- only someone the host could message directly today (`can_message_profile`);
- never the admin (that check returns true for the admin, so it is refused explicitly), an agent, or an account
  that may not join meetings (`_circle_barred`, restricted accounts, P1763);
- refused when a block exists between the person and any member, without saying who;
- refused for someone who left; they come back by asking with the link, as an email invite already sends them;
- refused when the meeting is full;
- each person added who has no direct chat with the host counts toward the host's 20 new chats a day, counted
  once per person per 24 hours, under the same per-host lock the 1:1 paths take, so adding several at once cannot
  pass the limit.

A member added this way is recorded with its own way in ("added") and who added them. Every refusal reaches the
host as the same "can't be added".

## Invariants

- No way in puts two people who have blocked each other into one meeting, and no refusal says who blocked whom
  (2026-12-08 [product], P1800).
- Only the host adds, lets in, invites or makes a new link; the server refuses everyone else (P1748).
- Everyone in a meeting has an account; nothing here adds a guest without one (2026-12-08 [product]).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Adding a person without asking them | ACCEPT | Same reach as starting a 1:1 with them (P1751); they can leave. Google does the same. |
| Add as a way around the 20-a-day limit | MITIGATE | Counts as P1800 rules |
| Email invites still fail on TEST | DEFER | The invite function is not deployed on TEST (P1813's functions occupy it); unblocked when P1813 lands, or by the founder's call |
| Ready card covers the speaker's tile on a small laptop | MITIGATE | Closable; it sits at the edge, as Google's |

**Non-Goals**
- Do NOT ring added people's phones or show an incoming call to them. They see the meeting in their chats.
- Do NOT add Schedule or calendar invites.
- Do NOT change who may create a meeting, the cap of 8, the link, the waiting list or Let in.
- Do NOT change New message, New group (P1800) or non-meeting group calls.

## UX Notes

- **Loading:** suggestions use New message's loading, retry and timeout states.
- **Empty:** no match and not an email → "No one found. Type an email to invite someone new."
- **Error:** create fails → the existing toast; add fails → the per-person line; nothing half-added is hidden.

## UI Contract

| Element | Value |
|---|---|
| Header button label | New meeting |
| Choice rows | Create a meeting for later · Start an instant meeting |
| Later dialog title | Here's your joining information |
| Later dialog line | Send this to people that you want to meet with. Make sure that you save it so that you can use it later, too. |
| Ready card title | Your meeting's ready |
| Ready card button | Add others |
| Ready card share line | Or share this meeting link with others that you want in the meeting |
| Ready card permission line | People who use this meeting link must get your permission before they can join. |
| Ready card account line | Joined as {email} |
| Add dialog title / tab / field | Add people · Invite · Enter name or email |
| Member badge | In meeting |
| Email row | Invite {email} |
| Add button | Add `[FOUNDER DECISION: label — Google's says "Send email" because it only emails; ours also adds people directly. Default "Add".]` |
| Refusal | {name} can't be added |

## Acceptance Criteria

- [x] New meeting opens a centred dialog over a dimmed screen with the two rows and their icons, on a phone and a computer. Browser, 2026-12-09: desktop, 375px and 320px (320 wraps the first row's label to two lines); unit `p1748-meeting-new` (dialog, not a menu).
- [x] Create a meeting for later shows only the joining information and the copyable link; no call starts and the screen behind stays put. Browser at desktop and 320px; unit asserts no call, no navigation, no Add people or Make a new link.
- [x] Start an instant meeting shows the call screen without the chat appearing first. Browser at desktop and 375px after the fix (the screen used to minimise on the route change, P1711 D24); unit order create → open chat → start, and `p1711-call-screen` pins the opening-move exemption (1.5 s, the call's own chat only) with a control and a late-move case.
- [x] The host sees Your meeting's ready, with the contract's words, whenever their call in a meeting starts, including a call started later from the chat; closing it hides it until the next call. Browser (desktop bottom-left, 375 above the controls); unit: shown without any marking, closed stays closed across a minimise, back after the call ends.
- [x] Add others on the ready card, Add people in the call's People panel, and Add people in the chat's Meeting link dialog all open Add people for the host; a member who is not the host sees none of the three, and still sees the link and Copy. Browser: ready card and People panel; unit: all three for the host, none for a member, the link still shown.
- [x] Choosing a suggested person and pressing Add makes them a member: the meeting appears in their chats and they can join its call. Browser: a TEST person added, row `way='added'` with `added_by` on TEST; integration `p1820-meeting-add-person` case 1. Reading the chat and the call pass for members are P1748's tested member rules; not looked at from the added person's own screen.
- [x] People already in the meeting show In meeting and cannot be chosen. Browser after adding; unit.
- [x] The server refuses adding for a non-host, a blocked pair, someone who left, a full meeting, the admin, an agent, a restricted account, someone the host could not message, and a host past 20 new people today; each refusal reaches the host as "{name} can't be added" while the others chosen go through. Verified against TEST (integration, 7 passed): non-host, block with a member, left, restricted host, stranger, admin; unit: every refusal's text and partial success. Owed: database cases for full, the daily limit and an agent target. SKIPPED by founder 2026-12-11 ("skip - dont want to do it"): full, daily limit and agent cases stay untested.
- [x] A typed email shows Invite {email}; choosing it and pressing Add calls the P1748 invite and shows its result or failure message. Browser: the row shows; unit: sent, failed, Enter chooses it. `[post-deploy]` The email arriving is verified once the invite function is on TEST or prod.

## Known Limitations

- The 1:1 paths (`start_dm` and six others across P1512, P1545, P1556, P1650, P1751) count only direct chats, so a host can add 20 people and still start 20 direct chats in a day: 40 new contacts, not 20. Adding counts both. Closing it means redefining those shared functions; left for a decision (found in /finish round 1).
- A person added by the host who later leaves and comes back by link keeps `added_by`; harmless, the daily count reads `way = 'added'`.
- Add people ignores a typed email that was not chosen when Add is pressed with someone else chosen (/finish round 3, written down).

Browser check owed: Add people at 375px and 320px (the browser tab was blocked by another extension's frame mid-check; it was seen at desktop).

## Related

- P1748 (the meetings this changes), P1800 (New group, whose adding rules this follows), P1751 (who you can message).

## Post-ship note

- 2026-12-14 (P1830): the meeting link page and a call checked on a real Android phone (Galaxy S25 Ultra, Chrome 159, production build against TEST). Every main button, including Cancel on the waiting page and Leave in the call, sits inside the visible area (644 px of a 700 px `100vh`).

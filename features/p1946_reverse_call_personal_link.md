---
status: week
type: story
rank: 467
workstream: clarity-chat
created_date: '2026-12-28'
tags: [calls, invitations, links, email]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1946: Reverse call: a link I send you lets you ring me

## Problem

**Situation:** A one-to-one call already rings the other person: in the open site, in the Android app with the phone
locked, and as a banner in a browser that turned alerts on (P1711, P1738, P1812). It works only between two people who
already share a one-to-one chat.
**Complication:** No link the founder sends says "ring me". A meeting link does not ring the host (P1738 D9: only
one-to-one chats ring), so the person waits and the host finds out only while looking at the app. My code (P1556) comes
closest: it opens a chat that has a Call button, but it is one permanent link for everybody, says nothing about calling,
and cannot be switched off for one person. A member the founder already chats with cannot be sent a call invitation by
email.
**Question:** How can one person I chose press one button, whenever they open my link, and make my phone ring?

> Founder, verbatim: "this is what I call reverse call... a spontaneous way for them, when they join it could be a call
> for me... that might enable some virality."

**Example.** I send a link to a friend on WhatsApp on Monday. On Thursday they open it, see my name and "Let's try the
listening exercise", log in, and press "Call". My phone rings.

It is also meant to become the last step of a redesigned `/prepare` (its own spec, not written): a person learns to
check understanding, then invites somebody to try it with.

## Appetite

- **Blast radius:** high. It lets a new person make a phone ring, and the email button signs somebody in.
- **Reversibility:** medium. Links can all be switched off on the server; an email that was sent cannot be recalled.
- **Decision density:** many. See Founder Decisions.

## The main flow, in plain words

1. **I make a link.** In New message I choose "Invite someone to call me", type who it is for (only I see that) and, if
   I want, one line on what it is about. The same panel tells me whether any device of mine can ring right now.
2. **I send it myself**, on WhatsApp or anywhere else.
3. **They open it.** They see my photo, my name and my line. Nothing rings.
4. **They log in or sign up** if they are not logged in, and come back to the same page.
5. **They press "Call <my name>".** My devices ring as in any one-to-one call. From now on the link is theirs: nobody
   else can use it.
6. **I answer**, and we talk. **If I don't**, they see "No answer" and are in our chat, where they can write to me. I get
   an email saying who called.

For a member I already chat with: in that chat I choose "Invite to call". They get an email with one button. It opens
the same page; pressing Call there signs them in and rings me.

## Solution

**The smallest version (question 1): yes.** A "Call <name>" button on the page a personal link opens, using today's
one-to-one ringing unchanged. No ringing for meetings, no new ringing screen, no change to `chat_call_ring`.

### Part A: the one-person link

1. **A new kind of link**, `/call/<token>`, separate from the permanent personal code (P1556). It belongs to one sender
   and is bound to at most one other account, once: if that account is deleted, the link is dead, not free again. A sender
   can have several links. The token is stored as personal codes are, in a table no client can read, so the sender can
   copy the link again.
2. **Opening it only shows the page.** Opening, reloading, a link preview or a mail scanner rings nobody, opens no chat and
   uses nothing up. The page shows the sender's name and photo, the optional line, and one main action.
3. **The first press binds it (question 2).** The order is: the microphone is allowed; the server binds the link and opens
   or reuses the one-to-one chat; then the call rings through the existing path, as a voice call. Binding and ringing are
   two separate steps on the server. A refused microphone binds nothing. A refused ring leaves the link bound and the
   person in the chat. No email or phone number of the other person is ever asked for.
4. **Checks before binding.** The server refuses a guest, an agent account, a restricted account on either side, a demo
   account calling a real one, a blocked pair, the sender's own press, and a caller who has already started 20 new chats
   in 24 hours. A refusal leaves the link unbound and creates no chat.
5. **The sender sees who used it.** A list of their links shows the private label, the account that used it with its
   @handle, the expiry date, "Copy" and "Turn off". "For Sam", used by @somebody-else, is how a wrong person shows.
6. **Limits (question 4).** A link works until it expires, counted from the day it was made, or is turned off. It can ring
   any number of times inside the limits calls already have: 5 unanswered rings per person per chat in 15 minutes
   (P1805) and 6 different calls in 5 minutes. A limit per link would protect nothing, because the same person can press
   Call in the chat. A sender can make at most 20 links in 24 hours, the number already used for new chats. Turning a
   link off does not end a ring already going; blocking acts as it does today.

### Part B: the invitation email from a one-to-one chat

7. The chat menu gets "Invite to call", with the same optional line. The link is bound to the other person in that chat
   from the start. The server looks their address up; the sender never sees it. With no usable address, the item says the
   person cannot be invited by email.
8. The email's button opens `/call/<token>?ticket=<ticket>`. The ticket is separate from the link, stored only as a hash,
   and is never a sign-in link (P1380). It works once and for 7 days, as meeting invitations do (P1748). After that the
   link still works for that account, with an ordinary login.
9. The page names both sides before the press: who is inviting, and which account the press signs in. **One press** then
   spends the ticket, signs that account in on the page and rings, without a reload (as
   `letter-response-confirm-page.tsx` signs people in today). If the ring fails after the sign-in, the page shows Call again.
   A page that has just loaded never rings by itself.
10. If the browser is already signed in as the invited account, the press only rings. If it is signed in as **another**
    account, the page says the invitation is for a different account, and the press is not offered: no account is swapped
    and the ticket is not spent.
11. A ticket signs nobody in when it is used or expired, when its link is off or expired, when either side has blocked the
    other since it was sent, when the account's address has changed, or when the account is an administrator, an agent or
    restricted. Those people log in the ordinary way or see the dead-link page.
12. Limits as for meeting invitations: 20 a day per sender, 3 an hour per address. A person who has blocked the sender is
    mailed nothing, and the sender sees the same as for a sent one: same answer, same row in the list, same count towards the
    limit. The email is registered as its own kind in the same change (decisions.md, the P1815 entry on `meeting-invite`).

### Both parts

13. **The line "What's it about?"** is written by the sender, at most 100 characters, plain text. The other person sees it on
    the page; the sender sees it on the in-page ringing card. The card is drawn at once and the line is added when it has
    been read: the newest working link I made for this caller, and only until we have had one answered call since it was
    made, so it does not appear on later, unrelated calls. The ringing function does not change. The phone's own ringing
    screen takes its words from the installed app (`CallRing.java`), so showing the line there needs an Android release (F6).
14. **The sender's own device (question 6).** The panel that makes a link says in one line what happens when ClarityPledge is
    closed: a phone can ring, only a browser alert can show, or nothing. It uses the same rules the ring itself uses for
    phones and browsers, so a signed-out phone or a messages-only phone does not count. It points to Settings and asks for
    no permission: P1816 owns every such ask.
15. **An unanswered call tells the sender.** Today a missed call leaves a line in the chat, and a notice only on a phone or
    browser that was already being rung. No email is sent. New: one email when the person a link of mine is bound to calls
    me and the call ends as missed, cancelled by them, or busy. Not when I declined. It keeps working after the link has
    ended, because their Call button does.
    - **What it says about my devices** is only what is known: "One of your devices rang" when a device confirmed it, "You were on
      another ring" for busy, otherwise "We can't confirm that any of your devices rang". Browser alerts never confirm.
    - **It is not sent** if I have opened the chat since, muted or archived it, blocked the person, or turned message emails
      off. At most one per caller per hour.
    - **How it is sent:** claimed once per call on the alert job's existing 5-minute tick, but outside its rules: that job
      skips call lines, waits days between emails, and has a global ceiling of 20 a day (P1810). This email has its own
      ceiling of 20 a day for everybody together, and its own off switch.
16. **Names and lines in emails** pass through the guards message alerts already use (`shownName`, `defangLinks`).
17. **One server switch** turns off all links and invitations at once. Off, every link page reads as a dead link.

### What each person sees (questions 3 and 5)

| Situation | The person calling | The sender |
|---|---|---|
| Not answered in 45 seconds | "No answer", then the chat, where they can write or call again | Missed call line; the email in 15 |
| They give up before that | The chat | Cancelled call line; the email in 15 |
| Sender is already talking in another call | Rings as usual, then "No answer" | A card with "End and accept"; the email if unanswered |
| Sender is being rung, or is ringing someone, in another chat | "Busy" | Unread call line; the email in 15 |
| Sender declines | "Call declined" | No email |
| No device can ring | Stays on "Calling…", then "No answer". Never told why | The email, saying we can't confirm a device rang |
| Either has blocked the other | Logged in: "This link no longer works", the same words as for a dead link | Nothing |
| Link expired, turned off or unknown | "This link no longer works" | Nothing |
| Too many tries, or their call hours are used up | Today's messages, in the chat, where they can write | Nothing |
| They already started 20 new chats today | "Try again tomorrow". The link stays unused | Nothing |
| Calls are off for everybody, or the shared monthly minutes are used up | Today's message, in the chat | Nothing |
| Forwarded before anyone pressed Call (F12) | The first logged-in person who presses gets it | Sees that person's name while it rings and in the list; can turn it off or block |
| Forwarded after | Logged out: only "Log in to continue", so nobody signs up for nothing. Logged in: "This link was made for someone else". No ring, no chat | Nothing |
| Invitation email forwarded before it was used (F3) | Whoever presses first is signed in as the invited member | The call seems to come from the invited member |
| Not logged in, or a meeting guest | Name, photo, line, sign up and log in. No ring until they have an account | Nothing |
| On an iPhone or iPad | F1 | F1 |

## Founder Decisions

Recommendations are the drafting agent's. Nothing here is decided until the founder says so.

| # | Question | Recommendation |
|---|---|---|
| F1 | `[FOUNDER DECISION: iPhone]` One-to-one calls are switched off on every iPhone and iPad (P1711 D13); the check that would switch them on was skipped for lack of a phone (P1748, 2026-12-11). So nobody can press Call there | Ship with "Message <name>" on those devices, in both parts, saying calls are not available there yet. It binds the link and opens the chat exactly as Call does, without ringing. Run the iPhone check as its own work |
| F2 | `[FOUNDER DECISION: the chat stays open]` After one call the two share a chat with a Call button. Turning the link off or letting it expire does not remove that button. Only blocking does | Accept: the link is an introduction. Say so where the link is turned off |
| F3 | `[FOUNDER DECISION: email as proof]` An existing member must be logged in to the invited account, and pressing the button in the email counts as proof | Yes. The cost: if they forward the email before using it, the next person can press and be inside the member's whole account, messages included. Meeting invitations already carry this risk today. The page names the account first. The other choice is an ordinary login after the button: safer, one more step |
| F4 | `[FOUNDER DECISION: others]` A guest or a different account gets today's normal way in, with no ring | Yes. For a personal link that means sign up or log in for a guest, and a plain refusal for a different account, because opening a chat would hand them a Call button |
| F5 | `[FOUNDER DECISION: my code and handles]` "Public links never ring" is true of the links, but My code and an exact @handle (P1556, P1751) already open a chat with a Call button, so any member can ring any other member today | Leave as is here. If it is unwanted, it needs its own spec: it changes every one-to-one chat |
| F6 | `[FOUNDER DECISION: the line]` One optional line, "What's it about?", shown to the invited person and on the ringing screen. No full agenda | Yes, on the page and the in-page card now; on the locked phone with the next Android release |
| F7 | `[FOUNDER DECISION: email from a chat]` An existing member can be invited by email from a one-to-one chat | Yes, built after Part A |
| F8 | `[FOUNDER DECISION: lifetime]` How long a link works | 30 days, because people "open it later" |
| F9 | `[FOUNDER DECISION: missed-call email]` The email in Solution 11, for calls from link holders only | Yes. Without it a missed reverse call is easy to never notice |
| F10 | `[FOUNDER DECISION: who pays]` The caller's plan pays for the call (P1892): on Free, the invited person's 5 hours a month and 45 minutes a call | Accept: a second rule for link calls would confuse both people |
| F12 | `[FOUNDER DECISION: first press wins]` A WhatsApp link cannot know who you sent it to, so the first logged-in person to press Call becomes "the person". If it was forwarded first, that is somebody you did not choose | Accept. You see their name while it rings, and can turn it off or block |
| F13 | `[FOUNDER DECISION: night]` A link can ring at 3 in the morning. Calls have no quiet hours today | Accept: the phone's own Do Not Disturb decides. Quiet hours would be a setting for all calls |
| F11 | `[FOUNDER DECISION: copy]` Every label, message, subject line and the feature's name | Written as placeholders in UI Contract |

## Invariants

- Opening a link never rings, binds or creates anything. Only a press by a logged-in, non-guest account does.
- A link rings only its own sender, and only for the one account it is bound to.
- For a logged-in person, and for any email ticket, a refusal caused by a block reads exactly like a dead link. (Opened signed
  out, an unused link still shows the sender, as personal codes do today.)
- The server decides who may ring. The page never receives a profile id from a link.
- The link is a secret: `/call/` joins the redacted paths in `url-token-redaction.ts` and its copy in `index.html`, with
  no session recording and no referrer. The ticket travels as `ticket=`, which is already redacted.
- The private label is never returned to anyone but the sender.
- A sign-in link never travels in an email (2026-10-02, P1380).
- A phone registered for messages only never counts as a device that rings (2026-12-26, P1930).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The wrong person presses first | DEFER | F12 |
| A forwarded invitation email signs a stranger in to a member's account | MITIGATE | One use, 7 days, a human press, the account named first, the refusals in Solution 11. The rest is F3 |
| The page works and the sender's phone stays silent, because few devices can ring | MITIGATE | The line in the panel and the email after a missed call. Getting devices set up is P1816 |
| Two simultaneous presses, or a link press crossing a code or handle press, deadlock or make two chats | MITIGATE | Binding uses the lock order of `redeem_contact_code` and `start_dm_by_handle`, and is finished before the ring takes its own lock |
| The private label holds a real person's name | MITIGATE | Only the sender can read it. A daily job deletes the label, the line and the token 30 days after the link ends, and keeps the dates and the two accounts, which the falsifier needs. Deleting an account removes its links at once. The privacy page is updated in the same change |
| "This might enable some virality" | ACCEPT | UNTESTED. The last growth loop of this kind was retired (2026-06-02). Falsifier below |

**Falsifier** `[FOUNDER DECISION: numbers]`: of the first 10 links made, fewer than 3 are used to press Call within 14 days, so
the link does not get people calling. Of the first 10 who press Call, none makes a link of their own within 30 days, so
there is no spread. Both are read from the links table.

**Non-Goals**

- Do NOT ring anyone from a meeting, group, event or public link.
- Do NOT ask anyone to install the app or allow notifications (P1816).
- Do NOT add meeting names, an agenda or scheduling (P1852: the calendar owns scheduled meetings).
- Do NOT redesign `/prepare`. The link panel only has to be openable from another page with its line filled in.
- Do NOT change `chat_call_ring`, its limits or who pays.
- Do NOT turn calls on for iPhone here (F1).

## Alternatives Considered

| Option | Why not |
|---|---|
| Send My code as it is today | Works already, and needs nothing built. But the page is about messaging, Call is a second step after the chat opens, it is the same link for everybody, and it cannot be switched off for one person |
| Ring the host of a meeting when someone waits | Reverses P1738 D9, and a public meeting link would then ring |
| Make My code ring directly | One permanent link for everybody is a public link the moment it is posted |
| Bind the link to an email or phone number typed by the sender | The founder does not know it on WhatsApp, and it stores a third party's address |
| Ring when the page opens | Ruled out by the founder; link previews would ring too |
| Let guests ring | Ruled out by the founder; guests are refused everywhere outside their meeting (P1809) |

## UX Notes

- **Loading:** the page shows its loader until the server has answered; Call never appears and then turns into a refusal.
- **Signed out:** sender, line, sign up, log in. After login the person is back on this page and must still press Call.
- **Own link opened by its sender:** a preview saying it is their link, with no Call.
- **Microphone refused, or connection lost:** today's call messages. A press that failed to reach the server binds nothing.
- **The page has one main action**, as the connect page does (2026-11-06, P1556).

## UI Contract

All strings are placeholders (F11).

| Place | Text |
|---|---|
| New message row | "Invite someone to call me" |
| Panel fields | "Who is it for? Only you see this" and "What's it about? (optional)" |
| Device line | With ClarityPledge closed: "your phone can ring." / "only a browser alert can show." / "nothing can ring. We'll email you if they call." |
| Page button | "Call <first name>", filled blue, at least 44 px high |
| Email page, above the button | "You'll be signed in as <invited name>" |
| Refusals | "This link no longer works" / "This link was made for someone else" |
| Turn off | "Turn off this link? <name> can still call you from your chat. To stop that, block them." |
| Missed-call email | "<name> tried to call you" |

## Acceptance Criteria

- [ ] I can make a link in New message, copy it again later, and see it in my list with the name I gave it.
- [ ] A person who opens the link sees my name, photo and line, and none of my devices rings.
- [ ] After they log in or sign up from that page they are back on it, and pressing Call rings my locked Android phone.
- [ ] The ringing card on the site shows my line under their name; after one answered call it no longer does.
- [ ] A second account that opens a used link is told it was made for someone else, and can neither ring me nor open a chat.
- [ ] A signed-out person and a meeting guest are offered sign-up and login, and no Call button.
- [ ] After I turn the link off, or it expires, the page says it no longer works.
- [ ] A logged-in person I blocked sees the same words as for a dead link.
- [ ] When I do not answer, or the caller gives up, they land in our chat and I get an email naming them. When I decline, I get none.
- [ ] With no device set up, the panel says so before I send the link.
- [ ] From a one-to-one chat I can send an invitation by email. Its page names the account; one press signs that person in and rings me.
- [ ] Opening that email while signed in as somebody else swaps no account and offers no Call.
- [ ] On an iPhone the page has a working "Message" button and says calls are not available there (follows F1).

## Done-When

- [ ] Two accounts pressing Call at the same moment: exactly one is bound and one chat exists. The same for a link press crossing a My code press and a handle press by the same pair. Shown by two-session database tests.
- [ ] Opening the page 10 times, and a request by a mail scanner, change no row in links, tickets, chats, calls, accounts or sessions.
- [ ] A guest, an agent account, a restricted account on either side, and a demo account calling a real one are each refused by the server; the link stays unbound and no chat is created.
- [ ] For a pair blocked in either direction, the signed-in page read, the press, and the ticket's read and press each return the same body and status as an unknown link.
- [ ] Every refusal in Solution 11 signs nobody in and leaves the session table unchanged, one test each.
- [ ] The bound account deleted: the link cannot be bound again. The sender deleted: label, line and token are gone.
- [ ] The caller cannot read the private label through any table or function.
- [ ] A test feeds a `/call/<token>` address through both redaction copies and finds no token left; it fails with the new path removed.
- [ ] The limits hold: the 21st link in a day, the 101st character, the 21st invitation, the 4th to one address in an hour, the second missed-call email in an hour, and the 21st that day are each refused or held.
- [ ] Each stop condition and each of the three device wordings in Solution 15 has a test, and so does each end reason that sends or does not send.
- [ ] The clean-up job removes label, line and token from a link that ended 31 days ago and leaves one that ended 29 days ago.
- [ ] The page is checked at 320 px, 375 px and desktop, and Call is reachable on a real Android phone (`scripts/phone-check-android.mjs`, P1830).
- [ ] One real reverse call on TEST between two people's devices, with the phone locked, recorded in this spec.
- [ ] The privacy page describes the link, the label, the line and the two emails.

## Cost Budget

One link's life: made once, opened 3 times, one login, called twice (one unanswered, one answered for 45 minutes), plus one
email invitation. Requests are database or function calls; the two calls' own traffic is unchanged and not counted.

| Measure | Per user (one link) | Per hour | Per test run |
|---|---|---|---|
| Requests | make 1 + device check 1 + list 2 + page reads 3 + read after login 1 + bind 2 x 1 + line on the card 2 x 1 + send invitation 1 + ticket read 1 + ticket press 1 = 15 | 0 without a press | about 30 test cases x 5 = 150, and 4 test accounts made and deleted |
| Egress (bytes) | 15 x about 1 KB = 15 KB | 0 | 150 x 1 KB = 150 KB |
| Log lines | 15 + 1 missed-call email = 16 | 12 ticks x 1 existing line: no more than today | 150 |
| Email | invitation 1 + missed call 1 = 2 | at most 1 per caller | 0: sending is stubbed |
| Call minutes | 1 x 45 min x 2 people = 90. An unanswered call uses 0: nobody connects before Accept (P1711) | 120 while two people talk | 0: no real call |

Each incoming one-to-one call from anybody also adds 1 read for the line.

- **Fits the plan limit today?** Calls: LiveKit's Build plan is 5,000 participant-minutes a month, and our own guard refuses
  new calls at 4,500: 4,500 / 90 = 50 such calls, shared with every other call. Email: 100 a day on the free Mailgun plan,
  shared with event mail, alerts and TEST; the missed-call email can take at most 20 of them. At 10 links a month: 900
  minutes and 20 emails. Fits; the current remainder is read at build time and kept private.
- **Fits at 10x?** Email yes: 200 a month, inside the daily ceilings. Call minutes no: 100 links x 90 = 9,000.
- **Upgrade:** LiveKit's Ship plan, from $50 a month with 150,000 minutes (registry row, read 2026-11-17).
- **No new timer** except the daily clean-up, one statement a day. The email uses the existing 5-minute tick.

## Pre-deploy Checklist

- [ ] Migration applied on TEST, with its function grants checked.
- [ ] The email sender for Part B and the missed-call email deployed on TEST; it uses the mail credentials already set for `meeting-invite`, and no new secret.
- [ ] Both email kinds registered before the first send.

## Unverified

- That an iPhone can open the page and message the sender without trouble. No iPhone has been tested.
- How WhatsApp's own browser treats login and the microphone on Android.
- Delivery of a ring to the sender's phone through this path. Nothing was tested live for this spec.

## Related

- P1556 personal code · P1751 message by handle · P1711 one-to-one calls · P1738 Android ringing · P1812 browser alerts ·
  P1930 message-only phones · P1748 meeting links and email invites · P1809 guests · P1825 admission · P1805 ring limits ·
  P1892 who pays · P1816 asking for alerts and installs (open)

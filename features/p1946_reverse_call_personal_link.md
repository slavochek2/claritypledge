---
status: in-progress
type: story
rank: 467
workstream: clarity-chat
created_date: '2026-12-28'
tags: [calls, chat, email]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 74e3e0a2502a13431a3ddaf1d85d96ce7e2e382decf3e8d275d5b26a9b1c1222
spec_review_vendors: [gemini, openrouter]
---

# P1946: Request a call: ask someone in a chat to ring me

Rewritten 2026-12-29 on the founder's decisions. The first version (a personal link anyone could be sent, with its own page
and sign-in email) is in this file's history, commit `f8e1ab44c`.

## Problem

**Situation:** In a one-to-one chat either person can press Call and the other's devices ring (P1711, P1738, P1812).
**Complication:** Nothing asks the other person to call, and a missed call alerts nobody unless a device was
ringing at that moment. The founder works around it: on 2026-12-27 they sent a member a meeting link with "Feel free to join
the meeting and ping me via e.g. a whatsapp call". A meeting link does not ring its host (P1738 D9), and a plain message in
a meeting chat sends no email, so that member learns of it only by opening the app.
**Question:** How can I ask one person I already chat with to ring me when it suits them, and find out if I missed them?

> Founder, verbatim: "this is what I call reverse call... a spontaneous way for them, when they join it could be a call
> for me..."

## Decided by the founder (2026-12-28 and 29)

- Only people I already have a one-to-one chat with. Guests and new people cannot be asked.
- It rings when they press Call, never when something merely opens. Public links never ring.
- The menu says "Request a call back", with no name in it.
- The request is a message in the chat with a Call button. No separate page, no special sign-in link.
- It can be used again and again.
- I get an email when I miss their call.
- 2026-12-29: hard limits on repeat requests, and a missed call must not add a second email on top of unread messages. The
  numbers and rules below are the drafting agent's proposal, for the founder to confirm at UAT.
- 2026-12-29, after trying it: the texts say "call back", the card names both people and has its own "Suggested topic" row,
  the line about what can ring and the "Copy link" button were not understood. The line now appears only when it asks for
  something; "Copy link" is gone. A send that gets no answer gives up after 10 seconds.

## The main flow, in plain words

1. In our chat I open the three dots and choose **Request a call back**. I can add a topic, such as "Let's try the
   listening exercise".
2. The request appears in the chat as my message, with a button: **Call <my name>**.
3. If they do not read it, the unread-message email they already get tells them, with a link to the chat.
4. They open it, log in if they have to, and are in our chat. They press **Call <my name>** and my devices ring.
5. If I miss it, I get an email saying who called, with a link to the chat, where I can call back.
6. The button stays. They can press it tomorrow, or next month: the link in the same email still opens the chat with the button.

## Appetite

- **Blast radius:** one flow for the request; every one-to-one call for the missed-call email.
- **Reversibility:** high. The menu item and the email each switch off; a request already sent is an ordinary message.
- **Decision density:** low. What is left is wording.

## Solution

### 1. The request

- A menu item in one-to-one chats only, for both people. Hidden where the chat cannot be written in (blocked, deleted
  account) and in chats with an agent.
- It opens a small box with one optional line, at most 200 characters, and Send.
- **It is an ordinary message with a mark on it.** Its text reads well on its own ("Can you call me? Suggested topic: Let's try the
  listening exercise"), so emails, notifications, the chat list, search and older versions of the app all show it with no change. It
  is not a system line: those never send alerts.
- The words "Can you call me?" are fixed: editing changes only the line, keeps those words and the button, and holds the
  200-character limit. An empty line is fine.
- It is posted in the chat itself, never in a thread, and only by someone who may write in that chat (the same check as any
  message).
- When nothing of mine would get the call, the box says to keep ClarityPledge open; otherwise it says nothing. It uses the same
  rules the ring uses, so a signed-out or messages-only phone does not count. On an iPhone it says calls don't ring there and
  what to do. It asks for no permission (P1816 owns that).
- Only the server sets the mark, and only for one-to-one chats. A forwarded or quoted copy is plain text with no button.
  Deleting removes both.

### 2. The button

- The other person sees **Call <first name>**. It does exactly what Call in the chat's header does, as a voice call: same
  ringing, same limits, same call hours (the caller's, P1892). `chat_call_ring` does not change.
- The person who asked sees "You asked <name> to call you back" and the topic, with no button.
- **It never runs out.** No expiry and no count. The only limits are those every call has: 5 unanswered rings in 15 minutes
  (P1805) and 6 calls in 5 minutes. The header's Call button would be there anyway, so a limit here would stop nobody.
- Nothing is pending anywhere, so there is nothing to cancel or manage. Deleting is the delete every chat message has.
  To stop someone ringing at all, block them.
- **I can ask the same person once in 7 days**, enforced by the server. Deleting the request does not reset it. Until then the
  menu item shows when I can ask again and jumps to the last request if it still exists. The button in that request works all along.
- **Only my newest request has a button.** Counted per person asking: if we both ask, each of us sees the other's button. A
  new request takes the button from my older ones, which stay as plain messages, also if I delete the new one.
- The button follows the header's Call button in every state: "Return to call" during a call with this person, "Switch to this
  call" during another, and absent whenever the header offers no call (blocked, deleted account, calls switched off).
- On an iPhone or iPad, where calls are off (P1711 D13), the card says so instead of showing a button. They can write back.

### 3. The link opens the chat, also after logging in

Today a logged-out person who opens a chat link lands on the feed and the chat is lost (`HomeRoute`). That breaks this flow,
and every unread-message email. Change: a logged-out person who opens `/chats/c/<id>` goes to log in and then lands in
that chat. `/chats` does the same, because an alert email that covers several chats links there. The return address travels
with the login as it does for other pages, through the existing allow-list (`redirect-allowlist.ts`), so it also works when
the login email opens in another browser. `/` still goes to the feed for a logged-out person, and so does pressing Log out
inside Chats: the login page is only for someone who arrives logged out, not for someone whose login ends on the page. Somebody who is not in that chat sees what they
see today, and learns nothing about who is in it.

### 4. The missed-call email

**Today nobody gets an email for a missed call.** The chat gets a "Missed call" line, and a phone or browser that was being
rung gets a notice. The alert emails skip call lines on purpose, and there is no email of that kind in the registry.

- **New:** when a one-to-one call ends unanswered, the person who was called gets one email: who called, when, and a link to
  the chat. This covers every one-to-one call, in both directions, not only calls that follow a request: one rule is what
  people expect, and a call has no link back to the request that prompted it.
- **Counts as missed:** nobody answered, the line was busy, or the caller gave up after 5 seconds or more. **Does not:** a
  declined call, an answered one, or one cancelled within 5 seconds. The 5 seconds apply only to a call the caller gave up; a
  busy call ends at once and still counts.
- **Not sent** if, by the time it is due, the person has opened the chat since the call ended, has talked with the caller since, has muted or
  archived the chat, either has blocked the other, or they turned message emails off. "Talked with
  the caller since" means the person called wrote back or the two had an answered call; a follow-up from the caller alone
  does not stop the email.
- **When:** on the alert job's existing 5-minute tick, once the call is 5 minutes old. Several missed calls from one person
  become one email, and there is at most one an hour for the same two
  people. A call that would need a second email is dropped, not sent later, and changes nothing about unread messages. No call older than an hour is ever mailed, and none
  from before the switch was turned on.
- **One email, not two.** If there are unread messages from the caller in that chat, the missed-call email shows them too, under
  the same rules as the normal alert, and they do not trigger a normal alert afterwards. If a normal alert is due for that chat
  in the same run, only the missed-call email goes out for it. Unread messages in other chats keep their own schedule, so their email can still
  arrive the same day. If the missed-call email cannot be sent, its messages go back to the normal alert.
- **Outside the alert job's own limits.** That job sends one person at most one normal email a day and 20 a day in total
  (P1810), so a missed call could wait a day. This email has its own total of 20 a day for everybody
  together, and one switch for the whole product, off at first. Each person's existing "messages" email setting
  turns this off too, and its description in Settings says so. No separate setting until somebody asks for one.
- It says nothing about whether a device rang, because that is not always known.
- Names go through the guards message alerts already use (`shownName`, `defangLinks`), in the subject and
  the sender too, and a name posing as the product is never printed. The words of a person I never wrote to are left out, as in
  a normal alert. The kind is registered in the same change.

### What happens when

| Situation | The person who was asked | Me |
|---|---|---|
| They press Call and I answer | We talk. The button stays | Same |
| I don't answer in 45 seconds | "No answer"; they are in the chat and can write | Missed call line, email |
| They give up after 10 seconds | Back in the chat | Cancelled call line, email |
| I decline | "Call declined" | No email |
| I am being rung by someone else | "Busy" | Unread call line, email |
| I am already talking in another call | It rings, then "No answer" | A card with "End and accept"; the email if I don't |
| They press it five times unanswered | "You can call again in m:ss", as today | One email |
| They have never written in our chat | The email says I "sent you a first message", without the words, as today | Same |
| Either blocks the other, or the person asked deletes the account | The message stays, the button goes | Same |
| I delete my account | My messages are emptied, as today; no button | |
| They used up their call hours | Today's message | Nothing |
| They read the request and do nothing | Nothing more is sent. No reminder | I see nothing new |
| They were emailed about unread messages in the last day | The request waits for the next email, up to a day or longer if they ignore them | The chat says nothing about it |
| They turned message emails off, or muted or archived the chat | No email | Same as above |

## Invariants

- Opening an email, a link or the chat rings nobody. Only a press on Call does.
- Only one-to-one chats ring (P1738 D9).
- No sign-in link or ticket travels in these emails (2026-10-02, P1380).
- A mark that shows a Call button is set by the server, never accepted from a client's message.
- The missed-call email goes out at most once per call, and a crash loses it rather than doubling it (2026-12-11, P1810).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The email about a request is late, because of the one-a-day rule | ACCEPT | The founder accepted the existing email. If the first 10 requests show this hurting, move requests to the missed-call lane |
| Someone sends many requests to annoy | MITIGATE | One in 7 days per person; they can also be muted or blocked |
| The login change sends other logged-out visitors somewhere new | MITIGATE | Only `/chats` and below change. `/` and logging out keep going to the feed, with a test each |
| Missed-call emails and event mail share one daily allowance | MITIGATE | Own total of 20 a day |
| "This might enable some virality" | DEFER | Not reachable with existing contacts only. UNTESTED |

**Known limitations** (found in review, accepted because they are rare and lose nothing for good)

- A first normal alert that is cancelled after a missed-call email went out leaves the next one without its "You're getting
  this because" line. The unsubscribe link is always there.
- `message_alerts_health` watches the alert job only while normal alerts are on, so with missed-call emails alone it would not
  report a dead job.
- Going Back to a chat after logging out on another page leads to the feed, as before, and not to the login page.
- A line that itself starts with "Can you call me?" loses those words when it is edited: the server takes them for the fixed ones.
- A hash in a chat address is lost on the way through login. The app's own chat links use `?m=`.
- One person who calls many people and gives up can use up the day's 20 emails for everybody. That follows from one shared total.

**Falsifier:** of the first 10 requests the founder sends, fewer than 3 lead to a call within 14 days.

**Non-Goals**

- Do NOT let guests or people without a chat with me use this.
- Do NOT add a page, a token, a sign-in ticket, expiry dates or a list of requests.
- Do NOT change ringing, call limits, who pays, or calls on iPhone.
- Do NOT add a request to groups, meetings, events or agent chats.
- Do NOT ask anyone to install the app or allow notifications (P1816).
- Do NOT send reminders.
- Do NOT build a list of pending requests or a separate missed-call email setting.

## Alternatives Considered

| Option | Why not |
|---|---|
| A personal link with its own page, for anyone | Reviewed and dropped by the founder: a forwarded link could ring from a stranger, and it needed 13 decisions |
| Just type "call me" | Works today. The person has to find the Call button, and a missed call still tells nobody |
| A meeting link | Rings nobody |
| Put missed calls into the unread-message email | One line of change, but the email can be a day late |

## UX Notes

- **Sending fails:** the box stays open with the text and "Try again".
- **Long names** are cut inside the button with "…"; the button stays at least 44 px high.
- **One main button per card** (P955). Only the newest request has one.
- **Offline:** the button behaves as the header's Call does.

## UI Contract

[FOUNDER DECISION: copy. All strings below are placeholders to approve at UAT.]

| Place | Text |
|---|---|
| Menu | "Request a call back" |
| Box | "Ask <first name> to call you back" · "Suggested topic (optional)" · "Send" |
| Line in the box | None when my phone or browser gets the call. Otherwise "Keep ClarityPledge open to get the call. If you miss it, we'll email you." |
| The same on an iPhone | "Calls don't ring on iPhone yet." followed by "Your other phone will ring." / "You can answer on your computer." / "Keep ClarityPledge open on a computer to get the call. If you miss it, we'll email you." |
| Message text (chat list, emails) | "Can you call me?" followed by "Suggested topic: <line>" |
| Card of the person asked | "<name> invites you to call them back" · "Suggested topic: <line>" |
| Button | "Call <first name>", filled blue |
| Own card | "You asked <name> to call you back" · "Suggested topic: <line>" |
| iPhone card | "Calls aren't available on iPhone yet. Write back instead." |
| Email subject | "<name> tried to call you" |

## Acceptance Criteria

- [x] In a one-to-one chat, the three dots offer "Request a call back"; in a group, meeting, event or agent chat they do not. (browser test; SQL suite C1 to C4 (group, event, circle, mirror, agent))
- [ ] After I send it, the other person sees my name, the topic and "Call <my name>"; I see "You asked <name> to call you back". (unit tests; the browser test has to run once more with these words)
- [x] A send that gets no answer says so after 10 seconds, and trying again cannot make a second request. (unit test; SQL suite)
- [ ] They press the button and my locked Android phone rings.
- [ ] After a call, answered or not, the same button rings me again. A request sent 30 days ago still works, until the same person asks again.
- [ ] Logged out, they open the link from the email or from WhatsApp, log in, and land in our chat.
- [ ] I miss their call and get an email naming them, about 5 to 10 minutes later. Its link opens our chat.
- [ ] The same happens the other way round when they miss mine.
- [x] I get no missed-call email when I declined, opened the chat in the meantime, or muted it. (SQL suite F5, F8, F13, H9)
- [x] On an iPhone the card explains that calls are not available and shows no Call button. (unit test and a screenshot, iPhone emulated)
- [x] When I ask for a call and nothing of mine can ring, the box tells me before I send. (unit tests; SQL suite E1 to E5)
- [x] After either of us blocks the other, the old request shows no Call button. (browser test, unit test, SQL suite C8)
- [x] When I delete the request, the button is gone for them. (browser test)
- [x] After asking, I cannot ask the same person again for 7 days, also if I delete the request; the menu says when I can. (browser test; SQL suite A3 to A5)
- [x] When I ask again, only the new request shows a Call button. If they also asked me, theirs keeps its own. (SQL suite A7, A8)
- [x] On an iPhone the box says calls don't ring there, and names what can. No box asks for a permission. (unit tests and a screenshot, iPhone emulated)
- [x] They write to me and I miss their call: I get one email with both, not two. (SQL suite F22, H1, H5)
- [x] With message emails off in Settings, I get no missed-call email. The setting's description names missed calls. (SQL suite F16; unit test of the description)

## Done-When

- [x] A message that claims to be a request but was sent through the ordinary send, an edit, a forward, a quote or a direct table write shows no button. (SQL suite A10, A11, B6 to B10; integration test)
- [x] The server refuses a request in a group, meeting, event or mirror chat, with an agent, a blocked person or a deleted account, and from someone who is not in the chat, one test each. (SQL suite C1 to C9)
- [x] Sending a request with a 200-character line works and with 201 is refused. A request is always in the chat itself, never in a thread. (SQL suite A9, B5)
- [x] Editing a request keeps the fixed words and the button; the 201st character is refused; an empty line is accepted. (browser test; SQL suite B1 to B5)
- [x] A request sends the same alert an ordinary message does, and an app version without this change shows its text. (SQL suite D1; the row's text is the whole sentence)
- [ ] Logged out: `/chats/c/<id>` and `/chats` return there after login by email (also opened in a different browser) and by Google. An outside address as the return target is refused. `/` and logging out go to the feed. (Done: email login back to a chat, in another
  browser too; Google is asked for the same way back; log out; outside addresses in `p1223` and `p1692`. Owed: one finished Google
  login, and one login that starts at `/chats`.)
- [x] A logged-in person who is not in the chat gets the same answer for that chat as for one that does not exist. (SQL suite C5, C6)
- [x] Each way a call can end has a test for whether an email goes out, and so does each "not sent" condition. (SQL suite F1 to F17)
- [x] A missed-call email is sent when the person already got a normal alert email that day. (SQL suite F17)
- [x] The second email in an hour for the same two people, and the 21st in a day, are never sent; another person called by the same caller in that hour still gets theirs. (SQL suite G2, G5)
- [x] Two missed calls before the tick give one email that says so. A dropped call never appears later, and a call that ended over an hour ago is never mailed. (SQL suite G1, G4, G8, G14)
- [x] A missed-call email that fails or is cancelled gives its messages back to the normal alert. (SQL suite H8, H11b)
- [x] A name posing as the product appears in neither the subject nor the sender. (email unit tests)
- [x] Turning the switch on sends nothing for calls that ended before it. (SQL suite G9, G9b, G11)
- [x] A follow-up message from the caller does not stop the email; one from the person called does. (SQL suite F10, F11)
- [x] Two ticks at once send one email. (integration test)
- [x] Two requests sent at the same moment create one; the server refuses a second within 7 days, including after a delete. (integration test; SQL suite A4)
- [x] Unread messages shown in a missed-call email are not mailed again; an unread message in another chat still is. (SQL suite H1)
- [ ] The card is checked at 320 px, 375 px and desktop, and on a real Android phone (P1830).
- [ ] A link pasted into WhatsApp is opened on a real Android phone, logged out and logged in, through to a call. What fails there is recorded here before the switch goes on.
- [ ] One real request, call and missed call between two people's devices on TEST, recorded here.
- [x] The privacy page names the missed-call email. (`src/app/content/privacy.md`)

## Cost Budget

One request, answered on the second try.

| Measure | Per user (one request) | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 menu read + 1 send + 1 link opened after login = 3; the 2 calls are as today | 12 ticks x 1 extra database call = 12, in the function that already runs | about 25 cases x 4 = 100 |
| Egress (bytes) | 3 x about 1 KB = 3 KB | 0 | 100 KB |
| Log lines | 2 + 2 emails = 4 | 0 when nothing is due | 100 |
| Email | 1 missed call + at most 1 existing alert = 2 | at most 1 per pair of people, 20 a day in all | 0: sending is stubbed |
| Call minutes | 45 min x 2 people = 90 for a full Free call; 0 while ringing (nobody connects before Accept, P1711) | 120 while two people talk | 0: no real call |

- **Fits the plan limit today?** Calls: our own guard stops new calls at 4,500 minutes a month (LiveKit's Build plan: 5,000), so
  4,500 / 90 = 50 full-length calls, shared with every other call. Email: this feature adds at most 20 a day of the free Mailgun
  plan's 100, so 20 x 30 = 600 a month of its 3,000, whoever the calls are between. Normal alerts have their own daily total,
  set in P1810, and that share is unchanged. 10 requests a month are 900 minutes. Fits; the current remainder is read at build time and kept private.
- **Fits at 10x?** Email yes, by its own total. Call minutes no: 100 x 90 = 9,000.
- **Upgrade:** LiveKit's Ship plan, from $50 a month with 150,000 minutes (registry row, read 2026-11-17).

## Pre-deploy Checklist

- [ ] The email kind is registered before the first send, and the alert function is deployed with it. No new secret.
- [ ] The migration is on production before the client that reads `call_request`: with the column missing, no chat message loads.
- [ ] The missed-call switch is off on production until one real missed-call email has been seen on TEST.

## Unverified

- Delivery on real devices, and how WhatsApp's own browser treats login and the microphone.
- Ringing was seen on TEST between two browsers: the button rang the asker, who declined; the button stayed. An answered call,
  a second ring from the same button, a locked phone and a delivered missed-call email were not.

## Related

- P1711 one-to-one calls · P1738 Android ringing · P1812 browser alerts · P1810 unread-message emails · P1805 call limits ·
  P1892 call hours · P1816 asking for alerts (open) · P1947 meeting names · P1948 /prepare with an agent (may offer this at its
  end) · P1951 event guests calling each other · P1952 members from the chat title

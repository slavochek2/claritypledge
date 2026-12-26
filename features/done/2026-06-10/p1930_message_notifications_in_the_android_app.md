---
status: all-done
type: story
rank: 458
workstream: clarity-chat
created_date: '2026-12-26'
tags: [android, app, notifications, chat]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 877ebb684f29e1d768dea6c31d4b77912cbb08d8f87066618284a591a3ca2e36
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-26
---

# P1930: Message notifications in the Android app

## Problem

**Situation:** On Android, someone using the website in Chrome gets a phone notification for a message (P1812,
on in production since 2026-12-16). Someone using our Android app gets a ringing call and a "Missed call" notice
(P1738), but for a message only an email.
**Complication:** The app handles two push types, `ring` and `stop`, and ignores the rest (`CallPushService.java`).
The server never sends it a message either: the alert rule counts only browser registrations
(`_message_alert_candidates`). P1816 plans to steer Android visitors to the app and says "the app handles alerts",
so shipping it would move people from working message notifications to none.
**Question:** How does a message reach the phone of someone who uses the app?

> Founder, verbatim (2026-12-26): *"when on Android phone somebody writes a message or has a missed call, will it
> appear in the notification center?"* Then, on the gap in the app: *"ok you do it"*.

## Appetite

- **Blast radius:** normal. The alert rule and claim (shared with email and browser push), the phone registration
  that call ringing depends on, and the app.
- **Reversibility:** medium. The P1812 switch stops message pushes at once; an app version in Google Play stays.
- **Decision density:** zero new. Wording, timing, limits and lock-screen content were decided in P1812.

## Solution

### 1. The phone says what it can do

A phone registers today only when it can **ring** (receive calls on, notifications on, full-screen alert allowed).
A phone with calls turned off would therefore get no messages. A registration now carries two answers, `rings` and
`messages`:

- `rings`: as today. Calls go only to these phones.
- `messages`: the app version understands message pushes, and Android allows its notifications and its "Messages"
  channel. Message pushes go only to these phones.
- A phone with either is registered; with neither, it is unregistered.
- App versions 1 to 3 never report `messages`, so nothing is sent to them and no message is marked as notified for
  them. Their users keep email.

### 2. The server sends to the app too

P1812's rule, 30-second wait, one per chat in 10 minutes, at-most-once record, switch and wording apply unchanged.
The app's phones join browsers as a place to send.

- **One phone, one notification:** someone with an app that takes messages gets no message push in an Android browser.
  Computers and iPhones still do. (Same rule as P1812's calls.)
- The push names the account it is for. Session checks at send time are P1738's.
- Google keeps an undelivered push for 10 minutes at most, as for browsers.

### 3. The app shows it

- The same title and text as the browser notification, written by the server (P1812's `messageCopy`): the sender's name
  (and the chat's name outside a direct chat) and the first line. A first message from someone the person never wrote to
  shows the name only. A later push for the same chat replaces the earlier one.
- The phone's own lock-screen setting decides whether the text shows while locked.
- Its own Android channel, "Messages", so a person can silence messages and keep calls.
- **Not shown** when the push is for another account than the one signed in, or that chat is open on screen.
- **Tap:** opens the chat, without reloading the page, so a running call survives. On a page that must not be left
  (P1812's list: a live session, an unsaved story) the app only comes forward and the notification stays.
- **Reading the chat in the app** removes its notification. **Signing out or changing account** removes all of them.

### 4. P1816 is corrected

Its device table and its Dependencies say that the app covers message alerts only from the version that carries P1930.

## Build Design (after the spec review, 2026-12-26)

- **Store:** `push_registrations.rings` (default true) and `.messages` (default false). `register_push_token` gains
  `p_rings`, `p_messages` with those defaults. `_chat_call_push_tokens` returns only `rings` phones, so a phone that takes
  only messages is never rung and never hides a browser's call notice.
- **Rule and claim:** the push channel's "has a device" check accepts a phone with `messages`. `message_push_claim` returns
  those phones and the account; Android browsers are left out only when such a phone exists.
- **Sender:** phones go beside the browsers, each 20 at a time with 5 seconds a request, so a run ends within 50 of its 60
  seconds. Sends that start together share one Google access token.
- **App:** posting a message and changing the account take one lock, so nothing shows after a sign-out. The page tells the
  app about a sign-out before it starts. Notifications carry a tag of their own, so they never touch a call's.
  The channel is created before its state is read. The page tells the app which chat, or thread of it, is in view (not
  one covered by a call); that removes its notification, unread or not, and it counts only with the app on screen and the
  phone unlocked. A tap for the chat under the call screen minimises the call.
- **Under a call card:** in the app, a ringing or connecting call (P1921) fills the screen, so the chat under it is neither in view
  nor read. A tap never loads a page within 30 seconds of an accepted call unless the page listens: it would drop the call.
- **Tap:** the app sends the page an `openChat` event; the page moves with its router or declines. With no page listening
  (a cold start) the app loads the chat's address; during a call without a listener it only comes forward.
- **Page:** what was last registered is remembered as both answers, so an app update or a changed setting is sent at once.

## Invariants

- **Who may be alerted stays one rule** (`_message_alert_candidates`), shared by email and push (decisions.md 2026-12-16).
- **A message never reaches a phone whose sign-in ended, or shows for an account not signed in on it** (P1738, P1812).
- **A caller is never told a phone rang when it cannot ring** (P1738): registering for messages must not make a phone
  a ring target.
- **A claimed message is never pushed twice** (P1812).
- **No new permission ask and no settings row** (P1770, decisions.md 2026-12-03). The app already asks once (P1849).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Changing the registration function breaks ringing for pages or apps already open | MITIGATE | The old three-argument call keeps working and means "rings, no messages"; tested |
| A push crosses a sign-out and shows the previous person's message | MITIGATE | The account is checked before showing and again after |
| Two entry points show the same message on one phone | MITIGATE | Android browsers are skipped when the app takes messages |
| Someone with the app on one Android phone and Chrome on another gets messages only on the first | ACCEPT | Same as calls today; the server cannot tell which browser is on which phone |
| After uninstalling the app, that person's Android browser misses the next message | ACCEPT | Google's refusal removes the phone; the message still goes out by email |
| Browser keys missing or wrong: phones get no message push either | ACCEPT | Refused before anything is claimed, as today; email follows |
| Notifications turned off while the app stays closed: that person's Android browser stays quiet too | ACCEPT | Corrected at the app's next open; email follows |
| Someone who refused notifications, or force-stopped the app, gets none | ACCEPT | Android's rule; email follows |
| The feature waits for a Google Play release | ACCEPT | The server part can be live before it; nothing is sent until a phone reports `messages` |

**Non-Goals**
- Do NOT change the wording, timing or limits of P1812.
- Do NOT add reply-from-notification, sender photos, grouping or badges.
- Do NOT build P1816's asks, or an iPhone app.
- Do NOT release to Google Play or push to production as part of this spec.

## Cost Budget

Google charges nothing for Firebase messages. No new schedule: P1812's one-minute job and its single request per
minute with something due are reused. Added per notification: at most 10 requests to Google (10 phones per account), plus one request per batch of 10
notifications that drops all phones Google no longer knows.

Tests: one run of the integration spec is 1 account created and deleted, 1 sign-in, 4 registrations, 3 server calls and
5 reads = 15 requests to the self-hosted TEST server, no Firebase message. The SQL test is one rolled-back transaction.

## Acceptance Criteria

- [x] With the app closed (swiped away, not force-stopped) on an Android phone, a direct message shows a notification with the sender's name and first
      line within about 2 minutes; tapping it opens that chat. `[post-deploy]` re-check on prod with the released app.
- [x] A second message in that chat replaces the notification instead of adding one.
- [x] Nothing shows while that chat is open on screen; with another page of the app open, it shows.
- [x] Reading the chat in the app removes its notification; signing out removes all message notifications.
- [x] With "receive calls" off and notifications on, messages still notify and calls do not ring.

### Phone check (2026-12-26, Galaxy S22 Ultra, Android 16, test app on the TEST server)

| Checked | Seen |
|---|---|
| App swiped away, message from someone already written to | Name and first line in the shade; the tap started the app in that chat and removed only that notification |
| App swiped away, first message from a stranger | Shown 80 seconds after sending: the name and "Sent you a first message", not the text |
| Second message in a chat | Still one notification for the chat, with the new time |
| Chat open on screen | Its message showed in the page, no notification in 100 seconds; another chat's message did notify |
| Chat read in the app; app brought back to a chat left open | That chat's notification went away |
| "Receive calls" off | Registered for messages only; a call did not ring, a message notified |
| Sign-out in the app with two notifications showing | Both went away |

Not checked by hand: clearing on unlock with the chat on screen (it runs the same code as bringing the app back).
The first attempt sent nothing: another landing had put main's `call-push` back on TEST (KDD).

## Done-When

- [x] An app that does not report `messages` is sent nothing, and its messages are not marked as notified (SQL test).
- [x] With the app taking messages, that person's Android browser gets no message push and a computer does (SQL test).
- [x] The switch off, a mute, a block or an ended session: the phone gets nothing (SQL test).
- [x] The three-argument registration call still registers a phone that rings and takes no messages (SQL test).
- [x] P1812's and P1521's SQL tests, and P1738's page tests, still pass.
- [x] P1816 no longer claims that the app already covers message alerts.

## Pre-deploy Checklist

- [x] No new secret, key or function: `call-push` already holds the Firebase credential and the switch is P1812's.
- [x] Order: migrations and `call-push` first (`/push` does both), the app release after. Until an app with this feature is
      installed no phone asks for messages, so nothing is claimed for a sender that cannot send it.

## Related

P1812 (browser push, the rule and the switch) · P1738 (the app, registrations) · P1810 (the alert rule) ·
P1816 (asks) · P1849 (the app's one permission question) · P1925 (Google Play releases are tracked)

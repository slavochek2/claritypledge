---
status: all-done
type: story
rank: 398
workstream: clarity-chat
created_date: '2026-12-09'
tags: [chat, notifications, web-push, calls]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 02bab2d8d11dc05ee3b6e7de67f8afdf73d23bd21c98e3b4023bab7b0bc1128c
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-15
---

# P1812: Phone alerts for messages, asked for at the moment they matter

## Problem

**Situation:** The site is an installable web app (`vite-plugin-pwa`, `display: standalone`) with a
service worker that imports `call-notify-sw.js`. Incoming calls show a notification, but only one the
open page raises itself, and the call screen says so: *"Calls ring only while Clarity is open in a
browser tab."* No code subscribes to browser push (no `PushManager` or VAPID in `src/`, `public/` or
`supabase/functions/`, grepped 2026-12-09). With every tab closed, nothing reaches the phone. P1810
adds email alerts, and email is slow to be noticed.

The one permission ask today is P1770's card after a connected call. It is not a dialog, and it asks
*"Get a notification when someone calls and this tab is hidden?"*

**Complication:** Hike ride coordination is moving into the event chat (P1811). On the hike morning,
messages like "I'm 10 minutes late" must arrive within minutes. The founder experiences today's ask
as lacking context:

> Founder, verbatim (2026-12-09): *"we need to ask for notification with explicit reason. For example,
> when the first time people share something in the chat, this is the moment when we say, hey, enable
> notifications. Because I know we do that in the calls, but it has no reason so far. It's like out
> of nothing when the call ends there is in the middle of the website some kind of dialogue and nobody
> understands the context and why it's needed."* … *"It should be like, hey, next time you get a
> call, you want to get notified, you know?"*

> *"if you imagine there are many many tabs on my phone, even if notifications are enabled and Chrome
> is only one of the applications of my phone, I might miss because the phone can put tabs or
> browsers to sleep."*

The sleep concern is right about today's page-raised notification. Web push is delivered by the
platform's push service and wakes the service worker with no tab open. On iPhone it works only for a
site added to the Home Screen (iOS 16.4 or later; UNVERIFIED this session, to be confirmed on a device
before build). **A notification is not a ringing call:** on iPhone and in a browser, a push shows a
banner with the phone's normal notification sound, never a full-screen ringing call. That needs a native
app (Android: P1738; iPhone: postponed).

The Android app (P1738) is merged and waits for Google Play review. It already
stores device registrations bound to the sign-in session (`push_registrations`, `register_push_token`)
and sends through Firebase only to registrations whose session is still live
(`_chat_call_push_tokens`, migration `20261208022100_p1738_ring_push.sql`).

**Question:** How does a message alert reach a phone with the site closed, quickly enough for the
hike morning, and when do we ask people to allow it, in words that say why?

## Appetite

- **Blast radius:** medium. A new subscription store, a new sender, and the service worker that
  every visitor loads.
- **Reversibility:** medium. A kill switch stops sends; a granted browser permission stays granted.
- **Decision density:** a few founder calls, listed below.

## Solution

### 1. Real push, bound to a live session, in P1738's store

- **One store for every device that can be pushed to.** P1738's registration store gains a second
  kind, browser push (endpoint plus keys), next to its Firebase tokens. Its session binding, send-time
  session check and 90-day sweep apply to both kinds. No second store is built.
- A signed-in person who allows notifications gets a browser push registration for that browser,
  bound to their **account and auth session**. Several devices per person are allowed.
- **At send time** the server sends only to registrations whose session still exists (P1738's check).
  A session that ended, by sign-out, expiry or revocation, gets nothing, and its registration is
  removed. Sign-out on the device also deletes it, but correctness does not depend on that call.
- **One endpoint, one owner.** When a different person signs in on a browser that holds an endpoint,
  the endpoint moves to the new account and session before any push is sent to it.
- **Already allowed:** a person whose browser already granted permission (for example through
  P1770's card) is registered silently on their next visit while signed in. Nothing is asked.
- Registrations the push service reports as gone are removed.
- **Android app users** get message alerts through the app's Firebase registration, not a browser
  push. Whether the app shows a non-call push without an app update is UNVERIFIED; if it needs one,
  that is a P1738 follow-up and those users get email only until then.

### 2. What earns a push: P1810's rule, as a second channel

P1810's rule (Solution 1) decides what earns an alert. This spec adds `push` as a channel to it, and
copies none of its conditions. Push differs in speed and in one trigger:

- **Speed:** a push is sent within about 2 minutes of the message, unless it has been read by then.
  It does not wait for P1810's 5-minute email pass (mechanism: Build Design, Timing). At most one push
  per person per chat in any 10 minutes. Messages that arrive inside those 10 minutes go together in
  one push when they end, so a follow-up message can wait up to 10 minutes.
- **Direct messages, @mentions (once P1521 ships) and replies to your post** push.
- **Event chats inside the event window:** P1810 defines one event window for every event (not only
  hikes): from 24 hours before the start until the grace window ends. Inside it, messages in that
  event's chat push to its registrants too. That covers the evening-before ride talk and the
  "I'm 10 minutes late" morning (decided, founder 2026-12-09: one general rule, no hike exception).
  Outside the window, channel chatter never pushes and stays in P1810's email cadence.
- **Muted chats** (P1810 Solution 1) never push.
- **Not twice in view:** the service worker shows nothing when a focused window of the site is
  already showing that chat.
- **Email still follows P1810's cadence.** A message read after its push produces no email.

### 3. What a notification shows

**The sender's name and the first line of the message**, as in a messaging app (decided, founder
2026-12-09). It never shows anything from a chat the recipient cannot read. One exception, taken from
P1810: a first direct message from someone the recipient never wrote to shows the name only (Build Design).

### 4. Asking for permission: P1816

P1816 owns when and how people are asked, on every device: the reason moments (after a first sent
message or a ride post, after a call), the iPhone Home Screen path, and the Android app path. This
spec provides what a press on P1816's ask calls: request the permission and register the browser.
The call screen's *"Calls ring only while Clarity is open in a browser tab."* is updated with
Solution 5, because it stops being true.

### 5. Calls (decided, founder 2026-12-09: in scope)

"Notification" here means the phone's own banner, on the lock screen or at the top of the screen,
as a message app shows. It is not the "Missed call" line inside the chat, which already exists
(`call-line-copy.ts`).

- **Incoming call, every tab closed:** a banner "Anna is calling you"; tapping opens the call. It
  rings no ringtone and shows no full-screen call. Sent directly from the call's existing ring step,
  never from a scheduled pass, because a ring lasts seconds.
- **When ringing ends unanswered,** a follow-up push replaces the banner with "Missed call from Anna"
  (the existing `call-<id>` tag).
- **Who gets this:** iPhone (Home Screen), computers, and Android phones without the app. The Android
  app already rings properly (P1738), so its users get no browser call push.

### 6. A kill switch

One server-side setting stops all pushes at once, without a deploy.

## Build Design (recorded at `/dev`, 2026-12-14)

Checked against main: P1810's rule and P1738's store are both merged. P1816 is not built.

**Store.** `push_registrations` gains `kind` (`fcm` | `webpush`), `p256dh`, `auth_secret` and `platform`
(`android` | `ios` | `desktop`). For a browser the `token` key is the push endpoint, so registering the
same endpoint for another person moves it. `register_web_push` / `unregister_web_push` mirror P1738's
functions (per-account lock first, then the live-session check, ten per account **per kind**).
`_chat_call_push_tokens` and `register_push_token`'s trimming are limited to `fcm` rows: without that, a ring
would hand a browser endpoint to Firebase, which refuses it.
The endpoint is a URL our server posts to, so only https URLs on the known push services' hosts are accepted
(Google, Mozilla, Apple, Microsoft), in the database and again in the sender.

**Rule.** `_message_alert_candidates` accepts `'push'`. Access, join time, block, unread, archived and mute
checks stay one copy shared by both channels. What differs per channel: push ignores the email stop and the
missing-email check, reads its own start stamp and a 60-minute lookback, uses the 24-hour event window
for chatter (email keeps 7 days), and checks its own at-most-once table (`message_push_items`).
Email's 3-hour fast window (founder, 2026-12-11) is email's only.

**Timing.** A 1-minute database job reads what is due and calls the sender (`call-push`, which already has the
trigger secret) only when something is. An idle minute costs no function invocation. A message waits 30 seconds (so a person reading the chat gets nothing),
then goes with the next job run: about 30 to 90 seconds in all. One push per person, chat and 10 minutes; what
arrives meanwhile goes as one push, showing the newest message and the count, when the 10 minutes end, if
still unread. A claim is recorded before sending and never retried, so a crash loses a push (email follows)
and never doubles one. A push service holds a message
for at most 10 minutes: held longer, it could still show on a device that was asleep when its person blocked,
muted or signed out elsewhere.

**First message from a stranger.** P1810's email shows the sender but not the text when the recipient has
never written in that direct chat (`recipient_wrote_here` in `message_alert_email_items_live`, `isFirstContact`
in `message-alert-email.ts`). Push does the same: a lock screen is more exposed than a mailbox.

**Calls.** `call-push` sends to browsers as well as to the app. A person with the Android app gets no call push
in an Android browser; their computer still does. Without the browser keys set, the function works as today.
When a call is answered or declined elsewhere, the banner is replaced by a quiet line, because browsers
penalise a push that shows nothing. The browser payload never carries the app's lock-screen call token. A ring
that arrives after its own ending keeps the ended line. If the pair was blocked while it rang, the ending
names nobody. A ring nobody answers is ended by P1711's one-minute sweep, which sends the ending too.

**Tapping.** A message notification opens its chat: an open tab of the site is focused and told to go there
(no reload, so a running call survives); with no tab open, a new one opens. A tab in a live session, a
transcribe room or a story stays where it is and the chat opens in a new window. Reading a chat clears its
notification.

**Sign-out.** The page ends the browser's own subscription and closes every Clarity notification still showing,
so neither an unreachable server nor an old banner leaks to the next person. The next sign-in registers again.

**Android app.** Verified in `CallPushService.java`: the app ignores every push that is not `ring` or `stop`.
Message alerts in the app need an app update, so its users get email (Solution 1's fallback).

**Kill switch.** `message_alert_settings.push_enabled`, off at deploy, set by `message_push_set_enabled`. Each turn-on starts from that moment, so nothing written while it was off is pushed.
It stops everything this spec sends: message pushes and browser call pushes. It does not stop the Android
app's own ringing (P1738), which is live today and has its own configuration.

**The ask.** P1816 is not built, so the only ask is P1770's card; its Turn on button now also registers the
browser. The function it calls is what P1816 will call. That card never shows on an iPhone, so until P1816
ships nobody on an iPhone can turn alerts on.

## Invariants

- **Who:** a push reaches only a person who can read the conversation now, under the same access
  rule as reading (P1810's invariant). It goes only to a subscription whose session is alive at send
  time. A blocked pair, a non-member or a signed-out browser never receives one. Never about a
  message written before the recipient joined: bound by the join time (`public._chat_joined_at`,
  or P1810's `_message_alert_joined_at`), never by `_chat_access_since` alone, which returns
  `-infinity` for every member since P1817.
- **Permission is asked only from a press and only once per browser.** P1770's ruling (decisions.md
  2026-12-03) stands: a card, not a dialog, no settings row.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| iPhone users never install, so get no push | ACCEPT | Email (P1810) still reaches them; the install line explains the step |
| Battery savers delay pushes on some Android phones | ACCEPT | Delivery is the platform's; email is the backstop |
| Once the Android app shows message alerts, a person gets the same alert twice (app and browser) | DEFER | Cannot happen today: the app ignores message pushes. Decide with the app update which channel wins per device |
| Lock-screen text is visible without unlocking | MITIGATE | Founder decision in Solution 3 |
| The service worker change breaks the offline shell or call notifications | MITIGATE | Regression criteria below; the shell precache and `call-notify-sw.js` are re-tested |
| Busy event chat on the hike morning floods phones | MITIGATE | One push per chat per 10 minutes, window-limited |

**Non-Goals**
- Do NOT build the native Android or iPhone apps (P1738; iPhone postponed by the founder 2026-12-09).
- Do NOT make calls ring (P1738).
- Do NOT add a settings row, quiet hours or per-chat mute (P1770 ruling; the phone's Do Not Disturb
  governs delivery).
- Do NOT change P1810's email rule other than adding the channel.

- **Chrome itself may not be allowed to notify (seen on the founder's phone, 2026-12-15).** On Android, Chrome's own
  notification permission can be off. Then the site prompt is followed by Android's "Allow Chrome to send you
  notifications?"; refusing that one leaves the site "granted" with nothing ever shown, and the site cannot tell.

## Dependencies

- **P1810's alert rule** and **P1738's registration store**: both on main (checked 2026-12-14).
- **P1816's Alerts ask** is not built. Until it ships, pushes reach people who already allowed
  notifications or press P1770's card after a call; iPhones wait for it.

## UX Notes

- **Happy path (Android):** a rider sends "I need a ride", sees "Someone may reply…", taps Turn on,
  allows. An hour later a driver replies. With Chrome closed, the phone shows the driver's name and
  first line; tapping opens that chat.
- **Hike morning:** at 06:40, two hours before the start, a rider posts "I'm 10 minutes late" in the
  hike chat. Every member with push gets it within about 2 minutes; a second message at 06:43 reaches
  those who have not read the chat when the 10 minutes end, at about 06:51.
- **iPhone, not installed:** P1816 shows the Home Screen line instead of the button.
- **Refused:** the one refusal note, then never asked again in that browser.
- **Shared tablet:** the first person signs out; the second signs in. Nothing for the first person
  arrives from then on.

## Acceptance Criteria

Boxes marked *test build* are verified on a deployed HTTPS test build (the service worker does not
run in the local dev server); each names its `[post-deploy]` re-check on prod.

- [x] *Test build:* on an Android phone with Chrome fully closed, a direct message to a person who
      allowed notifications shows a notification within about 2 minutes; tapping it opens that chat.
      `[post-deploy]` re-check on prod with the founder's phone.
      Evidence (2026-12-15, Galaxy S22 Ultra, Chrome 158, TEST sender with the TEST key pair, Chrome process stopped):
      "Ann Sender · Phone check: are you there?" shown after 73 s and 60 s in two runs; the tap opened `/chats/c/<that chat>`.
      Prod re-check (2026-12-16, same phone, Chrome in the background, not stopped): a message from the test account was
      shown after about 100 s. Calls: shown about 22 s after the first ring, then 1.4 s in both repeats; each turned into "Missed call".
      The tap was not repeated on prod.
- [x] *Test build:* on a Home-Screen iPhone with permission granted, the same works (P1816 owns the Home
      Screen instructions in a plain Safari tab). `[post-deploy]` re-check on prod.
      — founder: ship unseen (2026-12-15: iPhone people cannot turn alerts on until P1816, so waiting protects nobody),
      [post-deploy] look on prod with a Home-Screen iPhone once P1816 ships.
- [x] Pressing Turn on (P1770's card today, P1816's ask later) requests permission and registers the
      browser in P1738's store; a browser registration and a Firebase one for the same person both work.
      Evidence: `p1812-mount-and-card` and `p1812-web-push-registration` tests; SQL test 1e and 7a to 7c; a real Chrome registered on TEST.
- [x] On the next signed-in visit of a person who had already allowed notifications, a browser
      registration exists and no permission question was raised.
      Evidence: desktop Chrome against TEST, permission already granted: registered by itself.
- [x] A first direct message from someone the recipient never wrote to shows the name, not the text.
      Evidence: SQL test 5b and 5e; `handler-web.test.ts`.
- [x] Outside the event window, channel chatter produces no push. Inside it (24 hours before any
      event's start to its grace end), an event-chat message does (the window is tested on when the
      message was written), at most once per person per chat per 10 minutes. A direct message pushes at any time. A muted chat never pushes.
      Evidence: SQL test 2a to 4d.
- [x] After sign-out, and after the session expires without a sign-out, no push for that account
      reaches that browser (tested by ending the session server-side).
      Evidence: SQL test 5c and 5d; in real Chrome, after Log out a push to the old address showed nothing.
- [x] When a second person signs in on the same browser, the first person's pushes stop arriving there.
      Evidence: SQL test 1g; integration spec (takeover); account-switch unit tests.
- [x] Nothing is shown while a focused window already shows that chat.
      Evidence: `p1812-push-sw.test.ts`.
- [x] With every tab closed, an incoming call shows "… is calling you", which becomes "Missed call
      from …" when ringing ends unanswered; the call screen's "only while open" line is updated.
      Evidence (2026-12-15, same phone, Chrome stopped): "Ann Sender is calling you · Open Clarity to answer" 4 s after the
      ring, "Missed call from Ann Sender" 90 s later; the line now reads "Without notifications, calls ring only while…".
- [x] The offline shell and the existing in-tab call notification still work (regression).
      Evidence: offline page opened with the network off on a production build; P1711 and P1770 tests pass.
- [x] `message_push_set_enabled(false)` stops all message pushes and browser call pushes; the Android app
      still rings (P1738's own configuration).
      Evidence: SQL test 2a, 6 and 7d; `handler-web.test.ts`.
- [x] Browser check owed: a real message banner and a ringing banner on screen, on desktop Chrome and on an Android
      phone with Chrome closed: wording, icon, and a tap that opens the chat.
      Android half seen 2026-12-15 (screenshots: message banner with the Clarity icon, ringing banner, the chat after the tap);
      Desktop half seen 2026-12-15: banner "Ann Sender · Phone check: are you there?" with the Clarity icon on the founder's
      Mac (confirmed by the founder; needed Do Not Disturb off and Chrome's second macOS notification entry on).

## Cost Budget

The push services (Google's and Apple's) bill nothing. The metered units are the hosting plan's edge
functions and database. Registry row: Supabase Free plan, *"500,000 edge function"* invocations (full
row in `docs/technical/metered-services.md`).

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Send invocations | 1 invocation per alert, fanning out to all the person's devices inside it; at most 6 per hour per active chat (one per 10-minute window) | alerts per hour | 0 real sends (fake push endpoint) |
| Call pushes | 2 per call (ring, then missed-call or close) | calls per hour x 2 | 0 |
| Session checks | 1 database read per alert, batched across devices | same as sends | n/a |
| Subscription writes | 1 per device on allow, 1 on sign-out or takeover | negligible | about 25 API requests (6 sign-ins, 11 calls, 7 reads, 1 sign-out) plus 2 test accounts made and removed |
| Log lines | 1 per send + 1 per expired or ended subscription | same | n/a |

**Monthly conversion:** invocations/month = (alerts per day + call pushes per day) x 30. Alerts per
day = alerted people per day x average alerts each. Values are read from the registry's usage source
at review time, never written here.

1. **Fits the plan limit today?** Fits. A single person is capped at 6 per hour per active chat. The
   event window is 24 hours before the start plus the 12-hour grace window, 36 hours. Worst case, a
   30-person event chat busy all 36 hours: 30 people x 6 per hour x 36 hours = 6,480 for that event,
   about 1.3% of 500,000 a month. A real event is busy for a few of those hours.
2. **Fits at 10x?** Yes: 10 such worst-case events a month = 64,800 invocations, about 13% of the
   plan.
   The schedule also sets a ceiling no traffic can pass: one send run per minute in which something is
   due, at most 60 x 730 = 43,800 invocations a month, about 9% of the plan. A run claims 10 chats at a
   time for at most 20 seconds, so one invocation serves many people.
   Registrations: each browser in use writes once a day, about 30 x browsers a month, plus one per new sign-in.
3. **Upgrade:** none needed.

**Rule 2 (scheduler) reason:** the wait before a push (30 seconds, then the read test) needs a deferred step. It is
a 1-minute job inside the database, not a scheduled function call: an idle minute is one index read and
no invocation. A minute with something due is one invocation for everyone due in it.

## Pre-deploy Checklist

- [x] Device check before build: a Home-Screen iPhone on the current iOS accepts web push from a test
      page (closes the UNVERIFIED in the Problem).
      Same check: a push that shows nothing because the chat is open in front does not end the registration.
      — founder: ship unseen (2026-12-15), same release as the iPhone criterion; [post-deploy] look once P1816 ships.
- [x] VAPID key pair generated; the private key stored in the hosting secrets for test and prod (set
      by the founder) and registered per P834; the public key in the client build env, with a redeploy.
      Done 2026-12-15: TEST pair in TEST secrets; prod pair in prod function secrets (names listed, value never printed).
      Owed by the founder after the push: `VITE_VAPID_PUBLIC_KEY` in Vercel plus a redeploy (until then browsers just do not register).
- [x] Changed edge function `call-push` deployed to prod, after the migration.
      Acknowledged: `/push` applies the migration (step 2.5) and then deploys stale prod functions (step 7); [post-deploy] check the deploy manifest.
- [x] Kill switch present and verified off on prod.
      Acknowledged: the migration creates it off; [post-deploy] read `message_alert_settings.push_enabled` on prod and expect false.
      Read false after the deploy. **Switched on in production 2026-12-16 10:13 UTC on the founder's go-ahead.**
      Off again: `message_push_set_enabled(false)`.

## Related

- **P1810** message alerts by email (dependency: the alert rule).
- **P1811** hike rides in the event chat (supplies the ride-offer ask moment and the hike-morning case).
- **P1770** call notification card after a call (reworded here; its ruling stands).
- **P1711** in-app calls (the ring step a call push rides on).
- **P1738** Android app with ringing calls (native push; its send-time session check is the model here).
- **P1761** `/app` page (would host the Home Screen instructions when built).

---
status: week
type: story
rank: 398
workstream: clarity-chat
created_date: '2026-12-09'
tags: [chat, notifications, web-push, calls]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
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

The Android app (P1738) is built on its own branch and waits for Google Play review. It already
stores device registrations bound to the sign-in session (`push_registrations`, `register_push_token`)
and sends through Firebase only to registrations whose session is still live
(`_chat_call_push_tokens`, branch `feature/p1738-android-shell-proof`, migration
`20261208022100_p1738_ring_push.sql`).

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
  It is triggered by the message being written, not by P1810's 5-minute email pass. The mechanism is
  the implementer's choice, budgeted below. At most one push per chat per 10-minute window, with
  later messages folded into it.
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
2026-12-09). It never shows anything from a chat the recipient cannot read.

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
| Once P1738's Android app ships, a person gets the same alert twice (app and browser) | DEFER | Unblocked when P1738 ships: decide then which channel wins per device |
| Lock-screen text is visible without unlocking | MITIGATE | Founder decision in Solution 3 |
| The service worker change breaks the offline shell or call notifications | MITIGATE | Regression criteria below; the shell precache and `call-notify-sw.js` are re-tested |
| Busy event chat on the hike morning floods phones | MITIGATE | One push per chat per 10 minutes, window-limited |

**Non-Goals**
- Do NOT build the native Android or iPhone apps (P1738; iPhone postponed by the founder 2026-12-09).
- Do NOT make calls ring (P1738).
- Do NOT add a settings row, quiet hours or per-chat mute (P1770 ruling; the phone's Do Not Disturb
  governs delivery).
- Do NOT change P1810's email rule other than adding the channel.

## Dependencies

- **Needs P1810's alert rule** to decide what to push. The sender can be built in parallel; the
  trigger hookup comes after P1810's rule lands.
- **Needs P1738's registration store on main.** P1738 is built and waiting for Google Play. If it is
  still unmerged when this is built, this spec waits rather than building a second store.
- **Ships with P1816's Alerts ask**; without an ask, only people who already allowed notifications
  get pushes.

## UX Notes

- **Happy path (Android):** a rider sends "I need a ride", sees "Someone may reply…", taps Turn on,
  allows. An hour later a driver replies. With Chrome closed, the phone shows the driver's name and
  first line; tapping opens that chat.
- **Hike morning:** at 06:40, two hours before the start, a rider posts "I'm 10 minutes late" in the
  hike chat. Every member with push gets it within about 2 minutes; a second message at 06:43 is
  folded into the same push.
- **iPhone, not installed:** the same moment shows the Home Screen line instead of the button.
- **Refused:** the one refusal note, then never asked again in that browser.
- **Shared tablet:** the first person signs out; the second signs in. Nothing for the first person
  arrives from then on.

## Acceptance Criteria

Boxes marked *test build* are verified on a deployed HTTPS test build (the service worker does not
run in the local dev server); each names its `[post-deploy]` re-check on prod.

- [ ] *Test build:* on an Android phone with Chrome fully closed, a direct message to a person who
      allowed notifications shows a notification within about 2 minutes; tapping it opens that chat.
      `[post-deploy]` re-check on prod with the founder's phone.
- [ ] *Test build:* on a Home-Screen iPhone the same works; in a plain Safari tab the card shows the
      Home Screen instructions instead of asking. `[post-deploy]` re-check on prod.
- [ ] Pressing P1816's Alerts ask requests permission and registers the browser in P1738's store; a
      registration of the browser kind and one of the Firebase kind for the same person both work.
- [ ] A person who had already allowed notifications gets push without being asked again.
- [ ] Outside the event window, channel chatter produces no push. Inside it (24 hours before any
      event's start to its grace end), an event-chat message does, at most once per chat per 10
      minutes. A direct message pushes at any time. A muted chat never pushes.
- [ ] After sign-out, and after the session expires without a sign-out, no push for that account
      reaches that browser (tested by ending the session server-side).
- [ ] When a second person signs in on the same browser, the first person's pushes stop arriving there.
- [ ] Nothing is shown while a focused window already shows that chat.
- [ ] With every tab closed, an incoming call shows "… is calling you", which becomes "Missed call
      from …" when ringing ends unanswered; the call screen's "only while open" line is updated.
- [ ] The offline shell and the existing in-tab call notification still work (regression).
- [ ] Turning the kill switch on stops all pushes.

## Cost Budget

The push services (Google's and Apple's) bill nothing. The metered units are the hosting plan's edge
functions and database. Registry row: Supabase Free plan, *"500,000 edge function"* invocations (full
row in `docs/technical/metered-services.md`).

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Send invocations | 1 invocation per alert, fanning out to all the person's devices inside it; at most 6 per hour per active chat (one per 10-minute window) | alerts per hour | 0 real sends (fake push endpoint) |
| Call pushes | 2 per call (ring, then missed-call or close) | calls per hour x 2 | 0 |
| Session checks | 1 database read per alert, batched across devices | same as sends | n/a |
| Subscription writes | 1 per device on allow, 1 on sign-out or takeover | negligible | 1 created and deleted |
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
3. **Upgrade:** none needed.

**Rule 2 (scheduler) reason:** sends are triggered by the message write. A delayed check (grace up to
about 2 minutes, then the read test) needs one short deferred step. If the implementer chooses a
1-minute pass instead, that is 60 x 730 = 43,800 invocations a month, still within the plan. The
choice is recorded in the build.

## Pre-deploy Checklist

- [ ] Device check before build: a Home-Screen iPhone on the current iOS accepts web push from a test
      page (closes the UNVERIFIED in the Problem).
- [ ] VAPID key pair generated; the private key stored in the hosting secrets for test and prod (set
      by the founder) and registered per P834; the public key in the client build env, with a redeploy.
- [ ] New or changed edge function deployed to prod.
- [ ] Kill switch present and verified off on prod.

## Related

- **P1810** message alerts by email (dependency: the alert rule).
- **P1811** hike rides in the event chat (supplies the ride-offer ask moment and the hike-morning case).
- **P1770** call notification card after a call (reworded here; its ruling stands).
- **P1711** in-app calls (the ring step a call push rides on).
- **P1738** Android app with ringing calls (native push; its send-time session check is the model here).
- **P1761** `/app` page (would host the Home Screen instructions when built).

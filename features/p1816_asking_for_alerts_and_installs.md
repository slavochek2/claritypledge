---
status: week
type: story
rank: 400
workstream: clarity-chat
created_date: '2026-12-09'
tags: [pwa, notifications, install, android]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1816: One rule for when we ask: alerts, Home Screen, the Android app

## Problem

**Situation:** The site asks people for three related things, each built separately:

- **Install the web app:** the avatar-menu row, the settings card and the session-end banner (P493),
  the phone strip from the second visit (P1593), and the iPhone instructions drawer. One shared
  30-day dismiss cool-down; hidden on computers (decisions.md 2026-03-12).
- **Turn on notifications:** the card after a first call (P1770), which today only covers calls while
  a tab is open.
- **Install the Android app:** once it is public in Google Play, the Android install offer points
  there (P1738 D12), and `/app` will hand anyone the right install (P1761, backlog).

Phone alerts for messages (P1812) add a fourth reason to ask. On iPhone, alerts work only after the
site is added to the Home Screen, so there the install ask and the alerts ask are one journey.

**Complication:** The asks overlap. Each has its own timing, and none knows about the others:

> Founder, verbatim (2026-12-09): *"when we ask for notification permissions or we ask to install PWA,
> that's another one, and soon also suggest installing on Android if we know that's Android, you
> know. Those three things are so similar and maybe overlapping a bit and one is higher priority than
> the other. That needs a spec in itself as well, right? When and how we recommend it and improving
> what we have."*

> *"we ask with an explicit reason, e.g. when people first share in chat … the call-end prompt has no
> reason … It should be like, hey, next time you get a call, you want to get notified"*

**Question:** Which one ask does a person see, when, with what reason, on which device, and how do
the asks stay out of each other's way?

## Appetite

- **Blast radius:** medium. Every phone visitor sees at most one of these asks; a wrong rule either
  nags or never asks.
- **Reversibility:** high. Copy and timing, plus a small amount of stored state.
- **Decision density:** a few copy calls and one priority call.

## Solution

### 1. One decider

One piece of client logic decides which ask, if any, appears in a given moment. Every surface asks it
instead of deciding alone. Its inputs: device (Android with Google Play, Android without, iPhone,
computer), whether the site is installed, whether the Android app is installed and public, the
browser's notification permission and whether this device has an alerts subscription (P1812), each
ask's dismiss history, and the **moment** (Solution 2).

**At most one ask per screen, and at most one ask per visit** that the person did not start themselves.
Rows a person opens on purpose (the avatar menu's install row, settings) are always available and do
not count.

### 2. Moments with a reason

An ask appears only at a moment where its reason is true, and the copy says that reason:

| Moment | Ask | Reason (draft copy) |
|---|---|---|
| Right after sending your first chat message, or posting a ride (P1811) | Alerts | "Get a notification when someone replies?" |
| After a call ends | Alerts | "Next time someone calls you, get a notification?" (replaces P1770's card copy) |
| Second visit on a phone, no other ask due | Install | Today's strip (P1593), unchanged |
| An Android phone with Google Play, once the app is public | Android app | P1738 D12's offer, through this decider |

[FOUNDER DECISION: copy for each row.]

**Per device, an Alerts ask becomes:**

| Device | What Alerts asks for |
|---|---|
| Android, Android app installed | Nothing: the app handles calls (P1738) and, from the version that carries P1930, messages. Older versions get messages by email only |
| Android with Google Play, app public, not installed | "Install the app to get calls and replies" → Google Play; the web alerts permission is offered as a secondary "Not now, just this browser" |
| Android otherwise, computer | The browser's notification permission, then P1812's subscription |
| iPhone, not on Home Screen | "Add Clarity to your Home Screen to get notifications" → the iPhone instructions drawer, then the alerts ask on the first open from the Home Screen |
| iPhone, on Home Screen | The browser's notification permission, then P1812's subscription |

### 3. Priority when two are due

Alerts at a moment with a reason come first. Then the Android app. Then the generic install strip.
[FOUNDER DECISION: confirm the order.]

### 4. Dismissals

- **"Not now"** hides that ask for 30 days (today's install cool-down), per ask, per device.
- **A refusal of the browser's notification permission** cannot be asked again by the site. The
  decider stops the Alerts ask on that device and, once, says how to turn it on in the browser's
  settings (as P1770 does today).
- **Permission already granted** on this device: no ask. P1812 subscribes silently.

### 5. What exists is folded in, not duplicated

P1770's card, P1593's strip, P493's rows and the iPhone drawer keep their places and look. Their
"should I show?" logic moves into the decider. Nothing new appears on computers except the Alerts
ask (computers can receive web alerts).

## Invariants

- **The browser's notification permission is requested only from a press** on our ask, never on
  load. A request without a press is ignored or penalised by browsers (as `call-notify.ts` already
  holds).
- **One unrequested ask per visit at most.**
- **Inside the Android app, no web install ask and no web alerts ask** (P1738 Solution 8).
- **On computers, no install ask** (decisions.md 2026-03-12).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The one-per-visit rule delays the alerts ask past the moment it mattered | MITIGATE | Alerts at a reason moment outrank the install strip |
| iPhone users drop off between Home Screen and the alerts ask | ACCEPT | Apple's requirement; the first Home Screen open asks immediately |
| Detecting "the Android app is installed" from a browser is unreliable | MITIGATE | P1738 D12 already decides how it is detected; this spec reuses it |

**Non-Goals**
- Do NOT build push delivery (P1812) or the Android app (P1738).
- Do NOT build the `/app` page (P1761).
- Do NOT add asks on computers beyond Alerts.

## Dependencies

- Can ship before P1812: the install and Android rows work alone.
- **Its Alerts rows go live with P1812** (until then they keep P1770's call-only behaviour).
- Its Android app row goes live when P1738 is public **and the app version with message notifications (P1930) is live in
  Google Play**: before that, moving someone from the browser to the app costs them their message notifications.

## UX Notes

- **Rider posts a ride (Android, no app yet, app public):** after Post, one card: "Install the app to
  get calls and replies". The install strip does not also appear on that visit.
- **iPhone after a call:** "Next time someone calls you, get a notification? Add Clarity to your Home
  Screen first." The drawer shows the steps; on first open from the Home Screen: "Turn on
  notifications?"
- **Refused before:** the card says once how to turn notifications on in the browser, then stays away.

## Acceptance Criteria

- [ ] With install, Android-app and alerts all due on one visit, exactly one unrequested ask appears,
      in the order of Solution 3.
- [ ] After sending a first message or posting a ride, the Alerts ask appears with its reason.
- [ ] After a call, the card reads the new call copy.
- [ ] On iPhone outside the Home Screen, the Alerts ask leads to the Home Screen instructions, and the
      first Home Screen open offers notifications.
- [ ] Inside the Android app, no web install or web alerts ask appears.
- [ ] On a computer, no install ask appears.
- [ ] "Not now" hides that ask for 30 days on that device; a refused permission is never requested
      again.
- [ ] No permission request happens without a press (a test asserts the browser call only follows a
      click).

## Related

- **P1812** phone alerts for messages (the subscription this asks for).
- **P1770** call notification card. **P1593** install strip. **P493** install surfaces.
- **P1738** Android app (D12 install offer; Solution 8 no web asks inside the app).
- **P1761** `/app` page. **P1811** ride posts (a reason moment).
- decisions.md 2026-03-12 "PWA install surfaces are mobile-only".

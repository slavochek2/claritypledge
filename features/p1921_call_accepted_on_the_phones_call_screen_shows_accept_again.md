---
status: week
type: bug
rank: 453
severity: medium
workstream: calls
date_reported: '2026-12-25'
created_date: '2026-12-25'
drafted_by: fable
exec_model: opus
exec_effort: high
tags: [calls, android-app, incoming-call, hand-over]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1921: A call accepted on the phone's call screen shows Accept again in the app

## Summary

In the Android app, after the person presses Accept on the phone's own call screen (locked phone) and
unlocks, the app shows the chat for a moment and then the page's incoming-call card with a green Accept
button, before the call connects. It looks as if the call must be accepted a second time.

The founder, 2026-12-25 (voice note):

> "when the phone is locked, then they accept. And then after they accept and unblock their phone, they see
> this ringing animation. And there is a bit of lag. And for a second, I saw even a chat. So I think even
> the chat was shown before the person gets into the call."

> "what the user sees is still like this green thing and it looks as if they need to accept again. But
> they already accept it"

## Root Cause

Read from the code; **not yet reproduced on a phone** (`/reproduce` owns that).

1. Accept on the app's call screen opens the chat page with `#answer=<call id>`. `takeAnswerMarker()`
   (`src/lib/store-app-calls.ts`) reads it and marks the call as handed over for up to 20 seconds.
2. `useStoreAppCall` (`src/app/contexts/use-store-app-call.ts`) waits until the page's own call list shows
   that call as ringing, then asks the app to confirm and runs the page's Accept (microphone first, then
   accept). Until the call list has loaded, the page has no call to show, so the person sees the **chat**.
3. Once the call is in the list, `useIncomingCall` (`src/app/contexts/use-incoming-call.ts`, the comment
   "accepted on the phone's own call screen and being answered here: shown as answering, never as a new
   ring") builds the normal incoming call with `answering: true`. `IncomingCall.tsx` then renders its usual
   card: the caller, "is calling you...", **Decline**, and the green **Accept** button in its busy state.
   The ringtone is held back (`use-ring-signals.ts`), the card is not.
4. The card stays until the join starts, which waits for the app's confirmation, the microphone, and the
   server's accept. On a phone that was locked a second or more passes in each step: the "lag".

So the hand-over was built to stop a second **ringtone**, and to show the card as busy. It still shows the
incoming card with Accept and Decline. P1738's own text says the person "never hears two ringtones or sees
two Accept buttons" (Solution 5, "One ring inside the app"); the second Accept is what is seen here.

UNVERIFIED: whether the pulsing rings the founder describes are the phone's own call screen still on top
for a moment, or the page. On main the page's incoming card has no pulsing rings; P1918 (open branch) adds
them to the phone's incoming screen, and they would show during a hand-over too unless this is fixed.

## Invariants

- From P1738 (security review): the page answers only an Accept the app itself handed over, confirmed by
  the app (`confirmAnswerWithApp`), and only while that call still rings. A link carrying `#answer=` in a
  browser answers nothing. The fix changes what is shown, never what is answered.
- From P1711 D21: the microphone is asked for before the call is accepted. If it is refused, the person is
  told and the call is not joined silently.
- A hand-over the page never completes (the app refuses, the call is gone, 20 seconds pass) must end on
  something the person can act on: the ordinary incoming card if the call still rings, or the end message.

## Reproduction Steps

1. A real Android phone with the store app installed and signed in as a test account, "receive calls" on.
   Lock the phone.
2. From a second test account in a desktop browser, call the first account (a one-to-one call).
3. On the locked phone, press Accept on the phone's call screen. Unlock when asked.
4. Observe the app until the call is connected: the chat appears, then the incoming-call card with Decline
   and a green Accept (busy), then the call.

Without a phone, the page half can be shown in a unit test: with a hand-over set for a ringing call
(`takeAnswerMarker` returning its id), `incoming-accept` and `incoming-decline` are in the page.

**Reproduction rate:** reported once by the founder; expected every time from the code, with the visible
length depending on how fast the phone loads the page.

## Expected Behavior

From the moment the app opens after Accept on the phone's call screen, the person sees the call
connecting: the caller's name once it is known and "Connecting…" (today's word on the call screen), with a
way to cancel. No Accept button, no "is calling you...", and no ringing rings. The chat is not shown first.

`[FOUNDER DECISION: what the connecting screen offers]` While it connects, the one action is to give up on
the call. Options: (A) the call screen's own red button, as while a call is joining; (B) no button until
connected. Not chosen here; A is what a call that is joining shows today.

## Actual Behavior

The chat, then the incoming-call card with the caller's name, "is calling you...", Decline and a green
Accept in its busy state, then the call. The ringtone does not play (that part of the hand-over works).

## Affected Files

- `src/app/contexts/use-incoming-call.ts` — the hand-over is folded into `incoming.answering`, so the
  incoming card is still built.
- `src/app/components/calls/IncomingCall.tsx` — renders Decline and Accept for any incoming call, busy or
  not. P1918's branch changes this file (the incoming dock); build after it ships, or on top of it.
- `src/app/contexts/use-store-app-call.ts`, `src/lib/store-app-calls.ts` — the marker and the hand-over
  state (`handedOverCall`, `subscribeHandover`) that a connecting screen can read from the first render,
  before the call list has loaded.
- The chat page's call layer (`src/app/contexts/call-layer-overlays.tsx`) — where a connecting screen for a
  handed-over call would be shown in place of the chat.

## Severity

**Medium** — the call does connect, but every call answered from the lock screen shows a second Accept and
a moment of the wrong screen, on the surface where a first-time user meets the product.

## Fix Approach

Treat a handed-over call as a call that is joining, not as one that is ringing in:

1. While `handedOverCall()` is set, the page shows the call's connecting screen (name when known,
   "Connecting…") from the first render, over the chat, and builds no incoming card for that call.
2. Accept's own steps do not change (confirm with the app, microphone, accept). When the hand-over ends
   without a join (refused by the app, call gone, microphone refused, 20 seconds), fall back as the
   invariants say.
3. Tests: a unit test for the page half (hand-over set: no `incoming-accept`, the connecting screen shown;
   hand-over refused: the ordinary card or the end message), and a look on a real Android phone.

Surface spread: `handedOverCall` has two readers today (`use-incoming-call.ts`, `use-ring-signals.ts`);
both were read for this report. The iPhone path (`noticeOnly`) has no call screen of its own and is not
part of this bug.

Rejected-alternatives check: `scripts/search-decisions.sh` for hand-over, `answer=`, "accept again"
returned no ruling on what the page shows during a hand-over (both logs searched).

## Acceptance Criteria

- [ ] On a real Android phone with the app, a call accepted on the locked phone's call screen never shows
      an Accept button or "is calling you..." in the app afterwards.
- [ ] From the first screen after unlocking, the app shows the call connecting, not the chat.
- [ ] The call connects as before, with the microphone asked first when it was not yet allowed.
- [ ] If the hand-over fails (the caller cancelled meanwhile, or the microphone is refused), the person
      sees what happened and is not left on a connecting screen.
- [ ] A call that rings in while the app is open and on screen still shows Decline and Accept as today.
- [ ] In a browser (no app), an incoming call is unchanged, and a link with `#answer=` answers nothing.
- [ ] `[FOUNDER DECISION]` The founder's answer on what the connecting screen offers is recorded here.
- [ ] Regression test passes for the page half (hand-over set: no Accept in the page).
- [ ] No console errors during the flow.

## Related

- P1738 (the Android app with ringing calls, Part B: the app's call screen and the hand-over).
- P1711 (the direct call: Accept, microphone first).
- P1918 (one call dock and call sounds; changes the incoming screen on its open branch).

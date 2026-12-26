---
status: all-done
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
pipeline_ran: [create-bug, dev, ship]
spec_review_hash: 4282859a8d6a4404e52b32b8aa50cc289393d85b1d2ad80bdb4de014ebd1aa5b
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-26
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

The pulsing rings the founder describes are most likely the page's own: P1918 has shipped, and the page's
incoming card draws `CallRings` around the caller on a phone (`IncomingCall.tsx`). Not ruled out: the
phone's own call screen still on top for a moment.

Two more parts of the gap, found by the spec review (2026-12-25):

5. `endHandover` runs as soon as the app confirms the Accept, before the microphone and the server's accept.
   From then on the card shows because the page's own Accept is under way (`answering`), not because of the
   hand-over. A fix keyed to `handedOverCall()` alone leaves the card up for that whole wait.
6. `direct.incoming` is the only trigger `useStoreAppCall` reads: the page's Accept runs when the incoming
   call is the marker's call. The fix must keep building it and change only what is drawn.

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

**Founder decision, 2026-12-25 (D1):** while it connects, the screen offers the call screen's own red button,
to give up on the call, as a call that is joining shows today. Rejected: no button until connected.

## Actual Behavior

The chat, then the incoming-call card with the caller's name, "is calling you...", Decline and a green
Accept in its busy state, then the call. The ringtone does not play (that part of the hand-over works).

## Affected Files

- `src/app/contexts/use-incoming-call.ts` — the hand-over is folded into `incoming.answering`, so the
  incoming card is still built.
- `src/app/components/calls/IncomingCall.tsx` — renders Decline and Accept for any incoming call, busy or
  not (P1918's dock is on main).
- `src/app/contexts/use-store-app-call.ts`, `src/lib/store-app-calls.ts` — the marker and the hand-over
  state (`handedOverCall`, `subscribeHandover`) that a connecting screen can read before the call list has
  loaded.
- `src/app/contexts/direct-call-shared.ts` — the `Incoming` and `DirectFlow` types the connecting screen
  reads.

The incoming layer is drawn from `call-layer-overlays.tsx`, which loads just after the app opens
(`chat-layer.tsx`, `now: true`) and is precached by the service worker. The connecting screen can therefore
appear only once that chunk is in, a moment after the first paint. That gap is far shorter than the
call-list load the founder saw, and AC 2 is checked on the phone.

## Severity

**Medium** — the call does connect, but every call answered from the lock screen shows a second Accept and
a moment of the wrong screen, on the surface where a first-time user meets the product.

## Fix Approach

Treat a handed-over call as a call that is joining, not as one that is ringing in:

1. **Confirm at once.** The page asks the app to confirm the marker as soon as it reads it, not once the call
   shows. A marker the app refuses (a link in a chat) ends the hand-over at once and shows nothing. Only a
   confirmed hand-over is drawn as connecting, and only a confirmed one can decline anything (Invariant 1).
2. **Keyed to the handed-over call, and lasts until the join.** For that call id, from the app's
   confirmation until the page's Accept hands the call to the call screen (`connectTo`, after which P1918's
   `opening` shows Connecting…), the incoming layer draws the connecting screen. The incoming call is still
   built, so `useStoreAppCall` still answers it and still reports `ringDone`. The hand-over no longer ends
   when the app confirms; it ends when the Accept resolves (joined or refused), or as below.
3. **Before the call list has loaded,** the same screen shows from the marker alone, with the chat's name
   when the chat list knows it.
4. **What it draws.** The caller's picture and name (once known), "Connecting…" (`CALL_SCREEN_COPY.connecting`),
   no rings, and one red button with the call screen's Leave (D1).
5. **Endings.** The call ends, or is answered on another device, before the page's Accept starts: the
   existing short note ("The call has ended." / "Answered on another device.") and the hand-over ends. The
   microphone is refused: the hand-over ends and the ordinary card shows with its microphone help, so the
   person can allow it and press Accept (Invariants 2 and 3). The call never shows within 20 seconds: the
   hand-over ends with "The call has ended." unless the call is ringing, in which case the ordinary card shows.
   A different call that was already ringing keeps its own ordinary card (AC 5); the handed-over call waits
   behind it, and if the hand-over lapses meanwhile it ends with no note, since that call still rings (review
   round 1). A call that rings in after the hand-over waits behind it, as any second call waits today: the page
   shows one incoming call at a time.

   **Known limitation (review round 1):** with two calls ringing for the same person at once and the newer one
   accepted on the phone, the page answers it only if the older call ends within the 20 seconds; otherwise it
   shows the ordinary card again once the older one is gone. Same as before this fix (the old marker waited the
   same way); two direct calls ringing for one person at once is rare.

   **Written down at review round 2 (verdict FINISH, so recorded, not fixed):**
   - Accept pressed on the page, the microphone refused, then the phone locked and the same call accepted on
     its call screen: the hand-over ends at once and the microphone-help card shows, so Accept is pressed
     again (MEDIUM, reproduced in a test, rare; nothing is lost).
   - A session that expires without the sign-out step leaves a confirmed hand-over up to its 20 s lapse;
     a lapse while the call waits behind an older one and its ring deadline has passed ends with no note;
     the recording gate does not yet count the pending hand-over (all LOW).
   - The connecting screen does not move focus into itself, says "Incoming call from" to a screen reader
     (new wording is a founder decision), and carries an unused `video` field (all LOW).
6. **The red button** declines the handed-over call (D2). It works before the call list has loaded, and
   ending the hand-over disarms the marker, so the call can no longer answer itself afterwards.
7. Tests: unit tests for the page half (each ending above, the red button before and after the list loads,
   an unconfirmed marker shows nothing), and a look on a real Android phone.

Surface spread: `handedOverCall` has two direct readers (`use-incoming-call.ts`, `use-ring-signals.ts`) and
one indirect one: `useStoreAppCall` reads `incoming.answering`, which the hand-over sets, to report
`ringDone` (review). All three were read. The iPhone path (`noticeOnly`) has no call screen of its own and
is not part of this bug.

**D2 (agent's call, 2026-12-25, from the existing decline path):** the red button sends the call's
decline, which already hangs the call up when the server has taken an Accept meanwhile. The caller sees
"Call declined". Rejected: hang up, which ends a call still ringing as missed ("No answer"), though the
person did turn it down.

**D3 (agent's call, 2026-12-25):** the connecting screen is drawn by the incoming layer, which already owns
this call until `connectTo`, and not as a new state of the call screen. A new call-screen state would run
the in-call screen's controls and panels (chat, transcribe) for a call nobody has joined. The hand-off to
the call screen is the one P1918 made for an ordinary Accept.

Rejected-alternatives check: `scripts/search-decisions.sh` for hand-over, `answer=`, "accept again"
returned no ruling on what the page shows during a hand-over (both logs searched).

## Acceptance Criteria

- [x] On a real Android phone with the app, a call accepted on the locked phone's call screen never shows
      an Accept button or "is calling you..." in the app afterwards, unless the hand-over failed (AC 4).
      (2026-12-26, S22 Ultra, test app built from main, page = this branch on the test host as build Q;
      three calls accepted by the founder on the locked phone: the page was read 6 times a second over
      the WebView debug socket, and `incoming-accept` and `incoming-call` were never present.)
- [x] From the first screen after unlocking, the app shows the call connecting, not the chat.
      (Calls 2 and 3: the first visible state was `incoming-connecting` reading "TP Test Partner
      Connecting… Leave", 15:32:23 and 15:36:01 UTC, then the call screen.)
- [x] The call connects as before, with the microphone asked first when it was not yet allowed.
      (Call 1 on a fresh install with the microphone not allowed: Android asked, the founder allowed it
      (`RECORD_AUDIO` granted, `USER_SET`), and both sides showed two people; calls 2 and 3 connected too.)
- [x] If the hand-over fails (the caller cancelled meanwhile, or the microphone is refused), the person
      sees what happened and is not left on a connecting screen: the end note for a call that is gone or
      was answered elsewhere, the ordinary card with its microphone help for a refused microphone.
      (`p1921-handover-connecting.test.tsx`: ended, ended before load, elsewhere, lapse, mic refused.)
- [x] A call that rings in while the app is open and on screen still shows Decline and Accept as today.
      (Controls in the same file, and the unchanged p1711 incoming-call suites.)
- [x] In a browser (no app), an incoming call is unchanged, and a link with `#answer=` answers nothing.
      (`takeAnswerMarker` is gated on the app; p1738-part-b-page suite passes; unconfirmed test.)
- [x] While the call connects, the red button is there and gives up on the call (D1). (Rendering test
      clicks Leave; flow test: giving up before the list loads sends the decline.)
- [x] Regression test passes for the page half (hand-over set: no Accept in the page). (THE REGRESSION
      test: Accept pressed while the microphone is asked keeps the connecting view.)
- [x] No console errors during the flow. (The phone WebView's buffered console after calls 1 and 2:
      no errors or exceptions; warnings only, LiveKit's on hang-up and one realtime channel warning
      before the call. The caller's page logged no errors in any call.)
- [x] Browser check owed: `/chats/c/<chat>` in the Android app, right after Accept on the locked phone's
      own call screen — the connecting screen (caller name and picture, "Connecting…", one red Leave, no
      Accept, no rings), then the call screen; and Leave on it declines the call.
      — seen 2026-12-26 on the S22 Ultra: the connecting screen as described (the test caller has no
      photo, so the picture is the "TP" initials), no Accept, no rings, then the call screen. Leave on it
      was not caught on the phone: the screen lasted 1 to 6 s before the call opened, one automatic press
      came 0.2 s late, and one try hit a leftover call. Founder: close it with that part proven by the
      tests only (the rendering test clicks Leave; the flow test sends the decline).

## Related

- P1738 (the Android app with ringing calls, Part B: the app's call screen and the hand-over).
- P1711 (the direct call: Accept, microphone first).
- P1918 (one call dock and call sounds; changes the incoming screen on its open branch).

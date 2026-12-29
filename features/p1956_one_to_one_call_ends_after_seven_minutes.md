---
status: week
type: bug
rank: 483
severity: high
date_reported: 2026-12-29
created_date: 2026-12-29
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, hang-up, android, observability]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
---

# P1956: A one-to-one call ends for both people after about 7 minutes, with nobody pressing anything

## Summary

Two one-to-one video calls on production ended for both people about 7 minutes 15 seconds after joining. Both ended as `hung_up` while both people were still connected and talking, and neither pressed anything. Nothing records which device sent the hang-up or which code path sent it, so the cause cannot be read from the data. The founder's words: *"the call, most importantly, ended after seven minutes and then again ended after seven minutes. That's so weird."*

Related: P1949 (shipped 2026-12-28) made a hang-up from Android or a headset end a one-to-one call for both. Its decision entry (decisions.md 2026-12-28 [product]) sets this falsifier: *"One-on-one calls keep ending when a headset connects, with nobody pressing its button."* This bug may be that falsifier firing. That is unproven, see Root Cause.

## Root Cause

**Under investigation.** Established from production data (read-only queries, 2026-12-29):

| Call | Answered (UTC) | Caller's last join | Ended | After caller's join | Reason |
|---|---|---|---|---|---|
| `6685a017…` | 09:02:55 | 09:03:23 (rejoin, see below) | 09:10:40 | 7 m 17 s | `hung_up` |
| `dfb4e337…` | 09:10:56 | 09:10:59 | 09:18:13 | 7 m 14 s | `hung_up` |

- **A device sent it, not the server's check.** The sweep (`chat_call_sweep`, cron `* * * * *`) last saw both people at 09:10:03 and 09:18:02. Both ends fall between two sweep runs. The sweep's own `hung_up` endings need both people gone for 2 minutes, or one person alone for 5 minutes (`chat_call_sweep_call`). Neither applies: `chat_call_seen.gone_at` is null for both people in both calls.
- **No limit was hit.** `ends_at` was 3 hours after the start. Client limits: `CALL_MAX_MS` is 30 min, `HIDDEN_MAX_MS` is 2 min while the page is hidden. Neither is 7 minutes, and each ends with its own reason, not `hung_up`.
- **Both people were on Android.** 4 of the day's 5 Mixpanel `call_quality` events are `$os: Android, $browser: Chrome` (the fifth is a 16 s session on Mac OS X). The 4 match these calls by duration: caller 436 s and 434 s, partner 463 s and 427 s. Whether each person used the store app's WebView or the Chrome browser **cannot be told**, because no event or row records it.
- **Connection.** Caller: 0 s weak, 65–75 ms round trip. Partner: 30 s and 15 s weak, 327 and 634 ms round trip.
- **Rejoin.** In the first call the caller's connection dropped about 25 s after answering. A second `chat_call_seen` row joined at 09:03:23 under the same login session. The founder: *"on my side first was connected, then i disconnected."* The partner did not drop.
- **Timing lean.** Both ends are about 7 m 15 s after the **caller's** join. The partner's join differs (7 m 43 s in the first call). That slightly favours the caller's device as the sender. It is a lean, not evidence.

**Why it cannot be read from the data.** `chat_call_respond('hang_up')` ends the call with `_chat_call_end(c.id, 'hung_up')` and keeps no record of who sent it or why. The app has eleven `hang_up` send sites. Several of them wait until the page is shown before sending (`whenVisible`, `untilShown`):

- `src/app/contexts/use-direct-leave.ts:173`: the red button, a switch, and Android/headset `callEndedBySystem` (P1949, via `use-after-leave.ts:202`)
- `src/app/contexts/use-outgoing-timers.ts:60, 96`: a call left to a newer ring; the caller's ring deadline
- `src/app/contexts/use-incoming-call.ts:231`: an Accept that lost or was dropped
- `src/app/contexts/use-call-unload.ts:84`, `direct-call-shared.ts:254`: page close or sign-out with a call owed
- `src/app/contexts/direct-call-shared.ts:280, 282, 331`, `use-direct-call-flow.ts:245, 258`: owed hang-ups and their retries

**Reproduce, 2026-12-29 (desktop): not reproduced.** `e2e/p1956-reproduce.spec.ts` held a one-to-one video call between two desktop Chromium pages on TEST for 10 minutes with nobody touching it: no `hang_up` request, both screens still `direct`, the server row open, both timers past 10:00 (`1 passed (10.9m)`). Its control then passed: A's End call was caught by both the request listener and the stack wrapper, the server recorded `hung_up`, and B left. **H3 is killed for a steady desktop call.** The cause needs a phone, the store app, or a page lifecycle event (hidden, full screen, Back, reload), which this probe deliberately does not create. In production history, no one-to-one call had lasted past 9.5 minutes before these two, and these are the first video calls past 6 minutes. The phone on the founder's USB cable (a Galaxy S22 Ultra) was not used for these calls: its log shows no camera or microphone use between 16:02 and 16:18 local time.

**Founder's phone and app.** The founder called from a Galaxy S25 Ultra in the store app (version 1.7, installed 2026-12-29 10:44 local). Only the first call had transcription running (a `transcribe_rooms` row from 09:05:11 to 09:10:42 UTC). The second call had none and still ended at 7 m 14 s, **so transcription is not the cause.**

**The partner was on store app 1.0 (correction: an earlier draft of this paragraph said nothing records it).** `push_registrations` keeps each device's shell and `app_version` (P1738). For the two people in these calls: the founder `capacitor` 1.7 (updated 09:40 UTC), the partner `capacitor` **1.0**, updated at 09:02 UTC, the moment she joined the first call. The version name stayed "1.0" through every build from 2026-12-11 to 2026-12-26 (`build.gradle` history; "1.4" came on 2026-12-27). Those builds already contain `CallConnection.onDisconnect` → `StoreShellPlugin.emitCallEndedBySystem()` (seen at `bfef4b264`). The app loads the live website, so her page ran current web code, including P1949 (2026-12-28), which makes `callEndedBySystem` end a one-to-one for both. The two-phone test below used app 1.7 and 1.6, never 1.0.

**Leading hypothesis (H1 on the partner's side, UNVERIFIED):** Android ended the app's self-managed Telecom connection on the partner's phone (cause unknown), the old shell reported `callEndedBySystem`, and since P1949 the page turned that into a hang-up for both. Before P1949 the same event would only have taken the partner out of the call. Confirm with the partner's phone log, or the hang-up path record below (it would read `system`).

**The early drop in the first call was an app crash.** The S25's crash log holds one entry from that day: at 16:03:13 local (09:03:13 UTC), `com.claritypledge.app` died with `NullPointerException: Attempt to invoke virtual method 'int android.media.AudioDeviceInfo.getType()' on a null object reference` at `CallSound.mic(CallSound.java:257)`, called from `CallSound.state` on the `tell` runnable after an audio change. Line 257 calls `r.getAudioDevice()` twice: once to test for null and once to read the type. Android answers each call live, so the microphone can disappear between the two calls. Android restarted the app, and the page rejoined at 09:03:23. No other crash was logged, so this explains the drop, not the 7-minute ends. It can hit any Android phone on app 1.7 (P1942's `CallSound` shipped 2026-12-28) whenever the call's microphone changes.

**Reproduce, 2026-12-29 (two phones): not reproduced.** The founder's S25 (store app 1.7, founder's account) video-called a Galaxy S22 Ultra (store app, a second account), with the S25 on USB and its full log recorded live. Answered at 10:35:19 UTC. The S25 was put in full screen and muted. Both stayed untouched. At 10:45:02 the S22 lost the S25's hotspot Wi-Fi; it showed Rejoin, rejoined at 10:45:33, and dropped again near 11:00. The server still had the call open at 10:55:10, 19.9 minutes in and past 7 m 15 s after both the answer and the rejoin. The S25's log shows no `telecom: disconnect`, no `callEndedBySystem`, no crash and no stop of the call service from 10:35:23 to 10:58. **H1 is killed for the founder's phone in this setup, and so is H2 for a callee's drop and rejoin.** What remains differs from the incident: the partner's phone, its app or browser and version, its network, and a real conversation (here both phones were silent). Without the tracking below, the next occurrence cannot be explained either.

**Hypotheses to test in `/reproduce`:**

- **H1 (P1949):** one phone's Android Telecom connection (`CallConnection.onDisconnect`) fired `callEndedBySystem`, which now ends the call for both. This requires that phone to be in the store app. *Cheapest disproof:* the new hang-up path record (below) shows a different path, or both people were in Chrome.
- **H2:** an owed or retried hang-up from an earlier state, such as the first call's drop and rejoin, was sent when the page became visible. *Cheapest disproof:* the path record, plus a 10-minute call with no drop.
- **H3:** something on a roughly 7-minute clock (a token renewal, a ring or ring-deadline timer that was not cleared after answering) reaches a hang-up site. *Cheapest disproof:* a 10-minute two-phone call with no drop that does not end.

## Invariants

- A page close or a lost connection only leaves a one-to-one call; it never ends it for both (P1920 D2, decisions.md 2026-12-25).
- Call telemetry carries numbers and named paths only: no names, chat ids, call ids or content (P1862, `use-report-call-quality.ts`).
- A hidden tab makes no background requests (`docs/technical/metered-services.md` rule 3). Recording why a hang-up was sent rides on the hang-up request that already goes out. It adds no request of its own.

## Reproduction Steps

1. Two Android phones, each signed in to a production test account: one in the store app (1.6), one in Chrome. Repeat with both in Chrome and with both in the app.
2. Phone A opens a one-to-one chat with B and presses **Video call**. B answers.
3. Both keep the call screen in the foreground. Turn on transcription on A, as in the incident. Enter full screen at least once.
4. Wait 10 minutes without touching the end buttons.
5. Observe: the call ends for both at about 7 m 15 s (incident), or it keeps going.

**Reproduction rate:** 2 of 2 calls on 2026-12-29. Not yet reproduced on demand.

## Expected Behavior

A one-to-one call goes on until a person ends it or a stated limit is reached. When it ends, the record says which device ended it and by which path. A later report like this one can then be answered from data instead of guesses.

**Founder decision, 2026-12-29 (reverses part of P1949, whose own falsifier fired: "One-on-one calls keep ending … with nobody pressing its button"):** an Android `callEndedBySystem` (a system or headset hang-up) only takes that person out of a one-to-one call, as P1793's leave does (`leaveDirect('decline')` semantics: ends for both only when nobody else is in the call). Only the red button and a switch to another call end it for both. P1949's other half stays: the direct flow lets go of the call, so Call and Video call work again. Accepted cost: a real headset hang-up also only leaves; the server ends a one-to-one after 5 minutes alone. Also decided: the partner is asked to update the app (1.0 → latest), and the tracking below is built after this change. **And (founder, same day): a hard minimum store-app version**, its own spec to be filed: below it the app shows only an "update the app" screen with a Play Store button, enforced by the website (every version loads it). The minimum is the first release containing the P1960 crash fix, never 1.7. On 2026-12-29 `push_registrations` showed two people on 1.0 and one each on 1.5, 1.6 and 1.7. Until then, people on old versions are asked to update by hand.

## Actual Behavior

Both calls ended for both people at about 7 m 15 s, recorded as `hung_up`, with nobody pressing anything. The founder *"just saw it ended"*. The partner was mid-sentence.

## Additional scope (founder, 2026-12-29)

The partner said the founder was *"not loud enough"*, even when the founder spoke into the phone's own microphone. Nothing measures sent loudness, so the report cannot be checked. Add the sent microphone level to `call_quality`. Do not change audio processing on this evidence; the same goes for P1942's raw microphone in the app with a headset.

## Affected Files

- `supabase/migrations/…_p1892_meeting_hours.sql`, `chat_call_respond`: `hang_up` keeps no sender or path (latest definition; a new migration replaces it)
- the eleven `hang_up` send sites listed in Root Cause: each must name its path
- `src/app/contexts/use-after-leave.ts:202`, `call-provider.tsx` (`useStoreAppCall`'s `leave`): the P1949 path
- `android/app/android/app/src/main/java/com/claritypledge/app/CallConnection.java`: `onDisconnect` / `onAbort`
- `src/app/contexts/use-report-call-quality.ts`, `src/lib/calls/call-quality-record.ts`: sent audio level
- `src/lib/mixpanel.ts`: no app-versus-browser marker

## Severity

**High.** A one-to-one call, the core of the call feature, ends by itself after about 7 minutes. That happened in 2 of 2 calls between real people, and there is no workaround but calling again.

## Fix Approach

1. **Record, then reproduce.**
   - Server: `chat_call_respond` takes an optional named path (`button`, `system`, `switch`, `page_close`, `sign_out`, `ring_left`, `ring_deadline`, `accept_lost`, `retry`) and stores the sender's user id and that path with the end. Use new nullable columns on `chat_calls`. Old clients send no path, and the end still works.
   - Each send site passes its path.
   - Client: a Mixpanel super-property for app versus browser (`isStoreApp()`), plus the sent microphone level in `call_quality`.
2. Ship the recording, then run the 10-minute two-phone reproduction.
3. Fix the path the record names. If it is H1, the founder decision above comes first.

Before writing, grep `docs/decisions.md` for any metered-services decision that would cover a path field on an existing request. Rule 3's sixth exception covers the press itself.

## Acceptance Criteria

- [ ] After any one-to-one call ends by a hang-up, an operator can read from production data which person's device sent it and by which path (button, system or headset, page close, …)
- [ ] Every `call_quality` event says whether it came from the store app or a browser, the app's version, and the sent microphone level
- [ ] The store app no longer crashes when the call's microphone changes mid-call (`CallSound.mic` reads the recording's device once); a unit test covers a recording whose device is gone
- [ ] A 10-minute one-to-one video call between two Android phones (app↔Chrome and Chrome↔Chrome), with transcription on and full screen entered, keeps going until a person ends it
- [ ] The red button still ends a one-to-one for both; a page close still only leaves (P1920)
- [ ] Regression test reproduces the confirmed path and passes after the fix
- [ ] No console errors in the call flow

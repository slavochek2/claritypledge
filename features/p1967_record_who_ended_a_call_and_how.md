---
status: week
type: task
rank: 490
created_date: '2026-12-29'
tags: [calls, observability, hang-up, android]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 5b9e221d722ecad00f9a8473235961280c627ea035f3b42404d3253316d62f49
spec_review_vendors: [gemini, openrouter]
---

# P1967: Record which device ended a call, by which path, and how loud the microphone was

## Problem

**Situation:** On 2026-12-29 two one-to-one video calls ended for both people after about 7 m 15 s, with nobody pressing anything (P1956). The server recorded `hung_up` both times.
**Complication:** `chat_call_respond('hang_up')` keeps neither who sent the hang-up nor which of the app's send sites sent it. Two test calls did not reproduce the end, so the cause is still a hypothesis. `call_quality` does not say whether a person was in the store app or a browser, and nothing measures how loud a person's microphone was, although the partner said the founder was "not loud enough", even on the phone's own microphone.
**Question:** What must be stored so the next call that ends by itself can be explained from data?

> Founder, verbatim (2026-12-29): "should we update it so next time we know which app version users use?"

The app version is already stored: `push_registrations.app_version`, per device (P1738). What is missing is the link from an ended call to the person and the path.

## Appetite

- **Blast radius:** high. The change replaces the server function that every hang-up, cancel, decline and accept of a one-to-one call goes through, on every app and page version in use.
- **Reversibility:** medium. The web part is a git revert. The function can be replaced again; the columns can stay.
- **Decision density:** none left. The founder settled the scope on 2026-12-29.

## Solution

### 1. The server stores who and how

- `chat_calls` gains two nullable columns: `ended_by` (the person whose request ended the call, emptied if their profile is deleted, as `started_by` is) and `ended_path` (a path from section 2, or one of the server's own three below).
- `chat_call_respond` takes a third argument, `p_path`, with a default of null. It is used only with `hang_up`. The request that ends the call writes both columns in the same update as the end. A later request finds the call ended and changes nothing, so the first one stays on record.
- Every end is written by one helper, `_chat_call_end`. It gains the sender and the path as arguments with defaults, so its other callers stay as they are, and no second update (and no second message to the two people) is needed.
- **One version of each function, never two.** Both functions are dropped and created in the same migration, with the same grants. With two versions present, a call with the old arguments is ambiguous and is refused: no hang-up, decline or once-a-minute check would work. P1930 did the same for `register_push_token` (`20261225171349_p1930_app_message_notifications.sql`). The migration carries the `client-safe` marker, never `requires-frontend`, which would apply it after the web deploy.
- **A path never stops a hang-up.** No path (an old page) stores the sender and an empty path. A name that is not on the list stores `unknown`. Neither is an error.
- The server's own three paths: `cancel` (a caller's cancel that crossed the answer, which already ends the call as `hung_up`; stored with its sender), and, from the once-a-minute check with no sender, `server_alone` (one person alone for 5 minutes) and `server_empty` (both gone for 2 minutes).
- Only an answered one-to-one call that ends as `hung_up` gets these. Every other end leaves both columns empty, because `end_reason` explains it. That includes an Accept given up while it still rings, which ends as `missed`: storing it would tell the caller that the other person had pressed Accept.

### 2. Each place that sends `hang_up` names its path

| Path | Sent from (`src/app/contexts/`) | Meaning |
|---|---|---|
| `button` | `use-direct-leave.ts` | The red button |
| `system` | `use-direct-leave.ts` | Android or a headset ended it, with nobody else in the call (P1963) |
| `switch` | `use-direct-leave.ts`, `use-direct-call-flow.ts` | The person went to another call, also when that overtook a join still opening |
| `declined_notice` | `use-direct-leave.ts` | Leave pressed in the recording notice, before joining |
| `join_failed` | `use-direct-call-flow.ts` (the engine never connected) | This device could not join the answered call |
| `ring_left` | `use-outgoing-timers.ts` | An answered call was left for a newer ring, which did not take it |
| `ring_deadline` | `use-outgoing-timers.ts` | Answered at the last moment, and nobody here joined |
| `accept_lost` | `use-incoming-call.ts` | The person called had given up their Accept (a deadline, a Decline, another call), and the server had taken it |
| `page_close` | `use-call-unload.ts` through `endOnUnload` | The page closed |
| `sign_out` | the same, and a ring's late answer (`endRingReply`) | A sign-out or a change of account |

- `withdraw` (`direct-call-shared.ts`) takes back a ring for several reasons, so its caller passes the path: `cancel` (Close pressed), `switch` (another call taken) or `ring_left` (an older ring).
- **`retry` is a prefix, not a path of its own.** A hang-up sent again, after a failed try or as the page closes, says `retry:` and its first path, for example `retry:system`. On its own, `retry` would erase the reason this work is for. The list of owed hang-ups therefore keeps each one's path. An owed call for which no hang-up was tried yet (an Accept or a Decline still on its way) gets `page_close` or `sign_out`.
- The founder's list had nine names. `declined_notice` and `join_failed` are added because two of the eleven send sites fit none of the nine.
- The TypeScript type makes the path a required argument for `hang_up`, so a new send site cannot leave it out.

### 3. How each person's stay ended goes on `call_quality`

A path on `hang_up` is not enough. Since P1963, a system end with the other person present sends **no** `hang_up`, and that is exactly the case P1956 suspects. It must be readable without a new request, so it goes on the event each page already sends when a person's time in a call ends, as `left_by`.

The event is sent the moment the call starts to close, before the engine says why. So the reason has to be noted first:

| `left_by` | Noted by |
|---|---|
| `button`, `system`, `switch`, `sign_out` | The app's own leave, before it tells the engine. The first one noted wins |
| `alone_timeout` | The "Are you still there?" question when its time runs out. It uses the button's leave today, in a chat call and in an event room, and nobody pressed anything |
| `lost`, `taken_over`, `limit` | The engine, which knows why while it closes but does not say so. P1958's branch adds that value (`leavingAs`); this work uses it. `limit` means this page's own limits |
| `page_close` | The event's own page-close listener, when nothing was noted before it |
| `other_side` | Nothing was noted and the engine closed normally: the other person, a host or the server ended it. For a server time limit, the call's `end_reason` says so |

It is set on every `call_quality` event, one-to-one and group. The event also gains `in_app`: 1 in the store app, 0 in a browser (`isStoreApp()`).

### 4. The sent microphone level goes on `call_quality`

Read every 5 seconds with the readings the event already takes, from the microphone's `media-source` entry in the sender's statistics. It gives `audioLevel` (one instant) and two running totals, `totalAudioEnergy` and `totalSamplesDuration`. The difference between two readings of the totals is the level over that whole time, so it is used where present, and `audioLevel` otherwise.

- `mic_level_avg_db`: average level over the readings with sound, in decibels below full scale (0 is the loudest possible).
- `mic_level_max_db`: the loudest reading.
- `mic_heard_s`: seconds in readings with sound above the floor, so a quiet microphone can be told from a silent person.
- `mic_raw`: 1 when the app used the microphone without the browser's processing (P1942, a headset in the app), 0 otherwise. The level is what leaves the phone, after the browser's own automatic gain. With `mic_raw` 1 there is no such gain, so the two are not comparable.
- The totals are read every time, also while muted, and a reading that was muted at its start or its end is left out. Otherwise muted time would be counted into the next reading.
- The floor is set from two recorded test calls during the build and stated in `docs/technical/analytics.md`.
- A browser that does not give the numbers sends none of them, never 0.

### 5. Reading it

Two documented steps in `docs/technical/analytics.md`:

1. **The call's row:** the reason, the sender's role (caller or called), the path, and the app version of the sender's phone from `push_registrations`. The phone is matched by login session through `chat_call_passes`, which are kept for 2 days. After that, or when no session matches, the query lists the person's phones as "possible", never as the one used: the person may have been in a browser. It shows when each version was registered, because an update overwrites the version, so one registered after the call "may have changed".
2. **The two people's `call_quality` events,** found by person and end time, since the event carries no call id: how each one left, app or browser, and the microphone. This step is the one that shows a system end while the other person was still in the call.

A call's row is deleted 35 days after its end, so a report has to be looked at within that time.

## Invariants

- Recording never delays, refuses or changes a hang-up. (P1862: reading the connection never changes, delays or ends a call.)
- Call telemetry carries numbers and named paths only: no names, chat ids, call ids or content (P1862).
- No new request. The path rides on the `hang_up` already sent, and `left_by` and the levels on the `call_quality` already sent (`docs/technical/metered-services.md` rule 3).
- A page close or a lost connection only leaves a one-to-one call, never ends it for both while the other person is in it (P1920 D2).
- A system end takes only that person out (founder, 2026-12-29, P1963).
- A value that was never measured is left out, never sent as 0 (P1862).
- The app version has one home, `push_registrations.app_version` (founder, 2026-12-29).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Two versions of `chat_call_respond` or `_chat_call_end` exist at once and nobody can hang up | MITIGATE | Drop and create in one migration, which fails itself unless exactly one version of each is left, and asks the API to reload its list of functions |
| The new page reaches people before the migration, and its three-argument call finds no function | MITIGATE | The migration is marked `client-safe`, which `/push` applies before the web deploy; `requires-frontend` would reverse the order |
| A later rollback to the two-argument function breaks every page that sends a path | MITIGATE | The rollback keeps the three-argument signature and ignores the path. Written in the migration's header |
| P1965's branch also replaces `chat_call_sweep_call`; whichever ships second would undo the other | MITIGATE | Build after P1965 and P1958 are on main, from the live definitions on that day. If P1965 is later, it must start from this one |
| Both people in the chat can read `ended_by` and `ended_path` from the call's row with developer tools, as they can read `end_reason` today | ACCEPT | Each already knows whether they ended the call themselves. No screen shows it, and nothing is stored for a call never answered |
| A person can send a false path from a modified page | ACCEPT | It is a diagnostic, and nothing is decided from it |
| `left_by` is missing when the page is killed outright, a hidden tab is never shown again, or the stay was measured for under 10 seconds | ACCEPT | As the whole event today (P1862). The call row still shows `server_alone` or the other person's path |
| The level is what the microphone gave, not what the other person's speaker played | ACCEPT | It answers "was the sent sound quiet?". A normal level points at the other side |
| The app version is the phone's latest, not the call's, and builds of 2026-12-11 to 2026-12-26 all say 1.0 | ACCEPT | The founder keeps one home for the version. The query shows when it was registered |
| Pauses inside a 5-second reading make a person who speaks in short bursts look quieter | ACCEPT | It is the same for everyone, and the loudest reading is affected least |

**Non-Goals**
- Do NOT change how any call ends, rings, joins or rejoins (P1957, P1958 and P1963 own those).
- Do NOT change audio processing or the microphone's volume on this evidence.
- Do NOT put the app version on the event, or in a second table.
- Do NOT store a path for group calls on the server. `left_by` covers them on the event.
- Do NOT build a screen or an alert for this.
- Do NOT change the store app. Everything here is web and server, so it also reaches old app versions.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 0 new: 1 `hang_up` per ended call before and after; 1 `call_quality` per stay before and after | 0 timers, 0 polls | 1 call, 2 people: 0 beyond the existing call test's own |
| Egress (bytes) | About 120 more per call-row update a person receives (two column names, their entries in the update's column list, a 36-character id, a path of up to 21) x about 5 updates per one-to-one call = about 600. Group calls carry the two empty columns: 120 x updates x members | 600 x one-to-one calls that hour x 2 people | 600 x 2 = 1,200 |
| Log lines | 0: an unknown path is stored, not raised | 0 | 0 |
| Service unit x registry price | Mixpanel: 0 new events x $0.00028 = $0 | $0 | $0: tests send no Mixpanel events |

1. **Fits the plan limit today?** Yes. Supabase egress is 5 GB a month: 600 bytes x 2 people is 1.2 MB per 1,000 one-to-one calls, about 0.02% of it. A meeting of 30 people with 60 updates adds 120 x 60 x 30 = 0.2 MB. Mixpanel counts events, and there are no new ones.
2. **Fits at 10x?** Yes: 12 MB per 10,000 one-to-one calls, and 2 MB per 10 such meetings.
3. No upgrade needed.

## Rollback Strategy

Web: git revert; the function accepts calls without a path. Server: a new migration puts the previous body back under the three-argument signature. The two columns stay, empty for new calls.

## Done-When

- [ ] On TEST, a one-to-one ended with the red button has the presser as `ended_by` and `button` as `ended_path`; a page close with nobody else in the call has `page_close`
- [ ] Every path in the table has a test that drives its send site and reads the path in the request. A hang-up sent again says `retry:` and its first path; a page closed while an Accept is on its way says `page_close`
- [ ] A two-argument call, as every page now in use sends it, still ends the call on TEST: sender stored, path empty. An unknown name also ends it and stores `unknown`
- [ ] An Accept given up while it still rings leaves both columns empty
- [ ] The migration leaves exactly one `chat_call_respond`, callable by signed-in people only, and one `_chat_call_end`, callable by no client, and carries the `client-safe` marker. `[post-deploy]` the same check on prod
- [ ] The once-a-minute check stores `server_alone` and `server_empty` with no sender, each shown by a database test
- [ ] A system end with the other person in the call sends no `hang_up`, and that person's `call_quality` says `left_by: system`; the other person, pressing the red button afterwards, has `button`
- [ ] Each other `left_by` value has a test that ends the stay that way and reads the event, a lost connection and the unanswered "Are you still there?" included
- [ ] `call_quality` carries `in_app`, `left_by` and, in Chrome, the four microphone values. With automatic gain off, two test calls, one with the input at a fifth of the other's loudness (14 decibels), differ by 10 to 18 in `mic_level_avg_db`; a call muted throughout sends no average, and muting halfway does not change it by more than 2
- [ ] The number of requests in a call from ring to end is the same before and after, counted in a browser test
- [ ] The first step in `analytics.md` answers "who ended it, how, and on which app version" for a TEST call, and lists a browser user's phone only as "possible". `[post-deploy]` both steps on the first real call
- [ ] All existing call tests pass

## Related

- P1956: the bug this explains. It stays open until its cause is read from this record.
- P1963: a system end takes only that person out. Ships first; `left_by: system` depends on it.
- P1958: a dropped call coming back by itself. It changes the same files and adds the engine value `left_by` needs. Ships first.
- P1965: the still-there question outside the call tab. It replaces `chat_call_sweep_call` too. Ships first.
- P1862: the event and its rules. P1738: `push_registrations`. P1920: who ends a one-to-one.

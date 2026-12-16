---
status: in-progress
type: story
rank: 417
workstream: live
created_date: '2026-12-16'
tags: [calls, listening-round, phone, desktop]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 18c77fd3ce9e8c9e7ff9671dd2cfdd74d44bd89de16fb9685d550926b9f36650
spec_review_vendors: [codex, gemini, openrouter]
---

# P1857: Build the approved meeting room design into the real call screen, on phones and desktop

## Problem

**Situation:** The call screen holds a video call, the listening round, chat, Clarify, points and the call's own controls. P1844 redesigned it as a clickable prototype with fake data. The founder answered every design question over eight rounds (2026-12-14 to 2026-12-16).
**Complication:** People in real calls still get the old screen. Three parts of the approved flow also cannot run on today's server (see "Server changes").
**Question:** How do we put the approved design in front of real people without losing anything a call can do today?

> Founder framing, verbatim: "All of this exists and works. On a phone it feels crowded and people don't know what to do next. I want it to feel simple without losing anything. Simple means showing less at once, not having less."

> "rest approved, i love the new 'request to listen' and transcribe/clarify butottons ux/ui" (2026-12-16)

**Seen on prod (2026-12-17, P1871 test):** in a real call on a phone, opening Clarify took the founder out of the meeting. Done-When's "all open without leaving the call" is the fix; no separate spec.

## Appetite

Blast radius: **high**. Every call uses this screen: one-on-one, group, meeting link and event. Reversibility: medium. The screen goes back with a git revert; the database change must be one that the old and the new screen both work with. Decision density: low. The design is settled; see "Decisions already made".

## The design reference

The prototype is the visual source of truth. It is on branch `feature/p1844-compare-with-current` (commit `3f881246d`), not on main.

- Run it from that branch's worktree and open `/tree/phone-room`.
- The approved combination is `ROUND7` in `src/app/tree/phone-room/settings.ts`. Other switch values are rejected versions, not options.
- The design history is that branch's `features/p1844_phone_meeting_room_rethink_prototype.md`. Later rounds override earlier ones.
- The list of every function and where it lives is `function-map.ts` and its two companions `function-map-call.ts` and `function-map-talk.ts` in the same folder.

The prototype rebuilt some parts with fake data. Take its layout, wording and order from it, never its state code. Where this spec and the prototype differ, this spec wins.

## Decisions already made

All by the founder in P1844. Do not ask again.

| # | Decision |
|---|---|
| D1 | One room however you got in: one-on-one, group, meeting link and event calls share the same screen and the same top bar. Who sees Join, Stop, Open room, the waiting chip and the host's meeting details stays as it is now for each kind of call. |
| D2 | Phone, two people: the other person large, you small. During a round each role card sits beside its picture, never on it. |
| D3 | A group with no round: equal tiles, paged as today. During a round: the pair large and everyone else in a strip. |
| D4 | One next step at a time, in one place. On a phone it is a card above the controls. On a desktop, Request to listen and Clarify float as a pair above the bar. |
| D5 | Request to listen is one tap. In a group it first asks "Who should listen?" and lists everyone in the call, with who has opted in. A point or story is not part of asking; see "A round about a point or story". |
| D6 | Anyone in the call can be asked. A person who has not opted in sees the real principle screen when they accept, and their yes there also accepts. The asker must have opted in before the request goes out: if they have not, their tap opens the principle screen, and Opt in there sends the request. |
| D7 | Role cards appear when the request is sent. Both people then give their number, in either order, hidden until both have answered. Then straight to the sliders. |
| D8 | Before the yes: Cancel for the asker, Not now for the person asked, one tap each. From the yes on: End round in the round's header for both people, and it asks once. At 10/10 it is the filled button in the good-news card instead, and does not ask. Red is only Leave. |
| D9 | The result shows "Shared understanding" large, then one line for each person. |
| D10 | No strap on the cards. Asking, accepting and ending are buttons. |
| D11 | Everyone who opted in has a check after their name. Your own mark is always a button that opens the principle screen, also before you have opted in. |
| D12 | Chat opens over the call on a phone and beside it on a desktop, with the tabs "Meeting chat" and "Your Mirror". Opening chat never leaves the call. |
| D13 | Desktop: role cards in the bottom-right corner of the picture. The round takes the chat's place, with × back to the chat and a way back to the round. |
| D14 | Desktop: time, name and (i) at the top left, faces and a count at the top right, the controls in one rounded tray. Names stay white on a dark backing. |
| D15 | Transcribing and Recording sit at the top right, in full when something changes, then icons after 5 s that open "Call activity". Their Stop and Open room buttons are blue-bordered. |
| D16 | Desktop: Transcribe while the call is not being transcribed, Clarify in the same place while it is. Phone: Clarify always stands beside Request to listen, and offers to start transcribing when nobody is. The conditions for offering Transcribe and Clarify stay as they are now. |
| D17 | Bottom row on a phone: Mute, Camera, Chat, More, Leave. More holds transcription, recording, screen sharing where the phone allows it, devices and finished rounds. With a lost microphone, the way to ask for it again stays visible. |
| D18 | Pop out is a row in More, on a desktop only, not a button at the top. |
| D19 | One filled button at a time. While an open panel, the chat or a "Stop?" question has its own, the ask is blue-bordered. Leave, and call controls that show on or off, do not count. The prototype still breaks this in chat and in the Stop questions; the build must not. |

**Wording:** the founder approved the prototype with its wording on screen. Reuse existing production strings where a step has one; take the rest from the prototype's `copy.ts`, skipping entries only rejected versions use and lines that start with "Prototype:". `[FOUNDER DECISION: any sentence the build needs that neither source has]`.

## Solution

Change the real call screen (`src/app/components/calls/`, `src/app/pages/chat/call/`) to the approved design, in four stages on one branch. Each stage leaves calls working.

1. **Server.** The changes below, with the old screen still working on them.
2. **Round flow.** The one-tap ask, accepting through the principle, both numbers after the yes, End round for both, no strap. On the layout people have today.
3. **Phone.** Layout, next-step card, bottom row, More, chat over the call.
4. **Desktop.** Top bar, tray, floating pair, corner cards, the round in the chat's place, Pop out in More.

Today's behaviour that the prototype did not model stays, in the new place nearest to its old one. That includes: ringing, outcome and after-leave screens, screen sharing, the waiting chip, the "Your meeting's ready" card, plan notices, reconnecting, the lost microphone, "Are you still there?", recording upload notices, the bell for people watching a round, hosts ending a round, canvas points in a round, round badges and history.

### Server changes

Checked in the latest definitions on main, 2026-12-16.

| Today | Needed |
|---|---|
| `lg_start_round` refuses a request without the Speaker's number. | `p_speaker_rating` may be NULL. Then the first check starts with both answered fields false and no hidden number stored. A request with a number works as it does now. Keep the same six arguments, so there is exactly one `lg_start_round` (a second version broke calls before: P1748). |
| `lg_submit_rating` refuses the Speaker, and refuses the Listener while the Speaker's number is missing. | Either person can answer first, once. The first answer is stored hidden, and the reply and the published row show only that they answered. The numbers are revealed in the same transaction as the second answer. |
| `lg_start_round` refuses unless both people opted in. | Only the asker must have opted in to ask. Both must have opted in to accept. Outside events this check sits in `_lg_assert_chat_pair`, which accepting, rating and the sliders also use: relax it for asking only. Its other checks (membership, a block between the two, the server switch) still apply to asking. |
| `lg_end_round` refuses the Listener before the numbers are revealed. | Either person can end a pending or active round at any time. Ending before the reveal still cancels the round and deletes the hidden numbers. The host can still end any round. |

`call_listening_checks` already has separate `speaker_answered` and `listener_answered` fields.

**Answering a request on the principle screen.** The real screen has Opt in, Opt out and a way back, and the server treats Opt out differently in events and in other calls. So, from a request:

- Opt in saves the yes, then accepts. If the request is gone by then, or accepting is refused, say so.
- Opt out declines the request first, then saves the no.
- Going back leaves the request waiting.

**A round about a point or story.** The only place to pick your own public story or a canvas point today is the old ask panel, which D5 removes. The server cannot add a topic to a round that has started. D5 says points and stories belong in the chat, so the chat keeps:

- "Ask … to listen about this" on a point, as today, and now also on a story.
- A way to open today's topic picker, with canvas points and your own stories, including the step that asks for your position first.

A round without a topic earns no badge, as today.

## Invariants

- Nobody, host included, can read another person's number before both have answered: not in the interface, not through the API, not over Realtime (2026-12-02, P1725).
- Shared understanding is the lower of the two numbers.
- No round becomes active unless both people opted in.
- Nothing a person can do in a call today disappears. Places may change.
- A page loaded before the deploy can finish a round with someone on the new screen, whoever asks. One known exception: someone on an old page who has not opted in does not see the request. Their old page cannot be changed, so the asker's waiting card always has Cancel and, after 30 s, says the other person may need to reload. `[FOUNDER DECISION: wording]`
- No open round is ever one that neither person can end.
- A round survives minimising, a reload and a reconnect.
- Notices that can appear during a call are drawn inside the call screen, and the call buttons never shrink or leave it (2026-12-14, P1845).
- A panel holding unfinished work is hidden under an overlay, never unmounted (2026-12-04, P1777).
- On a phone an opened point shows in full (2026-12-14, P1843).
- Clarify opens only through `pressClarify` with `onOpened` (P1846).
- Every Stop that ends a transcript or recording for others asks first (2026-12-04, P1783).

**Reversed on purpose.** 2026-12-04 (P1776) says every game call uses equal tiles with no one-on-one layout, and that the principle button sits on the tile. D2 and D11 replace those two points. The rest of that decision stands. Record the reversal in `docs/decisions.md` when this ships.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A change to the rating functions leaks a hidden number | MITIGATE | Server tests read the round as the other person, the host and a watcher after the first answer, in both orders, in the replies, the tables and Realtime |
| An old page and the new screen meet in one round | MITIGATE | Keep old request shapes working; test an old client against the new server |
| A function was lost because the prototype never had it | MITIGATE | Make the list again from main before building; the prototype's copy of it is older than main |
| Other open work changes the same files: P1853 (recording screens), P1809 (guests), P1806 (portrait video) | MITIGATE | Check their state first and build on what has shipped |
| Emulation hides a button cut off by a real phone's browser bar (P1830) | MITIGATE | Real Android check before ship |
| People who are not opted in get requests from anyone in an event call | ACCEPT | Founder decision D6; one open round per call limits it, and Not now is one tap |
| On an old page, a Listener who answers first keeps seeing the form until the Speaker answers | ACCEPT | The round still completes; only pages opened before the deploy |
| One-tap rounds have no topic, so fewer rounds can earn a badge | ACCEPT | Follows from D5; a topic round is still one step away in the chat |
| While the slider is up, a 375 px phone shows only the role on each card, not its job | ACCEPT | Known in P1844 |
| Cards may still cover faces on a desktop | DEFER | Judged on a real call after ship, as agreed in P1844 round 6 |

**Non-Goals**

- Do NOT change `/live`.
- Do NOT change what recording or transcription captures, uploads or stores.
- Do NOT change calibration or badge rules.
- Do NOT redesign ringing, the lobby, or the screens after a call.
- Do NOT import anything from `src/app/tree/` into production code.
- Do NOT build the rejected versions or a switch between designs.

## Acceptance Criteria

Each is checked on a phone size and a desktop size unless it names one, with two real signed-in people in a call. Asking in a group uses three real people. The 6 and 14 person checks use the call test page with fake people.

- [x] For someone who has opted in, one tap on Request to listen sends the request in a one-on-one call; in a group, one tap picks the person and one sends it. For someone who has not, Opt in on the principle screen sends it. *Evidence: e2e/p1857-calm-call-screen: one-on-one and three people.*
- [x] A person who has not opted in can be asked. Opt in starts the round, Opt out declines it, going back leaves it waiting. Checked in an event call and in a one-on-one call. *Evidence: one-on-one in p1857-calm-call-screen, event call in p1857-round-topics.*
- [x] After the yes, either person can answer first. The first one waits and sees no number from the other; both numbers appear together after the second answer. *Evidence: both orders in p1857-calm-call-screen and on the server.*
- [x] Once the request is accepted, either person can end the round from its header, before and after the numbers appear, and is asked once. *Evidence: p1857-calm-call-screen; every point on the server in p1857-one-tap-rounds.*
- [x] Reaching 10 and 10 shows the good news. In a round about a point that can earn a badge today, the badge is earned. *Evidence: p1857-calm-call-screen; the badge in p1857-round-topics.*
- [x] A round can be started about a chat point, a chat story, an own public story that is not in the chat, and a canvas point. *Evidence: p1857-round-topics, all four.*
- [x] On a phone, chat, Clarify, points, people, devices and transcription all open without leaving the call. *Evidence: p1857-calm-call-screen; Clarify and transcription at 375 px in p1846-clarify-in-call.*
- [x] Transcribing and Recording show at the top right, shrink to icons, and can be stopped from there after one question. *Evidence: p1711-chat-calls, p1799-studio-recording, p1799-machine-checks.*
- [x] On a desktop, Request to listen, and Transcribe or Clarify, sit above the bar, and Pop out works from More. *Evidence: p1846-clarify-in-call, p1796-floating-window.*
- [x] With 3, 6 and 14 people, a round shows the pair large, and everyone else can be found in the strip or under People while the round stays open. *Evidence: three real people in p1857-calm-call-screen; 6 and 14 in p1857-call-layout and pictures.*
- [x] In every state listed in Done-When, at most one filled action button shows (counted as in D19). *Evidence: counted in every state at seven sizes in p1857-call-layout.*

## Done-When

- [x] A list of every function of the call screen, made from main at build time, shows where each one is in the new screen and in which kinds of call, and each was used in a test. *Evidence: docs/technical/call-screen-functions.md.*
- [x] Server tests pass for both answer orders, for a request with and without a number, for a person who has not opted in, and for ending by either person at each point. *Evidence: integration/p1857-one-tap-rounds 11/11.*
- [x] Server tests show that a blocked person still cannot be asked, and that only one `lg_start_round` exists. *Evidence: same file; in an event call too.*
- [x] Server tests in both answer orders show the first number cannot be got by the other person, the host or a watcher before the reveal: not from a function's reply, the round, check and hidden-number tables, or a Realtime message. *Evidence: same file, with a control that the number is readable after the second answer.*
- [x] The old built page, not only its requests, completes a round with the new screen, with each side asking once and the Listener answering first once. *Evidence: main's build against the new screen in one real call, 3/3.*
- [x] Existing call tests pass. A test changed because the design changed names the decision (D1 to D19) that changed it. *Evidence: 80 call test files 1515/1515; real calls p1711, p1725, p1776, p1778, p1796, p1799, p1825, p1843, p1846.*
- [x] Screens at 320, 375 and 1280 px are reviewed by a separate visual check in these states: no round, asked, numbers hidden, sliders, 10/10, chat open with a draft typed, Record panel open, a Stop question open, sharing the screen, group in a round. Pass means no open layout problem; anything left is written down. *Evidence: 76 pictures read by a separate reviewer; what is left is under Known and left as it is.*
- [x] On a real Android phone, the next step and the call controls are fully visible in each round state of a real call. `scripts/phone-check-android.mjs` measures only marked elements and does not play a round, so mark both and drive the call to each state. — Checked in Chrome on a real Android phone (643 px visible of 699 px `100vh`) in a real call played against a second person: before a round, asked, waiting, number needed, answered, sliders, the end question and 10/10. In each, the step's buttons and every call button are whole, on top and inside what the phone shows. With Chat or More open the sheet covers the call buttons, as designed (D12).
- Release day: someone asked by a new page while their own page is still the old one keeps seeing the number's form after sending it, until the other person answers or they reload. The number is saved.
- On a phone held sideways, someone who is not in the running round does not see their own tile, and with it the way to their principle choice, until they turn the phone back or the round ends.

### Known and left as it is

- A voice note being recorded in the call's chat is dropped when that panel changes to the round or to Your Mirror.
- A block made while a group round is already running does not stop that round, as before. Either person ends it with one press, and a new request, or the yes to one still waiting, is refused.
- A press in a round is refused with "call ending" if it lands in the moment each minute when the server checks the call, as before. Pressing again works.
- Someone else's round starting clears a point or story you were still choosing, as before: one round runs per call.
- While a screen is shared during a round on a phone, the people's pictures are small.
- A person who watches a round on a phone and goes back to the chat closes the chat to find the round again.

## Cost Budget

Tests count as traffic (metered-services rule 6). The app itself adds no timer and no metered call; one read is new: while
a running round's numbers have not arrived, the rounds are read again (`use-missing-check.ts`), one read at a time, after
2.5 s and then twice as long each time up to a minute, with a fifth of jitter, at most 8 times per round. One read is 2
requests (the rounds, then their checks), so at worst 16 requests per person per round, and none when both messages arrive.

- **Target:** the active TEST server, self-hosted: a fixed-price VM in the registry, so a run adds no per-request charge.
- **Users created and deleted per full run:** p1857-calm-call-screen 3 + p1857-round-topics 2 + the integration test 5 = 10.
  The layout suite draws a fixture and creates none. Playwright's one local retry makes it at most 3x2 + 2x2 + 5 = 15.
- **Requests:** about 10 users x 10 (profile, sign-in, clean-up) + 13 integration tests x about 40 = about 620, and the
  two call suites' own app traffic: 5 signed-in browsers for about 10 minutes, the same reads as any call suite here.
- **Realtime:** at most 3 + 2 + 2 = 7 connections at once, against 200 on hosted TEST's free plan.
- **Call minutes** (LiveKit Cloud free plan, the test project's own account: 5,000 participant-minutes a month, a hard cap):
  3 people x about 8 minutes + 2 people x about 2 minutes = about 28 per run, at most 56 with the one retry.
- **Runs:** by hand on changes to the call screen, about 25 a month: 25 x 15 = 375 users and 25 x 620 = 15,500 requests.
  At 10x, 3,750 users is 7.5% of the free plan's 50,000, should TEST be flipped to hosted.
  Call minutes: 25 x 28 = 700, 14% of the 5,000.

**Fits the plan limit today?** Yes: users, requests and connections on both TEST servers, call minutes at 14%.
**At 10x?** Not the call minutes: 7,000 is over the 5,000. New test calls are then refused until the next month; production
has its own account and is not affected. The suites are not run by CI, so the number of runs is ours to hold down.
**What tells us?** The daily `cp.livekit` check warns at 80%, but only for the account signed in to the dashboard; if that is
production's, the first sign on the test account is a test call that cannot start.

## Rollback Plan

The screen goes back with a git revert, and the new server functions stay: they accept everything the old screen sends. One thing needs a step. A round opened without the Speaker's number cannot finish on the old screen, because it gives the Speaker no place to enter one. So, as part of the revert, cancel open rounds that have no Speaker number.

## Related

- P1844: the prototype and its decisions (on its branch).
- P1725, P1767, P1776, P1777, P1779: the listening round in calls as it is now.
- P1799, P1853: recording controls. P1809: guests without an account. P1806: portrait video.
- P1838: two filled buttons on the host's call screen; D19 covers the same rule.
- P1807: recording the interface; it would record this screen.

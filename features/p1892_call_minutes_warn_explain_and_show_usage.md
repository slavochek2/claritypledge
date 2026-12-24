---
status: qa
type: story
rank: 440
workstream: growth
created_date: '2026-12-22'
tags: [calls, limits, usage, pricing]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: a97e40e4a81ed74077a56a7e9ad93d063c90ee4d54ed162a46c7ca497ef2f25e
spec_review_vendors: [gemini, openrouter]
---

# P1892: One meeting-hours limit per host, no running call cut for it, and a page that shows it

## Problem

**Situation:** Each person has a monthly share of calls: 450 minutes and a data share, whichever runs out first. It is counted per participant, refused at entry (`share_used`, CC006) and enforced during a call by the sweep, which removes the person. Transcription has a second monthly limit, counted per microphone and charged to the host. A third, app-wide limit (`month_minutes`, `month_mb`) protects the shared provider allowance and ends running calls (`budget`).

**Complication:** On 2026-12-22 the founder was removed in the middle of a two-person test call. The screen said only "You were removed from the call."; the reason came one screen later, nothing had warned them, no page shows what was used, and the pricing page never names the limit. Working through the numbers showed four more faults:
1. Premium gives no more call time than Free, so a paid host cannot rely on it.
2. Guests spend their own share by joining someone else's meeting. The host's plan should cover the meeting.
3. Transcription per microphone is unreadable: ten people use up "20 hours" in two.
4. The app-wide limit would end a paid host's running meeting. It also counts every camera for every person, and today that is nearly true: a phone that shows 3 other people receives all 5 cameras of a six-person call (`e2e/p1892-phone-receives-shown-cameras.spec.ts`, measured on TEST 2026-12-22). A camera that was never on screen keeps arriving; one shown once and then hidden stops.

> Founder, 2026-12-22, verbatim: *"Nobody removed anybody. This guy was just removed. What? Why? ... it didn't explain why he was removed. And he was not warned."*
>
> *"I agree with never cut running call fine"*
>
> *"where do you see how many minutes you used it's kind of a billing page or similar ... usage page ... like in Claude"*
>
> *"We only need one footnote right that explains how we calculate hours both meeting and transcription. ... we just simplify and then we don't need to on the pricing page to have transcription separate"*
>
> On the app-wide limit: *"maybe despite me being on premium i would be stopped that's bad ... I want to be able to conclude my meeting"*

**Question:** Can a host be told one number, hours of meetings a month, that covers guests and transcription, never interrupts a meeting, and is visible before it runs out?

## Appetite

- **Blast radius:** high. It changes who may start a call, what ends one, and what is counted, for every account.
- **Reversibility:** medium. A migration, the answers of three server entry points, one page and copy. The old functions can be restored by a forward migration.
- **Decision density:** none left on limits. The founder decided the points below on 2026-12-22.

## Decisions (founder, 2026-12-22)

| # | Decision |
|---|---|
| D1 | The limit is **hours of meetings a month, per host**: Free 5, Premium 30 (Free was 7.5 until the founder lowered it on 2026-12-22: "it's weird to say 7.5 hours ... maybe yeah five hours is fine"). Replaces the per-person minutes and data share (P1787 Solution 5). |
| D2 | One hour is one hour, however many people join. Only the host's hours are used; guests join free. |
| D3 | Transcription is included in those hours. No separate transcription limit, warning or pricing row. |
| D4 | A running call is never cut because the month's hours ran out. The last call may run its full length (45 minutes on Free, 3 hours on Premium). |
| D5 | At most 14 people in a call (was 30), wherever the call is: a group chat, an event, a meeting. A Free host's call stays at two people. The longest call stays 3 hours. **A group chat has no size limit** (was 30). Founder, 2026-12-22: "any number of people can join a group, right? It's just that a call" is limited. |
| D6 | Usage is its own page and its own row in the account menu, beside Pricing and Settings, with how much is used and when it renews ("96% · renews Jan 1"); also opened from the notices. It shows the plan. Founder, 2026-12-24: "if it's hidden under settings, why keep it under settings?", after Claude's menu; before, a link in Settings. |
| D7 | The hidden-camera fault and the app-wide limit are fixed here, so a paid host's meeting is not stopped by them. |
| D8 | The new plan name, prices and price display are a separate task. This spec keeps the name Premium and changes only the pricing rows about limits. |

## Solution

P1857 ships first; this rebases onto it (same call screen, and its rule for call notices).

1. **Count the host's meeting time.** The host is who the server already charges: the event's host, otherwise the person recorded as starting the call (`_plan_call_host`; for a call a guest account opens in a group meeting, that is the meeting's host).
   - While at least two **different people** are connected, the call adds its elapsed time to the host's month (1st to 1st, UTC), whatever the number of people, devices or cameras. One person on two devices is one person. Waiting alone and ringing add nothing.
   - In an event meeting nothing is added before the scheduled start unless the host has already joined, so people who open the room early cannot spend the host's hours. From then on time counts whether or not the host is there, so nobody can open rooms for others for free.
   - Two calls at once count twice.
   - The sweep adds the time since it last counted, at most 3 minutes at once: a skipped run or two loses nothing, and a longer outage is lost in the host's favour. The month's total is a new column beside the existing usage (`plan_usage`), returned by `my_plan()`. It starts at zero when this ships.
2. **Transcription counts where the call does not, and never twice.** One counter per situation:
   - *While a call is running in the same chat, only the sweep counts.* It adds the time if two different people were connected **or** the attached transcription received sound since the last count. So transcribing alone in a call counts, and a transcribed meeting counts once.
   - *Without a running call* (in person, from the Tools menu), the room itself counts each clock minute in which any microphone sent sound, once. The server needs a per-room "last minute counted", because slices arrive per microphone.
   - It is charged to the person charged today (`_plan_transcribe_payer`), with one addition: a guest account in a group chat charges that chat's host, as a call does. Before a room exists the same rule is applied to its chat or event.
   - Seconds per microphone are still stored, but refuse nothing.
3. **The limit is checked only at the start**, in each of the three places something starts:
   - `chat_call_issue_pass`, only when no call is running in the chat;
   - `chat_call_ring`, only when it would create a new call, so answering someone who is already ringing you is never refused. Its own copy of the per-person share check goes;
   - `enter_transcribe_room`, only when it would create a room **and no call is running in that chat**: transcription started in the middle of a running call is never refused. The server's automatic roll into "Part 2" at about 3 hours (`_transcribe_roll_room`) follows the same rule, so one in-person room cannot run all month.
   - Everyone may join or rejoin a call that is already running. After a call has ended, the same chat may start again until that call's original deadline, and the new call keeps that deadline. The server cannot tell hanging up from a lost connection, so this holds for both. The most it can give away is the rest of one call.
   - The sweep removes nobody for a monthly limit.
   - The hours limit obeys the existing emergency switch for plan limits (`_plan_enforced()`).
4. **What people see.** Call notices follow P1857: one place at the top under the header, one size, long enough to read, kept while the pointer rests on them.
   - *Host, on joining a call, when less is left than this call can last:* "About 30 minutes left this month. You can finish this call even if it runs longer." From two hours up it says "About 2 hours". Each time the host joins, also the same call again (founder, 2026-12-24: "it should always come"; before, once per call, so whoever left and came back saw it only the first time). A reconnect or a minimised call says nothing more. For an event opened early, the comparison uses the time from when the host joins, as the counting does (founder, 2026-12-24; before, from the scheduled start). A direct call must already carry the plan's length when it rings and when it is answered; today it says 3 hours until the first sweep. Links to Usage.
   - *Host, refused:* "You've used this month's 5 hours of meetings. They renew on January 1." (30 on Premium; the date in the format the Mirror notice uses.) Links to Usage. Free also gets Upgrade; Premium does not.
   - *Anyone else, refused because the host has none left (event, group meeting or transcription room):* "The host has used this month's meeting hours." No upgrade offer.
   - P1845's transcription warning, limit notice and host-limit line are removed. The Mirror ones stay.
   - *Everyone, when a call is about to stop (founder, 2026-12-24):* "This call ends in 5:00.", counting down from 5 minutes before the end, on Free, Premium and in events (15 minutes after the planned end, or 3 hours after the start). A Free host keeps the notice from 10 minutes before, with the reason and Upgrade, because an upgrade keeps the call going. Before, only that host was told; a Premium call and an event stopped without a word.
   - *A third person taken out of a Free host's call after their 5 minutes:* "Your time in this call ended. The host's free plan allows one-on-one calls." instead of "You were removed from the call."
5. **The Usage page.** Opened from the account menu and from the notices. Shows the plan's name, meeting hours used out of the limit with a bar, Mirror messages used out of the limit with a bar, and the renewal date. The meetings row is named "Meetings you host" and adds only "Transcription included"; "An hour is an hour, however many people join" is gone here too (founder, 2026-12-22 and 2026-12-24). A row whose limit does not apply to this account says "No monthly limit" and what was used. The two exemption tables differ: `chat_call_share_exempt` lifts only the meeting hours, `plan_exempt` lifts everything, so `my_plan()` says so per row, also when the emergency switch is off. The Mirror warnings read the same flag, so an exempt person is not warned about a limit they do not have.
6. **The app-wide limit refuses new calls and never ends a running one or blocks a rejoin.** The `budget` end is removed, and the check moves after the running-call lookup, in both `chat_call_issue_pass` and `chat_call_ring`. Its message must not read as the person's own limit: everywhere it says "The call service is at capacity", as the event page does today.
7. **A camera that is not on screen is not received.** This applies to other people's cameras only, never to sound or shared screens. Two traps, both read in the code: an unsubscribed camera never gets a picture to ask for it (`call-engine.ts` shows one only when the track exists), and switching a camera off by hand permanently overrides the library's own visibility handling, on which the floating window relies.
   The data estimate then counts at most 8 other cameras per connection at 5 MB a minute. That 40 MB equals 10.7 cameras at the rate they are really sent (500 kbit/s = 3.75 MB a minute), which covers the most today's stage shows: a round's pinned pair above a page of nine, 10 other people. A very wide window during a P1857 round can show more, up to 13 x 3.75 = 48.75 MB.
8. **Calls hold 14, groups hold anyone.** Both call limits change, `people_per_call` and `event_people_per_call`. The account-wide 90 stays.
   - Only group chats that people make themselves (New group, New meeting) have a size limit today, because `_circle_cap()` reads the call limit (P1800). Community groups and event chats have none. That limit goes, with its "This group is full" messages, on every path in: adding, creating, the invite link, asking to join, and signing up from a guest seat.
   - Two answers the app reads also carry the limit: `circle_group_free_places()` and the `cap` field for waiting guests. Old open tabs still read them, so they keep answering, with a number no group reaches. Create keeps a limit on how many people can be picked in one request (at most what the daily number allows).
   - The other protections of those paths stay: the daily number of new people one person can add, blocked people, and the host's admission.
   - Whoever is refused at a full call reads "This call is full. You can still write in the chat." *(draft)* The second sentence shows only to someone who can write there. The Join button stays usable, so the person can try again when someone leaves.
   - **Admitting someone while the call is full.** Admit lets the person into the group, as always. If the call has no free place at that moment, the host reads "[Name] is in the chat. The call is full." *(draft)*, and the person lands in the chat with the message above and Join call, which works once someone leaves. Admit all does the same, with one line for everyone. Community groups and event chats have no waiting room.
9. **Enforced numbers match the pricing page.** `_plan_limits()` has carried double the published numbers since P1822; P1823, which was to settle them, closed without doing so. Free calls last 45 minutes (today 90) and Mirror is 50 and 500 a month (today 100 and 1,000).
   - Only calls started after the migration get the new length, so nobody's running call ends without its countdown. The sweep recalculates every deadline each minute, so the length must depend on the call's start time: 90 minutes before the migration's moment, 45 after.
   - A Free event meeting's 45 minutes run from its scheduled start or the call's start, whichever is later, so opening the room early does not eat the meeting.
   - A Free call stays at two people; the 5-minute grace for a third person is unchanged.
   - The countdown's fixed text "Free calls end after 90 minutes" and the event room's `DEFAULT_MEETING_CAP = 30` follow.
10. **Pricing rows.** *Built by P1894, not here (2026-12-22).* First row "Meetings each month": Free "5 hours", Premium "30 hours", with the page's one `*` footnote, in P1894's words. "Group calls" on Premium says "up to 14 people", and so does the line under the Premium button. The transcription row and its per-microphone footnote go.

## Invariants

- The server enforces every limit. Notices and the Usage page only inform (P1787).
- No monthly limit, personal or app-wide, ends a running call or removes a person from it.
- A person's usage is readable only by that person. A guest learns that the host is out of hours, never how much was used.
- Exempt accounts stay exempt from D1, through either existing exemption table. They are never named in a public file (P1787 Solution 5).
- The Android store app never offers Upgrade, on any of these notices or on the Usage page (P1738 D7).
- A person removed by a host never sees a limit message, and the reverse (P1865).
- A notice during a call is reachable by keyboard and leaves the call buttons fully visible at 360x643 (decisions.md 2026-12-14, P1845).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Hours are cheap to promise and expensive to serve: 30 hours with 10 people, all transcribed, costs more than a subscription brings in | ACCEPT | No paying customers yet. P1742 (no payment for silence, cheaper models) and the smaller-pictures task lower it; the pricing task adds a private alert when a host costs more than they pay. |
| Free now includes transcription. A Free host who uses all 5 hours has a cost that grows with the number of microphones (figures in the private notes) | ACCEPT | Follows from D3. Few Free hosts today; P1742 lowers it. |
| Calls already running when the app-wide line is crossed can pass the provider's own hard limit, which we have not seen in action | ACCEPT | The line sits below that limit. The founder moves to the paid provider plan at the first sale or by 10 January 2027. |
| The app-wide line (4,500 person-minutes) is below what one Premium host is promised: 30 h x 60 x 3 people = 5,400 | MITIGATE | Nobody pays yet. Moving to the paid provider plan and raising both app-wide numbers is one step, before the first sale (Pre-deploy Checklist). |
| Guests can talk on after the host leaves, on the host's hours | ACCEPT | Bounded by the call's length. The alternative lets one subscriber cover a whole company. |
| The data estimate runs low in one case: a round of 14 on a very wide window, 13 x 3.75 = 48.75 MB against 40 | ACCEPT | Rare, and the line sits below the provider's limit. Counting 13 for everyone would refuse calls for data nobody used. |
| People in an event's in-person transcription room spend the event host's hours | ACCEPT | As today. Bounded by the check at each start and each Part. |
| Mirror's lower number applies in the middle of a month, to people already past it | ACCEPT | It is the published number, and they are told when it renews. |
| A host starts several calls just before the hours run out | ACCEPT | Each still ends at its own length limit. |
| Someone else starts the call so the host's hours are spared | ACCEPT | Then that person is the host, and their plan's length and size apply. |
| Pausing hidden cameras leaves a shown picture black | MITIGATE | The camera test covers every place a camera is drawn (criterion below). |
| Free calls end at 45 minutes instead of 90 for people used to more | ACCEPT | The published number since P1794. |
| A host who opens an event early sometimes reads the start notice although the hours would just have lasted | ACCEPT | Founder, 2026-12-24: better than using up the month without a word. |
| A refusal is announced again by a screen reader when the plan's own numbers arrive a moment later | ACCEPT | Same meaning twice, once. |
| A host refused while the call is minimised reads the reason in the bar without the renewal date or the Usage link | ACCEPT | A press on Join opens the call screen, which shows both. |
| Someone whose call is minimised does not see the countdown to its end | ACCEPT | As for the Free host's notice until now: the small window and the bar have no place for it. The call screen shows it as soon as it is open. |
| Letting a second person in replaces the line about the first | ACCEPT | Each press clears the line before it, as in P1825; both people read it themselves. |
| Outside the call, "The call is full" rests on the last count the host's page read | ACCEPT | The server decides who gets in; the line only informs. |
| Someone recording in one place asks for a recording in another when the hours are used up: the first one stops, the second is refused | ACCEPT | What was said until then is kept. Stopping first saves the last seconds of every ordinary switch. |
| Guests left alone in a meeting chat, every registered member gone, transcribe on their own free hours | ACCEPT | No more than any free account gets. |
| An event's in-person recording that began before the event had a chat adds its minutes beside a call started in that chat later | ACCEPT | Needs both at once in one event; a few minutes too many, never a running call cut. |

**Non-Goals**
- Do NOT change the plan name, prices, Stripe or the Guided start card.
- Do NOT send a second, smaller picture. That is its own task.
- Do NOT change how audio is sent for transcription or which model is used (P1742).
- Do NOT remove the Tools menu's Transcribe or in-person transcription.
- Do NOT build billing history, invoices or a team account.

## Acceptance Criteria

Counting and refusal rules are proven by database tests that call the functions with a set clock state; what people see by browser tests.

- [x] A Premium host's 5-minute call with three people adds 5 minutes, give or take 1, to the host's month and nothing to the guests'. One person on two devices adds nothing. *Evidence: `scripts/test-p1892-meeting-hours.sh` on TEST, 102 of 102 checks, section 1 (300 s to the host, 0 to the guests, nothing for one person on two devices).*
- [x] An event room opened early by guests adds nothing before the scheduled start, and counts from then on even if the host never comes. *Evidence: same script, section 2 (0 s before the start, 300 s five minutes after it, host never there).*
- [x] A host whose hours run out during a call stays in it, can leave and rejoin, and a guest can still join. After it ends the host cannot start another, by call or by ringing, and sees the reason and renewal date on the first screen. *Evidence: Same script, sections 3 and 4 (host stays, rejoins, another guest joins; afterwards CC006 by call and by ring). Browser on TEST: `e2e/p1892-meeting-hours.spec.ts`, tests 2 and 3, the reason and renewal date in the event lobby and on the call screen. After a refused ring the same screen is a component test, `p1892-call-screen.test.tsx`.*
- [x] After everyone has left that last call, the same chat can start again with the original deadline, and not after it. Tested in a group chat and in a direct call. *Evidence: same script, section 4, in a group chat and in a direct call; also kept by the sweep and after answering.*
- [x] A Free person with no hours left can answer a call, also when both ring each other, and can join someone else's meeting. *Evidence: same script, section 5 (accept, both ring, join another's call; control: starting one is refused).*
- [x] Three microphones in a room without a call add each minute once. Transcribing alone in a call adds minutes. A 5-minute transcribed call of two adds 5, not 10. With no hours left, a new in-person room and its roll into Part 2 are refused, and transcription started in a running call is not. *Evidence: same script, section 6 (240 s for four minutes and three microphones; alone 180 s for three; two people transcribed 300 s for five; room and Part 2 refused; in a running call allowed).*
- [x] The host sees the start notice on every join when less is left than the call can last, one at a time, also after Rejoin, a reload and when a guest opened the event room first (until 2026-12-24: once per call). A Free host with 60 minutes left does not see it on a direct call. A guest never sees it. *Evidence: Same browser file, test 1 (a guest opened the room first, said again after a reload, the guest sees none); joined, Rejoin, Join call from the chat and a reload in one running call on TEST, 2026-12-24: said each time, one at a time. 60 minutes left on a 45-minute direct call: same script, section 7, with the control that 15 left does tell.*
- [x] A guest refused in a group meeting or event reads that the host is out of hours, never their own limit. *Evidence: Same browser file, test 3, for the event; same script, section 8, for the event, a group meeting and transcription (CC031).*
- [x] The account menu has a Usage row with the share used and the renewal day, on desktop and phone. *Evidence: `p1892-menu-usage.test.tsx`; on TEST at 1280, 375 and 320 px, 2026-12-24.*
- [x] The Usage page shows plan, meeting hours, Mirror messages and renewal date equal to the server's, checked against seeded values. Accounts in each exemption table see "No monthly limit" on exactly the rows that apply. Pictures at 320, 375 and 1280 px. *Evidence: Same browser file, test 5, seeded with 90 minutes and one row in each exemption table in turn; same script, section 9. Pictures at 320, 360, 375 and 1280 px looked at by a separate reviewer, 2026-12-24.*
- [x] With the app-wide line crossed during a call, the call goes on, a dropped person can rejoin, a ringing call can be answered, and a new call is refused. *Evidence: same script, section 10.*
- [x] In a six-person call the cameras on screen, and only those, keep sending data once settled: phone and desktop size, after paging, resizing, minimising to the floating window and rejoining, in a one-on-one, and during a round. Sound from people not on screen and a shared screen keep arriving. *Evidence: `e2e/p1892-phone-receives-shown-cameras.spec.ts` on TEST, 8 of 8, 2026-12-24: phone 3 shown and 3 arriving, desktop 5 and 5, page two 2 and 2, minimised 0, floating window 1 and 1, a share 3 and 3 plus the screen, a round 5 and 5 for its Speaker and for a watcher at three sizes, after rejoining 5 and 5, two people 1 and 1.*
- [x] The estimate for 14 people, 60 minutes and every camera on is 14 x 60 x (13 x 0.6 + 8 x 5) = 40,152 MB, below the line of 45,000. *Evidence: same script, section 12, computed by the sweep itself: 40,152.*
- [x] With 13 others in a call a person gets in; with 14 others they are refused as full. For an event whose host is absent one place stays held for the host. A group chat takes its 31st member by each of the five paths in Solution 8, and that person, refused at a full call, can still write in the chat. *Evidence: Same script, section 13 (13 others in, 14 refused, the event host's held place, 36 members and each way in); `e2e/integration/p1748-meeting-chats.spec.ts`, `p1800-new-groups.spec.ts` and `p1809-held-accounts.spec.ts` for the same paths through the API.*
- [x] With 14 connected, a waiting person who is admitted becomes a member, reads that the call is full and can write in the chat, and the host reads it too. After one person leaves, that person's Join call works. *Evidence: Same browser file, test 4 (12 of the 14 are stand-in rows, not browsers); same script, section 14.*
- [x] A Free call already running at the migration keeps its old end. One started after it ends at 45 minutes with the countdown, whose text says 45. *Evidence: Same script, section 15 (one begun before the change keeps 90, one after it lasts 45 and the sweep ends it); the countdown in the browser: `e2e/p1822-call-prompts.spec.ts` on TEST, 6 of 6, 2026-12-24 ("Free calls end after 45 minutes.").*
- Moved to [P1894](p1894_team_plan_per_host_and_price_display.md) D9, which builds the pricing rows: every number on the page equals the enforced one.
- [x] Upgrade is offered to a Free host out of hours, to nobody whose plan would not change, and never in the store app. *Evidence: `p1892-usage-ui.test.tsx` and `p1892-usage-model.test.ts` (Free yes; Premium, exempt, unknown plan and store app no); in the browser the refused Free host sees it and the exempt account does not (`e2e/p1892-meeting-hours.spec.ts`, tests 3 and 5).*
- [x] Five minutes before a call stops, everyone in it reads the countdown: a Free host's guests, a Premium host and their guests; Upgrade is offered only to the Free host. *Evidence: `e2e/p1822-call-prompts.spec.ts` on TEST, 9 of 9, 2026-12-24 (tests 6, 7 and 9; the end was moved closer, nobody waited 3 hours); `p1822-plan-prompts.test.tsx`. An event's end uses the same value and was not run separately. Pictures at 320, 375 and 1280 px.*
- [x] A third person whose 5 minutes in a Free host's call are over reads why. Any other removal keeps its message. *Evidence: same browser file, test 8 (rejoined with 75 seconds left, the server took them out, the other two stayed in the call); `p1892-own-time-over.test.tsx`; `p1688-use-call.test.ts`.*

Moved out of this list by the founder on 2026-12-24 ("ok yes" to doing it once this is live; it has not been done yet), INBOX-625: `/settings/usage` and a call in a group chat on a real Android phone, as a host who is low on hours: the notice and its link are readable, every call button is above the browser's own bar, and in a call of six the phone receives only the cameras it shows. Proven in a browser only: the camera counts on TEST (8 of 8) and the layout at 320, 375 and 1280 px, which cannot show a phone browser's own bar.

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Extra requests from the browser during a call | 0: hours left ride on the call pass already requested | 0 | 0 |
| Server counting | 0 requests: calls in the sweep that already runs each minute, separate transcription rooms when a slice arrives | 1 update per running call or room per minute = 60 | under 100 |
| Usage page reads (self-hosted, unbilled) | 1 `my_plan()` per visit and per opening of the account menu, no timer | at most a few | 1 per page test |
| LiveKit data | falls: a phone in a six-person call receives 3 cameras, not 5 (3/5 = 60%) | same share | same |
| Transcription, `gemini-3.5-transcribe`, priced per microphone-minute | Hours x 60 x microphones x the rate, a month (figures in the private notes) | 60 x microphones x the rate | live-text suites only, unchanged |

1. **Fits today?** Yes for requests and LiveKit data, which falls. Transcription has a price and no cap: with `n` hosts using everything the bill is the per-host figure x `n`; for Premium the founder accepted this on 2026-12-22; that it also applies to Free follows from D3 and was reported to them the same day.
2. **At 10x?** LiveKit needs its paid plan ($50 a month) at the first sale, already decided.
3. A hidden tab makes no new request, and nothing retries. The browser test of the countdown moves a call's end by hand on TEST, up to about 40 one-row updates a run.

## Pre-deploy Checklist

- [x] Migrations applied on TEST with main's tooling before the browser tests (all four, the last on 2026-12-24); production through `/push`.
- [x] `call-pass` and the web app understand the new refusal reasons before the migration starts raising them, otherwise people see a generic error in between. `/push` applies migrations before it deploys functions, so deploy `call-pass` by hand first (the new function works on the old database). Tabs left open keep a sensible message. *`call-pass` deployed to production by hand on 2026-12-24, founder's OK; it answers its health check. The migrations follow with the push.*
- [x] Terms, help texts, code and `docs/technical/database.md` searched for the old numbers: 30 people, 90 minutes, 20 hours, per microphone. *Searched 2026-12-24: only the two pricing rows are left, which P1894 replaces. The support guide was brought up to date.*
- [x] Tests that state the old values are updated with a reason each: `e2e/integration/p1711-room-calls.spec.ts`, `e2e/p1822-call-prompts.spec.ts`, `e2e/p1845-plan-usage-warning.spec.ts`, the group-size tests of P1748, P1800 and P1809, and the unit tests of P1794, P1822, P1840, P1841, P1845 and P1866. *Done. The reason stands beside the change in the browser and API tests and in P1845's; the unit tests of P1822 and P1840 only follow the new number and the removed warning, without a note; P1794, P1841 and P1866 test only the pricing page and move with P1894.*

Not part of this release: the paid provider plan, with `month_minutes` and `month_mb` raised, comes before the first sale (INBOX-624, before P1894 sells a plan).

## Related

- [P1787](done/2026-06-10/p1787_calls_and_event_meetings_long_enough.md): the per-person share this replaces, and the exemption
- [P1845](done/2026-06-10/p1845_plan_limit_notices.md): the usage warnings and the notice pattern
- [P1822](done/2026-06-10/p1822_plan_record_limits_and_upgrade_prompts.md): plans, `my_plan()`, who is charged
- [P1742](done/2026-06-10/p1742_cheaper_call_transcription.md): cheaper transcription
- [P1865](p1865_host_mutes_and_removes_people_in_a_call.md): host removals
- [P1857](done/2026-06-10/p1857_calm_call_screen_phone_and_desktop.md): the call screen's notice rules; ships first, this rebases onto it

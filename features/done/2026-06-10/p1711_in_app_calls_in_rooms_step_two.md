---
status: all-done
type: story
rank: 352
created_date: '2026-11-19'
tags: [calls, rooms, capture, p1688]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 98abfb2f1b959de96d80e8958bee6b6ff0a0dae065202b3b116919325207fc8c
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-11-30
superseded_by: p1770
---

# P1711: In-app calls in the room (step two of P1688)

## Problem

> Founder framing, verbatim: *"If all 6 pass, update Done-When 6 (it is currently ticked on the
> failure branch) and file the step-two spec from "Carried to step two"."*

> Founder direction, verbatim, 2026-11-19: *"our goal is having video calls like a mixture of how
> Telegram calls video calls by the way at the end right now we do audio and then we release right
> and then maybe we do video and then parallel develop our idea that to integrate listening game"*

**Situation:** P1688 step one built the call logic on a development-only page and proved it on a
real Android phone: with a call connected, the room's transcript capture kept hearing and
transcribing the whole spoken script in 6 of 6 three-minute runs, in both orders (call first,
capture first), on 2026-11-19. Nothing user-visible shipped: there is no call button in a room.

**Complication:** An online session still needs a second tool beside the room for voice and
picture. Step one's own review left a list of things a room call must settle before anyone but the
founder is in one ("Carried to step two" in the P1688 spec), and several of them are founder decisions.

**Question:** What does a call inside a chat room look like and enforce, so that people can talk
and see each other in the room while its transcript keeps working?

## Appetite

Blast radius: high. Every chat room gains a call surface; it touches the room's microphone (shared
with capture), a metered vendor, consent, and the live site's security headers. Reversibility:
medium (P1688 adds a per-chat switch, off by default; this spec's go-live migration turns it on for
direct, group and event chats, and a server setting returns every chat to founder-only at once).
Decision density: high. The founder answered four decisions on 2026-11-24 and delegated the rest of
the design to the agent; the founder approves the wording page before calls open.

## Release order

Decided by the founder, 2026-11-19 (quoted above):

1. **First release: sound and video calls in the room** (founder, 2026-11-24, replacing "voice
   only"; see Resolved Decisions). The aim stays calls that feel like Telegram's.
2. ~~Then video~~ (folded into the first release, 2026-11-24).
3. **In parallel: the Listening Game inside calls.** Not specified here; it needs its own spec.

Everything below is scoped to the first release unless it says otherwise.

**Build order (founder decision B, 2026-11-19, replacing A the same day):** P1688's open step-one
checks are proven on P1688's development page before P1688 ships, as permanent regression tests
for the shared call logic (`e2e/p1688-calls.spec.ts`, opt-in). This spec starts from those passing
tests and keeps them passing; the room screen adds its own checks on top. Two items are carried
here by name ("Carried to P1711 by name" in the P1688 spec): Decision Criteria 4 (echo and bleed)
and the founder's choice for an unplug during a call with capture running. Decision Criteria 3 and
the two-networks check run on P1688.

## Resolved Decisions

**Founder answers, 2026-11-24** (asked after P1688's two-network check passed):

- **Video is in the first release** with sound ("Sound and video"). This replaces item 1 of the
  release order above (sound only first). Video was proven on a real phone over mobile data in
  P1688 run 34. The live site's camera rule and any media rule for remote video move into the
  first release (Solution 7).
- **Consent: reuse the existing transcribe banner and its consent as they are** (founder, verbatim:
  *"if we just reuse the transcribe banner, it already does everything. And then later we can see
  how we integrate. I mean, we already thought about this."*). No new consent design for calls in
  the first release.
- **Money: free plan with hard limits.** Calls hold at most 8 people and end after 60 minutes,
  enforced by the server; when the month's free allowance runs out, calls stop until the next
  month. No paid plan.
- **Wording: the agent drafts every call label and message and the privacy policy line naming the
  call provider, in the site's current style; the founder approves them together on one page
  before anything goes live.**

**Founder decision, 2026-11-26** (verbatim: *"can you transcribe instead of under three dots also as
a blue icon right near the call and video call"*): Transcribe is a blue microphone icon in the chat
header beside Call and Video, no longer in the three-dot menu. Below 640 px the channel header's
Event room link shows its icon only (the thread header keeps the label), so an event chat fits at
320 px with Call, Transcribe, Event room and More. Known limitations, left as they were before this
change: the live-session Join and the call screen's Transcribe still return focus by
`document.activeElement` after the consent box closes (Safari may not focus a tapped button), and a
first tap shows no working state while the seen check runs.

**Founder decisions, 2026-11-26, the call screen's six fixes** (ask-gate answers *"All six first
(Recommended)"* and, on hanging up, *"Stop with the call (Recommended)"*):
1. **The transcript stops with the call.** When a call ends by any route, a transcript this person is
   recording in that call's chat stops too, and they see "Transcript stopped with the call. It will
   appear in the chat." In a direct call the other person, if they saw the transcribing line, sees the
   same. A group call goes on for the others, so only the person leaving hears about their own
   transcript. This changes D23 below.
2. **The other person hanging up is said in words.** The person left in a direct call hears the end
   tone and sees "The call has ended." (the hour and budget ends keep their own message with OK). This
   replaces D23's silent close.
3. **Transcribe is a main call control:** Mute, Camera, Transcribe, Chat, End, at 48 px under 640 px
   so the five fit at 320 px. While on it is blue and labelled "Stop transcribing"; pressing
   it stops this person's transcript. (Review round 40, Codex 4: it was also marked pressed for screen readers; it is
   now an action named for what it does, as Mute is, so a pressed "Stop transcribing" is never announced. Its look is
   unchanged.) The chat panel's head keeps the name and Close only.
4. **"{name} is transcribing · Join"** shows under the call's status on the call screen; Join is the
   chat's own transcribe action (the first-time explanation included).
5. **The notification offer leaves the call screen and the incoming card** and becomes one slim line at
   the top of the chats list, shown only once this person has been in a call in this browser, never
   again once closed, and not at all once notifications are allowed. This changes D21's offer below.
6. **Minimise is a filled round button**, labelled "Minimise" from 640 px up.
7. **The chat panel's point card fits.** At 360 px the position buttons took the desktop layout from the
   window width and overflowed (the chat scrolled sideways); inside the panel they keep the phone layout.
   Measured in the browser: no sideways scroll, buttons 61×40 px.

Known limitations: the chats-list offer remembers "been in a call" and "closed" in this browser only, so a
private window shows it again after a call; ending the transcript at hang-up runs in the leaving tab, so a
tab closed mid-call leaves the transcript to the capture's own unload handling, as before. Review of
2026-11-26: a transcript already running when the call came up goes on (only one started in the call
stops); a start pressed in the call that begins after it ended is stopped as it begins, if it begins
within 30 seconds; "Starting…" shows while the microphone and room open, but not during the short
check before them (whether this person has transcribed in the chat before). Second review round
(2026-11-26), fixed with tests: a transcript running before the call that is stopped and started again
in the call stops with the call; a press that opened the first-time box, or whose start failed, no
longer counts as the call's start, so a deliberate start after the call keeps running; the partner is
told only about a transcript that appeared after the call's first read of the transcribing line, so one
already running when the call came up is not reported as stopped; the chats-list line closes for the
page even where browser storage cannot be written; the call screen and the incoming card stop session
recording before they first draw. Known limitations from that round: if the Stop request at hang-up
fails, the notice still says the transcript stopped, which is true on the device (the microphone closes
before the request is sent) and on the server within 10 minutes (the seat sweep ends a seat with no
signal); the partner's line is read every 15 seconds, so a transcript started in the last seconds of a
call can end unannounced to the partner; the call screen keeps "{name} is transcribing · Join" even
where Join is not offered yet, since who is transcribing matters for privacy; an event chat's
transcript started from the event page is matched to the call only once the chats list has loaded;
the Join and Transcribe buttons use two styles (filled on the line, outlined among the controls). Third review
round (2026-11-26), fixed with tests: the line is counted as read only once the call is up (while joining,
"nobody" meant "not read yet"), and a failed read is not taken as "nobody"; a start already under way when
the call came up is not the call's; a call-screen press that opened the first-time box counts again once
the box is confirmed, so a start that arrives after the call ended still stops; the minimised strip stops
session recording before it draws; busy call controls say they are unavailable; the large position
buttons keep the phone layout in the narrow panel. Known limitations from that round: if the partner stops
their transcript in the last seconds of a call (before the next 15-second read), this person is still told
it stopped with the call, which is true by then; closing the chats-list line does not move focus. Review
round 4 fixed: a start still opening in the chat when the call ends is stopped as it begins, whatever started
it; an older read of the transcribing line no longer replaces a newer one; the incoming card's closed note
alone stops session recording first; Turn on in the chats-list line is busy while the browser asks; busy
round controls ignore a press themselves; the page behind the call screen does not scroll; the policy names
calls "where available", the ringtone "where the browser lets it", the notification "while the tab is in the
background" and the iPhone/iPad notice, and says the clean-up runs regularly once the 35 or 2 days have
passed. Known limitations from round 4: a partner who starts transcribing in the first seconds of the call,
before the first 15-second read, gives this person no "transcript stopped" notice at the end; the first-time
explanation box opened from the call screen closes when the call ends. Review round 5 fixed: a late start
that opens and then fails (the event page withdraws nothing) no longer stops a later, deliberate start in that
chat; joining another call before the first call's late start arrives no longer lets it run on; the call
screen also releases the page's scrollbar gutter, so no strip of page shows beside it, and the lock is a class
a dialog's own scroll lock cannot undo; busy controls do not light up on hover; End call while leaving and
Accept while answering carry tests; the policy's erasure line separates call records (stop naming you) from
connection records (35-day clean-up), and three sentences now match the code (the notification names the
caller if the name has arrived by then; the transcribing line shows while you are not transcribing; the
partner is told if their screen showed the start during the call). Known limitation from round 5: with this
person transcribing too, the call screen does not name another person still transcribing (the read names
the earliest recorder, which may be this person). Review round 6 fixed: another chat's call ending before an
earlier call's late start arrives no longer drops it; a new call in the same chat takes that start as its own, so
it stops when that call ends; the policy keeps "which sign-in" on the record of letting you into a call (2 days),
promises the call line only for direct calls and group or event calls someone joined, and says we ask the browser
to show the notification. Known limitation from round 6: one pending late start is held at a time, so two calls
each ending with their own start still opening, within 30 seconds, keep only the later one. Review round 7 fixed:
a start pressed in the chat itself (its header Transcribe or the Join line) during that chat's call is the call's
start too, so one that begins after a hang-up during the seen check stops; a new call in the same chat keeps the
earlier press, so a start still in its seen check when that call also ends is stopped; a pressed call-screen control
takes focus, so the first-time box returns focus to it on Safari; the policy says a call line goes only with its chat
(it cannot be deleted on its own) and that the call screen checks about every 15 seconds who is transcribing. Known
limitations from round 7: one pressed start is held at a time, so a press in a second call's chat (that only opens
the first-time box) can drop an earlier call's pending late start; a partner who stops a transcript from before the
call and starts a new one during it gives the other person no "stopped" notice (their own tab still stops it). Review
round 8 fixed: a start whose call ended while its seen check was out is dropped (no start, no first-time box), so a
tab hidden by then opens no room; a press a new call in the same chat takes counts from that call, so that call's end
still finds it; the call screen's Transcribe is busy while the last audio is saved after Stop; the chat's Join line
takes focus on a press too; the policy says the other callers' apps receive the account and sign-in identifiers (not
shown), that the 15-second check runs while the call's page is in view and may name someone whose transcript is
paused, and that a group or event call nobody joined leaves no call line. Known limitation from round 8: two places
pressed in the same chat within one seen check (the call screen, then the chat header) share one press, so the one
that opens the first-time box or fails can withdraw the other's. Review round 9 fixed: a start whose seen check is still
out when its call ends is dropped whatever the press's age (not only within 30 seconds); a person in a call with no
display name shows as "Someone", never as their account identifier; the policy names the call screen among the places
to press Stop transcribing. Round 9's known limitation (a seen check still out more than 30 seconds after its press,
during which a new call also starts, lost the press) is fixed in round 10. Review round 10 fixed: "{name} is transcribing" beside Join (call screen and chat) cuts a long name short and always shows "is
transcribing"; the policy says calls must be available to you (and to the person a direct call rings), that the
participant count shows once known, and names the two browser flags behind the call-notification offer. Known
limitations from round 10: a start pressed in the call's chat while a transcript in another chat is still saving its
last audio waits for that save, and if it begins more than 30 seconds after the hang-up it keeps running; a press on the
call screen whose call ends during its seen check, followed within that check by a press in the chat header, shares one
drop mark, so the later check to answer can start; the call screen's Transcribe shows on while the browser's
microphone prompt is still open (the capture counts as running from that point, as the recording bar does). Also fixed
in round 10 (Gemini): the first-time box's Start transcribing counts as the call's start whenever that chat's call is up
at the tap, so a box opened before the call and confirmed during it stops with the call, and one confirmed after the
call ended is a start of its own; a press older than 30 seconds whose seen check is still out survives a new call
starting. Review round 11 fixed: a call ending in a chat whose own transcript predates it no longer clears a press that
another chat's ended call left waiting; the policy says the note of which signed-in session accepted a direct call is
kept with the call's record (35 days), that the first-time box is skipped for someone already in one of the chat's
transcriptions, that a ringing tab also vibrates and retitles itself with the caller's name, and that in rare cases a
start that only begins more than 30 seconds after the call ended is not stopped by the hang-up. Known limitation from
round 10 (Gemini 3): only the point card's buttons follow the call screen's narrow chat panel; other window-width
layouts in that panel are unchecked. Review round 12 fixed: a new call in the same chat that takes a press older than
30 seconds says so, so a start already opening then counts as this call's and stops when it ends; the policy says the
first-time box is skipped when the app can confirm earlier participation, and that a late start is not stopped by the
hang-up but ends as any other transcript does. Known limitations from round 12: minimising the call screen while a
Transcribe press's seen check is out drops that press (no box, no start; press again); after a successful check finds
someone transcribing, failed checks keep showing that name until a check succeeds again (it errs toward warning). Review
round 13 fixed: a press withdrawn after the hang-up (dropped, failed, or the box opened) no longer lets the next call in
that chat take a separate transcript, opening within the 30 seconds, as its own and stop it; the minimised call bar cuts
a long name short and keeps "is transcribing" whole, as the call screen and chat do; the notification offer is a named
region for screen readers; the policy says a ringing iPhone or iPad gets no vibration or title change either, that the
minimised call bar shows the name whenever a check finds an open transcript (yours included), and that the mirror
agent's chat cannot be transcribed. Not a defect (checked by trace, guarded by a new test): a transcript begun with no
call up while an old press is out is not taken by the next call, because the in-call rule clears the press first.
Known limitation from round 13 (Codex 2): the provider's transcribing-line read is not paused while the chat's own line
reads the same status, since the chat panel that paused it was replaced by the call bar; with the call minimised and its
chat open that is two reads every 15 seconds while the tab is visible (founder: accept, or share one read). Review
round 14 fixed: an earlier call's late start meeting a separate transcript in its own chat no longer clears a press made
since in another chat's call, so that call's start is still dropped if it ends before the press's check answers; after a
refusal, the notification line's Close takes keyboard focus (Turn on had it and is gone) and only its text is announced;
the notification offer is not made on an iPhone or iPad, which ring as a notice only; the policy says the transcribing
check runs while the tab is in view on any page. A test now pins that a notice-only ring leaves the tab title alone.
Dropped after checking: the call bar's line cannot overflow (a block parent bounds it); the Minimise tooltip helps at
narrow desktop widths, where the label is hidden. Known limitations from round 14: a transcript begun elsewhere, still in
its microphone prompt when a call starts in that chat while an old press's check has been out for over 30 seconds, is
taken as the call's own and stops with it (this state cannot be told apart from the press's own slow start, which round
12 settled toward the call; Gemini 1); a Transcribe press made just before a call starts in that chat, whose check
answers during the call, starts a transcript that stops with the call (Codex 2; the founder's "stop with the call").
For the founder (Codex 4): Join on the call screen sits beside its text, where the design system's rule 8 places the
action under the text. Review round 15 fixed, each with a test that failed with the fix undone: a start opening during a
call that fails during it withdraws its press, so a start taken over from the previous call and failing no longer turns
into a late start that stops a deliberate transcript begun after this call (Gemini 2); the late-start checks read the
capture for the record they act on, so one chat's late transcript going live in the same moment another call ends no
longer clears that call's press (Codex 2); the call screen's Minimise column keeps the button's width, so a long chat
name beside the desktop chat panel no longer runs under it (Gemini 5, measured in a browser at 800 px); after a refusal,
focus moves to Close only if Turn on still had it (Codex 3); the notification line's status stays the same element, so
the refusal note is announced as a change (Codex 4); "{name} is transcribing" is announced to screen readers on the call
screen, the call bar and the chat, from a status line kept mounted on each (Codex 5). Dropped after checking: the call
bar's ended-call message shows only for a failed call, which its recording-off gate already covers (Gemini 6, 7); a
first finding traced no failing sequence (Gemini 1); the spec has no rule that minimising cancels a press, and a start
that arrives while the call is minimised is still the call's and stops with it (Codex 1). Known limitations from round
15: a first-time Transcribe press on the call screen whose check answers after the screen was minimised shows no
explanation (the press is withdrawn, nothing starts; press again from the chat); keyboard focus falls back to the page
when the notification line goes after Turn on is allowed, as after Close (round 3); another open window's notification
line updates when that window is next in front (Gemini 4); with the call minimised and its chat open, the transcribing
line is announced twice, as it is shown twice. Review round 16 fixed, each with a test that failed with the fix undone: a
start that opened during a call and fails in the same moment the call ends withdraws its press too, so it no longer
stops a deliberate transcript begun after the call (Codex 1); while the browser's notification question is open, the
tab coming back to front re-reads nothing, so the answer still moves focus from Turn on to Close (Codex 3); a tap on
Turn on focuses it, as on the call screen's buttons, so a refusal after a Safari tap also moves focus to Close (Gemini
4); "{name} is transcribing" is said once and the hidden announcement then empties, so reading the page line by line
meets the sentence once, in the visible line (Gemini 1); the chat's announcement test now reads again in place rather
than mounting anew (Gemini 5, Codex 4). Dropped after checking: the call screen's title column overflowing the pane
beside the chat panel (Gemini 2: measured at 800 px, a long title ends at 424 px in a 440 px pane, a short one is
centred on the pane); the late-start stop missing a new record (Gemini 3: the record is set only when the call status
or chat changes, both of which re-run that check); Turn on stuck busy on a rejected question (part of Gemini 4: the
question never rejects, it answers with the current permission). Known limitation from round 16: in a direct call, if
the other person transcribes from a second device that is not in the call, hanging up says the transcript stopped with
the call while that device keeps recording (Codex 2; the live check reports a recorder for the chat, not for the call).
Review round 17 fixed, each with a test that failed with the fix undone: a name that comes back after a short switch to
someone else is said again (Gemini 3, Codex 2); a slow earlier read of the chat's transcribing line, answered after the
read made when the tab was shown again, no longer takes the line away (Codex 3). Dropped after checking: a second press
withdrawing a new start while an earlier one is opening (Gemini 1: Transcribe and Join do nothing while a start is
opening); the call bar's announcement mounting with its text when the call is minimised (Gemini 2: the call screen has
already said it, so not saying it again is the wanted result); focus falling to the page after Turn on is allowed on a
tap (Gemini 4: recorded in round 3; before the tap focused Turn on, focus was already on the page); the chat panel's
Close at 40 px (Gemini 5: the checklist floor is 40 px). Known limitations from round 17: one person with two tabs,
one in a call and one transcribing that chat on its own, who then presses Transcribe in the call tab: that tab joins
the other tab's transcript, and hanging up stops it (Codex 1; one transcript per person per room, so it is the call's
transcript too); the browser test credits a stop reply to the room a request was sent in, so an ended room's upload
first sent after the next room starts would fail the test as a stray refusal (Codex 4; a new room starts only once the
capture is idle, the failure is loud, never a false pass).
Review round 18 fixed: each call control whose label can hide under 640 px carries its name as a tooltip, as Minimise
does (Gemini 4; a test that failed with it undone); the Cost Budget now counts the transcript-ready checks a Stop at
hang-up starts (Codex 2). Dropped after checking: the preparing line staying up during a new recording (Gemini 1: that
read is enabled by the chat's kind and re-reads on every change of the recording, unchanged from main); the chat's Join
showing no working state while a start opens (Gemini 2: the line hides as the start opens; the first-check gap is
recorded above); a slow "still being prepared" read holding back the transcribing line, and a failed read hiding it
until the next one (Codex 3 and 4: both reads go together and a failed read reads as nobody, as on main before this
spec; the call screen's own read keeps the two apart). For the founder: Join's look (Gemini 5, filled on the call
screen, outlined in the chat) joins the open Join placement decision; the two hidden-tab paths (Codex 1) stay open as
recorded. Known limitations from round 18: pressing Transcribe on the call screen and again in the call's chat panel
during one slow first check, then hanging up before it answers, can let that start run after the call (Gemini 3; each
place keeps its own in-flight check); if the other person stops while this person has Join's first-time explanation
open, Join goes and Cancel leaves focus on the page until the next Tab (Codex 5; Transcribe stays in the controls).

Review round 19 fixed: each press of Transcribe or Join now carries its own number, and a seen check answers only for
its own press: a later press, or a press in the chat after the call ended, replaces it, so an old check starts nothing
and a fresh start after the call is not stopped as the call's (Codex 3; this also closes round 18's Gemini 3, two
presses in one slow check; tests failed with either half undone); the transcript-ready watcher sends no follow-up read
when its batch read answers after the tab was hidden (Codex 2: a defect in shared code from before this spec, now
reached from a hang-up; tests failed with it undone); the tooltip carries the unread dot's meaning, and the call
screen's chat panel Close has one (Gemini 1 and 3); the tooltip test covers the ringing controls, Transcribe and the
dot (Gemini 2, Codex 4); the Cost Budget counts the watcher's room reads correctly (Codex 1) and names the chat
panel's read (Gemini 4). Dropped after checking: one render with the previous chat's Transcribe action across a chat
change (Gemini 5: too short to press); a privacy change for the watcher (Gemini 6: it reads only the person's own
rooms, as after any Stop, and stores no new data). Known limitation from round 19: a start that fails in one place
withdraws a second place's still-pending press in the same chat, so that press, if it later starts after a hang-up,
is not stopped as the call's.
Review round 20 fixed: the call screen's Transcribe no longer notes the press itself, so a second tap during the seen
check, which the chat's action ignores, no longer replaces the first press and leaves nothing to start (Codex 1); the
transcript-ready watcher asks whether a room ended in one read instead of up to three, so no follow-up read leaves a
tab hidden while it was out, and the Cost Budget halves (Codex 2, Gemini 2); a failed answer that arrives in a hidden
tab is let go at once, and the rooms after it in the same answer are still checked (Gemini 1); a busy call control
keeps its tooltip, showing no hover change instead of taking no pointer (Codex 4); the tooltip tests go through the
call screen's own wiring for the unread dot and the chat panel Close, and the incoming card's always-labelled Accept
and Decline carry none (Codex 5, Gemini 4); the Requests budget no longer counts a read for the call screen's chat
panel, which leaves out the chat's top and its read (Codex 3, correcting round 19). Each fix's test failed with the
fix undone. Dropped after checking: two numbers for one press when the chat's action notes it (Gemini 3: only the
latest press acts, so a skipped number changes nothing); Gemini 5 is round 4's recorded limitation.
Review round 21 fixed: the transcript-ready watcher asks which rooms ended in one read for all of them, not one per room
(Codex 1; Gemini 2 found the Cost Budget's one-room wording); a check still out when the next tick comes is not doubled,
only the check that lets a watch go shows the toast, and leaving the page during the thread lookup keeps the watch, so
the next page still tells (Codex 2); a room that is gone counts as ended instead of being watched for 4 hours (Gemini 1),
and a failed read keeps waiting, now tested (Gemini 3); the call screen's chat parts load inside their own error
boundary, so a chunk that fails to download leaves the call and End call on screen, and the panel says the chat did not
load and can still close (Codex 3); closing the chat panel gives focus back to Chat (Codex 5). Each fix's test failed
with the fix undone. Dropped after checking: a repeat-press test for the real Transcribe action (Codex 4: one exists,
'a second tap while the seen check is in flight starts nothing more', and fails with the guard removed); Escape in the
first-time box also minimising the call (Gemini 5b: the dialog marks Escape handled before the call screen's listener,
which skips it); Join and Turn on taking no pointer while busy (Gemini 4: their words always show, so no tooltip is
lost); a Transcribe check that ends after the call screen closes (Gemini 5a: the person pressed it, and the start is
not the screen's).
Review round 22 fixed: a room the status read gives no answer for (deleted, or the seat removed) now reaches the one
room read and is let go when it is gone, while a room that still exists is kept, since a failed status read answers
nothing for every room (Codex 1); a check that never answers is given up after 30 s (Codex 2); moving between pages
keeps one poll and one check, and the toast is judged against the page the person is on when it is due (Codex 6,
Gemini 3); the chat panel shows placeholders while its code downloads and, after 10 s, a line saying it is slow, never
a blank column (Codex 4, Gemini 5); the failed-download line no longer says that reopening the panel helps, since the
browser keeps the failure until a reload, which would end the call (Codex 3, Gemini 4); the test checks what Sentry is
told and the empty read (Gemini 6). Each fix's test failed with the fix undone. Dropped after checking: a thread lookup
that throws and aborts the check (Gemini 1 and 2: `getMyTranscriptThread` catches its own errors and answers null).
Review round 23 fixed: a check given up at its 30 s deadline sends nothing more when its stalled answer comes late
(Gemini 1, Codex 1); a tab hidden during the thread lookup keeps the watch, and the toast comes once it is visible again
(Gemini 2); a room that ends between a check's status read and its room read may have just queued its transcript, so a
room reading none is let go only once it was already ended at an earlier check (Codex 2: the same race was in the watcher
before this work, and hang-up now sends more rooms through it); someone already recording the call's chat keeps Stop on
the call screen while the chat's Transcribe code is still downloading or failed to (Codex 3); the chat panel's wait is one
status region, busy only while its placeholders show, so the slow line is announced, and its name is a copy line (Gemini 3
and 4); its placeholder rows and its 10 s deadline are now the chat list's and SectionWait's own, shared rather than copied
(Codex 4); the privacy policy's local storage list names the watched room and account identifier that a stopped
transcript, or a hang-up, notes for up to four hours (Gemini 5). Each fix's test failed with the fix undone. Three existing
watcher tests now expect an ended room reading none to be let go one check later, the behaviour this round changes.
Review round 24 fixed: ready rooms' thread lookups go side by side, so one that stalls holds back no other (Codex 1);
the Cost Budget counts each return to the tab (Codex 2); the panel wait's test now checks its four placeholder rows (Codex
4, Gemini 5); the panel's failure line says to close and reopen the chat first, which recovers from an error that does
not come back, and to reload only after the call (Codex 5; the reopen is tested, and the line is new copy); a part this
tab could not download after a new deploy is no longer reported to Sentry, the app's rule for stale tabs
(src/lib/chunk-error.ts), and the panel still says so. Each fix's test failed with the fix undone. Dropped after
checking: Gemini 1 (in a hidden tab the check only lets go of rooms locally and sends nothing more); Gemini 2 (the
room's transcript job is queued, pending, in the same step that ends the room, and a pending job reads processing, so
an ended room does not read none while its upload window runs); Gemini 4 (Join shows Starting while a start is under way
and is gone once it is not). Known limitation (Gemini 3): a chat panel that hit a render error stays on its failure line
if a second call in a different chat begins while the call screen stays open; closing and reopening the panel recovers it.
Open for the founder (Codex 3): while the chat's Transcribe code downloads, or if it failed to download after a new
deploy, the call screen shows no Transcribe control and says nothing; a disabled control with a line needs its wording
and look.
Review round 25 fixed: a thread lookup that has not answered in 10 s counts as failed, so the toast still comes (opening
session history) and the lookup is not sent again every check (Codex 1); ready rooms' lookups start beside the room read
for the other rooms, so a slow room read holds back no toast (Codex 3); the call screen's Transcribe action and chat
panel start afresh for a call in another chat, so a first-time explanation opened for one chat cannot start a recording
in the next (Codex 2), which also closes round 24's Known limitation (Gemini 3); the placeholder test checks each row
(Codex 6). Each fix's test failed with the fix undone. Dropped after checking: Codex 5 (the chat under the full call
screen does pause its reads: ConversationPane passes the pane as not visible while the screen covers it); Gemini 1 (the
set of rooms found ended holds only the rooms this person stopped in one signed-in page, a few short strings); Gemini 2
(a failed module load is a TypeError in the browsers we support, and the app's own boundary reads its message the same
way); Gemini 4 (the stale-deploy messages are the app's shared list, tested where it lives). Known limitation (Codex 4):
a chat panel whose code is only slow to arrive cannot be hurried; closing and reopening waits on the same download, and
Minimise keeps the call while the person waits. Open for the founder: the failure line's wording (Gemini 3 proposes a
shorter one), and whether the slow line should say the call carries on meanwhile.
Review round 26 fixed: a thread lookup that answers after its check was given up still tells, so it is not sent again
next check (Codex 1); after a check is given up, later ticks are passed up for a while, so a server that stopped
answering is asked about every two minutes, not every 30 s (Codex 2); a failed room is let go at once, not after a slow
room read for another room (Codex 3); a test now covers the chat panel starting afresh for a call in another chat
(Gemini 3, Codex 4). Each fix's test failed with the fix undone. Dropped: Gemini 2 (the chat panel stays open when the
call moves to another chat: the person opened it, and closing it on them would be the surprise). Known limitation
(Gemini 1): when a thread lookup fails or is given up, a person already in that room's chat may still get the toast,
whose Open goes to session history; before this work a failed lookup did the same.
Review round 27 fixed: reads that fail at once (the status read answers a failure as no rows, the room read as nothing)
now back off like reads that never answer (Codex 1); the backoff is a time, not a count of ticks, so returning to the
tab cannot spend it (Codex 2, which overrules Gemini 1's check at once on return); ticks with nothing to check do not
end a backoff (Gemini 2); the chat panel's failure line is announced to screen readers (Codex 5). Each fix's test failed
with the fix undone. Dropped: Gemini 3 (the ended-room list holds only the rooms this page stopped in); Gemini 4 (the
old chat's Transcribe action is cleared in the same update that shows the new chat); Gemini 5 ("Not now" during the
browser's prompt hides the banner, as asked); Codex 4 (the error tracker drops a repeat of the same error by default,
so reopening a broken panel does not report it again each time). Known limitation (Codex 3): if the browser refuses the
smaller write that lets a watch go while still reading the old one, the toast and its lookup repeat each check until
the watch expires after 4 hours.
Review round 28 fixed: one read failing at once backs off too, either the room read while the status read works
(Codex 1) or a status read that answers no rows while the room read works (Gemini 2); a status read that fails after
the tab was hidden no longer ends a backoff, as nothing was read to judge (Gemini 1, Codex 2); the chat panel's failure
line now arrives just after its alert mounts, so screen readers announce it, as the other live lines in this work do
(Gemini 3); the fast-failure test holds the random part of the wait at its lowest, so its bound is the worst case, and
the budget counts each such check as 2 failed requests (Gemini 4); a transcript the person already stopped, still
saving its last audio as the call ends, is neither stopped again nor announced as stopped with the call (Codex 4).
Each fix's test failed with the fix undone. Known limitation (Codex 3): a start pressed in one call that begins after a
second call, in another chat, has rung, connected and been ended by the other person can replace that call's "The call
has ended." with the transcript line; the start's seat check takes about a second, so the whole second call would have
to fit inside it.
Review round 29 fixed: switching straight from one call to another stops the transcript started in the old call, in
another chat or the same one (the engine's idle and the new join land in one update, so no idle render came between
them; Codex 1); a status read that fails while the tab is hidden counts as a failure, so the return to the tab does not
ask again at once (Gemini 2, correcting round 28's "nothing read to judge"); a check that left a room unread because
the tab was hidden ends no backoff (Codex 2); the test of a check not doubled now keeps the slow read out past the next
tick and a return to the tab, which the 10-second lookup limit had prevented (Codex 4); the other backoff bound test holds
the random part of the wait at its lowest (Gemini 3). Each fix's test failed with the fix undone. Dropped: Gemini 1 (a
status read that answered for one room did answer; a missing row is no failed request); Gemini 5 (the failure line's
text never changes while shown, and the boundary is keyed by chat). Known limitation (Gemini 4): if the person recording
presses Stop and the call ends within the transcribing line's 15-second read, the other person is still told
"Transcript stopped with the call. It will appear in the chat."; both facts hold, only the credit is the call's.
Open for the founder: Codex 3 (the line promises the transcript will appear, but a room with nothing said produces none,
and the watcher then lets it go without a word).
Review round 30 fixed: the chat's Transcribe action is gone while a call leaves, so a call back in the same chat (left and
joined with no idle between) starts it afresh and an explanation opened in the first call cannot start a recording in
the second (Codex 1); a thread lookup's answer is kept for its room, so a toast held back because the tab was hidden
sends no second lookup (Codex 3). Each fix's test failed with the fix undone. Known limitation (Codex 2): a status read
that never answers is given up after 30 seconds but not cancelled; under the backoff a new one starts at most about
every two and a half minutes, which is the request count the budget above already allows over a 4-hour watch, and an
unanswered request costs nothing further. Gemini, same round, fixed: any move into joining ends the call seen before it,
also from in-call or reconnecting with no leaving render, since the engine joins only from idle (Gemini 1, with its test
gap, Gemini 6); a transcript the switch just stopped in the same chat is the old call's, not one from before the next
call, so if that stop never lands the next call's end stops it (Gemini 3). Each fix's test failed with the fix undone.
Dropped: Gemini 2 (one recorder, so no second start can be opening in the next chat; a start still opening as the
switch lands becomes the old call's late start, which is stopped as it begins or withdrawn when it fails); Gemini 4 (a
check that read every room it was asked about, with none left needing a room read, did hear the server; the room-read
case it describes needs a third room expiring mid-check). Known limitation (Gemini 5, not checked on a screen reader):
the notification banner drops its region role on the same update that fills its status line, which some screen
readers may announce as a new region rather than an update.
Review round 31 fixed: the Transcribe action is keyed by the call as well as the chat, so a call back in the same chat
starts it afresh even with no leaving render between (Gemini 1); a thread lookup that failed is not kept, so the toast
shown on return to the tab asks again and can open the thread, and an answer is let go once its toast is shown
(Gemini 2, 5); a join that fails before it connects no longer counts as a call for the chats list's notification offer
(Codex 3); the narrow-screen browser check now also measures Transcribe (Codex 4). Each fix's test failed with the fix
undone, except Gemini 5 (memory only, nothing a person sees). Dropped: Gemini 3 (the live read's key is null while
joining, since it counts only in-call and reconnecting, so every call starts unread); Gemini 4 (no failing sequence
given; the record it describes stays as the fix intends). Known limitation (Codex 2): a live-line read that keeps
failing is sent at the same 15-second pace as one that answers, so it adds no requests beyond the budget above, only
one console warning per failed read. Open for the founder (Codex 1): a Transcribe pressed in a call whose seen check is
still out when the person hangs up and calls back in the same chat starts recording in the new call, as designed for a
press in the same chat (rounds 6, 7 and 10), now also from the call screen's action that the hang-up removed.
Review round 32 (Gemini) fixed: the thread lookup answered null on a failed read, so round 31's fix kept such a failure
as "no thread" and only a timeout was asked again; the watcher now asks it to reject on a failed read, which every
other caller still sees as null (Gemini 1, a change in P1604's lookup); the chat panel's part is keyed by the call as
well, so a panel that failed tries again in a call back in the same chat (Gemini 3). Each fix's test failed with the fix
undone. Dropped: Gemini 2 (a switch with no idle render runs the same end and carry-over steps, in the same order, as
one with it, and the transcript the switch stopped in the same chat never counts as one from before the next call,
whatever the end stopped); Gemini 4 (in-call is reached only after the join's awaited connect, so the joining render
cannot be batched away, and the call carries no id to key by).
Review round 32 (Codex) agreed on Gemini 1 (Codex 1) and fixed besides: a thread lookup that failed or timed out now
backs the check off like any failed read, so a lookup kept waiting by a hidden tab is not asked again at once on each
return to it (Codex 2, metered-services rule 4); a kept answer for a room no longer watched (it expired, or another tab
let it go) is dropped at the next check (Codex 3, Gemini 5); the narrow-screen browser check now also fails when two
call controls cover each other (Codex 4). Each fix's test failed with the fix undone, the browser check's by listing one
control twice. Not covered (Codex 4): the pressed Stop transcribing state is not measured at narrow widths, as starting
a transcript in the browser test needs a working microphone; the visual check covers it by screenshot.
Review round 33 (Gemini) fixed: a room's earlier "ended" read is dropped with its kept answer once the room is no
longer watched, so the same room watched again is not let go on the strength of a read from before (Gemini 1); the
Cost Budget now says when a failed thread lookup is sent again, and that it backs off (Gemini 2); the lookup's row
mapping has its own test (Gemini 4). The first fix's test failed with it undone. Dropped: Gemini 3 (the watcher is the
lookup's only caller and gives it up at 10 s; a lookup given up sends nothing more).
Review round 33 (Codex) fixed: the call's transcribing line is read one request at a time, and a read with no answer
after 10 s is given up, so a stalled connection no longer piles up a read every 15 s (Codex 1, metered-services rule 4;
this replaces round 4's newest-answer-wins order, as reads no longer overlap); a chat part that keeps failing is
reported to Sentry once per page load, not once per Chat press, and the Cost Budget counts it (Codex 5); the hidden-tab
lookup test now dispatches the return to the tab, whose immediate check must also wait out the backoff (Codex 3); the
browser check also requires each call control inside the window top to bottom, and that the control itself receives a
tap at its centre (Codex 4). Each code fix's test failed with the fix undone. Known limitation (Codex 2): a thread
lookup answered while the tab was hidden is kept until the toast shows; if the person loses access to that chat in
that window, Open goes to a thread they can no longer read (the database refuses it) rather than to session history.
The browser test's leave check also read the screen twice and could hang if the screen closed between the reads; it now
reads once.
Review round 34 (Gemini, Codex) fixed: round 33's deadline stopped the wait but left the request open, and a call event
started a fresh read beside one still open (Codex 1 and 2, Gemini 3). Both transcribing-line reads, the call's and the
chat's own (Gemini 2, which had neither guard), now share `src/lib/one-read-at-a-time.ts`: one request open at a time,
the request itself cancelled at 10 s and whenever the read is replaced, so a stalled connection holds at most one open
request per reader. The two reads pass the cancel signal to Supabase (`getChatLiveTranscription`,
`getChatTranscriptionProcessing`). This also retires round 17's newest-answer-wins order in the chat. The Sentry line in
the Cost Budget now budgets both parts failing on one load, with the 10x check (Codex 3). The browser check reads each
control's centre hit in one pass before anything can scroll (Codex 4). The thread lookup's row test covers a row with no
chat (Gemini 5). Each code fix's test failed with the fix undone. Dropped: Gemini 4 (`forgetTranscript` writing the
same list again fires no `storage` event, since a `setItem` that changes nothing fires none, and the write is a few
bytes); Gemini 1 restates 2 and 3.
Review round 35 (Gemini) fixed: a read whose request throws before it starts counts as a failed read, so the reader is
not left stuck as open (Gemini 1); both reads' cancel signal and their quiet cancelled case have their own tests
(Gemini 2); and, found from Gemini 4, a chat opened in place of another no longer shows the other chat's transcribing
line while its own first read is out (the answer carries the chat it was read for). Each code fix's test failed with
the fix undone. Dropped: Gemini 1's timer part (`withDeadline` clears its timer on every path) and its aborted-answer
part (the deadline rejects first, and `cancel` guards the rest); Gemini 4 as written (a disabled line already reads as
empty); Gemini 5 (a `status` region may carry an author's name). Known limitation (Gemini 3): the transcript-ready
watcher's lookups given up at 30 s, and its thread lookups given up at 10 s (round 37, Gemini 2), are not cancelled;
its doubling backoff, which a failed thread lookup also triggers, (up to 8 ticks) already slows a stalled
connection to one check every two minutes at most. For the founder (Gemini 3): the room page's own 15 s poller
(`use-room-transcription-state.ts`, P1604, untouched here) still sends a read whether or not the last answered.
Review round 35 (Codex) fixed: the chat's two reads (who is transcribing, and its sessions still being prepared) shared
one deadline, so a stalled second read threw away a good first answer; each is now its own reader and applies its own
answer (Codex 1; the test failed with the reads coupled again). The Cost Budget counts the chat's read as the pair it
is: a minimised call with its chat open is 720 requests per visible hour, not 480, and the browser run's estimate
counts the pair too (Codex 2). Codex 3 and 4 are Gemini 2 and 1 above. For the founder (Codex 5): below 640 px every
call control shows its icon only (the Meet-style row); Transcribe shows its state as filled blue while on and dimmed
while starting, with no text on a phone. Whether a phone needs a visible text cue there is a design call.
Review round 36 (Gemini) fixed: one failed read of who is transcribing no longer clears the chat's "is transcribing"
line; it keeps what was showing until a read answers, as the call's own read does (Gemini 2); and an answer that
arrives for a request already cancelled is never applied, even a fallback value (Gemini 3). Each test failed with its
fix undone (the first through the read's call shape, as the read is mocked). Dropped: Gemini 1 (the Supabase query
builder turns a failed or cancelled fetch into an error result unless asked to throw, `PostgrestBuilder` in
postgrest-js, so the read never rejects there) and Gemini 4 (a signal cancelled before the request reaches the same
error branch as one cancelled during it, for the same reason).
Review round 36 (Codex) fixed: the chat's "transcript being prepared" line also stays up through one failed read (the
read can now reject when asked, as the live read can) (Codex 1; its live half is Gemini 2 above); the browser run's
estimate counts the first pair of reads at each of its 8 to 10 chat entries (Codex 2); the hang-up test watches for
the 3-second "call ended" notice from the moment of hang-up, so a slow teardown cannot make it miss a notice that did
show (Codex 3); and the test that a new capture phase cancels the open read now checks both of the chat's readers
(Codex 4). The two code fixes' tests failed with the fixes undone.
Review round 37 (Gemini, Codex) fixed: the browser run's estimate also counts the pair of reads a chat makes when the
call screen uncovers it, about 12 more (Codex 1); the hang-up test awaits the "call ended" notice together with the
leave checks, so a missing notice fails that test rather than the test worker (Codex 2); the chat-switch test checks
the preparing line as well as the transcribing line (Gemini 3). Corrected (Codex 3): round 36's Gemini 3 change is a
guard, not a fix; neither public path reaches it (cancelling sets its flag first, and the deadline rejects before the
request is aborted), and its test is named as a guard. Known limitation (Gemini 1): during an outage an open chat's
reads keep their 15-second pace and each failure logs one console warning; one request is open per reader, so the rate
never rises above the budgeted 720 per visible hour. Gemini 2 widens the watcher limitation above. Dropped: Gemini 4
(the call panel's loading rows and the chat's share the rows component; their two wrappers sit on different surfaces).
For the founder (Codex 4): while the full call screen covers a chat, the transcript-ready toast for that chat is not
shown (the watcher reads only the address); the transcript still arrives as a message in the chat and in the call's
chat panel. Whether a "transcript ready, Open" toast should appear over a running call, where Open would leave the
call screen, is a design call.
Review round 38 (Gemini, Codex) fixed: the browser run's uncover count is 4, all on A's side, so 8 reads, not 12
(Codex 3); the retry line says the browser file runs once and the integration file repeats its serial group (Codex
4); the hang-up test lets both the notice check and the leave checks finish before it fails (Codex 2). Known
limitations: the transcript-ready watcher's room reads, like its lookups, run on to their deadline after sign-out
and change nothing (Gemini 1); each return to the tab reads at once, the shared P1604 poll's design used by 8
callers, so the chat's and the call's reads rise above 720 per visible hour only when the person switches tabs
faster than every 15 seconds, by one read per reader per return, and never while a read is still open (Codex 1).
Dropped: Gemini 2 (the panel's waiting rows are checked as busy on first render and as not busy once slow), Gemini 3
(another tab's storage write costs two in-memory reads). For the founder (Codex 5): Stop transcribing on the call
screen keeps its label, dimmed, while the last audio saves; the recording bar says "Stopping…" there.
Visual QA of the round 36 screens (1 of 1 reported): in this work, the green call bar and the mic's contrast on it, the
white camera and Close chat circles, icon-only controls on a phone, the incoming-call notice covering the chat's top
on a phone, and a long name cut short at 320 px are the founder's calls already listed. The rest is the room page's
own (P1604, untouched here): Back shows only its arrow at 320 px, the grey "See your transcript" button, the dimmed
Join room and the agree row. The dimmed explanation dialog was caught in its 200 ms fade-in; the info control is 44 px.
Review round 39 (Gemini, Codex) fixed: the browser run's budget counts the file's own 6 setup and 11 cleanup requests
(Codex 1); in the hang-up test, End and OK have their own time limits and both sides are checked at once, so a stuck
side cannot run the test out of time, and a failed hang-up is reported ahead of the missing notice it causes (Codex 2,
Gemini 3). Known limitation (Codex 3): two visible tabs whose transcript-ready checks read the watch list in the same
instant can both show the "transcript ready" notice, and a watch added by one in that instant can be lost; the list is
browser storage, which has no lock between tabs. Dropped: Gemini 1 (round 36's Gemini 1 again), Gemini 2 (a new
account starts with no backoff, as it should). For the founder (Gemini 4): a keyboard user who allows notifications
from the chat list loses focus to the page start, as the offer line goes away; a "notifications are on" line with its
own Close, like the refusal's, would keep it, and needs its wording.
Review round 40 (Gemini, Codex) fixed: the call screen's Transcribe is an action named for what it does, as Mute is,
with no pressed state, so a screen reader never meets a pressed "Stop transcribing"; its blue fill still shows it is on
(Codex 4); the browser budget counts the 2 requests the desktop Transcribe press makes and the setup sign-in's retries
(Codex 1, Gemini 3); the hang-up test allows 15 s for the notice after End's own 15 s (Codex 2), has its own 300 s
limit, above its own waits (Codex 3), and a call screen that closes between the count and OK is not a failure (Gemini
2). Dropped: Gemini 1 (round 36's Gemini 1, a third time), Gemini 4 (the chat panel's Close is on the desktop layout
only, and its focus moves in the same press, before any layout change).
Review round 41 (Gemini, Codex) fixed: the error budget counts session replays, 1 per page load that reports, against
the 50 a month, dropped rather than charged past it (Codex 1); the browser budget counts each person's browser sign-in
and its retries, and separates the test's own 18 requests from the app's first-time check (Codex 2, Gemini 4); the
call buttons' unused pressed setting is gone, and the decision text and a test title no longer say "pressed" (Gemini
1, 2, Codex 5); in the hang-up test, Return has its own time limit (Codex 3), and a failed OK keeps its own error when
the screen is still there (Gemini 3, Codex 4).
Review round 42 (Gemini, Codex) fixed: the browser budget counts the profile check each of the 4 browser sessions makes,
24 normally and up to 54 (Codex 1); the replay budget allows 2 per page load, one per report, since a replay session
can renew within a page load (Codex 2); D24 carries a note on what the founder's changes replaced (Codex 4); the off
test's title no longer says "not pressed" (Gemini 3). Known limitation (Codex 3): no browser test hangs up while a real
transcript is recording; the hang-up's stop is tested with the recording stood in for, since a real recording in the
browser run would spend transcription minutes on every run; it is the founder's check below. Dropped:
Gemini 1 (the failure line's text is filled one tick after it mounts so it is announced; it is never empty), Gemini 2
(a chunk that fails to load rejects with an Error in every supported browser, so the stale-tab check sees it).
Review round 43 (Gemini, Codex) fixed: the browser budget counts the person and organization helpers' own requests,
29 to 31 normally and up to 65 (Codex 1); the replay budget states the 10x verdict (any month with a break of more
than 1 call-screen page load at today's scale does not fit), that no upgrade buys more replays at a stated price, and
ACCEPT for the founder to confirm (Codex 2); in the browser test, only A's page, which runs the rooms, can send a
request counted as in a room, so a 410 from B's page always fails (Codex 3); a test now covers a Stop transcribing
press on the call screen that fails (Gemini 3). Known limitation (Codex 4): a transcript-ready lookup still out when its
room's watch is replaced (the same person stops again in the same room within the lookup's 10 seconds) can let the new
watch go and show the notice for the first stop; no second notice then comes for the second stop. Dropped: Gemini 1 (the upper bound is right: 34 counted no profile check, and 4 checks of up to 5 each add 20,
so 54), Gemini 2 (`askNotifications` catches a failed or throwing request itself and answers the permission it reads,
`src/lib/calls/call-notify.ts`), Gemini 4 (both timers are cleared when their part unmounts, and React no longer warns
on a late update).
Review round 44 (Gemini, Codex) fixed: the browser budget's helper count adds 1 per refused pool claim, since a refused
claim tries the next released user (Codex 1), and counts the run's purge as 1 request per 50 users (Codex 2). Known
limitations: for 30 seconds after the last room's End, a 410 from A's page to the two stop addresses still counts as
that room's stop reply (Gemini 1), and the window opens just before End is clicked, on a button already checked
visible and on top, so a 410 in the click's own few milliseconds would count too (Codex 3); clearing the room page
after the loop would fail the room's own last upload, which can be sent after End. Dropped: Gemini 2 (round 42's
Gemini 2 again), Gemini 3 (Stop is offered only while capturing, which always has its room; the guard is defensive),
Codex 4 (the capture's own failed End is P1604 code this branch does not change; the new test covers this branch's
catch).
Review round 45 (Gemini, Codex) fixed: the transcript-ready watcher's room read answers unknown when the read throws or
runs past its deadline, as its contract says, instead of rejecting (Gemini 1, with a test); the browser test deletes its
rooms in one filtered request (Codex 4); the browser budget counts a deferred purge (Codex 3) and points the shared run
teardown, the older-leftovers sweep and the failure retries at P1532's bounds (Codex 1, 2); the integration file's helper
requests are counted (Gemini 3); a test renders the real chats list and finds the notification offer in it, so dropping
the banner from the list fails (Codex 5). Dropped: Gemini 2 (round 42's Gemini 2 again).
Review round 46 (Gemini, Codex) fixed: the older-leftovers sweep's bound is 1 count and at most 7 purges, not 6 (Codex
1); the room read is built inside an async function, so a throw while building it answers unknown too, with tests for
that and for a read that never answers (Codex 2, Gemini 1); the browser test's room lookup runs in a guarded cleanup
step, so a throw there still lets the rest of the cleanup run (Codex 3); the new offer test resets the banner's memory
(Gemini 2). Dropped: Gemini 3 (a failed lookup is recorded as a cleanup failure; with no room ids there is nothing to
delete).
Review round 47 (Gemini, Codex) fixed: the older-leftovers sweep's hard bound is 1 count and at most 300 purges, since a
short batch can come back while users remain (Codex 1); the browser test's room lookup is cancelled after 20 seconds
(Codex 2); the deadline test checks the read is still waiting 1 ms before the deadline (Codex 3). Known limitation: the
browser test's other cleanup requests carry no deadline of their own, as in the other e2e files; the cleanup's 240-second
limit bounds them. Dropped: Gemini 1 (`getMyTranscriptThread` is async, so a throw in it arrives as a rejection that
`withDeadline` holds), Gemini 2 (the chat panel's Close is 40 px tall, which meets the 40 px touch-target rule in
`.claude/rules/visual-qa.md`), Gemini 3 (a second close dispatches once more and changes nothing).
Review round 48 (Gemini, Codex) fixed: the Cost Budget table row was split across two lines (Codex 1); the budget counts
the open chat's reads that start again on each change of this person's capture, P1604's (Codex 2); the room read's
request is cancelled at its deadline, with a test (Gemini 2); the deadline test checks the read has settled right at the
deadline (Codex 4). Known limitation, for the founder: Join on a running transcription uses the chat's Transcribe action,
so if the last person recording stops in the moment before Join completes, Join starts a new transcription in that chat
rather than joining the old one (Codex 3; the regular chat's Join has always worked this way). Dropped: Gemini 1 (the sweep
stops once 300 are deleted, so there is no 301st request), Gemini 3 (the browser test presses the call's Transcribe,
which works only through the real hand-off).
Review round 49 (Gemini, Codex) fixed: the browser run's budget counts the call signals (3 rings, the ringing reports,
accept, decline, cancel, hang-up) and the per-run note counts 3 calls, not about 20 (Codex 1); the room read's request
is cancelled by one controller when its deadline passes, never a second timer, and the deadline test checks the request
is cancelled at the deadline and not before (Gemini 1 and 2, Codex 2). Known limitation, for the founder: after a
first-time Join is confirmed and the transcription starts, the Join button is gone, so keyboard focus goes back to the
start of the page rather than to Stop transcribing (Codex 3; fix: a fallback focus target on the Transcribe control).
Dropped: Gemini 3 (after Confirm the box stays open until the start settles, and it is modal, so the Join behind it cannot
be pressed again; without the box the in-flight check holds until the start returns).
Review round 50 (Gemini, Codex) fixed: a first-time check that never answers opens the box after 15 seconds, so
Transcribe and Join never go dead (Codex 3); a network failure in a call-screen part is not reported and does not use up
that part's one report (Codex 4); the browser run counts each response's resends (rings, ringing reports and accept once,
the rest at most twice) and the 4 pages' reads of their own calls (Codex 1); the per-run note points at the itemized
integration count rather than "about 40" (Codex 2); the chats list's offer wakes only for its own storage keys (Gemini 1).
Known limitation: the stalled first-time check's request is not cancelled, only no longer waited for (the seat query's
type is shared with the integration test). Dropped: Gemini 2 (the failed-part line is empty for one frame on purpose, so
screen readers announce it; it shows only in a failure state), Gemini 3 (the Close button is 40 by 40 px, which meets the
rule).
Review round 51 (Gemini, Codex) fixed: a first-time check that answers, or times out, after the chat's header has gone
opens no box and withdraws only its own press, never a newer one made in that chat since (Gemini 1); a call-screen part's
error with no message is reported, since only a message naming a network failure is a blip (Codex 3); the chats list's
offer hears only local storage, never session storage (Codex 4); the founder test's other-tab close names its key, as a
browser's event does (Gemini 4); the browser run's budget counts the reads for calls a page does not know yet, at most 8,
and the Accept dropped at its deadline, up to 4 hang-ups, at most 19 signals (Codex 1, 2). Known limitation: a start that
fails after the chat's header was mounted again withdraws the newer header's press too (Gemini 3; the start is under way
only while the box's Confirm or a seen check's start runs, so a remount inside it is rare). Dropped: Gemini 2 (an error
boundary is handed what the part threw; a value that is not an Error is not a network failure and is reported once).
Review round 52 (Gemini, Codex) fixed: a chat press made before a call opens its first-time box without clearing the call
screen's newer press in the same chat; only a box's own, still-current press is withdrawn (Codex 1); a test now holds a real
call press both ways, withdrawn when its header has gone and kept when a newer press replaced it, through the answered
check (Codex 2, Gemini 3; round 51's test covers the timed-out check with no call up); the browser run's budget allows a
queued follow-up read for a call a page does not know yet, at most 16 such reads (Codex 3). Dropped: Gemini 1 (the chat
header and the call screen's action are both mounted afresh per chat: the conversation body is keyed by the chat, and the
call screen's part by the chat and the call), Gemini 2 (the shared network check takes only an empty message as a blip,
not one of spaces; a control with the proposed fix undone stayed green).
Review round 53 (Gemini, Codex) fixed: a read of the person's calls queued behind one in flight now waits until the tab is
shown when the tab was hidden meanwhile, unless an incoming ring asked for it, which still reads at once (Codex 1; the
browser run's budget of at most 16 such reads is unchanged, since a hidden tab now reads fewer); this person's transcript
now stops as the call starts leaving, not once the release lands on idle, so the microphone does not stay open for the
seconds a release can take, and the idle that follows does not stop it again (Codex 2); a test holds a real call press on
the failed-check path too, after its header has gone (Gemini 2). Each fix has a test that fails when the fix is undone.
Dropped: Codex 3 (the only routes with no toaster are /donate and /donate/:amount, which hand the page to Stripe on first
paint, so a call there ends with the page; a call can stay only when the donate link is unset or the redirect is blocked),
Gemini 1 (the test reset inside the late-start carry-over clears the call's chat, and the same effect sets it again on the
next line), Gemini 3 (a permission answer after the offer has gone sets state React ignores), Gemini 4 (the empty handler
while Transcribe is starting is never called: the button is busy then, and a busy button takes no press).
Review round 54 (Gemini, Codex) fixed: a transcript still opening at hang-up that arrives while the call is leaving is
now stopped as it begins; before, leaving still counted as a call up in that chat, so the start was taken as a call's own
and kept recording after the call (Codex 1, Gemini 2 and 3; leaving is no longer a tracked call status); a quick switch
back into the same chat counts the hang-up as having stopped a transcript only when it actually stopped one, so a
transcript started separately while the call was leaving keeps running through the next call (Codex 3); an incoming ring
that arrives while the tab is shown and queues behind a read keeps its right to read at once if the tab is then hidden
(Codex 2). Each fix has a test that fails when the fix is undone. Dropped: Gemini 1 (a read that returns after the account
changed stops at the account check before it looks at a queued read, and the account change clears the queue too),
Gemini 4 (press ids are only compared with each other, so a counter that keeps rising across tests cannot match a stale one).
Review round 55 (Gemini, Codex) fixed: a transcript still opening at a hang-up that goes live in the same moment the next
call in that chat joins is now that call's own, so it stops with it (Codex 1); the stop a hang-up made is forgotten once it
lands, so a separate transcript started in that chat before a call there joins straight from the way out keeps running
through that call (Codex 2, Gemini 2); a read queued for an incoming ring is no longer made in a hidden tab once that ring
has ended (Codex 3); a check left unreachable by round 54 is removed (Gemini 3). Each fix but the last has a test that fails
when the fix is undone. Dropped: Gemini 1 (a ring delivered again is already in the call list and stops at that check, and
two deliveries in one batch make one queued read), Gemini 4 (the call screen's Transcribe action is removed in the render
the call starts leaving; what remains is at most one frame before the effect clears it).
Review round 56 (Gemini, Codex) fixed: a read queued for an incoming ring is not made in a hidden tab once the ring was
answered on another device either (Codex 1); a read for the previous account that answers after a switch no longer frees
the next account's read in flight, which let a second read overlap it (Codex 2); a test holds two rings queued, one ending
(Gemini 4). Each fix has a test that fails when the fix is undone. Dropped: Gemini 2 (every queued immediate read carries
its ring's id, so the empty-list fallback is never reached). Known limitations, recorded rather than fixed: a hang-up whose
stop fails, then a call in another chat, then straight back into the first chat, leaves the still-running transcript to the
person (Gemini 1; it needs a failed stop and two switches with no idle between); a dropped press, a new press and the next
call joining in one render can take a separate transcript as the old call's late start (Gemini 3). For the founder: the
first press of Transcribe or Join shows nothing while its first-time check runs, up to the 15-second deadline on a slow
network, before "Starting…" appears (Codex 3).
Review round 57 (Gemini, Codex) fixed: a queued ring's read is not made in a hidden tab when the read before it itself
returns the ring as answered (Codex 1), or when the ring's answer deadline has passed (Codex 2); the person's calls read
now has the same 10-second deadline as the other polled reads and is cancelled at it, and on an account switch, so a
stalled read can no longer hold every ring behind it (Codex 3, Gemini 3). Each fix has a test that fails when the fix is
undone. Dropped: Gemini 1 (the calls read catches every error and returns "unknown", so it never rejects), Gemini 2 (as
round 56: every queued immediate read carries its ring's id), Gemini 4 (the same path as Codex 1, now tested).
Review round 58 (Gemini, Codex) fixed: a queued ring's deadline counts only on the server's clock, so a device clock that
runs fast no longer puts off the read for a live ring; a ring with no server clock yet still reads at once (Codex 1); the
calls read is cancelled when the hook goes away, and a cancelled read applies nothing and starts nothing queued behind it
(Codex 2, Gemini 1); a read this tab cancelled no longer logs a warning (Codex 3, Gemini 2); the calls read's cancel
signal and the account-switch cancel are tested (Gemini 3); a test no longer leaves a read pending (Codex 4). Each fix has
a test that fails when the fix is undone. Dropped: Gemini 4 (the first-time check's open request is round 50's known
limitation).
Review round 59 (Gemini, Codex): no code change. New tests only: a cancelled read that answers with a call ended reports
no end, and a cancelled read that rejects logs no warning while one not cancelled does (Codex 3, Gemini 2); each fails
when its guard is undone. Dropped: Codex 1 (a device clock 45 seconds or more ahead hiding the incoming card is round
3's accepted limit, Opus 8; for less, the card's timer re-arms when the server's clock arrives), Gemini 1 (the calls
read always carries the server's time), Codex 2 (a measured offset of exactly 0 ms, which network delay makes
practically impossible), Gemini 3 (a pending wait for the tab to be shown is already reused).
Review round 60 (Gemini, Codex): no code change. Added: the Cost Budget's Supabase egress line, the app's own reads at
about 1.4 MB per visible person-hour against the free plan's 5 GB (Codex 1); a test that the call screen's chat panel is
a narrow column, which fails when that wiring is removed (Codex 3). Known limitation (Codex 2): a person who opens a
second tab while a transcript runs in the first, and joins a call in that chat before the new tab has finished
restoring the transcript (two reads at page load), has that transcript treated as started in the call, so hanging up
stops it. Dropped: Gemini 1 (the cancelled read returns before anything applies, live call or ended), Gemini 2 (the one
production caller always passes a signal), Gemini 3 (the close button's focus classes are the shared ones written out;
no visible change).
Review round 61 (Gemini, Codex): no app code change. Fixed: the Cost Budget's Supabase egress line now counts every
reader (the call and chat reads, the safety poll and the transcript-ready watcher, at most 1,260 reads and about 2.5 MB
per visible person-hour), gives the monthly formula, the verdicts for today and at 10x and the named upgrade, and
itemizes a test run (Codex 1 and 2, Gemini 1); the privacy policy no longer says the mirror agent's chat cannot be
transcribed, which main's P1722 changed (Codex 3); a test that a double click on the explanation's Confirm starts once,
which fails with the button's busy state undone (Gemini 2). For the founder: this branch is 72 commits behind main and
13 files changed on both sides, among them the chat's Transcribe and the privacy policy, so it is brought up to main
and tested again before it ships. Codex 4 (no automated check measures a real point card's width in the 360 px chat
panel; jsdom has no layout) goes to the browser check. Dropped: Gemini 3 (Minimise's white focus ring on the dark
screen is visible without the offset the round buttons carry).
Review round 62 (Gemini, Codex): no app code change. Fixed in the Cost Budget's Supabase egress line: the reads are a
formula with every input named (tab returns, call events and ready transcripts added), the bytes per read grow with
its rows, the 10x verdict says plainly that it is not established until a month on prod is read (filed in the task
inbox), and the test-run count adds the setup, cleanup, first reads, helpers and teardown it had left out, labelled an
estimate (Codex 1 to 3, Gemini 1). The founder summary no longer gives the old reason for no transcription in the
mirror agent's chat (Codex 4, Gemini 2). Dropped: Gemini 3 (the double-click test's single start already proves
Confirm ran once, since Confirm makes both calls).
Review round 63 (Gemini, Codex): no app code change. Fixed in the Cost Budget's Supabase egress line: the reads per
visible hour add the transcribing line's re-read on every call event, the chat's reads on each capture change, the
safety poll's second read on a return, and the reads of each opened chat (Codex 1, Gemini 1); the test-run count no
longer adds the Requests row's running totals as if they were separate (Codex 2), and adds the joins, the three
transcription rooms and the watcher's reads (Codex 3, Gemini 2). Dropped: Codex 4 (a failed Stop is logged and the
sweep ends the seat after 10 minutes without a signal, P1604's rule 4, the same as the chat's own Stop); Gemini 3 (the
position menu is placed against the screen and kept on it; over the call stage it is an open menu).
Review round 64 (Gemini, Codex): no app code change. Fixed in the Cost Budget's Supabase egress line, checked in one pass
against every per-return, resync, event and entry read the spec names: a return costs 9 reads, the watcher's room read
included (Codex 1, Gemini 1); an opened chat counts its first pair of reads (Codex 2, Gemini 2); a reconnect without a
return is its own term, found in that pass; the browser file adds its calls-list resyncs (Codex 3); the shared
teardown is counted once per run, with its worst case named (Gemini 3). Dropped: Gemini 4 (the chat's Join shows
"Starting…" on main since P1722, so it comes with bringing this branch up to main).
Review round 65 (Gemini, Codex): no app code change. A test now shows the transcript-ready watcher's room read is one
request filtered to exactly the rooms given; it fails with the filter's column or rooms changed (Codex 4). The Cost
Budget's Supabase egress line adds an offer read after a failure on a reconnect (Gemini 1), uncovers of an open chat
(Gemini 2), lookup attempts rather than ready transcripts (Codex 2), both reconnect readers in the browser file (Codex
1), and the teardown's purge of the run's own users and its retries (Codex 3); the browser figure is 503 throughout
(Gemini 3). From this round the rarer retry paths are counted by their caps where the spec states them, not restated in
the egress line: `metered-services.md`'s severity table rates a missing input there a thin rule 6 count (MEDIUM), and
every number in the line shows its arithmetic. Dropped: Gemini 4 (the page-scroll lock lives in the call screen's inner
part, which unmounts whenever the screen closes, so its cleanup runs on that path too).
Review round 66 (Gemini, Codex; related unit suite 2,510 of 2,510 before the fix): one app change. When a read of the
person's calls no longer returns a call this tab was in, the call has ended but the read cannot say why; it was ended with
no reason, so an end at the hour or at the month's limit could close quietly as "The call has ended." instead of D8's
message with OK, whenever that read came before the row event or the event was lost. Now the call's own row is read first
(one read, deadlined and cancelled like the calls read) and the end carries its reason; a row that cannot be read ends it
with no reason, as before; a hidden tab ends it at once and reads nothing more (rule 3). Three tests, each shown failing on
a broken copy (Codex 1). The room read's test now counts the requests that ran and the columns they select, and fails with
`*` selected (Codex 2, Gemini 2). The Cost Budget's egress line adds the safety poll's read on an uncover (U, 4), the
transcriptions a person starts (S, 5 each), the new reason read (A), the transcribing line's re-read on call events in the
browser file (38), and carries the reconnect term into both byte totals (Gemini 1, 3 and 4; Codex 3 and 4). Known
limitation: in a hidden tab (only an incoming ring reads there) the reason is still unknown, and the call closes quietly.
Review round 67 (Gemini, Codex; related unit suite 2,513 of 2,513, browser call test 11 of 11 on TEST, before the fix):
four app changes, each with a test shown failing on a broken copy. A reason read already out is kept when a hidden tab's
read (an incoming ring) finds the call gone again, so the hour or the month's limit is not lost (Codex 1). The direct flow
hands the reason it read to the end, so the message no longer waits on a second read of the same row; the provider reads
the row only for an end that came with no reason, such as the engine's disconnect (Codex 2; the provider's reason logic
moved to `use-server-end-reason.ts`, and two small hooks out of `CallProvider`, for the ratchet's function limit). The row
is read only for the call this tab is in or its own ring going out; any other call that leaves the list ends with no read,
so one resync can no longer send a read per missing call (Codex 3, rule 1). An end that arrives another way (the row
event, the call gone) cancels a reason read still out (Gemini 2), and the call row read stays quiet when cancelled and no
longer throws on a failure while the request is built (Gemini 1). New tests: the event-first order, the deadline, an
account switch and an unmount each cancel the read and apply nothing after it; the row read forwards its signal (Codex 4,
Gemini 3). The Cost Budget's A is narrowed to those calls, and the browser file adds up to 2 row reads for an end by the
engine's disconnect (Gemini 4) and F, reconnects that also read the offer again after a failure (Codex 5). Accepted: the
provider's disconnect read and the refused-Accept read pass no cancel signal; each is a single read whose answer a
cancelled flag discards (Codex 4). Known limitation, as round 66: a hidden tab with no reason read out ends the call with
no reason.
Review round 68 (Gemini, Codex; related unit suite 2,522 of 2,523, the one failure the unchanged search-jump test seen
flaky in round 53, browser call test 11 of 11 on TEST, before the fix): three app changes, each with a test shown failing
on a broken copy. The call row read returns nothing once cancelled, even when its answer arrives (Codex 3). The flow hands
over the ended call itself, so the call leaves its chat's running calls when the flow learnt of the end from its own row
read and no chat event reached that list (Gemini 1). A row read the provider started at the engine's disconnect no longer
clears an hour or month's-limit reason the flow handed over while it was out (Gemini 3). New tests also cover which calls
a resync reads the row of: the call this tab is in is read and ends with its reason, a ring to this person is not read
(Gemini 5). The Cost Budget's browser file adds Aₑ, the row reads for an ended call a read of the page's calls misses, at
most 4 in this file, to both totals (Codex 2, Gemini 4). Accepted: when the engine's disconnect arrives while the flow's
row read for the same call is out, the provider reads the row too, so two reads of one row overlap, once per call at most;
it is not a retry, and either answer now gives the same message (Codex 1). Gemini 2 (the known reason is not cleared on
an account change) needs no change: call ids are unique, and the account change clears the reason and the joined call.
Review round 69 (Gemini, Codex; related unit suite 2,528 of 2,528, browser call test 11 of 11 on TEST, before the fix):
three app changes, each with a test shown failing on a broken copy. When the engine's disconnect came first and the row
read showed the hour or the month's limit, a quiet end from the flow (its own read failed) closed that message; the reason
the read found is now kept, and the quiet end leaves it (Codex 1). A quiet end (a hang-up, or no reason known) now hands
over the ended call too, so it leaves its chat's running calls (Codex 2, Gemini 1). A read of this person's calls returns
nothing once cancelled, as the single-call read does (Gemini 2). New tests: a resync that no longer returns this person's
own ring reads its row and shows its outcome (Gemini 3); and, during a call, a first-time check whose chat header has gone
leaves the newer press from the call screen and opens no box or start (Codex 3: the older test's press belonged to no
call, so it could not see the rule). The end message's close moved into the end-reason hook, with no change in behaviour,
for the quality ratchet's function limit.
Review round 70 (Gemini, Codex; related unit suite 2,534 of 2,534, browser call test 11 of 11 on TEST, before the fix):
fixed. The flow no longer leaves the call itself for an end without the hour or the month's limit; the provider does, as
only it knows what the call's own end already shows. When the row read found the hour or the month's limit, a later
plain end keeps that message and says the end with its tone only, never "The call has ended." on top (Codex 1 and 2,
Gemini 1). When the call has already ended, or is ending, on its own and the flow knows no reason, the call is left as it
is, so its row read still decides the message rather than being closed first (Codex 1, Gemini 2 and 4). A hang-up the flow
knows of still closes as before. A leave that lands after another person signed in does not close that person's message
(Gemini 3). The production reads formula gains Q, the call's own end-reason read (Codex 3). Each fix has a test and a
control that failed it, all restored.
Review round 71 (Gemini, Codex; related unit suite 2,538 of 2,538, browser call test 11 of 11 on TEST, before the fix):
fixed. A plain end the flow hands over while the call is already ending on its own is now held, not dropped: once the
call's row read answers, a hang-up (or no reason found, the read failing too) is said with the tone and "The call has
ended." and closed, and the hour or the month's limit keeps its message with its tone (Codex 1, Gemini 1). A failure of
the call's own (its connection, the microphone) has no row read to wait for, so a plain end then is said and closed at
once (Gemini 2). A call whose way out lands on idle says and closes a held end then. The 'leaving' test now goes forward
as the call does, and answers its row read (Codex 3). When the transcript line was shown on its own as the call left,
"The call has ended." that follows keeps it underneath (Codex 2). The flow's test checks it plays no tone of its own
(Gemini 4). The production reads formula gains W, the page's first read of its own calls (Codex 4). Each fix has a test
and a control that failed it, all restored. Known limitation (Gemini 3): if the same person starts another call in the
moment the ended call's engine is leaving, that leave's close can hide the new call's own end message; it needs a press
within that release, and the new call works either way.
Review round 72 (Gemini, Codex; related unit suite 2,543 of 2,543, browser call test 11 of 11 on TEST, before the fix):
fixed. A held end belongs to the call and the person it was held for: a new call that takes the engine, or another person
signing in, drops it unsaid, so it can no longer leave a new call or reach the next person (Codex 1, Gemini 1 and 3). When
the call lands on idle the held end is only said, as there is nothing left to leave or close. When the call's row read has
already answered before the plain end arrives, that end is said and closed with the read's reason, not held for a read
that will not come again (Codex 2). An end held and then learnt to be the hour is said once (Gemini 4). The transcript
line goes under a later "The call has ended." only while it is still on screen (its 3 seconds), so an earlier call's line
never rides on the next end (Gemini 5). A late transcript start stopped after "The call has ended." was said keeps that
title (Codex 3). Each fix has a test and a control that failed it, all restored; the call and person checks overlap, so
their controls removed them in pairs. Checked and dropped: the person's own hang-up cannot reach the plain end, as hanging
up clears the call before the end is heard (Gemini 2).
Review round 73 (Gemini, Codex; related unit suite 2,551 of 2,551, browser call test 11 of 11 on TEST, before the fix):
fixed. An end the flow learns of late, after another call has taken the engine (a group or event call started in the
meantime), is still said, but it no longer leaves that call or puts its message on it. The engine belongs to the ended
call only when it joined on that call's pass, or is still joining that direct call with its pass not yet back (Gemini 1
and 2). A call the server ends at the hour or the month's limit now shows that message even when the engine was already
on its way out as "removed" or a lost connection, because the server ends a call by removing its people before it
deletes the room; a person's own Leave still lands on the plain close (Codex 1). A hang-up the engine's row read finds
before its chat event arrives (late or lost) is said and closed straight away, as D23 asks, and the flow's own end of it
arriving afterwards adds nothing (Codex 2). Every end notice now passes its line under the title, empty or not, so a
notice replacing one still on screen never keeps that one's transcript line (Codex 3, which reproduced the kept line with the
installed Toaster; the Toaster's merge was read in its source here, and the test checks the empty line is passed). "The call has ended." is remembered with the time it was shown, so a late transcript start stopped after that
notice has gone shows the transcript line alone instead of bringing the title back (Codex 4, Gemini 3). A held end whose
engine then fails on its own (the connection) has a test (Gemini 5). The cost formula counts the transcribing line's
first read when a call connects (Codex 5). Each fix has a test and a control that failed it, all restored. Known
limitation: the notices' remembered times are kept per page, not per person, so if one person's call ends with the
transcript notice and, within its 3 seconds, they sign out, another person signs in and their call ends, that line could
go under the second person's end notice (Gemini 4).
Review round 74 (Gemini, Codex; related unit suite 2,561 of 2,561, browser call test 11 of 11 on TEST, before the fix):
fixed. A group or event call the server ends also lands on "removed", because the server removes its people before
deleting the room, and only a direct call's end reached the engine's own server end; a removal now reads the call's row
like a server end, so a call ended at the hour or the month's limit shows that message, and one where only this person
was removed from a call that goes on (no end in the row) still shows "You were removed from the call." The database
writes the call's end before the sweep removes anyone, so the row read finds it (Codex 1). The row read is cancelled
after 8 seconds with no answer and counts as no reason found, so an end held for it is said and closed instead of waiting
(Codex 2). A late end of the last call is no longer said over a call taken up since; it is said only with nothing else
on, as a held end already was (Gemini 2). Every call closed this way is remembered, not only the last, so a late flow end
of an earlier one adds nothing (Gemini 3). A group call still joining has a test that a late hang-up does not leave it
(Gemini 4). The cost table's Requests row now names the read when a call connects (Gemini 6). Each fix has a test and a
control that failed it, all restored; the row read's tests now expect its deadline signal. Checked and dropped: a direct
call whose start failed before its pass keeps its target only until the next start, which resets it, and with nothing
else on, leaving it on its own hang-up closes only its own message (Gemini 1). Known limitations: "The call has ended."
is taken as gone 3 seconds after it was shown, but the toaster pauses its timer while the tab is hidden or the person
holds or expands the notices, so a late transcript start stopped in that pause replaces the title with its line instead of
going under it (Codex 3; the person still sees that the transcript stopped); and starting another call within those 3
seconds forgets that the title is up (Gemini 5).
Review round 75 (Gemini and Codex, 2 of 2; vitest 2567 of 2567 and the TEST browser file 11 of 11 before the fixes). A
removal is now a server end everywhere the end reason is waited for, not only in the row read: a plain end handed over
while the engine is removed, or is leaving and then removed, is held for the read, so the hour it finds is shown (Gemini
1, Codex 1). A plain end of a call whose hour is already known is no longer said over a call taken up since (Codex 2). The
row read's deadline now ends the wait itself, even when the request ignores its cancel, and the request is still
cancelled (Gemini 2, Codex 3). The bar and the call screen each have a test that a removal with a server reason shows that
reason (Codex 4). The per-test-run estimate counts the recording's slices, archive chunks and their signed URLs, and
names a removal among the ends that read the row (Codex 5, Gemini 4). Each fix has a test and a control that failed it,
all restored; the deadline test now uses a read that never settles. Checked and dropped: the set of closed calls grows by
one short id per call closed in the tab, which a tab cannot reach in any amount that matters (Gemini 3).
Review round 76 (Gemini and Codex, 2 of 2; vitest 2572 of 2572 and the TEST browser file 11 of 11 before the fixes). OK
pressed on an end message while its row read is out no longer hides the reason: when the read then finds the hour or the
month's limit, the message opens again with it (Codex 1). A row read that answers after a new call was started, before the
engine moved on, gives the new call neither the old reason nor its tone (Gemini 3 and 5). The per-test-run estimate counts
each archive chunk's number reservation, and each room's recording record and audio-in report: 124 requests at most, about
48 in a passing run (Codex 3). The row read's answer is its own function now, for the complexity limit. Each fix has a
test and a control that failed it, both restored. Checked and dropped: an account change cannot carry a held end or a row
read to the next person, because the provider clears the joined call before the row read's effect runs again, so no read
starts for the new person, as the existing account-change test shows with one read only (Gemini 1 and 2); a slice is one
request to the slice function, as counted (Gemini 4). Known limitation: when a read of the page's calls no longer returns a
direct call, its own row read times out, and the engine is still in the call, the call is closed with the plain end; a row
event with the hour arriving after that is not shown (Codex 2; the engine is normally removed by the server first, and
that removal reads the row).
Review round 77 (Gemini and Codex, 2 of 2; vitest 2575 of 2575 and the TEST browser file 11 of 11 before the fixes). OK
pressed on the removal message before the call's own end event brings the hour or the month's limit no longer hides it:
that event opens the message again with the reason too, not only the row read (Gemini 1, Codex 1). The test of a row read
answering after a new call was started now holds the old call's plain end first, so a stray end tone can fail it (Codex 2).
The per-test-run estimate names its recording count as first tries and adds what a failing upload costs: up to 18
requests a chunk on a lasting refusal, about 145 on a failure that can clear (Codex 3). Each fix has a test and a control
that failed it, both restored. Checked and dropped: a message opened again for its reason plays no second end tone, as it
is the same end the person just closed (Gemini 2); the banner's refusal note after an unanswered browser prompt and a
later refusal in the browser settings is true then, and only follows this person's own press of Turn on in that page
(Gemini 3).
Review round 78 (Gemini and Codex, 2 of 2; vitest 2576 of 2576 and the TEST browser file 11 of 11 before the fixes). OK
pressed on a message that already showed the hour or the month's limit stays closed when the same reason arrives again;
only a message closed before its reason was known opens again (Codex 1). The failure-path upload count uses the shortest
waits the jitter allows: at most 19 requests a chunk on a lasting refusal, 175 on a failure that can clear (Codex 2); it
names the slices as sent once, and the reservation, record and audio-in report as inside that bound or sent once (Gemini
3). The fix has a test and a control that failed it, restored. Checked and dropped: a message whose reason was already
shown is not reopened when the row's effect sets that reason again, as reopening it is the defect fixed above (Gemini 2);
the browser's console lines for a failed upload are not a metered service, and Sentry starts only in production builds
(`src/main.tsx`), so a TEST run sends no events (Codex 3). Known limitation: OK pressed on a failure while the call's pass
is still out records no call, so an hour arriving in those seconds does not reopen the message; the engine is still
joining then, and a call that reached its hour refuses the pass (Gemini 1).
Review round 79 (Gemini and Codex, 2 of 2; vitest 2577 of 2577 and the TEST browser file 11 of 11 before the fixes). The
failure-path upload count covers a chunk that fails both ways: the 10 minutes run from its first failure and refusals are
counted apart, so at most 28 + 3 = 31 tries, 187 requests a chunk (Codex 1, checked against `afterFailure` in
`src/app/contexts/room-capture-uploads.ts`); the per-run count adds each recording start's warm-up request to the slice
function, 3 (Codex 2), and each room's thread lookup when its transcript is ready, at most 3 (Codex 3); totals 2,130 and
2,423 requests. A test now covers the other arrival order (the flow's hour, OK, then the row read's same hour stays
closed), and a control that removed the known-reason return failed it (Gemini 2). Checked and dropped: the closed-early
mark is not cleared when the message opens again, but OK pressed on the opened message clears it, because the reason is
then known, and no arrival opens a message that is already open (Gemini 1); every caller of the two transcription reads
goes through `oneReadAtATime`, which drops an answer whose read was aborted (Gemini 3).
Review round 80 (Gemini and Codex, 2 of 2; vitest 2578 of 2578 and the TEST browser file 11 of 11; no app code changed).
The per-run count adds the capture's once-a-minute room check, at most 30, none in a passing run (Codex 3), and names its
figures as the requests the browser and the test send, with the server-side requests the slice and signing functions make
counted apart, at most 300 a run at first tries, each checked in the functions' handlers (Codex 1 and 2); totals 2,160 and
2,453 requests. The per-hour count gives each started transcription 6 requests with its warm-up, and adds M, the
capture's room check per recording minute (Gemini 1, Codex 3). The round 79 ordering test now also checks that the
message closed before the read answers (Gemini 2). Checked and dropped: the thread lookup taking no abort signal is the
round 35 and 37 known limitation (Gemini 3).
Review round 81 (Gemini and Codex, 2 of 2; vitest 2578 of 2578 and the TEST browser file 11 of 11; no app code changed).
The per-run count now says where it stops: the requests a function makes on the server after it is called are not
counted, and for the slice and signing functions it gives their floor and ceiling at first tries, 300 to 352 before
writes, with a refused slice's successor reads at 5 (Codex 1, Gemini 1); the only two that reach a metered service
outside Supabase, the signing Cloud Function and the call pass's LiveKit request, are already 1 per browser call. The
per-hour S line says its 6 are mostly small writes, so counting them at a read's 2 KB overstates them (Gemini 2), and
"Per month" adds the capture's room check while a recording runs in a hidden tab (Codex 2). Known limitation: the call
screen's "{name} is transcribing · Join" line is not rendered at 320 px by the browser file, because reaching it needs
the other person transcribing inside the call; from the code the name truncates (`min-w-0 truncate`) while the status
and the 44 px Join button keep their width (`shrink-0`), and it is part of the founder's hand check on TEST (Codex 3).
Checked and dropped: the call screen's header buttons spell out the same focus classes as `FOCUS_RING` in
`chat-kit.tsx`, so nothing differs on screen, and the banner's close button the finding cites has no such constant
(Gemini 3).
Review round 82 (Gemini and Codex, 2 of 2; vitest 2578 of 2578 and the TEST browser file 11 of 11; no app code changed).
The per-run count's server-side floor now reads as the all-admitted case at the run's largest volumes, with early
refusals making fewer and 352 the ceiling (Codex 2), and its list of services outside Supabase adds Gemini, once per
slice that passes every check, at most 49 (Codex 1). "Per month" adds the one read a hidden tab sends for an incoming
ring (Gemini 2, Codex 3). A new test covers the transcribing line's other branch: while the chat's Transcribe code has not
arrived, the line shows with no Join; control I, restored: Join always shown failed exactly this test (Gemini 3).
Checked and dropped: a warm-up does pass every check before it returns (`transcribe-slice/handler.ts`: membership, the
ended check and the open-rooms count, then the warm-up return), so 4 a warm-up stands (Gemini 1). The hanging read
fixtures leave a deadline timer running after the test, but the read's callback is guarded by the effect's `cancelled`
flag, set on unmount, so a late deadline changes nothing in a later test, which is the P1718 failure (decisions.md
2026-11-24 [technical]); the full suite passed in each of rounds 79 to 82 (Codex 4).
Review round 83 (Gemini and Codex, 2 of 2; vitest 2579 of 2579 and the TEST browser file 11 of 11; no app code changed).
The per-run count adds the room-end transcription jobs, P1604's path: at most 3 rooms, each a Cloud Tasks create and a
Cloud Run call, 6 requests before the worker's own (Codex 1), and the browser's CORS preflights before uploads, at most
23 at first tries, kept apart from the totals (Codex 2). "Per month" counts at most 2 reads for a ring reaching a hidden
tab, the second when it arrived while a read was out (Gemini 2). Tests: the no-Join test now checks again once the chat's
action stand-in has run (Codex 3), and a new test covers Join while this person's start is opening before the call
screen's Transcribe code arrives: "Starting…", busy, a press does nothing; control J, restored: dropping `starting` from
the action's condition failed exactly this test (Gemini 3). Checked and dropped: the live and processing reads not
checking the abort after a good answer was dropped in round 79; every caller goes through `oneReadAtATime`, which drops
an aborted read's answer (Gemini 1).
Review round 84 (Gemini and Codex, 2 of 2; vitest 2580 of 2580 and the TEST browser file 11 of 11; no app code changed).
The room-end jobs count the Google token exchange and the TEST queue's up to 3 deliveries: 9 at first delivery, at most
15 (Codex 1). The upload preflights are at most one per upload attempt, so at most 31 x 3 = 93 a failing chunk (Codex 2,
Gemini 2). Tests: the no-action "Starting…" test drops its press check, which could not fail with no action to call
(Codex 3), and a new test covers an event chat whose start opened from the event page; control K, restored byte for
byte: not passing the chat's event to the starting check failed exactly this test (Gemini 3). Checked and dropped: "at
most 2 reads" for a hidden-tab ring is an upper bound, which Codex confirmed against the queue logic (Gemini 1).
Review round 85 (Gemini and Codex, 2 of 2; vitest 2581 of 2581 and the TEST browser file 11 of 11; no app code changed).
The room-end jobs' re-dispatch after a processing failure (up to 3 attempts, 45) is recorded as P1604's worker retries,
outside the count (Codex 1); the browser's preflights before its signed-in function calls, at most 75 at first tries,
are counted apart (Codex 2). Tests: the event-chat "Starting…" test also checks `aria-disabled` (Codex 4, Gemini 2); a
new test first proves Join reaches the chat's action, then that a press on "Starting…" adds no call (Codex 3); a new
test covers an event chat recorded from the event page on the call screen: "Stop transcribing", no line (Gemini 3).
Controls L and M, restored byte for byte: not passing the chat's event to the on check failed the event test; letting
Join's press through while starting failed the new test and the earlier "Starting…" test, so that test's press check
was not vacuous. Checked and dropped: a chunk's 3 refusals and its 31 tries count the first try (`UPLOAD_MAX_ATTEMPTS`
is raised on each failure and stops at 3 in `room-capture-uploads.ts`), so 19, 175 and 187 stand (Gemini 1).
Review round 86 (Gemini and Codex, 2 of 2; vitest 2583 of 2583 and the TEST browser file 11 of 11; no app code changed).
The function preflights add the 2 call-pass requests, 77 at first tries, and a failing chunk's signing requests, at
most 93 more (Codex 1, Gemini 1 and 2). Tests: the event-chat recording test now has the server still naming someone
else (`iAmRecording` false), so the line is gone only because of this person's own capture (Gemini 3, Codex 2); the
blocked-storage test threw on `Storage.prototype`, which the test setup's `localStorage` stand-in does not use, so it
could never fail: it now throws on `localStorage.setItem` and checks the write ran (Codex 3). Controls N and O,
restored byte for byte: dropping the banner's in-memory fallback failed the blocked-storage test; dropping the
line's own-capture check failed the event test.
Review round 87 (Gemini and Codex, 2 of 2; vitest 2583 of 2583 and the TEST browser file 11 of 11; no app code changed).
The preflight note now covers every signed-in browser request to Supabase, the database API and sign-in included,
bounded by the browser's own share of the counted requests (Codex 2, Gemini 1); a join's call pass tried again up to
3 times adds at most 4 pass requests on that failure path (Codex 1). Tests: the hang-up test reads B's "The call has
ended." from B's toast, not anywhere on the page (the closed ring uses the same words), and checks A has no such
toast while B's is up (Codex 3); the blocked-storage test restores its throwing write in a `finally` (Gemini 2); a new
test blocks reading and writing from the start, so the offer still shows after a call and Not now still closes it
(Gemini 3). Control P, restored byte for byte: dropping the banner's in-memory read failed both blocked-storage tests.
Review round 88 (Gemini and Codex, 2 of 2; vitest 2584 of 2584 and the TEST browser file 11 of 11; no app code changed).
A try of a join's call pass can fail after its LiveKit request, so the 2 joins make at most 6 LiveKit requests on that
path (Codex 2, Gemini 2); the log lines add the recording's 75 function calls at first tries, about 109, plus their
failure-path tries and retried passes (Codex 3). Tests: the hang-up test watches A's side for a "The call has ended."
toast from before End until both have left, rather than looking once when B's shows (Codex 1, Gemini 1). Control Q,
removed after: a fake toast shown on A for 300 ms, half a second after End, failed the test; at 6 seconds, after both
had left, it did not, which is the window the test claims. One run of the file before that failed on its first test
when the browser could not look up a server address (`ERR_NAME_NOT_RESOLVED`), a network failure, not the app; the
next run passed 11 of 11. Known limitation: no test makes reading the `localStorage` property itself throw, since the
test setup defines it as fixed; the guard is `isLocalStorage` in `call-notify-banner-state.ts` (Gemini 3, low).
Review round 89 (Gemini and Codex, 2 of 2; vitest 2584 of 2584 and the TEST browser file 11 of 11; no app code changed).
Counts: the database's call of the room-end function, 1 a recorded room, 3, made by its dispatch and not the browser, so
with no preflight (Gemini 2 and 3); its 3 platform lines, about 112; the integration group's CI repeats, up to 64 more
pass lines (Codex 3); a join's pass failing unplanned logs at most 2 function lines a try, 12 for the 2 joins (Codex 4).
Tests: the hang-up test first checks B shows no "The call has ended." notice before End, so the one it waits for is
this hang-up's (Codex 1); A's watch also looks once at the start and on attribute changes, and is stopped once read
(Gemini 1, Codex 2). Control R, removed after: a stale notice placed on B before End failed the test at the new check.
Review round 90 (Gemini and Codex, 2 of 2; vitest 2584 of 2584 and the TEST browser file 11 of 11; no app code changed).
Counts: the database's call of the room-end function is the first of each room's 3 already counted, not 3 more (Gemini
3; round 89's wording counted it twice); an integration-group pass meant to succeed that fails unplanned logs at most 2
function lines, 64 an execution, 192 across its CI repeats (Codex 3). Tests: B's notice is read only from a toast
Sonner shows (`data-visible="true"`, not `data-removed="true"`) (Codex 1); A's watch is stopped and read in a `finally`
(Gemini 1, Codex 2). Control S, removed after: a hidden and a leaving fake toast on B were both on the page and the new
selector matched neither, while it still found the real notice. Dropped after checking: a failed profile read logs
nothing of its own, so a failed pass try logs at most 2 lines (`getDisplayName`, Gemini 2); the chat-transcribe
boundary is already asserted reported on its own (`p1711-call-screen.test.tsx`, Gemini 4, low).
Review round 91 (Gemini and Codex, 2 of 2; vitest 2584 of 2584 and the TEST browser file 11 of 11; no app code changed).
Counts: round 90's room-end correction was wrong and is undone. The function makes its own Google sign-in request
(`enqueue-room-transcription/index.ts`), so the database's call is a fourth request a room: 12 at first delivery, 18
with the queue's 3 deliveries, 54 over 3 processing attempts, since a failed job goes back to pending and takes the same
path (Gemini 1, Codex 1). These stay outside the browser totals, as before. The integration group's unplanned pass
lines count only calls that reach the engine step, and the sweep's runs log as in the per-hour column (Gemini 2).
Tests: B's notice must be mounted (`data-mounted="true"`) and painted (opacity 1) (Codex 2); A's watch also reads what
each change added (Codex 3). Controls U and T, removed after: every toast made transparent on B failed the test at
"B's notice is painted"; a toast added and removed on A in one step failed it at A's check. Codex's claim that the
round 90 watch missed that toast was a local probe of Codex's, not repeated here. Dropped: a toast appearing on B in the
moment between the pre-End check and the End press (Gemini 3, low); nothing in that moment ends a call.
Review round 92 (Gemini and Codex, 2 of 2; vitest 2584 of 2584 and the TEST browser file 11 of 11; no app code changed).
Counts: round 91's 54 is withdrawn. A failed room job goes back to pending and the worker's own `/sweep` claims and
processes it, with no new database call or task (`services/transcribe-room-batch/main.py`), so these are P1604's
worker retries; the 12 and 18 stand (Codex 1). The integration group's pass lines also name a malformed pass answer
and a thrown pass issue, 1 line each, within the same 2 a call (Codex 2). Tests: A's watch also catches the notice's
text added to, changed in or removed from a toast already on the page in one step, since the notice reuses one toast
id (Gemini 1 and 2, Codex 4). Controls V and W, removed after: on A, a matching text node added to and removed from an
existing toast, and a toast's text set to the notice and back, were both caught, and an unrelated text change was not;
with the new check switched off, both were missed. Dropped: other functions in the integration group's count (Gemini
3, medium); its file calls only the pass function (`e2e/integration/p1711-room-calls.spec.ts`), and its sweep-mode call
is one of the 32. Known limitation: B's notice is checked to be painted on the toast itself, not on its container
(Codex 3); the app styles the container's position only (`src/components/ui/sonner.tsx`), never its opacity.
Review round 93 (Gemini and Codex, 2 of 2; the TEST browser file 11 of 11; vitest 2583 of 2584, the one failure
`src/tests/p1631-uat-publish-reveal.test.tsx`'s search-jump control, which this branch does not change and which passed
12 of 12 run alone; recorded as flaky under the full run, as before). Counts: the worker's retry skips the database's
redispatch and a new task, and its own reads are P1604's (Codex 1); the function-lines row now gives both groups the
same breakdown, a failure before the engine step 1 line with no refund, a failed engine step 1 plus 1 if its refund
fails (Codex 2). Tests: the ringing card's test now gives the browser a permission it could still be asked for, after a
call, and checks the card shows no notification offer (Codex 3; `src/tests/p1711-incoming-call.test.tsx`); A's watch
also reads a node an update took out of a toast (Gemini 2); B's notice is awaited painted first, then visible, so the
two reads never straddle its going (Gemini 3). Controls X, Y, Z and U, removed after: the chats-list offer put inside
the ringing card failed the new card test; on A, a text added inside a toast's inner part that was then taken out in
one step was caught, and missed with the new check off; every toast transparent on B still failed at B's check. Removing
control X first dropped a blank line from `IncomingCall.tsx` (the edit hook's lint fix), restored and checked against
the reviewed copy's hash. Dropped: a refund line on a failure before the engine step (Gemini 1); no refund runs there
(`supabase/functions/call-pass/handler.ts`).
Review round 94 (Gemini and Codex, 2 of 2; the TEST browser file 11 of 11; vitest 2585 of 2585). Counts: the Log lines
row now holds the platform line a preflight can add before each browser function call, up to 77 at first tries, about
189, and 1 more for each failure-path try and retried pass (Codex 3). Tests: the ringing card's test puts back the
stored call history it sets (Gemini 1, Codex 1); B's notice is read painted and visible in one look, retried for 30 s,
so the two can no longer straddle its going (Gemini 2, Codex 2). Controls, removed after: every toast transparent on B
failed the merged check after 30 s; a check after the card test found no stored call history with the put-back, and
found it left behind without. Dropped: a whole toast taken out in the same step its text changed (Gemini 3); the text
change's own record still sits inside the taken-out toast, and `closest` walks a detached subtree, so A's watch counts it.
Review round 95 (Gemini and Codex, 2 of 2; the TEST browser file 11 of 11; vitest 2585 of 2585). Counts: a return to
the tab costs at most 10 reads, not 9, since a calls read that waited while the tab was hidden and the chat page's own
return resync each start one, the second queued behind the first (Codex 1); the Per user log lines hold the preflight
before each pass, 2 to 4 an hour (Gemini 2). Tests: the ringing card's test sets the permission inside `try` (Gemini
3); B's notice must also be inside the window (Codex 3). Controls, removed after: B's toaster moved 5,000 px up failed
the check, and passed with the window condition switched off. Known limitation, for the founder (Codex 2): the app
shows one notice at a time (`visibleToasts={1}`, `src/components/ui/sonner.tsx`), so a notice raised in the end notice's
3 seconds (a transcript ready in another chat, a copy or forward the person makes, a paused transcription's room
ending) takes its place, and B still hears the end tone and leaves the call screen without seeing the words. Dropped:
the exact '1' opacity (Gemini 1), which can only fail a correct notice, never pass a wrong one, and the poll retries
until Sonner's fade settles at 1; and the notice text matched as a substring, since the end toast holds only its title
and line (`src/app/contexts/use-call-end-notices.ts`).
Review round 96 (Gemini and Codex, 2 of 2; the TEST browser file 11 of 11; vitest 2585 of 2585). Counts: T now counts
each event the chat page answers, a tab shown and a window focus, since both run its return handler, so a return that
fires both counts twice and a click back from another app once (Codex 1); a join refused past the pass limit still logs
its line and its preflight, 2 each (Codex 2); the integration group's pass calls are Node requests with no preflight,
now said (Gemini 2). Tests: B's notice must lie wholly inside the window, not just touch it (Gemini 3, Codex 3); the
ringing card's permission is also reset before each test (Gemini 4). Controls, removed after: B's toaster lifted 80 px,
so the notice's top is cut off, passed the earlier touch check and failed the new one; a first try that moved it near
the bottom put it wholly off screen, failed both, and proved nothing, so it was replaced. Dropped: an extra read on a
return after an end the server made while hidden (Gemini 1); that read is Q's, counted once per end.
Review round 97 (Gemini, 1 of 2: Codex stopped at its usage limit and is counted as not run; the TEST browser file 11
of 11; vitest 2585 of 2585). Counts, Per user: a join refused past the rate limit is 3 requests, and a pass tried again
after a failure that can clear sends at most 3 x 5 = 15 for one join (Gemini 1); the same retries add at most 6 platform
lines and 6 function lines for one join (Gemini 2). Dropped: B's notice covered by another layer (Gemini 3); Sonner's
toaster sits at z-index 999999999 and the app's call layers at 45 to 80, so none can cover it.
Review round 98 (Gemini, 1 of 2: Codex again at its usage limit, not run; spec text only, so the tests were not re-run
and round 97's results stand). Counts: a join's worst failure path is 2 x 5 + 6 = 16 requests, not 15, since a try whose
engine step fails also refunds the pass and is never retried (Gemini 1); the reads per visible person-hour now count each
connected call's pass request (2 x K) and the direct-call requests this person sends (D), at a read's size, which
overstates them (Gemini 2). Dropped: sub-pixel rounding or ancestor clipping in B's notice check (Gemini 3); the notice
sits 3.5rem below the window's top and Sonner keeps it off the window's sides, and the app's styles never clip the toaster.
Review round 99 (Gemini, 1 of 2: Codex at its usage limit, not run; spec text only). Counts: K now counts joins, since a
join's pass request is sent and answered whether or not the call connects (Gemini 1); D counts direct-call requests from
any tab, a hidden one included, such as the cleanup a closing tab sends (Gemini 2). Dropped: a Stop sent at call end in a
later hour or from a hidden tab (Gemini 3); it is the end request inside S's 6, counted once per transcription.
Review round 100 (Gemini, 1 of 2: Codex at its usage limit, not run; spec text only). Wording: K counts joins from any
tab, since an outgoing ring answered in a hidden tab starts its join there (Gemini 1); the hidden-tab line says a hidden
tab polls nothing and its requests are in K, D and S (Gemini 2); the per-run log line points the 4 retried passes at the
egress section's failure-path note, where they are counted (Gemini 3).
Review round 101 (Gemini, 1 of 2: Codex at its usage limit, not run; spec text only). Wording: a hidden tab can send
S's start too, when the tab is hidden after the press (Gemini 1); Bytes per read names the watcher's rooms as rows (Gemini
3). Dropped: rate-limited passes retried 3 times (Gemini 2); a refusal is a 403 and every 4xx is final on the first
answer (`src/lib/calls/call-pass.ts`), so only a network error or a 5xx is tried again.
Review round 102 (Gemini, 1 of 2: Codex at its usage limit, not run; spec text only). Counts: D now holds the read of
the call's row after an Accept refused as not this person's (Gemini 1 and 2). Dropped: an end-reason read started while
visible that answers after the tab is hidden (Gemini 1); it is the same read, counted once in A. Dropped: two seat checks
for an event chat (Gemini 3); the check is one request, with both rooms in one filter (`src/app/data/chat-seat-query.ts`).
Review round 103 (Gemini, 1 of 2: Codex at its usage limit, not run; spec text only). Wording: the browser run's count
says D's refused-Accept read is not reached there, since each Accept is pressed by the person rung (Gemini 2); Bytes per
read says a single-row read returns at most one row (Gemini 3). Dropped: the transcribing-line read rejecting instead of
returning null (Gemini 1); the Supabase client returns a failed or aborted request as an error value, not a rejection, as
round 17 recorded (GLM 3). Dropped: the call screen's Close button width (Gemini 4); 20 px icon plus 10 px padding each
side is 40 px, the touch-target floor, and the rendered size is the founder's visual check.
Review round 104 (Gemini, 1 of 2: Codex at its usage limit, not run; spec text only). Counts: Per month adds the K, D and
S requests a tab sends in an hour it is hidden throughout, which no visible hour holds (Gemini 3). Wording: Bytes per
read names the first-time check and the thread lookup as single-row reads (Gemini 1); the browser run's note says the
integration file calls the server's functions directly, so the refused-Accept read is not sent there either (Gemini 2).
Review round 105 (Gemini, 1 of 2: Codex at its usage limit, not run; spec text only). No change. Dropped: W in the
hidden-tab Per month line (Gemini 1), since W is sent when the page is visible or first shown and is its own term; the
running-call read in the single-row list (Gemini 2), a list of examples whose omission changes no number; the call bar's
and call screen's lookup of the active chat on each 1-second tick (Gemini 3), a short in-memory list.
Review round 106 (Gemini, 1 of 2: Codex at its usage limit, not run). The code-shape ratchet refused `CallProvider` at
81 lines (limit 80), so the reset when another account signs in moved into `useForgetOnAccountChange` in
`src/app/contexts/call-provider.tsx`, unchanged in behaviour (with the reset disabled as a control, 3 account-change tests
fail). Its callback is kept current from a layout effect, not during render (Gemini 1). Dropped: end-notice state kept
across an account change (Gemini 2), since `chat-provider.tsx` remounts the call layer for each person; a stuck Turn on
button if asking for notifications threw (Gemini 3), since `askNotifications` catches and cannot reject.

Review rounds 108 to 113 (Gemini, 1 of 2 each: Codex at its usage limit; GLM skipped, feature branch) covered the merge
of main (P1722) and Clarify and New point during a call (founder ask, `use-call-mirror.ts`, `call-screen-layer.ts`).
Fixed: a first Clarify waits for its Mirror chat to exist (round 111, Gemini 1), and closing the panel meanwhile cancels
it (round 112, Gemini 2 and 4); the call screen's marker attribute is one shared constant (round 111, Gemini 3); the
chat's Join line is busy while a start begun on the call screen is underway; the e2e layering step opens the panel's
Attach dialog and waits for its fade-in. Each fix has a unit test that failed with the fix disabled. Known limitations
(round 113): Escape pressed during the first Clarify's brief wait minimises the call rather than cancelling, and the chat
page then shows the Mirror (Gemini 1); a window narrowed to phone width during that wait shrinks the call when the
Mirror arrives, which is the phone behaviour (Gemini 2, kept); while the Mirror's thread is still loading or failed to
load, its panel has no × of its own, and Escape or Chat closes it (Gemini 3, LOW). The in-call Mirror is checked by
unit tests only: test accounts have no Mirror chat, and creating one starts an AI run on TEST.

**Founder UAT, 2026-11-27.** Asked: *"yes ok lets go and do it all fix butgs, make this change, test, and review with
models we have"*. Two bugs fixed: the Mirror in the call's desktop panel took only its content's height, so it did not
scroll and its input sat mid-panel (`CallScreen.tsx`, the panel's frame fills the height); a call started or reopened on
the chats home kept the address `/chats`, and a Clarify there did nothing (`use-call-mirror.ts` counts the home too).
One change, as in Google Meet (decided by the founder in the conversation): in a call, one person starts transcribing
for everyone; nobody confirms anything; the others' devices join the same transcript on their own (each records its own
microphone, so every line keeps its speaker); anyone stopping stops it for everyone; no dialog, countdown, toast or
explanation. The recording bar of a person who joined reads "{starter} is transcribing", the starter's reads
"Transcribing", and during this chat's call (its screen open, the chat page, or a thread in it) the "Transcribing into
{chat}" link is dropped. Code: `src/app/contexts/call-auto-transcribe.ts`, run once per tab from the call itself
(`CallAutoTranscribe` in `chat-layer.tsx`) on the call's single live read; migration
`20261127081735_p1711_live_read_recorder_ids.sql` (the live read also returns who records, who stopped and when the room
began; it replaces round 116's `20261127160000_p1711_live_read_stopped_count.sql`, which never left the branch) and
`20261127114554_p1711_live_read_recorder_seen.sql` (when each recorder was last heard from, round 121), and
`20261127120353_p1711_live_read_stops_by_hand.sql` (round 122: the server records a press of Stop, the read lists only
those, and round 121's column is dropped again). All three go to prod before the frontend that uses them; the last one
before any frontend that sends the Stop flag, or every Stop pressed by hand fails on prod. Deferred to
a later spec: the Mirror input's attach and "+" icons, and voice input during a call.
Review rounds 114 to 116 (round 114 and 115: Gemini and GLM, Codex at its usage limit; round 116: Gemini, GLM and Codex,
3 of 3). Fixed: the join targets the exact room the read named, never a new one, and a room is joined once (114); one
part per tab on one read instead of two reads on their own timers (115, Gemini 2 and 3); a drop waits 4 s before it
counts, and people who left the call within 25 s explain that many stops (115, GLM 1; Gemini 5a); a person who joined
is counted from the read that led to the join, so a stop before their next read still counts (found by the calls e2e);
a person's own room is never joined again after they stop (found writing its tests); the dropped link leaves a spacer
(115, Gemini 6) and is kept when the call is minimised on another page (115, Gemini 7). Round 116: the live read returns
a count of who stopped, which only rises, so a joiner who stops between two of the starter's reads still stops the
starter (Codex 1; with only a count of who records, both reads showed one); someone rejoining during the wait takes the
stop back (Gemini 5); a stop still waiting when the call ends sends nothing (GLM 3); the stop's request waits while the
tab is hidden, its leaves settled at the 4 s mark so the wait does not age them out (Codex 5, metered-services rule 3); no
automatic join while this person records or holds a seat anywhere else, which the join would end first (Codex 3); the
bar reads the route only under a router (the round 115 version broke 12 older bar tests); the Mirror e2e requires both
boxes, a gap of 0 to 4 px and the thread inside the panel (Codex 7); branch tests for the bar (Gemini 8, GLM 4). Each
rule has a unit test that failed with the rule undone. Refuted: Pause stopping the others (GLM 1: Pause sets
`paused_since` and leaves the capture open, so neither count moves); the Clarify hook acting on a stale `?clarify` on
the home (Gemini 7: it acts only on a change while the screen is open). Known limitations, kept: the live read polls
every 15 s, so the others stop up to about 20 s after a Stop; a person whose automatic join failed is not retried, and
the call's "is transcribing · Join" line stays as the way in (GLM 2, Codex 4: a retry each read would repeat a
microphone error every 15 s); someone who was not recording leaving the call within 25 s of a Stop can hide that Stop
(Codex 2, Gemini 4), and someone leaving and rejoining the call within 25 s leaves the same credit (Gemini 3): telling a
leave from a Stop needs the server to record which it was; a capture that ends by itself (its time cap, or a pause swept
as stale) counts as a Stop and stops the others; the module keeps one small entry per room for the tab's life (low).
Review round 117 (Gemini, GLM, Codex and an Opus adversary, 4 of 4; Codex: BLOCK SHIP). Round 116 decided by counts, and
a count cannot tell a Stop from someone outside the call or a seat the server ended later. Redesigned on ids: the live
read names who records (`recording_ids`), who stopped (`stopped_ids`) and the room's start (`room_created_at`), and the
hook takes the call's people (profile ids, which are the call's identities) and this person's own capture room. Fixed:
no join of a recording a chat member outside the call started, and no stop from one (Codex 3, Opus 3); a seat the server
ended after its tab closed is no Stop, since that person has left the call (Opus 5); this person's room is their own
capture's from the moment they start, so a Stop right after starting is never undone by an automatic rejoin (Opus 1),
and a joiner who stopped before the starter's first read as a recorder still stops the starter (Gemini 2, Opus 4); no
join from a hidden tab (Codex 1, metered-services rule 3); no join while the call has lost this person's microphone
(Opus 2, Codex 2: a join that cannot open the microphone ends its seat at once, which read as a Stop); the join keeps the
room's own deadline (Codex 6; it was passed under a name the capture never read, found by the app typecheck); the
function's `search_path` is empty (Codex 5, Gemini 4, GLM 4); a stop waiting from an earlier stint never fires in a later
one (Opus 9); the read's new columns are asserted on TEST (Opus 10); a long starter name in the bar is the part cut
short and "is transcribing" stays (Gemini 5, Codex 7); the Mirror e2e now proves the thread scrolls (Codex 8); the bar's
branch for a bar outside a router was removed, since every bar renders inside the app's router and the chat link itself
needs one (GLM 2: writing its test showed it could never render). Refuted: a `clarify` left in the address being taken
for a new one, or opening another chat's thread (Gemini 1, GLM 1: only a change counts, and the root is a thread in this
person's own Mirror). Each rule has a unit test that failed with it undone (six mutants). Known limitations, kept: a
capture whose microphone fails while the call's microphone works still ends its seat, and that reads as one Stop (Opus
2's residue); a hidden tab keeps recording until it is shown, because the stop's request waits for the tab (Opus 6,
metered-services rule 3; the chunk uploads of a hidden recording are P1529's exception); a rejoin and a Stop by the same
person between two reads read as no change (Opus 8, LOW); a Stop followed within 4 s by leaving the call reads as a leave.
E2E on TEST after the merge (`e2e/p1711-chat-calls.spec.ts`, `E2E_REQUIRE_FUNCTIONS=1`, functions trusted): the last
run passed 11 of 11. In the six runs, two failures came and went, reported rather than retried away: three runs failed
the no-console-errors check on a 401 from the app's reachability check, which calls the auth health address without
the public key (P1540's code on main, not this work; 401 without the key and 200 with it on TEST, 401 on prod too;
to be fixed in its own bug spec), and one run failed the camera test, B's video frames stopping for 15 s (passed in the other five).
Review round 118 (Gemini, GLM, Codex and an Opus adversary, 4 of 4; Gemini: SHIP, the others: BLOCK SHIP). Fixed: no
automatic join while this person has muted the call, since the transcript records its own copy of the microphone (Codex
3); a stop counts only for someone in the call when the read saw it (Codex 2) and in it ever since they were last seen
recording, so a seat that ended because its owner left the call (End pressed by mistake, a lost connection, the server
ending it later) is no Stop even once they are back (Opus 1); the call ending forgets its rooms, so in the next call a
running transcript is joined again (Opus 1; watched by the call itself, not by the part it mounts, so a Stop pressed in
this call still holds if that part mounts again); a tile whose name has not arrived gives way to the read's name (Gemini
5); the call's people are passed as JSON (GLM 3); an automatic join that fails for a reason other than the microphone
logs a warning (GLM 6); the Cost Budget counts the read per person who recorded (Codex 5); the e2e also has B start and
A stop (Codex 6); the Mirror's scroll check uses the mouse wheel and scrolls up from the bottom (Codex 7: setting
`scrollTop` from a script passed with scrolling switched off, and so did a first wheel version, because the list scrolls
itself to its newest message); cases for five branches no test bound (Opus 4). Refuted: the earlier migration file GLM 1
named is in no commit; the migration is safe to run twice (Gemini 1); no generated type for the function exists to update
(Gemini 3). Each fix has a unit test that failed with it undone (eleven mutants). Controls: with the Mirror's frame removed
the Mirror e2e fails (input 167 px above the panel's bottom), and with the list's scrolling switched off it fails on the
wheel. Known limitations, kept: a join begun while the tab is shown finishes its one request after the tab hides, as a
pressed start does (Codex 1); a Stop and then Transcribe again in the same room within about 20 s, before the others'
devices have followed the Stop, is stopped again by their late reaction, and pressing Transcribe once more starts a new
room (Opus 3, MEDIUM); a reconnect that drops the stopper's tile around their Stop loses that Stop (Opus 5, LOW); a stop
waiting while this person's room drops for one render is lost (Opus 6, no trigger found); the bar keeps the starter's
name after the starter leaves the call (Opus 7, LOW); the read shows who recorded or stopped earlier in the room to a
member whose access began later (Opus 8, GLM 7, LOW, within the chat's access); a new stop restarts the grace (Gemini 2,
deliberate); a joiner's devices record whenever someone in the call records, as asked (Codex 4: the bar names who).
Open for the founder: should Mute also pause a transcript that is already running (Opus 2)? *(Answered 2026-12-09 by P1802: yes.)* Today the call's mute stops
only the automatic join; the transcript records its own copy of the microphone (P1688) and keeps recording after Mute.
E2E run 9 (round-118 code): 13 of 13 passed on self-hosted TEST. Visual QA of that run (a separate reviewer given only
the screenshots and the checklist) found the joiner's bar at 375 px read "is transcribing" with no name: beside the five
controls the name had no width left. Fixed in room-capture-bar.tsx: below 640 px the name sits above "is transcribing" in
small type, inside the bar's height. The e2e now checks at 375 px that both lines have width and stay inside the bar (seen
failing with the fix undone). Below 360 px the status stays the bar's dot, as on every bar (its text is still read to
screen readers). E2E run 10 with the fix: 13 of 13 passed.
Review round 119 (GLM, Codex and an Opus adversary, 3 of 4: Gemini missing, its project over its spend cap, HTTP 403;
Codex: BLOCK SHIP, Opus: SHIP). Fixed: a read still listing an absent person's seat no longer ends their leave; only a
read seeing them record while in the call does (Codex 1); someone who leaves the call while their stop waits out the
grace is a leave even if back before it ends (Codex 2); someone whose tile goes is away even when no read saw them
record, so a seat begun and ended between two reads is no Stop (Opus 1); while this device reconnects, the people are
those from before it, since a full reconnect drops every tile for a moment and nobody left (Opus 2; a Stop then counts,
which also narrows round 118's Opus 5); with no tile name, the bar never borrows the read's name of someone outside the
call (GLM 3); a start under way holds the join, then it goes ahead (GLM 2); a failed automatic join that rejects is
logged as well (Codex 6); the Cost Budget's per-run total counts both transcripts, about 94 requests (Codex 5); the
remount and stint cases use the call's real statuses and reach failure and a move to another chat (Codex 7, Opus 6); the
e2e checks 360 px too, the name above the status, both inside the bar, the status on one line, and the dot at 320 px
(Codex 8, Opus 3). The function's grants were read on TEST, with controls: `authenticated` may run it, `anon` and
`public` may not (Codex 9). Each fix has a unit test that failed with it undone (nine mutants). Known limitations, kept:
someone who left the call, came back, then started and stopped within one 15-second read has that Stop read as a leave
(the other side of Opus 1); a stop seen at the moment the part mounts is lost under React's development double mount,
so dev and e2e differ from prod there (Opus 5, LOW); the empty-name fallback cannot fire today, since the call names a
person with no name "Someone" (Opus 4, LOW); a person who mutes during the second or so an automatic join takes still
records, because ending that seat would read as a Stop to everyone (Codex 3: part of the open Mute question below); a
transcript a chat member started outside the call, which someone in the call then joined by hand, is joined
automatically by the others, as for any recording in the call (Codex 4). Open for the founder: a microphone that will
not open during an automatic join still shows its error toast, against "no toast" (Codex 6); kept because otherwise
nothing tells that person they are not in the transcript.
Review round 120 (GLM, Codex and an Opus adversary, 3 of 4: Gemini missing again, HTTP 403; Codex and Opus: BLOCK SHIP,
GLM: SHIP). Fixed: while this device reconnects, a stop waits for the call to be back before it counts, so someone who
really left during the reconnect is a leave, and a Stop pressed during it still counts after (Codex 1, GLM 1); no
automatic join while reconnecting, since the people then are those from before (Codex 2); a return is seeing someone
begin to record again, or a read asked for after their tile came back that still lists their seat (each read now carries
when this device asked for it), never a read sent before the return (Codex 3, Opus 1: a connection blip keeps the seat,
and the round 119 rule had made that person's later Stop count for nothing); the full bar names the starter too, for
the call minimised onto a page with no bar slot (Codex 4); both start failure paths go through one tested helper
(Codex 5, GLM 2 and 3); the e2e checks the left edge and that "is transcribing" is not cut off (Codex 7); the budget
counts the integration read (Codex 8). The e2e at 375 px caught "is transcribing" on two lines: the status column had
about 57 px and the words need about 80, so with the starter named on a phone the level meter steps aside and the
controls sit closer (as below 360 px already), and the words never wrap. A mid-edit slip passed the stop callback and
the reconnect check to the grace timer in the wrong order (Opus 2); the suite caught it before any run, and it is fixed.
Each fix has a test that fails with it undone (nine mutants). Not changed: the self-hosted TEST manifest keeps its last
stamp time when a version is added by hand, as the database rule says (GLM 4); the migration's drop and re-create of
the read leaves a moment with no grant, one skipped poll at worst, whose answer is the safe "nobody" (GLM 5, LOW, not
run against the migration runner); GLM 6 did not reproduce (the stacked layout only wraps a named line); the stint
test asserts the forget call, not a mounted consumer (Codex 6, MEDIUM: the remount case in the hook tests covers what a
consumer keeps); the reconnect hold relies on the status and the tiles changing in the same render (Opus 4, LOW, read
from LiveKit, not run). Known limitation, added: someone whose connection drops (not End) and who comes back before
the server ends their old seat has that late end read as a Stop, since a read cannot tell that seat from a running one
(the other side of Opus 1); their stop within one read of coming back from a drop is read as a leave (fixed in round
121). Open for the founder: on a phone, while the bar names the starter, the level meter is hidden so the words fit.

Review round 121 (Codex, GLM and an Opus adversary, 3 of 4: Gemini missing again, HTTP 403; Codex and Opus: BLOCK
SHIP). Fixed: a return ends the leave only once that person's seat is heard from again. The live read now says when
each recorder's seat was last heard from (`recording_seen_at`, the member row's `last_seen_at`, which every slice and the
paused heartbeat stamp; a new migration). The first read asked for at least the grace after the return notes it, and a
later read showing it moved on ends the leave. A seat left behind by a closed tab or an End that never arrived stands
still until the server's sweep ends it, so that sweep is no longer read as a Stop for everyone (Opus 1, HIGH: round
120's rule ended the leave on any listed seat and brought this back). Also fixed: a read sent before the return is never
a return, even when it is the first to show the old seat (Codex 1); a read within the grace after the return ends
nothing, so an End still on its way lands first (Codex 2); both times use the device's monotonic clock, so a clock
change loses no return (Codex 3); the request time is taken before the request and tested with a delayed answer (Codex
4); both failure paths of an automatic join are tested at the caller, logged with no toast unless the microphone would
not open (Codex 5); reads while this device reconnects end no leave (GLM 2); leaving again after a return is a leave
again (GLM 3); the budget below gives the read's egress (Codex 6). Each rule has a test that fails with it undone (five
mutants); a sixth showed the clearing step's presence check could never fire (the people step drops a return for anyone
out of the call first), so it was removed. Opus 2 (the round 120 test bound an order that never happens) is answered by
the closed-tab case, which is the real order. Not changed: GLM 1 is moot with the grace and the monotonic clock; GLM 4,
the grace timer re-arming while reconnecting, is intended; GLM 5, the full bar's named line has no warning colour,
since it shows only while the capture runs normally; GLM 6, the id lists are used as sets; GLM 7 does not reproduce,
since a tab sends one live read at a time. Opus 4 (the tiles may come back a moment after the reconnect ends) is LOW
and read from LiveKit, not run. Known limitations, added: after a return, that person's Stop counts for the others only
once their seat has been heard from again, up to one slice for a running capture and up to the two-minute heartbeat for
a paused one; a Stop before then is read as a leave and the others keep recording (the safe direction). Someone whose
tab closed mid-recording keeps a seat the server ends only at its sweep, and until then their return does not join
them again (the read says they are recording); this predates this round. Open for the founder: whether that closed-tab
seat should end sooner.

Review round 122 (Codex and GLM on round 121's code; an Opus adversary across the change; Gemini still at its spend
cap). Codex, GLM and Opus all found the same family again: a seat ended without a Stop still read as one (the sweep of a
tab that closed after its owner came back, a microphone that would not open on an automatic join, an End seen by a
device that began recording later), and Stops were lost (an End, a call back and a Stop at the next read). Rounds 118 to
121 each patched this on the device by guessing, from who was in the call, whether an ended seat was a Stop. Root
cause: the read listed every ended seat, so no device rule could tell a Stop from any other end. Fixed at the source: a
press of Stop now tells the server it was a Stop (`end_transcribe_room_capture`'s new `p_stop`, sent by the capture bar,
the call screen's Stop and the room page's Stop), the server records it on the seat (`capture_stopped_at`), and the
live read lists only seats whose current end is their owner's Stop. End call, the automatic stop, a failed microphone,
a room switch, a closed tab and the sweep are plain ends and list nobody, so they stop no one. The device rule is now
short: a Stop counts at once, with no grace, for anyone seen in the call while this person recorded in that room, and
waits only while the tab is hidden. Round 121's heard-from times, the request stamp, the grace, the away and return
states and the reconnect hold are removed, and `recording_seen_at` is dropped from the read (it never reached prod). Also
fixed: a Stop waiting on a hidden tab survives a remount and React's StrictMode replay (Codex 4, GLM 7); a join that
resolves after its call ended names nobody in the next call's bar (GLM 4); a plain end sends exactly the request it sent
before, so it works against a server without the migration. Each rule has a test that fails with it undone (six
mutants on the device rule; two on which ends send the flag), the integration file shows both outcomes in one run (a
plain end and the sweep list nobody, a Stop lists its owner, a rejoin takes it back, the first end wins), and the
migration was dry-run as a signed-in caller in a rolled-back transaction before it was applied to TEST. The known
limitations of rounds 120 and 121 about a late end read as a Stop, and a Stop after a return read as a leave, no longer
apply. Known limitations, added (all in the safe direction: the others keep recording): a Stop whose request fails is
not retried, and the sweep later ends that seat as a plain end (Opus 4); a Stop made before this tab's first live read
answered, by someone this person then joins by hand, is not counted (Opus 5). Open for the founder: someone seen in the
call who leaves it and keeps recording in the room (possible only by joining again from the chat page, since End call
ends their recording) can still stop everyone with Stop (Opus 6); round 117 kept stops from people never in the call,
and that still holds. Codex 5 (the chat's own read and the call's read both run while the call's chat is open) is round
13's known limitation, still open for the founder above.

Review round 123 (Gemini, GLM and an Opus adversary, 3 of 4: Codex at its usage limit). Fixed: the starter's name on the
bar was kept for the room after the call or the person's own seat ended, so a later join by hand outside the call still
read "{starter} is transcribing", and after the earliest recorder left, the wrong name (Gemini 1, GLM 1); it now goes with
the call's end and with that seat. Someone stopped by a Stop who pressed Transcribe again before the next read (up to 15 s),
back into the room the others still recorded in, was stopped a second time by the same Stop (Opus 1, reproduced); the
Stops a seat had already seen are now kept for the room until the call ends and seed a later seat there. The provider's
and the room page's passing on of the Stop flag had no test, and dropping either made every Stop pressed there a plain end
with the whole suite green (Gemini 3, Opus 3, mutant checked); both are tested now. The TEST manifest's stamp is the time
the last migration was applied (GLM 3). Each fix has a test that fails with it undone; clearing the kept Stops at the
call's end is housekeeping only (a rejoin takes its owner off the list at the next read), shown by a mutant that changes
nothing. Not changed: GLM 2 names no break today; Gemini 4, the named line has no warning colour, is round 121's GLM 5,
and the full bar's missing chat link is how it is on main; Gemini 5, folding round 121's migration into round 122's, would
rewrite history already applied to TEST, and neither has reached prod; Gemini 6 and 7, the founder's asks in prose and the
open questions, stand until the founder answers (below). Known limitations, added (all in the safe direction: the others
keep recording): a Stop pressed just before the room rolls into Part 2, or waiting on a hidden tab across that roll, is not
carried into Part 2 (Opus 2); the offline bar's Stop is sent while offline, so its request usually fails and the sweep
ends that seat as a plain end, which is the common case for that button, not a rare one (Opus 4); someone whose
connection is reconnecting does not see a person who joins the call, records, presses Stop and leaves before the reconnect
ends, so that Stop does not stop them (Gemini 2). Not in this work: the comment at `call-provider.tsx:335` describes a
saving from `showPanel`, which has no production caller (Opus 6; the double read is round 13's open question).

Review round 124 (Gemini, Codex, GLM, round 123's Opus finder re-run, and a visual QA agent on the screenshots: 5 of 5
reported). Opus confirmed round 123's fixes: twelve probe cases, the real call component's order, and five mutants of the
Stop flag's forwarding, each caught. Fixed, each with a test that fails with the fix undone (mutant run): someone who could
join just after a Stop, before the others' devices had read it (up to 15 s; for example, unmuting then), joined and then
recorded alone once the others stopped (Codex 1, reproduced by Codex's probe); there is now no automatic join while a Stop
by someone in the call is on the list, and joining resumes once that person records again. A Stop waiting for a hidden
tab was dropped when the room rolled to Part 2, so the person kept recording after a Stop for everyone (Opus 2, a round 123
limitation, now fixed); it is acted on in the new room once the tab is shown. Paused or with a silent microphone, both bars
say so instead of the starter's name (Gemini 5: the branch had no test). With a name on a phone, the bar's controls shrank
under 40 px at 360 and 375 px (visual QA); they no longer shrink, and the e2e asserts 40 px at 375, 360 and 320. The
Mirror's screenshot caught its thread loading (visual QA); the e2e now waits for the thread to load first. The Cost Budget
had no transcription row, though automatic joins add every joiner's audio minutes (Codex 3); it is priced now, and its
verdict needs the founder (below the table). Not changed: Gemini 1, the first read after a restart already replaces the
kept list (Opus's probes), so the remaining case is a rejoin and a second Stop within one read, which the read cannot tell
from the first; Gemini 2 and GLM 1, a Stop pressed while a plain end is in flight is recorded as that plain end, since the
server keeps a seat's first end by design, and the end in flight is the automatic stop or a room change, when everyone is
already stopping; Gemini 3, tiles during a reconnect are those from before it, already seen; Gemini 4, each request runs in
its own transaction, so a Stop and a later plain end never share a time; GLM 3, End call's plain end is pinned in
p1711-founder-1126 (sending a Stop there fails 21 tests, mutant run). Known limitations, added: after a Stop, someone who
restarts into the same room before it closes is not joined automatically by the others until the stopper records again
(they can join by hand; the cost of the Codex 1 fix, in the safe direction); a Stop pressed outside the call by someone
recording the same chat, who then joins the call before the next read, counts as a call Stop (Codex 2); a room roll with no
read between, then a join by hand into a room with an older Stop listed, is stopped by that Stop (GLM 2 and 4); a part
that remounts while the seat ends keeps the starter's name for a join by hand into the same room (Opus 1). Visual QA's
green strip, white circles and icon-only phone controls are round 36's founder calls; the 320 px dot is by design.

Review round 125 (Gemini, Codex, and round 124's Opus finder re-run: 3 of 3 reported; Codex: BLOCK SHIP). Fixed, each
with a test that fails with the fix undone (mutant run): round 124's hold on automatic joins counted only a stopper still
in the call, so a stopper who pressed Stop and then left lifted it, and someone unmuting then joined and recorded alone
(Codex 1, Opus 1, both reproduced); and it held back joins on a Stop that was never one for everyone, for example someone
who stopped only their own seat before the call and then joined it (Opus 3), or, for someone joining the call 10 minutes
later, an old Stop they never saw (Gemini 1). A Stop now holds back automatic joins only when this device saw its owner
in the call before it was listed, and keeps doing so after they leave, until they record again. A Stop carried into Part
2 waited for a read of Part 2, which may be late or still name Part 1 (Codex 2, reproduced); it is now acted on without
one. The round 124 bar tests asserted only that the name was gone; they now assert the paused and "No sound" words on
both bars (Codex 3, mutant run). The spec's egress text said every past recorder is listed; a seat ended other than by
Stop is in neither list, so the sizes are upper bounds (Codex 5). The verification note named round 123's runs (Gemini
6). The criterion "no dialog, toast or countdown" now says a join whose microphone will not open still says so (Gemini,
founder-ask check). Housekeeping, no behaviour (mutant run): a carry left for a room is dropped when this person leaves
it (Opus 4's case no longer arises once a carry needs no read). Test change: round 124's join-hold case listed the Stop
on the first read, which the new rule rightly ignores; it now shows the Stop happening during the call. Opus's eleven
probes were run against the fixed code: seven pass; the four that fail are the limitations below. Not changed: Gemini 2,
a remount exactly while the room rolls in a hidden tab (Opus B2 too); Gemini 3, a flicker of `inCall` mid-call that
nothing shown produces; Gemini 4, as in round 124. For the founder: Codex 4 and Gemini 5, the transcription cost verdict
and whether the production key has a cap (see the Cost Budget). Known limitations, added: someone who joins the call
after a Stop whose owner has already left, or whose join is starting when the Stop lands and the stopper leaves, may
record alone, since this device never saw that person in the call (Opus A1b and A2); a Stop in the last read before the
room rolls is not seen after the roll, which only the server could tell (Opus B5).

Review round 126 (Gemini, Codex, and round 125's Opus finder re-run: 3 of 3 reported; Codex: BLOCK SHIP). Fixed, each
with a test that fails with the fix undone (mutant run): someone who, muted, saw a recording person in the call, and
joined on a read up to 15 s old after that person pressed Stop and left, recorded alone once the others stopped, since
their room's list of who was seen began when their seat opened (Codex 2, reproduced); it now begins with everyone this
device saw in the call while not stopped in that room. A Stop this device had acted on stayed remembered after its owner
recorded again, so a second Stop by them was taken for the first and ignored (Codex 3, reproduced with Codex's own
order); a read that no longer lists them, at the seat's end or later, now forgets it. A sign-out remounts the part that
watches for the call's end, so that end was never seen and the next call on the tab did not rejoin a room still
recording (Opus M1, reproduced); a change of account, signing out included, now forgets the call. The provider's own end
when the microphone will not open had no test that it stays a plain end (Gemini 4; the switch of chat was already pinned).
The e2e cost line called one observed run an upper bound (Codex 6); it now gives the observed $0.024 and a $0.43 ceiling,
and the file has no retries. Test changes: the call-stint file's module stub gains the new export and an auth stub (its
assertions are unchanged); the round 125 join-hold case is unchanged. Not changed: Gemini 1, a reconnect across a roll
(its fix, skipping the record while reconnecting, would drop Stops this device already saw); Gemini 3, a Stop pressed
while a plain end is in flight and that end's request fails (seconds wide, and the sweep still ends the seat). Known
limitations, added: a Stop already listed on the first read after a call begins is taken as old, even if its owner joined
and left before that read (Codex 4; only server timing could tell); a Stop pressed in the seconds after the server rolls
the room, before the client learns of Part 2, is recorded on Part 1, so the others are not stopped (Codex 5; a server
change); after a Stop, the hold on automatic joins lasts until the stopper records again, not until anyone does, so a
restart by someone else in the same room is not joined automatically (Opus F1), and a Stop pressed outside the call by
someone this device saw in it earlier holds joins back too (Opus F2). Both err toward not joining; Transcribe still works
by hand. For the founder: Codex 1, the privacy policy says "Only the microphone of the person who switched it on is
recorded", and its legal bases give pressing Transcribe as the consent, which an automatic join does not fit. Calls stay
founder-only until the privacy items (requirement 9) are done. [FOUNDER DECISION: the legal basis for recording the
microphone of someone joined automatically (for example consent given when they joined the call, shown on the call screen
before anyone can start, or legitimate interest with the call-screen notice and Stop), and the policy wording that goes
with it]. Gemini 2: the transcription cost verdict and the production key cap, as in round 125.

Review round 127 (Gemini, Codex and round 126's Opus finder re-run: 3 of 3 reported; Codex's run did not count, its
wrapper exiting 126 because the evidence line held a placeholder in angle brackets, so it is re-run on round 127's code;
Codex: BLOCK SHIP). Fixed, each with a test that fails with the fix undone (mutant run): a Stop read while an automatic
join was still opening its seat was taken as old once the seat opened, so the joiner recorded alone (Codex 1,
reproduced); the seat now counts as old only the Stops listed when the join began. Someone recording since before the
call, whose reads had all shown them recording, took a Stop pressed in Part 2 before their first read of it as old after
the room rolled (Gemini 3, reproduced); a room reached straight from another is new, so every Stop it lists counts. The
change of account was read from the cached profile, which can stay the previous person's across a switch of account
without a sign-out, so that call was not forgotten and a Stop from it could stop a later Transcribe (Opus R1, reproduced);
it is now read from the session, as the call and chat providers do, and a new test drives sign-out and that switch
through the mounted part instead of calling the module directly (Codex 3). The cost section's browser-run requests named
three transcription rooms where the Stop section counts five; the requests row now names five and points to that count
(Codex 4). Not changed, checked: Gemini 4 (the part's effects run before the account is claimed; an account change
remounts the layer with no call up, so the part cannot join first) and Gemini 5 (a remount for the same account: the
layer remounts only when someone leaves). Dropped, checked: Gemini 6 (the plain ends assert their exact arguments, a
stop flag added to them fails `toHaveBeenCalledWith('r1')`). Known limitations, added: the same account in the call on two
devices, where a Stop on one does not stop the other's seat, since this person's own Stops are skipped (Gemini 1), and
two tabs of one account recording at once (Gemini 2). A start begun while the tab is shown sends its remaining requests
after the tab hides: the session record and the join, and the microphone pre-warm, not one request as round 121 said
(Codex 2; a pressed start does the same). [FOUNDER DECISION: whether an automatic join should wait for the tab to be
shown again before its join request (metered-services rule 3), or this stays a known limitation]. The full unit run had one
unrelated failure, P1631's search-jump control, which passes alone (12 of 12): a flake under load, reported, not retried.

Review round 128 (Gemini, and round 127's Opus finder re-run: 2 of 3 reported; Codex was out of quota and did not run,
so round 127's Codex fixes were confirmed by Gemini and Opus only). No code change. Opus confirmed the account fix
(an account switch with the old profile still cached now forgets the call; three token refreshes forget nothing) and
could not break the join record or the roll record: both failed-join paths clear the join record, and no capture moves
straight from one room to another except the roll. Gemini found no defect in round 127's fixes. Known limitations, added:
the call part reads the cached profile's id while its wrapper reads the session's, so during an account switch without a
sign-out, a call joined before the new profile loads uses the previous person's id and name (Gemini 1; needs a switch
mid-call); a remount of the call part, or the call briefly reading as not joined, during the room's roll loses the roll
record, so a Stop pressed in Part 2 before this tab's first read of Part 2 counts as old (Gemini 2, also Opus's one
remaining risk; needs the remount and the roll within the same seconds); and an automatic join that succeeds only after
this person has already left that room leaves its join record, which a later hand start there would use (Gemini 3, LOW). Not changed:
Gemini 5 (the call-stint test's auth stub has no session; that file stubs the account claim, so no result depends on it).
Open for the founder: one thread lookup per room the tick it turns ready (round 22, Codex 5) is how the watcher worked
before this work; batching it needs a new server function in P1604's code. Also: the Stop request at hang-up is sent from a hidden tab too, and a Transcribe pressed while the tab was
in view whose seen check answers after the tab is hidden (the call still up) opens the room from the hidden tab;
the metered-services rule on hidden tabs names neither as an exception. The chat's Join line is blue-bordered and
the call screen's is filled blue (part of the open Join design question); the chats list's call-notification offer
is its own dismissible strip with Turn on beside the text, where the app's install prompt already has a slim strip and
the button rule puts an inline action under the text (review round 11, Codex 6: reuse or keep). Not in this
release: Clarify from a chat message (needs a screenshot of the overlap). Transcription in the mirror agent's
chat is P1722's, on main (review round 62, Codex 4, Gemini 2). Error replays at 10x (review round 43, Codex 2): in a month with a break of
the call parts, the 50 replays would run out and later replays of other errors be dropped (no charge); accept, or
leave replays off for these two reports (Cost Budget, "Session replays"). A check by hand on TEST before the push (review round 42, Codex 3): in a
call, press Transcribe, speak, then End call; the recording stops and the transcript arrives in the chat.

**Founder direction, 2026-11-24, verbatim:** *"can you just continue until everyhting doen? why i
am int he loop? ... it would be good if i am not in the loop"*. The remaining `[FOUNDER DECISION]`
items below are therefore settled by the implementing agent with a recorded recommendation, which
the founder may overturn at the wording review; the agent does not stop for them.

## Solution

Start from the P1688 spec's "Carried to step two" section and its "Proof results so far" (both on
P1688's branch until it ships). Each requirement below needs a design proposal (options and a
recommendation). Since 2026-11-24 the agent settles them, recorded under "Design for the first
release" below, and the founder may overturn any of them at the wording review.

1. **"A call is on":** an authoritative source; how a late-opened room learns it; how a crashed
   tab's state clears; no polling.
2. **The composer's microphone:** dictation and voice notes open their own microphone today. Each
   either shares the one microphone owner or is unavailable during a call (decision below).
3. **Leaving authority behind:** removal from the chat, a block, sign-out elsewhere, or the chat's
   switch going off takes a connected person out, and refuses later joins.
4. **Unattended calls:** a size limit and a duration limit enforced by the server. The development
   page's limits (30 minutes; leave after 2 minutes hidden) are browser timers, and a frozen or
   suspended tab does not run them. The 2-minute hidden leave also conflicts with the hidden-tab
   decision below.
5. **The call panel:** three defects found in step one: "ask for the microphone again" shows no
   in-progress state; Leave is a filled primary button beside the transcript bar's own primary;
   the camera control does nothing while the call is reconnecting. The panel does not cover the
   transcript bar at 375 and 320 pixels.
6. **Mute while a lost microphone is being replaced:** a Mute pressed while the engine waits can go
   out live. Two fixes are on record: keep mute unavailable during a replacement, or always hand the
   engine an already-wrapped track and write silence before waiting on it (read in the client's
   source, version 2.23.0).
7. **The live site's headers:** no call host is allowed today, so the first release needs the
   call host allowed. The camera is forbidden today, and video is now in the first release (2026-11-24).
   Pass condition (revised 2026-11-24, D12): no policy violation in the page during a two-person
   call with video, on the production-header server, with a known-bad control seen first.
8. **Ending capture on the phone during a call** timed out once in a call-first run (2026-11-19)
   and once before (2026-11-17), without failing a run. Reproduce it; fix it, or the founder
   accepts it with what is lost when it happens.
9. **Privacy before anyone but the founder is in a call** (founder-owned): the processor named in
   the policy, region, what the engine retains, what a caller is told.
10. **The allowance** (founder-owned): account-wide spending protection and the paid tier, before
    calls open.
11. **Our own call server on cloud credits** (founder-owned): costed, not assumed.

### Design for the first release (agent-settled 2026-11-24 under the founder's delegation; revised after the spec review the same day)

Each item names the code it rests on; every claim was re-checked by command. The founder may
overturn any item at the wording review. Two items change a premise the founder stated and are
raised on the wording page, not settled silently: D10 (the transcribing line also shows in the call
bar) and D9 (who can call during the founder-only period).

**Server state.** Four tables, written only by the server:
- `chat_calls`, one row per call: a random id (the primary key, never the chat id), the chat, the
  engine's room name `<env>-call-<call id>` (a fresh room per call, so ending a room ends that call's
  passes; the chat's id never reaches the vendor), started at, ends at (started + 60 minutes), ended at, and why it ended. At most one
  unended row per chat (a partial unique index). It is the only call table in the realtime
  publication, and it changes twice per call: the INSERT at start and the UPDATE that ends it. A call
  is never ended by a DELETE, because realtime delivers a DELETE to every subscriber without row-level
  security (p1512 migration, lines 32-35). Members read it when `_chat_access_since` grants them the
  chat and, for a direct chat, neither side has blocked the other.
- `chat_call_passes` (not published): one row per pass issued: call, person, the login session id
  from the person's sign-in token, issued at.
- `chat_call_seen` (not published): one row per engine connection the sweep has seen: call, person,
  the engine's connection id, joined at, last seen, whether a camera was published, and the minutes
  and data credited so far.
- `chat_call_meter` (not published, one row per month): minutes, the data estimate, and the sweep's
  last successful run.

**D1, "a call is on".** A chat learns that a call started or ended from `chat_calls` over its
existing per-person realtime channel (`subscribeToChat` gains a listener for that table; DELETE
events are not used). A chat opened later reads the unended row on load. No client polls.

**D2, one microphone per tab.** A tab-wide "call active" flag lives with the microphone owner
(`mic-owner.ts`). While it is set:
- the composer's dictation and voice-note buttons are hidden, not disabled (no dead controls), and
  they come back when the call ends;
- the recording controls of the live session page and the letter's explain-back are hidden, and a
  line that the call is using the microphone shows in their place (round-2 review: a control that
  stays visible would be a dead control). The live session page has no recording button: its
  recording starts by itself, and the shared recorder refuses to start while a call holds the
  microphone, so a live session opened during a call is not recorded (review round 5). The page
  says so with the same line, and its recording starts by itself when the call ends (review round 6,
  Opus M2).

Pressing Call while a dictation or voice note is recording stops it first, the way hiding the tab
already does (`useCancelWhenHidden`).

**D3, passes.** The pass function calls one database function, `chat_call_issue_pass`. Under one
lock for all passes (per chat before review round 3; the sweep takes the same lock), it refuses a pass when:
- the join check fails (access, blocks, the chat's switch);
- the person is not on the founder-only list (see D9);
- the month's minutes have reached 4,500 or the data estimate 45 GB (90% of the free plan's 5,000
  minutes and 50 GB). Running calls can overshoot it by what they add before the next sweep; the
  10% margin absorbs that;
- the sweep has not succeeded in the last 3 minutes while a call older than 3 minutes is unended,
  or has not succeeded in the last 20 minutes at all (fail closed; the idle sweep in D4 proves
  itself at least every 15 minutes, so a fresh call after an idle stretch is not refused);
- the call already holds 8 people, counting connections the sweep listed in its last 3 minutes and
  has not seen leave, plus people given a pass in the last 5 minutes;
- the account-wide count of places in calls has reached 90, a person in two calls counting twice (the vendor allows
  100 connections at once; counting each person once let one account fill many rooms, review round 3);
- the person has used 450 minutes or received 4,500 MB this month (10% of each pool);
- the person has asked for more than 6 passes in 5 minutes;
- the call has passed its end.

Otherwise it starts a call row if none is unended and records the pass. If anything after that fails (the room, the
name, the engine pass), a call that existed only for this pass ends at once; the pass itself stays counted by the
rate rule (review round 3), and the function answers 503 `engine`, which the client does not retry, since each retry
would spend another pass (review round 5). The pass function then asks
the engine to create the room (idempotent) with a cap of 8 and the engine's default empty timeout of
300 seconds (shorter would delete a room while its only person reconnects), on every pass, not only
the first. The pass is valid for 5 minutes, or until the call's end if that is
sooner. It carries the login session id as a participant attribute that the person cannot change.
Each refusal has its own code and message.

**D4, the sweep.** It runs every minute through the database scheduler:
- **When it calls the engine:** only while a call is unended, a call ended in the last 15 minutes, or
  a pass was issued in the last 15 minutes. That way it outlives every pass and every reconnect it
  can see. When idle, it still runs once whenever its last success is 14 minutes old: that reaps a
  room a late reconnect recreated after the window, and keeps the health record fresh for D3. The
  scheduler records its own attempts, so a function that fails before reaching the database is retried
  about every 4 minutes while idle, not every minute (review round 3). It takes a 55-second lease; a run that finds the lease held does nothing and exits, so
  runs never overlap or pile up.
- **Rooms:** it lists the engine's rooms under this environment's prefix and deletes any that has no
  unended call row. That removes a room auto-created by a late or reconnecting join.
- **People in each running call** (each call is handled separately, so one failure doesn't stop the
  rest):
  - it lists the participants;
  - it removes anyone who fails the join check, has left the founder-only list, has used their month's
    share (review round 3: the pass-time check alone let one person run on in many calls past it), or
    whose login session no longer exists or is past its expiry;
  - it credits minutes per connection, from its joined-at time to now, at least one minute per
    connection;
  - it credits the data estimate per receiving connection.
- **Ending a call:** a call ends (engine room deleted, row updated with the reason) when it reaches
  60 minutes, when one person has been alone for 5 minutes, when nobody has been in it (or the room
  has been gone) for 2 minutes running, or when a monthly line is crossed. A new call gets 2 minutes
  from its start and from its last pass before it can count as empty; "alone" also waits 2 minutes
  after a pass for anyone not yet in the call, since they are connecting (the person alone's own
  pass does not hold it off).
- **If the sweep stops:** new passes are refused after 3 minutes (D3). While the sweep still
  starts but the engine cannot be reached, its first step ends any call 2 minutes past its hour and
  the room is deleted once the engine answers; if the sweep does not start at all, no call is ended
  by the server. Each open tab still stops at 65 minutes (D7), and the daily health check
  reports a sweep that has not succeeded while a call is running. Recorded as a risk.
- **Health:** only a successful run records the sweep's last success, which feeds the fail-closed
  rule in D3 and the daily health check.

**D5, the data estimate.** Per minute, each connection receives every other person's voice and every
other published camera. The call's total is people x (people - 1) x 0.6 MB, plus cameras x (people -
1) x 5 MB. Sound: the engine's default is music quality with redundancy; we set speech quality and
keep the redundancy, and estimate 0.6 MB a minute per voice received. Video: cameras capture at most
640x360, encoded at most 500 kbit/s, without simulcast; we estimate 5 MB a minute per camera
received to include overhead. These are estimates, not bounds. The account's real usage page is
compared with the counters at each weekly run; if the usage page is more than 10% above a counter,
that line is lowered by the difference. Counting at least one minute per connection makes the minute
counter run above the vendor's per-second meter for short connections, which errs on the safe side. Whether
the vendor's month starts on the calendar month is unverified, and is recorded when the live
account exists.

**D6, mute during a microphone replacement.**
- Mute switches the call's copy of the microphone off synchronously, before anything waits on the
  engine. Today it waits first (`use-call.ts:221`, then `:229`).
- Every replacement is handed to the engine already wrapped (the second fix recorded in requirement
  6). While the replacement is pending, Mute goes to that wrapped track, so the engine never wraps a
  raw track and switches it back on.
- The test stubs the engine's publish so it hangs, presses Mute inside that window, and asserts
  that the track the engine holds is off.

**D7, hidden tab, and the client's own limits.**
- A room call stays connected while its tab is hidden. This is a written exception to metered-services
  rule 3: a hidden tab may keep its call's sound and video connection, and nothing else (the chat's
  reads still pause). The exception is added to `docs/technical/metered-services.md` in this branch.
- The 2-minute hidden leave is off for room calls. The 30-minute browser limit becomes 65 minutes,
  as defence in depth behind the server's 60-minute end.
- The step-one development page keeps its own limits, so P1688's regression tests are unchanged.

**D8, the call panel and the bar.**
- **Where it lives:** the call lives above the routes, like room capture. Inside its chat, a panel
  sits under the header. Anywhere else, a slim bar shows the chat's name, Return and Leave. "Inside
  its chat" means the chat's pane is on screen: in a thread on a phone the pane is hidden, so the bar
  shows there too (review round 6, Opus M1).
- **Leave** is a secondary button (blue border).
- **Microphone:** "ask for the microphone again" shows its in-progress state.
- **While reconnecting:** mute and camera are hidden and the reconnecting notice shows.
- **Small screens:** neither the panel nor the bar covers the transcript bar at 375 and 320 pixels.
- **Another chat:** in a different chat, the call control reads "switch to this call"; it leaves the
  first call, then joins.
- **One device per person:** the pass's identity is the person's id, so a join from a second device
  or tab makes the engine itself drop the first connection (its duplicate-identity reason). The first
  one is told so.
- **End reasons:** each has its own message: taken over by another device, removed, the hour is up,
  the month's calls are used up, ended because you were alone, connection lost. Every reason except
  connection lost is final on that device: it never rejoins by itself. The engine's own disconnect
  reasons map onto these (duplicate identity is "taken over", participant removed is "removed", room
  deleted reads the call row's reason). Each pass refusal reason has its own message, all listed on
  the wording page. On any end, or on a block, the call's cached state on the device is cleared.
- **Video tiles** follow the proof page.

**D9, who has calls.**
- **No switch in the interface.**
- **Founder-only period:** until requirement 9 (privacy) is done and the founder approves the
  wording page, the pass function and the sweep allow only the founder's own accounts. The list is a
  server secret, never in this repository. This enforces the Invariant per person, not per chat.
- **Privacy before go-live (requirement 9):** the privacy policy names the call vendor as a
  processor; the project's media region and what the vendor retains are read from its terms and
  settings and recorded (quoted) in this spec; the wording page carries what a caller is told. The
  go-live migration waits on Done-When 4, not only on the wording approval.
- **At go-live:** a migration turns calls on for every existing direct, group and event chat (never
  the mirror), and new chats of those kinds start with calls on. There is still no switch in the
  interface; the per-chat column stays as an off switch the founder sets in the database, and the
  founder-only setting turns calls back to founder-only everywhere at once.
- **Abuse:** limits per person (D3) and the 5-minute alone rule (D4) bound how much one account can
  use.

**D10, consent.**
- The founder's choice: reuse the "{name} is transcribing · Join" line as it is (`ChatTranscribe`).
- The design keeps a call running outside the chat view and in hidden tabs, where that line is not
  rendered. So the same line, from the same data read, also shows in the call bar. It is re-read
  when the tab becomes visible, and when a call event arrives.
- What stays true: while visible, it can lag up to 15 seconds. The call runs its own 15-second
  visible read for the bar, since the chat's poll stops when the chat is not on screen. A hidden tab
  learns of it on return.
- This is listed on the wording page as an extension of the founder's choice.
- In the call bar the line is a notice only: Join stays on the chat's own line, one press away through the bar's Return
  (review round 10, Codex 8). Consent is what the line is for, and the bar keeps it visible wherever the call runs.

**D11, the unplug choice.** Capture's own rule is not changed (Non-Goals). The criterion is restated
to what capture does: on an unplug during a call, the call says the microphone is lost and waits for
a press; capture tries the default input once and says it switched, or says the microphone is lost
when that fails. Tested with both running.

**D12, the live site's headers.**
- **Allowed hosts:** `connect-src` gains `https://*.livekit.cloud` and `wss://*.livekit.cloud`, since
  the engine picks a region host per project.
- **Camera:** the camera rule becomes `camera=(self)`.
- **The check:** a page listener for policy violations, the repository's own method in
  `e2e/csp-smoke.spec.ts`. It runs on the production-header server `e2e/offline/serve.mjs`, with a
  known-bad request as the control, during a two-person call with video.
- **Regional failover** is untested and recorded as such.

**D13, iPhone.** No call control on an iPhone or iPad, using the existing check that also catches
iPads that present as desktop (`use-pwa-install.tsx:50-56`), moved to a shared helper.

**D14, phone capture end, P876, tables.**
- **Capture ending on the phone during a call:** reproduced in up to 10 phone runs. If it does not
  reproduce, it is recorded as not reproduced in 10, and the founder is told what is lost when it
  happens (whether the capture's last chunk and its closing step still land, read from those runs).
- **P876** is closed as superseded when this ships.
- **Online tables** stay out (Non-Goals).

**Former founder decisions, now settled** (each was a `[FOUNDER DECISION]` block until 2026-11-24):
consent (founder, D10), unplug (D11), hidden tab (D7), limits and money (founder: free plan, 8
people, 60 minutes; agent: removal within one sweep, blocks both ways as for posting, per-person
limits), the composer (D2), wording (agent drafts, founder approves), who may turn calls on (D9), P876
and tables (D14).

### Call experience: the Telegram model (founder, 2026-11-25; blocks the release)

**Why.** The founder tested the build on 2026-11-25 with two accounts and could not tell that a call
was happening: *"when one is calling, why the other one is not receiving the call? ... Is the call
incoming? Like, how does it look like when it's incoming? I see nothing."* The build has no incoming
call, no ringing, no missed call, and the call sits as a panel above a chat whose composer stays at
the bottom. Founder, verbatim: *"no we cannot release it like that ... it's not only ringing it's
like why is there a chat on the at the bottom ... it rings i guess it's at the top like what's up a
telegram style at the top there is like incoming call"*, and after the comparison: *"making sure that
it's a normal call. I guess we can open chat but similarly like in Telegram, the call is the main
thing ... we want it like comprehensive so the experience is full. If there are like UX gaps, then it
has to look and feel good and be as Telegram."*

**Reference product: Telegram.** A comparison of Telegram and Google Meet on desktop and phone was
run on 2026-11-25. Its key claims were checked against Telegram's published web and Android sources:
the incoming text "is calling you...", the four call lines (Missed, Declined, Cancelled, Outgoing),
the 90-second ring default in the Android client, and Telegram asking for the microphone while it
rings. One claim did not hold up and is not used: that Telegram notifies only when its tab is hidden.
Meet is not the model, because its ringing is split across three Google products and meet.google.com
does not ring. Where this section does not decide something, do what Telegram does.

**Founder decisions, 2026-11-25:**
1. Direct chats ring (Telegram). Group and event chats never ring. They show a Join bar, a mark in the
   chat list and start and end lines. Small groups do not ring in this release.
2. The call is the main screen, and the chat opens beside it (the Meet-style side panel) on desktop.
   On a phone the chat sits behind a button.
3. Everything else in the comparison's must-have list is approved: notification when the tab is
   hidden, the caller's waiting state with Cancel and a ring timeout, call lines in the chat, a
   collapsed-call bar, red Leave set apart from Mute, permissions asked on Call or Accept with help
   after a denial, and a plain note that calls ring only while the app is open.

**Revised after the spec review of 2026-11-25** (Gemini, GLM, Codex, Opus; findings in the review table
below). The main change from the first draft: **a direct call rings before anyone connects to the
engine**, as in Telegram, where signalling comes first and media only after Accept. The first draft
had the caller join the engine at once, so a failed engine step rang the other person for nothing, and
every unanswered call used engine minutes.

**D15, a direct call's states on the server.** `chat_calls` gains:
- `started_by` (the caller; ON DELETE SET NULL);
- `video` (true for a video call);
- `ring_until` (the server's deadline for an answer: start + 45 s; null for group and event calls);
- `rang_at` (the first time a device of the person called reported ringing);
- `answered_at`;
- `people` (connected people, D25).

The login session that accepted is kept in `chat_call_watch.answered_session`, not on `chat_calls`, because
`chat_calls` rows reach the other person through realtime and a session id must not. The deploy assertion
checks that `chat_calls` has no such column.

It gains five end reasons: `declined`, `cancelled`, `missed`, `busy` and `hung_up`. The table's CHECK,
the client's `ChatCallEndReason`, its reason list and the row mapper are all widened together. The row
mapper also carries the new columns, and the call map updates an existing call when a column changes,
not only when it is new.

A direct call's life:

| State | Row | Who moves it on |
|---|---|---|
| Ringing | `ended_at`, `answered_at` null, `now() < ring_until` | caller cancels; callee declines or accepts; anyone's expiry at the deadline |
| Answered | `answered_at` set | either person hangs up; the D4 rules; D23's alone rule |
| Ended | `ended_at` set | nobody: an ended call never changes again |

**D16, the respond function.** One client-callable function, `chat_call_respond(call, action)`,
`SECURITY DEFINER`, fixed `search_path`, schema-qualified names, `authenticated` may execute and `anon`
may not, as in the round-4 deploy assertion. It takes the person from the sign-in token and the
session from the token's session id, and refuses a session that no longer exists in `auth.sessions` or
has passed its `not_after` (the same check the sweep makes). It takes the pass lock and then the row
`FOR UPDATE`, so it, the pass function and the sweep cannot interleave. It returns the row as it now
stands, so a request that lost a race learns the winner.

| Action | Who | Allowed when | Effect |
|---|---|---|---|
| `ringing` | the person called; passes `chat_call_check_join` and the founder-only list | ringing | sets `rang_at` if null (a second report changes nothing and sends no event) |
| `accept` | the person called; join check and founder list | ringing and `now() < ring_until` | sets `answered_at` and `answered_session` |
| `decline` | the person called | ringing | ends `declined` |
| `cancel` | the caller | ringing | ends `cancelled` |
| `expire` | either person | ringing and `now() >= ring_until` (server clock) | ends `missed` |
| `hang_up` | either person | answered | ends `hung_up` |
| `hang_up` | the person called | ringing | ends `missed` (review round 5m: a sign-out or page close sends a hang-up for an Accept still out, and it can reach the server before the Accept; it now ends the ring, so that Accept answers nothing. Review round 5n, Opus 1 and 4, migration `20261125234241`: always `missed`, never `declined`, because the person pressed Accept, not Decline; so the caller reads "No answer" and the call line is unread, as for a missed call). The caller's hang-up of a ringing call is still refused: the caller takes a ring back with `cancel` |

Ending is allowed to either person even after a block, a removal or calls being switched off; only
`ringing` and `accept` need the join check. Anyone else, and any group or event call, is refused.

**D17, starting a direct call.** A second client-callable function, `chat_call_ring(conversation,
video)`, with the same grants and session check as D16:
- It refuses unless the chat is direct, the caller passes the join check and the founder list, and the
  person called passes them too. This is how a person not offered calls never rings: no row is made.
- It applies the pass function's refusals that apply before any media: the sweep being down, the month
  used, the per-person rate, the person's monthly share. It also refuses a fourth unanswered ring of the
  same person by the same caller within 15 minutes ("too many", the existing message), since there is no
  "who can call me" setting yet (Risks).
- If the chat already has a call ringing for the caller, the caller is the person being called (both
  pressed Call). That call is accepted instead, and the caller opens it answered.
- If the person called already has another direct call ringing, the new call is refused `busy`. It
  writes a line in both chats (D22) and the caller sees "Busy".
- Otherwise it inserts the row (`started_by`, `video`, `ring_until`) and creates no room and no pass.

**D18, passes for direct calls.** For a direct chat, `chat_call_issue_pass` refuses unless the call is
answered and the person is one of its two people. The callee's first pass must come from the
`answered_session`. After that, the existing takeover rule applies (D8: a second device takes the
call over). It also refuses a pass for a ringing call, so an Accept on one device cannot be raced by
Accept on another. The room is created at the first pass, as today. The caller's tab requests its
pass when it sees `answered_at` arrive. The timer starts when the other person's media appears in the
engine. Group and event calls keep today's pass flow. The pass function never creates a direct call's row
(only D17 does), so a late Accept can never start a new call with the roles swapped; and the refund
after a failed engine step never ends a direct call (D23's rules do).

**D19, the deadline.** The server owns it (`ring_until`, 45 s). Telegram's server value is unknown;
45 s is the agent's choice, shorter than the Android client's 90 s default, so that a person who is
not there does not hold the caller for a minute and a half.
- Both clients schedule the end of ringing at `ring_until`, measured against the server's clock (the
  row's `started_at` and the client's offset from it). At that moment the caller's tab calls `expire`,
  and both screens close their ringing state at once, without waiting for any reply.
- The sweep ends any ringing call past `ring_until` as `missed` on its next run (it has no engine room
  to check).
- A tab that never hears the end (a block hides the update, the network is down) stops ringing at the
  deadline on its own, and re-reads at its next resync (D20).

**D20, where incoming calls come from.** The chat channel runs app-wide in the chat layer, except on
`/live`, `/transcribe` and embedded pages, where the chat provider turns it off by design
(`chat-provider.tsx:100`). A call that rings while the person is on one of those pages is not shown
there (Risks). One new read, `chat_calls_mine()`, returns every unended call in the person's chats
that they may see (the same rules as D16's `ringing`), with the caller's name and avatar for ringing
calls. The call provider (app-wide, not the chat list) reads it:
- once when the chat channel subscribes and once on each resync (reconnect, return to the tab);
- once when a call event arrives for a chat it does not know, coalesced to one read in flight.

The provider merges it with live events by call id, and an ended state always wins. A call event whose
chat has been deleted (null `conversation_id`) still ends that call locally; today `emitChatCall`
drops it (`chat-calls.ts:106`), which would leave a card ringing. A failed read is kept as "unknown",
not "no calls", and is retried on the next resync. It replaces the chat-list read that D21 had in the
first draft.

**D7's hidden-tab rule, widened.** A hidden tab may make two reads for an incoming call, and only then:
the `ringing` report and, if needed, the `chat_calls_mine()` read. Everything else still pauses.

**D21, the incoming call (direct chats).**
- **Desktop:** a card fixed at the top centre over everything (Telegram's web client): avatar, name,
  "is calling you…" or "Video call…", red Decline and green Accept. It sits in its own top layer above
  any open dialog, stays pressable while a dialog is open, and does not close that dialog. It is an
  alert dialog for screen readers and takes focus when it appears.
- **Phone (under 1024 px):** a full-screen incoming screen with a large avatar, name, status, and round
  Decline and Accept at the bottom.
- **Signals while it rings:** the ringtone (D27); vibration on Android where the browser allows it; the
  tab title alternating with "📞 {name} is calling…" while the tab is hidden; and the notification.
- **The notification:** "{name} is calling you", tagged with the call id, if the person allowed
  notifications. Where a service worker is registered (the live site), it is shown through the worker
  (`registration.showNotification`), because Android Chrome cannot use the page's `Notification`
  constructor. A small click handler is added to the generated worker through workbox `importScripts`;
  it focuses an open tab of the site, or opens the chat. Without a worker (local development), the
  constructor is used. The notification is closed by tag whenever ringing ends, for any reason.
- **Notification permission** is asked only on a press: from a "Turn on" line on the call screen (in a
  call or while the caller waits) and from the incoming card's own line. It is never asked on page
  load. A person who refused is not asked again.
- **Accept** takes the microphone first, and the camera too for a video call, through the existing
  microphone owner (D2). Only when the microphone is granted does it call `accept`. A refused
  microphone shows the existing "ask again" help on the card, with Decline still there, while it keeps
  ringing to the deadline. A refused camera on a video call accepts with the camera off and says so.
  A refused `accept` (the call ended, another device answered, the deadline passed) releases the
  microphone and closes the card with what happened.
- **Decline** calls `decline`, and the card closes at once.
- **Already in a call:** the card shows, and Accept reads "End and accept". It accepts the new call
  first, then leaves the old one (`hang_up` if it was a direct call). If the accept is refused, the old
  call stays as it was.
- **Several tabs or devices:** all ring. On any answer, decline, cancel or end, every other one stops
  within 3 seconds on the row update, and at the deadline in any case.
- **The ringing report:** each ringing tab whose copy of the row has no `rang_at` sends `ringing` once.
  The server makes the second and later ones a no-op.
- **iPhone and iPad** (D13's check, including an iPad that presents as a desktop): a notice-only card,
  "{name} is calling. Calls don't work on iPhone or iPad yet.", with Dismiss. There is no sound, no
  vibration, no notification and no ringing report, so the caller stays on "Calling…". The card closes
  when the call ends.
- **Sign-out, another account, or leaving the signed-in app:** everything above stops at once: the
  sound, the vibration, the title, and the notification by tag. A late reply for a call this tab no
  longer shows is ignored.

**D22, the caller's side (direct chats).** The direct chat's header shows Call (phone icon) and Video
call (camera icon).
- **The press:** it takes the microphone first (and the camera for video). A refusal shows the existing
  help on the call screen with Close, and nothing rings. Then it calls `chat_call_ring`.
- **While it rings**, the call screen shows:
  - the other person's avatar and name;
  - the status: "Calling…" until `rang_at` arrives, then "Ringing…";
  - for video, the caller's own camera as a local preview (no engine);
  - Mute, Camera and a red Cancel.
- **Answered:** the caller connects, shows "Connecting…" until the other person's media appears, then
  the timer.
- **Declined:** "Call declined" for 3 seconds, then the screen closes.
- **Busy:** "Busy" with Close.
- **No answer at the deadline:** "No answer", with Call again (same audio or video) and Close.
- **Refused at the start** (month used, rate, the sweep down): the refusal's own message from D8, with
  Close.
- **Every other way the caller leaves while it rings** (closing the tab, signing out, switching to
  another call, the strip's End call) sends `cancel` too; on page close it goes with `keepalive`. If it
  never arrives, the deadline ends the call.
- **Cancel and End call close the screen at once.** The request is sent after the close and retried
  once on a network failure; the server's deadline (ringing) or D23's alone rule (answered) ends the call
  if both fail.

**D23, ending a direct call.** (Changed 2026-11-26, founder decisions 1 and 2 above: the other person
is now told "The call has ended.", and a transcript started in the call stops with it.) End call calls `hang_up`, which ends the call for both, as in Telegram.
The other person's tab leaves the engine as soon as it sees the ended row, and stops publishing. D8's
end message is not shown for `hung_up`: Telegram plays a short tone and closes. An answered direct call
in which one person has been alone in the engine for 60 seconds (the other's tab crashed or lost its
network) is ended by the sweep as `hung_up`, not by D4's 5-minute `alone` rule, which stays for groups.
(The silent close in this paragraph is superseded by the 2026-11-26 change above: the end tone plays and the other person
sees "The call has ended."; an hour or budget end keeps D8's message with OK.)
The engine room is deleted by the sweep's orphan step, as for any ended call.

**D24, the call screen. This replaces D8's panel under the chat header; D8's bar becomes the strip
below.** While a call is open (ringing, connecting or connected), it fills the window above every page,
the app header included.
(Superseded in part by the founder's 2026-11-26 changes, Founder decisions 1 to 3 above (review round 42, Codex 4): the
controls are Mute, Camera, Transcribe, Chat, then End call or Leave, so Transcribe is one press from the call screen and
no longer goes through Chat; a normal hang-up plays the end tone and tells the other person "The call has ended." The
rest of D24 stands.)
- **Top:** Minimise (chevron down, top left), the chat's name, the status or timer, and the
  transcribing line (D10, unchanged in content).
- **Middle, direct:** the other person large (their video, or their avatar with a speaking ring when the
  camera is off), and the self-view small at the bottom right when the camera is on.
- **Middle, groups:** the proof page's grid.
- **Bottom, centred:** Mute, Camera, Chat, a gap, then the red End call (direct) or Leave (group,
  event). Buttons are at least 44 px. The Chat button shows a dot when a message arrives while the chat
  is not shown.
- **Desktop (1024 px and wider):** Chat opens a right-hand panel of about 360 px, closed by default:
  that chat's messages, composer and transcript bar. Start transcribing is therefore two presses from
  the call screen (Chat, then the transcript bar). D2 still holds inside the panel: the composer's
  dictation and voice-note buttons are hidden during the call. While the panel shows the call's chat,
  the page underneath does not read that chat's call or transcription state a second time.
- **Phone:** Chat minimises the call and opens the chat, with the strip on top.
- **End messages:** D8's messages for an abnormal end (taken over, removed, the hour, the month used,
  alone, connection lost) and the pass refusals show on the call screen, with OK. A normal hang-up
  shows none (D23).
- **Minimised** (Minimise, Back on a phone, or any navigation): a green strip at the top of every page
  with the chat's name, the timer, Mute and End call or Leave. Tapping the name returns to the call
  screen. It keeps D8's place rules: it is in normal flow and never covers the transcript bar at 375
  and 320 px. While the call reconnects, the strip shows "Reconnecting…" and keeps End call or Leave.
- **The chat header:**
  - direct chats: Call and Video call;
  - group and event chats with no call running: one Call button, which starts an audio call that
    rings nobody;
  - with a call running that I am in: "Return to call";
  - with a call running in another chat that I am in: the chat's Call or Join reads "Switch to this
    call", as today.
- **Read state:** while the call screen covers a page that shows the call's chat, that page counts as
  not visible, so messages arriving during the call stay unread until the Chat panel or the chat is
  shown. The side panel and the page do not both mark the chat read.
- **The transcript bar and capture:** the no-cover rule (D8) applies to the strip and the Chat view.
  While capture runs, the call screen's top bar shows the recording line with Stop, so the person
  capturing keeps their control.
- **Wake lock:** the call screen asks for a screen wake lock where the browser has it, and lets it go
  when the call ends.

| Control | Ringing (caller) | Connecting / connected | Strip |
|---|---|---|---|
| Mute | yes | yes | yes |
| Camera | yes | yes | no |
| Chat | no | yes | no (tap the strip) |
| Cancel / End call / Leave (red) | Cancel | End call or Leave | End call or Leave |
| Minimise | yes | yes | n/a |

**D25, groups and events: no ring.**
- Starting a call rings nobody. The pass flow is today's.
- While a call runs that I am not in, a bar under the chat header reads "Call in progress · {n} in
  call · Join", where {n} is `people`. Until the first sweep has counted anyone, it reads "Call in
  progress · Join".
- `people` is the number of distinct people the sweep saw connected in its last run. The sweep writes
  it only when it changed, so it can lag by up to a minute plus any run the sweep skips.
- The chat list marks a chat with a running call I may see with a small green phone icon, for direct
  chats too (an answered call). It comes from D20's read and live events, and goes when the call ends,
  or the chat leaves my list.

**D26, call lines in the chat.** The server writes the line in the same transaction as the event it
records: in `_chat_call_end` for an end, and in the pass function for a group call's start. The line is
a `chat_messages` row:
- **Kinds:** `system_kind` gains `call` (does not count as unread) and `call_unread` (counts as unread).
  The chat list's unread count skips `call`. Its preview shows a call line in the reader's wording.
- **Author:** the caller (direct) or the starter (group start), so a person's own lines never count as
  unread for them, and erasure (P1631) treats the line like any other message of that person. A group's
  end line has no author.
- **Body:** a small JSON object with no person ids: `{"o": outcome, "s": seconds, "v": video, "c": call id}`.
  The client words it per reader. The call id lets the server find a group's start line again.
- **One unread rule in both places:** the chat list's count on the server (`get_my_chats`) and the
  live count in the browser (`chat-refetch.ts`) both skip `call` lines, from one shared definition
  each side tests.
- **Every end writes its line:** every path that ends a call goes through `_chat_call_end`, including
  the sweep's start step, which today ends hour-old calls with its own update.
- **List order:** a call line moves the chat up the list, as other system lines do (it sets the chat's
  last-message time).
- **No message actions:** a call line cannot be forwarded, quoted, replied to or reacted to.
- **Skipped:** no line when the chat no longer exists. A group call that no one ever connected to
  (a failed engine step, a press and leave) writes no end line, whatever ended it, and its start line is
  deleted in the same transaction.

| Outcome | Kind | Caller sees | Person called sees |
|---|---|---|---|
| answered, then any end | `call` | Outgoing call · {duration} | Incoming call · {duration} |
| `declined` | `call` | Call declined | Declined call |
| `cancelled` | `call_unread` | Cancelled call | Missed call |
| `missed` | `call_unread` | No answer | Missed call |
| `busy` | `call_unread` | Busy | Missed call |
| group start | `call_unread` | You started a call | {name} started a call |
| group end | `call` | Call ended · {duration} | Call ended · {duration} |

- **Duration:** answered to end for direct calls, start to end for group calls. Under a minute it shows
  seconds ("14 sec"); otherwise whole minutes, rounded down ("12 min"), as in Telegram.
- **The icon:** each line shows a phone or camera icon from `v`, red for a missed call.
- **Pressing a direct line** calls back (the same audio or video), as in Telegram. A group line does
  nothing.

**D27, sounds.** All are made in the browser with Web Audio: no files, no licences.

| Sound | Plays | Stops |
|---|---|---|
| Ringtone (person called) | while the incoming card or screen shows, not on iPhone or iPad | on any exit from ringing, sign-out, or the deadline |
| Ringback (caller) | from `rang_at` (Ringing…) | on any exit from ringing |
| End tone (both) | once, when a connected call ends | — |

Browsers may hold back sound until the person has pressed something on the page; the other signals
still show (Risks). Vibration needs an earlier press on the page and a visible tab, so it is a bonus,
not a signal to rely on. The tones are scheduled on the audio clock, not on page timers, so a hidden
tab does not stall them. The call's own sound keeps D8's "Turn on sound" help.

**D28, wording.** Every new label is drafted in the UI Contract below and marked `[copy]` until the
founder approves it on one page, with screenshots of each state at desktop, 375 and 320 px. The build
does not wait for the approval; the release does (the wording criterion).

**Review of the first draft (2026-11-25).** Each finding below was checked against the code before
it changed the design.

| Finding | Reviewers | Checked | Where it went |
|---|---|---|---|
| The caller joined the engine before anyone answered | Codex, Gemini | yes (D17 of the draft) | D17, D18: ring first, connect after Accept |
| Row access does not check the founder list or the chat's switch, so an incoming event can reach a person not offered calls | GLM, Codex, Gemini | yes (`chat_calls_select`) | D17 refuses to ring them; D20's read applies the same rules |
| Unread counts every message not by the reader, call lines included | Gemini | yes (`get_my_chats` unread subquery) | D26: two kinds, the unread rule skips `call` |
| A deleted chat's call event is dropped, so a card could ring on | Gemini | yes (`chat-calls.ts:106`) | D20 |
| The callee had no deadline of its own | Gemini, Codex | yes | D19 |
| The end reasons are a CHECK and a client list | GLM | yes | D15 |
| The camera criterion contradicted the incoming design | GLM, Gemini | yes | Accept criterion |
| iPad was not named | GLM, Codex | yes | D21 |
| Both pressing Call, busy, two devices accepting, stale requests | Codex, Gemini | design gaps | D16, D17, D18 |
| Android needs the service worker for notifications | Codex | yes (`vite.config.ts` generates the worker; dev has none) | D21 |
| Duration from the start, and sub-minute calls | Gemini | yes | D26 |
| Earlier criteria left contradicting the new screen | Gemini | yes | Call experience criteria, first paragraph |
| The browser's live unread count also counts every line not by the reader | Opus | yes (`chat-refetch.ts:46`) | D26 |
| The sweep's start step ends hour-old calls without the shared end function | Opus | yes (round 3, `chat_call_sweep_begin`) | D26 |
| A refund after an engine failure would write false lines | Opus | yes (`chat_call_refund_pass`) | D18, D26 |
| A late Accept after Cancel would start a new call, reversed | Opus | yes (the pass function finds the call by chat) | D18 |
| The card is not pressable over an open dialog; read state under the call screen; capture's bar covered | Opus | design gaps | D21, D24 |

## UI Contract

Every string below is a draft for the founder's approval (D28). It stays marked `[copy]` in
`call-room-copy.ts` until he approves it.

| Where | Draft |
|---|---|
| Incoming, status | `is calling you…` / `Video call…` |
| Incoming, buttons | `Accept` · `Decline` · `End and accept` (already in a call) |
| Incoming, refused | `The call has ended.` · `Answered on another device.` · `Microphone blocked. Allow it to answer.` |
| Incoming, iPhone and iPad | `{name} is calling. Calls don't work on iPhone or iPad yet.` · `Dismiss` |
| Notification | title `{name} is calling you`, body `Open Clarity to answer` |
| Tab title | `📞 {name} is calling…` |
| Caller status | `Calling…` → `Ringing…` → `Connecting…` → `mm:ss` |
| Caller outcomes | `Call declined` · `Busy` · `No answer` · `Call again` · `Close` · `Cancel` |
| Call screen | `Minimise` · `Chat` · `End call` (direct) · `Leave` (group) · `Reconnecting…` |
| Strip | `{chat name} · mm:ss` · `Tap to return` |
| Header | `Call` · `Video call` (icon buttons; labels for screen readers) · `Return to call` · `Switch to this call` |
| Group bar | `Call in progress · {n} in call` · `Call in progress` · `Join` |
| Chat lines | as in D26's table |
| Notifications offer (top of the chats list since 2026-11-26) | `Ring me when this tab is in the background` · `Turn on` · close `Not now` |
| Call ends | `The call has ended.` · `Transcript stopped with the call. It will appear in the chat.` |
| Call screen Transcribe | `Transcribe` · `Stop transcribing` · `{name} is transcribing` · `Join` |
| Only-while-open note | `Calls ring only while Clarity is open in a browser tab.` |

**Colours:** Accept and the strip green; Decline, Cancel, End call and Leave red. These are the
universal call colours (Telegram, every phone) and the one exception to the blue-action rule (P1529
G1), shown to the founder on the wording page. D8's blue-bordered Leave is superseded by this. Every
other control follows the design system.

## Invariants

- One microphone opening per tab: the call never opens its own microphone; it and capture each get
  a copy from the one owner (decisions.md 2026-11-17 [technical], P1688). The composer's microphone
  is settled before the room surface ships.
- No one's media reaches the engine except the founder's own test accounts until requirement 9
  (privacy) is done (P1688 Invariant).
- No call is offered on an iPhone in this delivery. Offering it later needs the iPhone cells of
  P1688's Decision Criteria 1 run and passed (P1688 Open Questions, answered 2026-11-16).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The step-one pass rests on an amended meter check, made after seeing data | ACCEPT | Recorded in P1688 and decisions.md 2026-11-18 and 2026-11-19; one phone, one browser, a synthetic voice |
| Transcript quality and echo with a call on are unmeasured | MITIGATE | P1688 Decision Criteria 3 and 4 must pass, or the founder accepts the recorded result, before calls open |
| Ending capture on the phone times out during a call | MITIGATE | Requirement 8 |
| The free allowance is one cap shared by every free project | MITIGATE | The live site's account holds only the live project; the test project is on a separate account |
| The minute and data counters are estimates, not bounds | MITIGATE | D5: weekly comparison with the account's usage page; the 90% margin widens if they differ |
| What the engine does to running calls at its own cap, and whether its month is the calendar month | ACCEPT | Unverified; our lines at 90% stop calls first; recorded when the live account exists |
| A reconnecting client re-creates a deleted room with a refreshed pass | MITIGATE | D4 deletes rooms with no unended row for 15 minutes after the last call or pass; an idle sweep every 15 minutes reaps one recreated later; the refreshed pass's lifetime is unverified and measured in the room build |
| The sweep stops while a call runs: no server end for running calls | ACCEPT | New passes are refused after 3 minutes; each open tab stops at 65 minutes; the daily health check reports a stale sweep while a call runs |
| A call row stays unended while its engine room is gone (a delete that the row update did not follow) | ACCEPT | Self-heals: the empty rule ends it about 4 minutes later (2 minutes of grace, 2 running); a pass in that window joins a room the engine recreates and the sweep then reaps it |
| Many accounts together use the month's pool | ACCEPT | Per-person limits bound one account; accounts need a verified email; monitored at the weekly comparison |
| The engine's own pass refresh may outlive our 5-minute pass, and a refreshed connection may lose the `session` attribute the sweep checks (review round 3, Opus M-1) | MITIGATE | Unverified. Measured in the room build against the test engine: a connection held past 5 minutes, then a forced reconnect; if the attribute is lost, the sweep would remove a legitimate person, so the build waits on this result |
| A connection that starts and ends between two sweep runs is never seen, so never metered; a removed-and-reconnecting person is never credited | ACCEPT | Bounded by the rate rule (6 passes per 5 minutes) and the 5-minute pass; the weekly comparison with the account's usage page catches drift |
| A slow engine can outlast the 55-second sweep lease, so two runs may overlap | ACCEPT | Each database step re-checks the lease and refuses a lost one; an overlapping run's engine calls are idempotent (remove, delete). Since review round 19 (Opus L4) each run handles the running calls in a fresh random order, so a run that overruns never skips the same calls every minute |
| A person removed by identity may be re-joining at that moment and lose the new connection too | ACCEPT | They are shown the removal and can join again with a new pass if allowed |
| The 8-person cap is checked when a pass is issued, not as people connect | MITIGATE | The engine room is created with the same cap; a room re-created by a reconnect has the engine's default cap until the sweep reaps it (unverified whether a later create resets it) |
| A call whose room the engine cannot list keeps the sweep from succeeding, so new passes everywhere are refused after 3 minutes | ACCEPT | Fail closed on purpose; the sweep's begin step ends such a call 2 minutes past its hour without the engine, and the orphan step then deletes its room |
| Minutes used while the sweep is down, or in a call ended by the sweep's first step past its hour, are not credited (review round 3, Gemini F-03) | ACCEPT | Passes are refused after 3 minutes of a stopped sweep and each tab stops at 65 minutes, so the gap is bounded; the weekly comparison with the account's usage page catches drift |
| A realtime call event for a chat the reader can no longer see may arrive after the chat is deleted (review round 3, Gemini F-05) | ACCEPT | The client ignores a row with no chat; the row carries no content beyond times and an end reason |
| A switch waiting on the old call's leave, when another account signs in during the moment before this tab re-renders, can ask for a pass with the new person's sign-in (review round 16, Opus M1) | ACCEPT | Narrow: the press must be under 3 seconds old and the sign-in must land in that gap. The unmount guards now run in the commit that remounts the call layer, which closes the gap after the render. Before it, the server still checks that the new person is a member of the chat, and the sweep ends a call nobody joins. Binding the pass to the person who pressed is the follow-up if this is ever seen |
| The sweep's last success is recorded even when it changed nothing (review round 3, GLM 4) | ACCEPT | It only proves the path works end to end, which is what the fail-closed check needs |
| Old passes and ended calls are pruned only by a run that succeeds (review round 3, GLM 5) | ACCEPT | A stopped sweep refuses new passes, so the tables stop growing with it |
| One room that the engine will not list or delete refuses every pass on the account for up to about an hour, and longer if deleting that same room keeps failing (review round 3, Opus M-2) | ACCEPT | Fail closed on purpose; begin ends the call 2 minutes past its hour without the engine; a room that cannot be deleted is an engine outage, seen as `sweep_down` in the founder's checks |
| A second account can keep a person's call from ending as alone by taking a pass every 2 minutes (review round 3, Opus L6) | ACCEPT | Bounded by the hour, the rate rule and that account's own month share; the second account must be a chat member |
| While the engine keeps failing, each failed pass still makes and ends a call row and its events in the chat (review round 3, Opus L-a, after the round-4 fix) | ACCEPT | The pass row is kept, so the rate rule caps it at 6 per person per 5 minutes |
| A connection that spans the start of a month counts toward the old month's per-person share, while the month counter credits the new month (review round 5, Gemini 3) | ACCEPT | Bounded by the call's hour per connection; the account lines use the counter, not the share |
| The sweep decides removal before crediting the run's minutes, so a person crossing their share is removed one run (about a minute) late, with the general removal message (review round 5, Gemini 4, Opus L2) | ACCEPT | The 10% margin on every line absorbs one run's minutes |
| The sweep's lease check read the transaction's start time, so a lease that ran out while the run waited for the pass lock still passed (review round 5 Opus L1, round 6 Gemini 2) | MITIGATE | Fixed: migration `20261124063113` checks against the wall clock; dry-run on TEST showed the lapsed lease passing before and refused after |
| An outage of the call-offer read hides the Call button instead of explaining (review round 5, GLM 5, Opus) | ACCEPT | No dead control; the read is logged; a refused or failed press says why |
| The Call button's offer is read when the chat opens; a change to the founder list or the chat's switch shows only on the next open (review round 5, GLM 3) | ACCEPT | The server decides every pass, so a stale button gets a refusal with its reason |
| Untested in automated runs: the idle scheduler's 3-minute retry timing, `chat_call_offered`'s `55000` answer, and the deploy-time foreign-key assertion (review round 5) | ACCEPT | The first two are checked by reading only, never by a run; the assertion runs at every deploy and fails the migration loudly |
| Pressing Leave while a call is still joining can leave a call row that nobody joins: the pass may already be counted when the request is dropped (review round 6, Opus L1) | ACCEPT | The empty rule ends it within about 4 minutes; until then the chat may offer Join for an empty call, and joining it works |
| The integration test's sweep lease is set from the test machine's clock, not the database's (review round 6, Opus L4) | ACCEPT | Measured 2026-11-24: the database clock ran about 1.3 s ahead of the machine, inside the 5-second margin; the lease lasts 300 s, longer than any test that holds it |
| A malformed answer from the pass function counts the pass but cannot refund it (review round 6, Opus L2) | MITIGATE | Answered 503 `engine`, which the client does not retry, so no further passes are spent; transport errors stay retryable because the pass may not have been recorded |
| After that malformed answer, a call the pass just created stays open with nobody in it (review round 7, Opus L1) | ACCEPT | The empty rule ends it within about 2 minutes; until then the chat offers Join for it and it holds the chat's one call. A refund keyed on a call id read from an answer already known to be malformed was judged riskier than the wait |
| A chat deleted while its call runs: the call row loses its chat, so the people still in the call see the general end message, not the server's reason (review round 8, GLM 3) | ACCEPT | The row is readable only while linked to a chat the reader can see; the call still ends on time and the message still says it ended |
| A killed integration run can leave its sweep lease on shared TEST for up to 5 minutes, during which every TEST pass is refused as sweep down (review round 8, GLM 5) | ACCEPT | Test-only; the run's own cleanup releases it, and the lease expires by itself |
| The sweep handles running calls one after another, two requests each (the participant list, then the database step), so many running calls can outlast the 55-second lease (review round 10, Codex 1) | ACCEPT | At today's scale (founder-only calls, a few at once) a run takes about a second. The account cap of 90 places allows at most 90 one-person calls: 90 x 2 requests x about 0.3 s = 54 s, at the lease's edge. An overlap is already accepted above (each database step re-checks the lease; engine calls are idempotent). A run that outlasts its lease records no success, because the finish step matches the lease (review round 11, Gemini 4): if every run overruns, passes are refused after 3 minutes (fail closed), well before 90 calls are reached when engine answers are slow. Since review round 19 (Codex 1, metered-services rule 1) the database steps of a run are one request for all its calls (`chat_call_sweep_calls`, each call in its own subtransaction, so one call's error is reported for that call and stops no other). Still open: the engine's participant lists are read one call after another; revisit parallel engine calls before calls open beyond founder-only |
| Cameras are counted from the sweep's once-a-minute look, so a camera on for less than a minute between looks is not counted, and one seen is counted for the whole minute (review rounds 10 and 11, Codex 2) | ACCEPT | D5's numbers are estimates, not bounds, and the data line caps the estimate, not the real bytes. Worst case, every camera on for half of each minute and off at each look: in a three-person call 3 x 2 x 5 x 0.5 = 15 MB a minute goes uncounted; in an eight-person call 8 x 7 x 5 x 0.5 = 140 MB a minute, which would use the 5 GB margin in about 36 minutes. At founder-only scale (a few people, cameras rarely toggled) the margin and the weekly comparison with the account's usage page cover it. Revisit (count camera time from the engine's own events, or reserve for every connected camera-capable person) before calls open beyond founder-only |
| A pass is issued to a token whose login session has just ended (signed out elsewhere), until the token itself expires (review rounds 10 and 11, Codex 1/4) | CLOSED (measured) | The pass function verifies the token with the auth server, which also checks that the token's session still exists: on TEST a token refused nothing before sign-out and was refused `signed_out` (401) right after it (integration test 10, run 2026-11-24). The sweep still removes a participant whose session ends during a call |
| Review round 10 (Codex 3, 5, 6, 7) and round 8 (Gemini 4) | MITIGATE | Fixed, each with a test shown failing on a broken copy: a hidden tab reads the end reason and the transcribing line only once shown (rule 3); a chat read that answers after a newer event or read is dropped; the recorder releases a microphone granted after a call took it; a live-page start skipped while another was pending is checked again when it settles; explain-back stops its recording into the preview when a call starts |
| Review round 12 (Codex 1, 4, 6, 7, 8, 9, 10; Gemini 1, 4) | MITIGATE | Fixed, each with a test shown failing first (Codex 1 on TEST before its migration; the rest on a broken copy): a sweep that finishes after its lease ran out records no success and prunes nothing; a running row or read for a call this tab has seen end is ignored; two chat switches during one pending leave join only the last chat; a hidden tab makes no call-offer or running-call reads until shown, and a resync burst makes one read; a chat covered by a phone thread stops reading its transcribing line (the call bar reads it); the browser test removes its transcription rooms and checks the bar's label width and buttons; the meter test restores one month and reports a failed restore. Codex 2 and 3 repeat round 11's ACCEPTs (the camera arithmetic, 8 x 7 x 5 x 0.5 = 140 MB a minute, was re-checked); Gemini 2 and 6 are older recorder issues, filed to the task inbox |
| Review round 13 (Gemini 1, 2, 6; Codex 2, 4, 5, 6, 7, 8, 9; GLM 2, 3; Opus M1, M2, L4) | MITIGATE | Fixed, each with a test that failed first: Leave or signing out during a switch that is still waiting on the old call's leave no longer joins the new chat; a chat opened in a hidden tab makes no transcribing-line read until it is shown; the chat's Call button re-reads the running call on every resync, not only the first one (a regression from round 12); integration test 11 now checks a foreign lease, a failed run and pruning, uses a far-past lease so clock skew cannot pass it, and puts back only its own success time; test 5 stops on a failed meter read; the browser cleanup reports a failed room lookup; the room checks the 8px gap below the bar and that the bar has buttons; the cost budget is recounted. Disproved by experiment, no change: Codex 1 (the finish step could judge its lease before it holds the row lock). A two-session probe on TEST held the lock across the lease's expiry and the finish recorded no success; without the lock the same call recorded one. Gemini 3 falls with it. Dropped: GLM 1 (a double join), since join checks the call state that the first join sets at once. Accepted: Gemini 4 (the tab's set of ended calls is never trimmed; one id per call seen ending in one sign-in); Codex 3 repeats the round-10 sweep batching item; Opus L3 (an uncovered chat shows its last transcribing line for about one read); GLM 4 (the end message can show while another chat is open) goes to the founder's wording review. |
| Review round 14 (Gemini 1, 3, 4, 5; Codex 2, 3, 5, 6, 8; GLM 1, 2, 3, 6, 8; Opus M1, L3, L4) | MITIGATE | Fixed, each with a test that failed first: another account signing in to the same tab (a sign-in link opened while signed in never passes through signed out) now leaves the call, forgets its chat and end message, clears the known running calls and cancels a pending switch, and the chat's Call button asks again whether the call is offered to the new account; signing out cancels a pending switch in the same commit (a layout effect); a switch cancelled by Leave keeps a dismissed end message dismissed; a chat covered by a phone thread makes no running-call read, and reads once when uncovered (the offer read still ran while covered until round 15, Codex 2); no running-call read where the call is not offered; resyncs inside 2 seconds make one read now and one trailing read, so neither the tab-return burst doubles reads nor a reconnect is lost; integration test 11 seeds its old call only once it holds the lease; tests 8 and 8b report failed cleanup; the browser run names the bar's Return and Leave buttons at each width; the cost budget is recounted (sweep requests, join requests, running-call reads, orphan deletes). Mutation-checked: each new guard's removal fails its test. Dropped: Codex 4 (a scheduled sweep succeeding inside the test's one read: it needs a lease, an engine room list and a finish within that gap); Opus L5 (a scheduled sweep succeeding between test 11's phases: the gaps are milliseconds with no lease free for a run to finish, and a run taking the lease there makes the next hold fail loudly). Accepted: Gemini 2 (the first read of a chat opened hidden waits for the tab, as designed); Codex 7 (the visible poll has its own tests); GLM 7 (a fixed 3-second wait in the browser run, LOW); Opus L1 (before the sign-out commit at most one pass request is refused and the call hook ends that join); Opus L2 (no unit test can tell a layout effect from an effect here, since the test harness flushes both before a leave resolves); Opus L6 (the 8px gap is read from the wrapper's computed margin, not measured); Opus L7 (an uncovered chat shows its last transcribing line for about one read). Codex 1 repeats the round-10 sweep batching item; Codex 9 and GLM 5 (the Call control's styling) go to the founder's visual review. |
| Review round 15 (Opus H1, M1, L1, L2, L3; Gemini 1, 2, 3, 5; Codex 1, 2, 3, 4, 5, 6, 7; GLM 1, 2) | MITIGATE | Opus found that sign-out and another account do not re-render the call provider: the chat layer remounts it, so the round-13 and round-14 account guards never ran on that path, and a switch waiting on the old call's leave went on to join on the unmounted call hook, which could open the microphone with nothing on screen (rare: a sign-in in another window of the same browser within the leave's few seconds, with the tab visible). Fixed, each with a test that failed first and a mutation check: an unmounted call hook refuses to join; the provider's unmount cancels a pending switch; the provider keys on the session's person, never the cached profile; new tests mount the real chat layer for sign-out and another account (the bare-provider tests stay as unit tests); an account change on one provider also clears the end message and drops a pending read of it; Call does nothing while signed out; the offer read waits while a thread covers the chat, keeps a settled answer, and a failed read is tried again on the next resync; returning to the tab respects the 2-second gap; the gap uses a clock that never goes back; integration test 8 reads the sweep time once it holds the lease and restores it only while it is its own; test 11 re-takes the lease before reading its success time and keeps a real run's success; the browser run checks the room at 320 too and that Return and Leave are pressable there; the cost budget counts the test runs' fixture, polling and cleanup traffic, the retry bound and the cost of opening a chat. Disproved: GLM 1 (a trailing read in a hidden tab waits for the tab: the timer calls the same visibility check; pinned by a test); GLM 3 and 4 (the reads and leave named cannot reject: each data function returns null on error and the leave's release waits on settled steps). Accepted: Gemini 4 (uncovering reads once, as designed); Opus L4's remaining window (a scheduled run taking the expired lease in test 11 fails the test loudly, never passes it wrongly). Founder items: the Call control's and the bar's styling (Codex 9, GLM 5 and 6 of earlier rounds). |
| Review rounds 16 and 17 (round 16: Opus M1, L1, L2, L3; Gemini 2, 3. Round 17: Codex 1, 2, 3, 4; Gemini 2, 3, 5; GLM 5, 7; Opus M1, M2, L1, L3, L4) | MITIGATE | Fixed, each with a test that failed first and a mutation check: the unmount guards of the call hook and the provider run in the commit that unmounts (layout effects), so a leave or a pass that settles before the later cleanup no longer joins or asks for the microphone, and a join already under way stops at its next step; a failed offer read is retried when a covering thread closes as well as on resync, at most 3 times per chat and account, spaced about 0, 20 and 60 seconds with a random spread (metered-services rule 4), and only that chat's failed answer is cleared; integration test 8 marks its stale sweep time before writing it and forgets the mark only after the put-back worked; test 11 counts the success read straight after its own finish as its own and puts the old time back while it is unchanged, so a scheduled run that started and failed meanwhile cannot hide behind it. The commit check's stacked exception (decisions.md 2026-11-25) requires commits naming the base feature, past main and origin/main, finds feat/ and bare branch names, and a missing library no longer ends the whole check under macOS bash. Dropped, each with a counterexample: GLM 1 (unmuting re-enables the spare microphone copy, use-call.ts), GLM 3 (the data reads cannot reject: the Supabase client returns network errors as values, and the poll re-reads each tick), GLM 4 (a merged base is no longer in progress, so the check does not apply), GLM 8 (the commit-gap test asserts the remount), Gemini 4 of round 17 (the clear-only-the-match rule cannot be reached: the resync listener is removed once the failure clears; probed under a mutant), Gemini 1 of round 16 (the events collector has no stop). Known limits: test 11, a scheduled run that completes within one read; a Suspense boundary placed above the chat layer would run the unmount guards while still mounted (none exists, Opus L3); `/ship` does not refuse a stacked branch before its base, so P1688 ships first (Opus L2, filed). Founder items: Call control styling (GLM 6, Gemini 4 of round 16). Round 18 (Codex 1, 2, 3, 4, 5; Opus M1, L1, L2, L3, L5), fixed with a failing test or mutation check each: one offer read in flight per chat and account, and covering the chat keeps its answer, so hanging reads cannot exceed the 4-read bound; the retry waits use a clock that never goes back; test 11 fails loudly when its finish ran but the success time was never read; the stacked exception requires the base branch's tip to be its own non-merge commit naming it, finds branch names in any case or nesting, survives an unparsable library, is loaded next to the hook's script, and its canary runs in pre-commit. Recorded, not changed: Opus L4 (a join in flight when a Suspense boundary above re-suspends stays in 'joining'; no such boundary exists). Gemini and GLM did not run round 18 (the credential scan refused the prompt on a regular-expression line). |
| Review round 19 (Codex 1, 2, 3, 4, 5, 6, 8, 9, 10; Gemini 1, 5, 6; Opus L1, L2, L3, L4, L5) | MITIGATE | Fixed, each with a test that failed first or a control: the sweep's database steps are one request per run (a new batch function, dry-run on TEST in a rolled-back transaction as the service role, then applied), and the finish returns the success time it wrote, or nothing when it recorded none, so a run whose lease ran out answers not ok (the old finish is kept as a wrapper, so nothing is dropped); each run handles calls in a random order (Opus L4); an ended call removes each person before its room is deleted, since a removal also stops the engine's refreshed tokens and a delete does not (Opus L5, checked against LiveKit's docs: on LiveKit Cloud the removal holds for 10 minutes, longer than a refreshed token lasts); the offer answer is kept for the page per chat and account, so reopening or switching chats sends no new read and reads that hang cannot pile up (Opus L1, Gemini 1), and a read with no answer after 15 seconds is cancelled and counts as failed (Codex 5); the call bar shows its joining notice (Codex 8); the room's capture bar and call bar stick to the top as one stack (Codex 6); a composer recording stops when a call starts, now tested for both recorders (Codex 10); a browser test turns A's camera on and checks real video frames on both screens, then off (Codex 9); integration test 5 retries its meter restore and releases the sweep only once it worked (Codex 2); test 11 reads its own success time from the finish (Codex 3, 4) and logs the time it found on an unread finish (Gemini 6); database.md lists the new functions (Gemini 5). The stacked-canary check reads branch names by their full ref, so a tag spelled like a branch cannot hide it (Opus L2, committed on main with a case that fails on the old check). The branch no longer carries copies of that check: main has them (Opus L3). Known limits: if test 5's restore fails 6 times, the lease it holds lapses after 300 s and the test says what to put back by hand; a self-hosted engine does not block refreshed tokens after a removal, so there the minute sweep is the only enforcement (production uses LiveKit Cloud); a forged stub commit naming a feature can still pass the stacked check (Gemini 3: hooks prevent accidents, the ship review is the boundary). Founder items: the Call control's styling, the secondary pill or the borderless pill of the room link beside it (Codex 7, Gemini 2); whether a failed microphone retry should say so in its own words (Gemini 4: today the alert stays and the button returns to its first label, so nothing new is said; new wording is the founder's). |
| Review round 20 (Codex 1, 2, 3, 4, 5, 6, 8; Opus 2, 6, 7, 8, 9, 10, 11, 12; Gemini 7 of the second pass) | MITIGATE | Fixed, each with a test that fails when the fix is undone: the sweep stops starting room listings 30 seconds into a run, so calls listed in time are still decided and acted on and the rest go to the next run in its random order (Codex 1, Opus 1); a failed removal no longer skips the call's other removals and its room delete (Codex 2, Opus 3); a room whose call ended out of sight has its people removed before it is deleted, as at a call's end (Codex 3); the database gets at most 50 calls per request, so a request that runs into the per-request time limit loses only its own 50 and a request stays under Postgres's 64 cached subtransactions (Opus 2, Opus 11); a call the database's answer leaves out is now tested (Opus 9); a "no" to the offer read is kept 10 minutes, a "yes" for the page, so calls switched on show Call within 10 minutes without a reload (Opus 6; since round 21 also while the chat stays open); the stacked-canary check reads main and origin/main by their full refs too (Opus 7, two cases on main that fail on the old check); integration test 11 checks the finish wrote the time it returned (Opus 8); test 5 always puts the TEST month counter back, including from afterAll when the test stops partway (Codex 4); the camera test checks the other person's video keeps advancing, not one frame (Codex 5, Opus 12), and turns the camera off whatever happens (Codex 6); a source test keeps the two top bars in one sticky stack (Codex 8); database.md says the pass lock is held for a whole sweep request (Opus 10); Mute no longer carries a pressed state on top of a label that already says it (Gemini 7). Dropped, each checked: white buttons (the outline variant is blue-bordered, button.tsx); a call started while the live page records (the live page never renders the Call control); hiding a track after leaving (the SDK matches by media track); a repeated removal (the engine wrapper ignores not-found); the empty sticky wrapper (zero height); 40-pixel buttons (meet the rule). Known limits: the lease can lapse during the last request of an overlong run, which then answers not ok (Gemini 1); the offer answers are kept per chat for the page's life, a small entry each (Gemini 3); a person in a call across the month boundary is not charged those minutes against their own month share, each call being capped at an hour (Gemini, second pass 5); the finish treats a NULL ok or lease answer as success, and a repeated call id in one request keeps the last answer, neither reachable from sweep.ts (Opus 4, 5). Founder items: the call bar shows "In a call" and "Joining…" together while joining (Codex 7). |
| Review round 21 (Gemini 1, 3, 4, 5, 6; Codex 1 to 6; Opus 1, 2, 4, 5, 7, 8, 9) | MITIGATE | Fixed, each with a test that fails when the fix is undone: leftover rooms are emptied after the running calls are handled, never before, and none is started past 40 seconds into the run, so slow leftover rooms can no longer use up the listing time (Gemini 3, Codex 1, Opus 2); an ended call skips only the removals that worked, so a failed one is tried once more before the room is deleted (Opus 1); a "no" to calling is read again when its 10 minutes end while the chat stays open (Gemini 4, Codex 5); an answer resets the failed-read count, so failures hours apart cannot add up to the fourth that stops retries (Opus 4); the call bar shown on a page with no bar slot sits under the room recording bar instead of on top of it when both show (Opus 7). Test-only: the camera test waits for a camera still starting before turning it off and counts only shown frames (Gemini 6, Codex 3 and 6, Opus 8); afterAll waits up to 30 s for test 5's own month-counter write before putting the counter back, and leaves the sweep held off if that write never answers (Codex 2); a test helper clears its timer (Gemini 1). Text: the Requests and egress rows, two stale comments and the batch migration's header (Gemini 5, Codex 4, Opus 5 and 9). Dropped: Gemini 2 (one identity per room; a repeated removal is ignored), Gemini 8 (the layout change would fail the test loudly). Known limits: Opus 3 (a person who joins after the listing of an ended call is left to the next run's leftover-room pass), Opus's exotic items (a run outliving its lease in the removal phase; the canary guard reading only lower-case feature numbers, which predates this work) and the earlier NULL case in chat_call_sweep_complete, which the sweep never sends. For the founder: the Call control's styling (Gemini 7) and the Camera button's label changing as well as its pressed state (Codex 7, Opus 6). |
| Review round 22 (Gemini 1, 3, 4, 5; Opus 1, 2, 3, 4, 6, 7, 8) | MITIGATE | Fixed, each with a test that fails when the fix is undone: a run already past 40 seconds when its calls are done does not start the room list either (Gemini 1); leftover rooms left for the next run are logged, not counted as a failed run, since 3 minutes without a successful run refuses every join and rejoin and draining many ended rooms must not do that (Opus 7, which also fixes the unclear log line, Opus 6); on a page with no bar slot the call bar and the room recording bar stick together in one container, the call one holding the recording bar's slot, as the layout does (Gemini 3, Opus 5; round 21 had let the call bar scroll away); a "no" whose timer fires while a coarse clock still reads it as current waits again (Opus 3). New tests only: a lost batch answer still empties the ended call's room in the same run (Opus 1); the 40 seconds count from the run's start (Opus 2). Text: the failed-read bound, the log-line row and the offer file's header (Gemini 4, 5; Opus 4). Dropped: Gemini 2 (the check after the camera cleanup already fails if the camera is still on, and a failed test closes both browsers). Opus 8: the round-21 known limit Opus 3 is now mostly covered, since the same run's leftover-room pass empties a room whose call ended before 40 seconds. Codex did not run this round (usage limit). |
| Review round 23 (Gemini 3, 4; Opus 1, 2, 3, 6) | MITIGATE | Fixed, each with a test that fails when the fix is undone: round 22 skipped the whole leftover-room pass once a run was past 40 seconds, so if every run was slow, a person still connected to an ended call's room kept using engine minutes no meter counted while every run said ok (Opus 1); now every run handles at least one leftover room, in a random order so one slow room cannot take that turn every run (Opus 6), and the warning is written only when rooms are really left (Opus 2). Round 24 corrects the cost this row first gave: that one room could run the sweep past its lease on a slow engine, see the round-24 row. The re-read timer for a "no" waits at least 50 ms, so a clock in 100 ms steps cannot spin it (Gemini 3). The leftover-room line is a warning, not an error, and the log-lines row says so (Gemini 4; Opus 3). Dropped: Gemini 1 (the shared container uses the same position the recording bar's own fallback already used, so the recording bar does not move) and Gemini 2 as new (no bar on a page without the main layout leaves room for the notch or the offline strip; both fallbacks did this before). Known limits: Opus 4, on such pages the offline strip or a letter preview banner can cover the top of the call bar once scrolled, as it already covered the recording bar; Opus 5 (the call bar fallback also mounts signed out, with no visible effect); Opus 7 (a test that freezes the clock while advancing timers re-arms the timer without end; no real clock does). Codex did not run (usage limit). |
| Review round 24 (Gemini 1, 2, 3, 4; Opus 1, 3, 4) | MITIGATE | Fixed, each with a test that fails when the fix is undone: round 23's one leftover room a run could, on a slow engine, push the run past its 55-second lease, which records no success, so 3 such minutes refused every join (Gemini 1, Opus 1, reproduced by Opus with a fake database that enforces the lease); now no request of the leftover-room pass starts past 42 seconds, each giving up after 10, and a room cut off there is left for the next run. No rooms, no running-call lookup (Gemini 2). New tests pin the warning text and when it is written, and the default random order of leftover rooms (Gemini 4, Opus 3). Text: the requests and log-lines rows and the round-23 row's cost (Gemini 3, Opus 4). Known limits (corrected in round 25, Opus 1): a leftover room needs its people list, its removals and its delete all started before 42 seconds, and every later room its people list before 40, so on an engine slow every minute (from about 6 s a request, with calls ending near 30 s; corrected in round 26, Opus 2) leftover rooms can make no progress and wait, their people lists sent each run for nothing, with a warning each run, until the engine recovers (Opus 2); a run that overruns can pass the database's 50-second request timeout, recording nothing and corrupting nothing (Opus 5). Codex did not run (usage limit). |
| Review round 25 (Gemini 1, 2, 3; Opus 1, 2, 3, 4) | MITIGATE | The round-24 lease fix held under Opus's probe across engine speeds of 2 to 10 seconds a request and 240 minutes of random delays: no request of the leftover-room pass started at or past 42 seconds and no run ended past 52.1 seconds. Fixed: the warning after a room list that ended late counted rooms of running calls as waiting; it now says the rooms, live or not, are checked next run (Gemini 1, Opus 4). New tests, each failing when its fix is undone: an empty room whose people list ends late is not deleted that run (Opus 2; that check had no test, and without it runs reached 62 seconds); the time limit is checked against the engine's own request timeout, now one shared constant (Opus 3); a room with no call id is deleted without a running-call lookup, and left with a warning when listed late (Gemini 3). Text: an idle hour is 12 requests, not 17 (round 26, Gemini 2, Opus 5), with no room to look up (Gemini 2); the known limit is restated, since on a slow engine leftover rooms can stop draining sooner than round 24 said (Opus 1). Codex did not run (usage limit). |
| Review round 26 (Gemini 1, 2, 3; Opus 1, 2, 3, 4, 5, 6) | MITIGATE | The round-25 fixes held (Opus re-ran its undo checks and its lease probe: no run past its lease, the longest ending at 52.1 seconds). New tests, each failing when undone: every engine request carries a timeout of the shared 10 seconds, which the sweep's lease bound rests on (Opus 1); the two warnings for a run too slow to start or finish its leftover-room check are pinned word for word (Gemini 1, Opus 3). Text: the known limit restated with the stall from about 6 seconds a request and the 40-second limit for every room after the first (Opus 2); when those warnings are written (Opus 4); the log-lines row (Gemini 3, Opus 6); an idle hour is 12 requests plus the 4 calls to the function (Gemini 2, Opus 5). Not taken: Gemini 4, a code constant for the 55-second lease, since the database sets it and a copy would drift the same; the test names the migration line instead. Codex did not run (usage limit). |
| Review round 27 (Gemini 1, 2; Opus 1, 2) | MITIGATE | The round-26 fixes held (each undo check fails a test; the timeout cuts off a server that stalls mid-body). Fixed: the timeout test now sends all five engine requests, so a slower timeout on the people list or a removal, the two requests that start up to 42 seconds into a run, fails it (Gemini 1, Opus 1); the budget test names the migration that last defines the lease (Opus 2). Known limit: a late room list holding both rooms with and without a call id has no test of its own; its warning counts every listed room, as the code says (Gemini 2). Codex did not run (usage limit). |
| Review round 11 (Codex 4, 6, 7, 8; GLM 1, 4; Gemini 3) | MITIGATE | Fixed, each with a test shown failing on a broken copy: a microphone granted after the asking page has gone is released; a rejected recording start leaves no unhandled rejection and the skipped change is checked again; explain-back stays on its start step when the recording cannot start; an end event for another call no longer discards a pending chat read, and a read pending at sign-out cannot refill the cleared list; the call bar does not read the transcribing line while the call's own chat panel already does; the one-off read on returning to the tab runs once and its cancel holds |

**Non-Goals**
- Do NOT build the Listening Game integration here; it gets its own spec.
- Do NOT build breakouts or tables here; that waits on the founder decision above.
- Do NOT change capture's own rules (decisions.md 2026-10-02 [technical]), except as the founder's
  unplug decision directs.
- Do NOT offer calls on iPhone (see Invariants).
- Do NOT build these, which wait for a later spec (founder-approved list, 2026-11-25):
  - ringing a closed site through web push;
  - a floating mini-window (picture-in-picture);
  - decline with a text reply;
  - ringing small groups;
  - scheduled calls, raise hand, call rating;
  - a call history page.
- Do NOT add audio files: the sounds are made in the browser (D27).
- Do NOT build, in this release: a front and back camera switch, a "the other person is muted" mark, a
  weak-network notice, Accept and Decline buttons inside the notification, or a "who can call me"
  setting (Telegram has them; recorded as later work).

**Risks of the call experience (2026-11-25, revised after review)**

| Risk | Label | Note |
|---|---|---|
| Chrome holds back sound on a tab the person has not pressed anything on | ACCEPT | The card, the tab title, vibration and the notification still show. Recorded in the only-while-open note |
| A closed tab or a locked phone never rings | DEFER | Web push, a later spec. Even then Android Chrome shows a notification, not a ringing screen |
| A tab that misses the end (block, network loss) rings on | MITIGATE | Every tab stops at the server's deadline on its own (D19) and re-reads at resync (D20) |
| A hidden tab's timers are throttled, so its deadline fires late | MITIGATE | Chrome holds a hidden tab's timers to about once a minute at worst; the sweep ends the call server-side on its next run, and the row update closes the card |
| A call that rings on `/live`, `/transcribe` or an embed is not shown there | ACCEPT | The chat channel is off on those pages by design (`chat-provider.tsx:100`), and a person there is in a session. The caller gets No answer and the chat a Missed call line |
| The people count lags | ACCEPT | Written by the sweep once a minute, only when it changed |
| A call line written in the same transaction as the end slows the end | MITIGATE | One insert. The integration test times the end request |
| Call lines change the unread count wrongly | MITIGATE | Two kinds (D26); the unread rule skips `call`; tests for each outcome and viewer |
| The callee's notification click handler needs a change to the generated service worker | MITIGATE | One `importScripts` file; the build output is checked for it, and without a worker the page constructor is used |
| A hidden tab's realtime connection drops after a long time hidden | MITIGATE | Measured with a tab hidden 15 minutes and then a ring (criterion). If it fails, the realtime client's worker option is turned on |
| A person who misses the end stays in the engine alone until the sweep | ACCEPT | At most about two minutes for one person; the sweep removes everyone from an ended call's room |
| An iPhone or iPad tab looks like no tab to the caller, who waits on "Calling…" | ACCEPT | Calls are not on iPhone in this release (D13). Saying so to the caller would tell them the other person's device |
| Anyone in a direct chat can ring | MITIGATE | Block, plus the limit of three unanswered rings per 15 minutes (D17). A "who can call me" setting is deferred |
| Erasure misses call lines | MITIGATE | Lines are authored by the caller or starter, so the existing erasure (it blanks and deletes the person's own messages) covers them; the erasure test gains a call line |
| A caller could rewrite a call line ("Missed" into "Incoming call · 59 min"), or keep a group start line alive by editing or deleting it | MITIGATE | Review round 1 (Opus M1): the server refuses edit and delete on a call line |
| An answered call is hung up before a hidden caller's tab connects | MITIGATE | Review round 1 (Opus M2): the 60-second alone rule waits until 2 minutes after the answer. A caller whose tab stays hidden past about 3 minutes after the answer is still hung up (ACCEPT: the call screen asks for their tab, and the line says how long it lasted) |
| A ring past its deadline waits on the call engine to end | MITIGATE | Review round 1 (Opus M4): the sweep's start step ends it in the database, and ringing calls are not sent to the engine |
| A caller whose tab is hidden at the deadline sends one request to end the ring | ACCEPT | Review round 1 (Codex 10b): one bounded request per call; the sweep ends it anyway |
| A tab opened hidden while a call is already ringing does not show it until the tab is shown | ACCEPT | Review round 1: a hidden tab reads only on an incoming-call event (D7), and this call's event came before the tab opened. The caller gets No answer at the deadline |
| An event deleted during its group call leaves the Join bar until the next re-read | ACCEPT | Review round 1 (Codex 6 follow-up): pressing Join is refused by the server, and the bar goes at the next re-read |
| A modified client can reply to, forward or react to a call line | ACCEPT | Review round 1 (Opus L4): the app offers none of these. A reply thread under a group start line that is later removed becomes plain messages |
| A group call shorter than one sweep minute leaves no line, and its minutes are not counted | ACCEPT | Review round 1 (Opus L5): "connected" is what the sweep has seen; at most one minute per call is uncounted |
| Direct calls running when the ringing migration reached TEST were ended as missed | ACCEPT | Review round 1 (Opus L6): TEST only, already past; prod receives all P1711 migrations at once with no earlier calls |
| Rings can be repeated within the limits | ACCEPT | Review round 1 (Opus L7): six per 5 minutes overall and three unanswered per chat per 15 minutes; Block stops them |
| Removing a group start line is a delete, broadcast to subscribers | ACCEPT | Review round 1 (Opus L9): the broadcast carries only the message id. Members re-read the chat when a group call ends (Codex 16) |
| Call experience, review round 2 (Codex 2 to 7 and 9 to 14; Gemini 2, 3, 6, 7; Opus 1, 2; GLM 4) | MITIGATE | Fixed, each with a test that fails when the fix is undone: an Accept whose caller hung up before its answer arrived closes the card as ended and keeps a call already running (Codex 2); the call going out and the call coming in are cancelled separately, so a Decline no longer strands a ring of mine in "Calling…" or takes its microphone, and an Accept while my own ring is out takes that ring back (Codex 3); a second camera press while the camera opens does nothing, and a camera that opens after the ringing ended is stopped (Codex 4); a direct call ended at the hour or the month's limit shows its end message with OK, while a hang-up still closes quietly (Codex 5); Call pressed in the chat whose call is open returns to the call and opens no microphone (Codex 6); while hidden, only a live, unanswered ring from someone else is read at once, once per call, and anything else waits until the tab is shown (Codex 7); Mute pressed while the call connects is kept and the microphone is published muted (Codex 12); the group-end re-read happens once per call (Gemini 6); the resubscribe re-reads are tested, with an error status as control (Gemini 7, GLM 4). Fixed earlier in the round: Codex 9, 10, 11, 13, 14, Gemini 2, 3, Opus 1, 2. |
| Call experience, review round 2: accepted | ACCEPT | Codex 1: a join that crosses the end of one call and the answer of the next in the same chat can be given a pass for the newer call before the client drops it; the person is a member of that chat and could join that call anyway. Codex 8: an Accept that waits on the call's lock can be applied a moment after the deadline; the lock is held only by short ring and answer requests, and both tabs stop offering Accept at the server's deadline. Gemini 4: a ring past its deadline can make one sweep run look at the engine for nothing. Gemini 5: a person can ring two people from two tabs, each tab its own call; busy rings count toward the three-per-15-minutes limit (the anti-spam limit above, as GLM 9 also notes). |
| Call experience, review round 2: not taken | — | Disproved: Gemini 1 (a callee in an answered call gets "End and accept", D17, not Busy); GLM 1 (the start line is always written with `v` false, so the delete matches it); GLM 3 (a hidden tab re-reads the chat when shown, `chat-provider.tsx`); GLM 7 (a busy ring shows the person called a Missed call line, D26, as designed). Dropped: GLM 2, 5, 6, 8 (no failure on any shape this code produces). |
| Call experience, review round 3 (Gemini 1, 3, 5, 6, 7, 8, 9; GLM 3; Opus 1 to 7, 9, 11) | MITIGATE | Fixed, each with a test that fails when the fix is undone (the database ones checked in a rolled-back run on TEST, with a run of the old functions as control): a new direct call accepted in a chat whose last call is still leaving, or a different call in the chat I am in, leaves that call and joins the new one (Opus 1); Call pressed in a chat whose call is still leaving rings (Opus 2); an Unmute pressed while connecting is kept (Opus 3); a Mute chosen on a ring that was never answered does not carry into the next call I accept (Opus 4); a video Accept that does not go ahead while my audio ring is out stops the camera it opened, and my call stays audio (Opus 5); Close on No answer, when the late reply says answered, hangs that call up (Opus 6); a cancelled ring whose reply comes back answered is taken back (Opus 7); a direct chat with one side erased lets nobody else act on its calls (Opus 9); a group call started while a direct video call connects does not turn the camera on (Opus 11); the sweep ends hour-overdue calls only under the shared lock (Gemini 1); a call line never moves the chat's time back past a message sent at the same moment (Gemini 3); Call in the chat of a call I answered opens nothing (Gemini 5); a video call that connects turns the camera on once and lets the held camera go (Gemini 6, GLM 3); a camera refusal is shown only for the ring still on screen (Gemini 7); a ringing call read while hidden is read once (Gemini 8); presses of Mute around the publish leave the published track on the last choice (Gemini 9). |
| Call experience, review round 3: accepted | ACCEPT | Gemini 2, Opus 10: when both press Call, or on Accept, the answering person's own pass limits are checked only when they join, so a person past them sees the call close quietly with an "Outgoing call" line of 0 seconds; it needs a person past the 6-per-5-minutes rate or their monthly share. Gemini 4: if the server ends a direct call before this tab's pass arrives, the end shows without its reason. Gemini 8 (second point): a read that fails while hidden is not retried until the tab is shown, which re-reads anyway. Opus 8: a device clock 45 seconds or more ahead can hide the incoming card; devices set their clocks from the network. Opus 12: an end learned only from a re-read after a dropped connection closes without its reason. GLM 2: while my ring is going out, Call in another chat does nothing; one ring goes out at a time, and the ring screen covers the chat. |
| Call experience, review round 3: not taken | — | Disproved: GLM 1 (an Accept and a Call taking the microphone at once share one stream; the second grant is stopped, `takeMedia`). Dropped: GLM 4 (a busy row's ring deadline is never read once the row has ended; the callee's Missed call line is D26 as designed). Codex did not run this round (out of quota). |
| Call experience, review round 4 (Gemini 1, 3, 5, 6; visual QA) | MITIGATE | Fixed, each with a test that fails when the fix is undone: ending an answered direct call whose join is still waiting (a hidden tab, or a group call taking over) lets the microphone and camera go (Gemini 1); Close pressed while a last-moment answer takes the microphone again ends that call for both, and a camera turned on while ringing is on when such an answer connects (Gemini 3); a ring of theirs answered for me by a Call I cancelled closes its incoming card from the reply itself, not only from the chat channel (Gemini 5); the held-media step no longer re-runs on every Mute (Gemini 6, its two unread inputs stay as the Opus 3 test's observable). The call bar keeps its timer when a long name is cut at 320 (visual QA; an E2E check at 1280, 375 and 320 that the timer ends inside the label). |
| Call experience, review round 4: accepted | ACCEPT | Gemini 4: a camera turned off on my ring in the moment an Accept of another call is refused comes back on when my ring is answered; it needs the press inside the Accept's reply. GLM 2: Call in the chat of a call I answered and am still connecting to opens that call's screen and stops a dictation, which the call already stopped when it started. GLM 3: the sweep's lock check runs once, so a call crossing its hour in that instant is ended by the next sweep. GLM 5: the round-3 database fixes are checked by a rolled-back run on TEST with a control (recorded above), not by a test in the suite. Visual QA: the camera control is white while the camera is off (Telegram's convention for an active control, red being End call's), labels are icon-only on phones as in Meet, and the iPhone notice covers the chat header while the call rings; all three are [FOUNDER DECISION: call screen styling]. The room page findings (Join room before consent, See your transcript, Back beside Session ended) are on pages this work does not change. |
| Call experience, review round 4: not taken | — | Disproved: Gemini 2 (an Accept still in flight always reaches the give-back when the server refuses it, and a refused microphone stops before any camera opens), Gemini 7 (the call line's time uses GREATEST, and the line's delete path locks the chat first), Gemini 8 (`_chat_call_may` refuses a NULL person, so a ring in a chat whose other side is erased is refused), GLM 1 (`hangUpDirect` is called only by Leave and by a group call's start, and both leave the engine themselves). GLM 4: the use-call paths it names have tests (`p1688-use-call.test.ts`: the Gemini 9 presses, the call_over pass, endedByServer). Codex did not run this round (out of quota). |
| Call experience, review round 5m and its coverage review (Gemini F1; Codex 1 to 4; Opus R1 to R3; Gemini 5) | MITIGATE | Fixed, each with a test that fails when the fix is undone: a call handed on to a newer ring is applied from its reply, its hang-up is owed so a page close still sends it, and of two handed on the newer is kept (Opus R1 to R3, Codex 1); the handed-on call waits for a shown tab and every cleanup ends it (Codex 4, Gemini F1). Server (migration `20261125232044`, rolled-back run on TEST with the old function as control, then applied): the person called hanging up a call still ringing ends it as declined, or missed after its deadline, so the hang-up a sign-out sends for an Accept still out cannot be overtaken by that Accept (Codex 1, Gemini 5; integration test 13e). Call and Accept do nothing while a sign-out is under way, from the first step to the end of the sign-out request (Gemini 5). Test 13d now dates the newer pass before the older one, so only the order they were written in passes it (Codex 2); test 13c checks the reply carries the server clock (Codex 3); the log-line count is recounted (Codex 4). |
| Call experience, review round 5m: accepted | ACCEPT | A sign-out on one device with an Accept still out declines the call, so the person's other device can no longer answer it: the person chose to leave while answering. A Call pressed in another tab of the same browser during a sign-out is not blocked (the mark is per tab) and is ended by the ring deadline (D19). Gemini 3: test 13d's cleanup can leave a call running on TEST only after the test has already failed mid-way; the sweep ends it. Gemini 6: an Accept whose call is removed by the chat channel, not ended, waits for its own deadline before it is dropped; the timer does nothing else, and that deadline bounds it. |
| Call experience, review round 5n (Codex 1 to 3; Gemini 1 to 4; Opus 1 to 4) | MITIGATE | Fixed, each with a test that fails when the fix is undone (mutation run for each): an account change in another tab ends a ring whose request is still out, once its reply names the call (Codex 1); of two calls left to a new ring the newer is kept, whichever reply comes last (Codex 2, Gemini 4); a retry stops once a sign-out from this tab has begun, and from a hidden tab waits until the tab is shown (Codex 3, Gemini 2 and 3); a handed-on hang-up stops retrying once a page close or an account change has taken it (Gemini 2); a page close cancels a call that may still ring without also sending a hang-up the server refuses (Gemini 1). Server (migration `20261125234241`, rolled-back run on TEST with the old function as control, then applied; integration test 13e now expects `missed`): the person called hanging up a ringing call always ends it as missed (Opus 1, 4). Decline while its Accept is out sends the decline first and hangs up only if the decline did not end the call, so the caller reads "Call declined", not "No answer" (Opus 1; unit test p1711-accept-round5g "dropped by Decline" changed to match, flagged to the founder). The sign-out mark is bounded at 10 seconds (Opus 2). A group or event Join does nothing during a sign-out (Opus 3). |
| Call experience, review round 5n: accepted | ACCEPT | GLM 1: a page closed while a ring request is still out cannot end that ring, since its reply never arrives; the ring deadline ends it (D19). A Decline pressed during a sign-out sends nothing, and the ring deadline ends the call as missed. A failed Accept ends the call as missed, so the person's other devices stop ringing: the person did press Accept. A sign-out that hangs counts as under way for 10 seconds at most; after that Call works again in a login that may still be deleted, and the ring deadline bounds what it leaves. A hidden tab's retry waits until the tab is shown, unless a page close or a sign-out takes it first. An account change in another tab is noticed only when this tab's provider remounts. |
| Call experience, review round 5n: not taken | — | Disproved: Gemini 7 (every reader of the rejoined call is gated on the direct call being that call, and a connect always overwrites it). |
| Call experience, review round 5o (Gemini 1, 3, 4; Codex 2, 6; Opus 1, 2, 5, 8) | MITIGATE | Fixed, each with a test that fails when the fix is undone (mutation run for each): a Decline pressed while its Accept is out keeps the call owed until the decline's reply, so a page close or a sign-out in that window still hangs up a call the server may have taken (Gemini 1); End call's hang-up, and those of a join that failed and of a switch to another call, are owed until their reply, so a sign-out, a page close or an account change during the backoff sends them (Codex 2; Opus 1 and 2 found the same three hang-ups, from a hidden tab and from a sign-out; End call and the failed join each have a test, the switch shares the same helper). A Decline's retry stops when the account changes, so it never goes out in the next account's name (Gemini 3, Opus 8; every other retry already stopped on an account change, because the account cleanup takes what is owed or ending). The two sign-out checks on a retry each have a test that only that check decides: a sign-out that begins and settles within the backoff, and a request started while a sign-out is under way (Opus 5). The request count below now includes test 13e and 13d's pass read and backdate (Gemini 4, Codex 6). |
| Call experience, review round 5o: accepted | ACCEPT | Codex 1: an Accept and the Decline after it both left with no reply while the page stays open: nothing hangs the call up from this tab, since no request has a deadline of its own; the server's alone rule (D23) ends it after 5 minutes, and the caller can press End. A hang-up sent in parallel would wait on the same network. Codex 3: a newer call is told from an older one by `started_at`, which is set when its request began, so two rings from one person in one chat, a call ending between them inside the lock wait, could compare in the wrong order; the client sends one ring at a time but for a stale one, so this needs two requests racing within milliseconds. Codex 4: a page close while a withdrawal's cancel is out sends the cancel and a hang-up; the hang-up is needed when that call is one my ring answered (both pressed Call), where the cancel is refused, and the page close cannot tell the two apart, so a plain ring pays one refused request (one database error line). GLM 2: a Decline refused because the server took the Accept sends a second hang-up beside the Accept's own; the second finds the call ended and writes no error line. GLM 3, Opus 7: the sign-out guard on Call, Accept and Join (and a group or event start) is read at the press; a request already past it ends through the reply handling and the sign-out steps. Gemini 2: a retry waiting for a hidden tab to be shown holds one page listener until the tab is shown or the page closes, one per failed request. Opus 3: a Decline whose decline fails twice, or a page close or a sign-out while it is out, ends a call still ringing as missed, so the caller reads "No answer"; it is still ended, and the person's other devices stop ringing. Opus 4: a sign-out that hangs past 10 seconds lets an Accept work again; if the sign-out then completes, its hang-up is refused, and the caller is left in an answered call with nobody until the alone rule ends it after 5 minutes. Opus 6: the same pair as Codex 4. |
| Call experience, review round 5o: [FOUNDER DECISION: metered rule 3] | — | Codex 5: Call, then Cancel before the ring request's reply, then the tab hidden: when the reply comes, the cancel goes at once from the hidden tab (one request, no retry while hidden). Kept so (recommended) because holding it keeps the other person's phone ringing for a call the caller ended, up to the 45-second deadline, and lets them answer it; the alternative waits until the tab is shown. Same shape as the deadline's one request, accepted in review round 1 (Codex 10b). Review round 5p (Codex 1) found a second case of the same shape, covered by the same decision: End and accept, then the tab hidden before the Accept's reply; when the reply comes, the old call's hang-up goes at once from the hidden tab (one request; its retry waits until the tab is shown). Holding it would keep the other person in a call the person ended, until the tab is shown. Review round 5q (Codex 1) found a third: the deadline's expiry goes from a hidden tab (accepted above), the other person answers as it crosses, and the caller has already closed No answer; the reply's follow-up hang-up goes at once from the hidden tab (one request; its retry waits until shown). Holding it would leave the other person connecting alone to a caller who is gone. Review round 5r (Gemini 3): the same holds for a Cancel whose reply, landing in a hidden tab, says the other person answered (or that it is no longer the caller's to cancel): its follow-up hang-up goes at once. The decision is one rule, not a list: a request that completes the person's own press, or the deadline, goes at once when its reply lands in a hidden tab, and only its retry waits until the tab is shown. Review round 5s (Gemini 2) found a second kind, there since round 1: the ringing report. A hidden tab that rings (it shows the notification, as designed) sends `ringing` once, so the caller reads "Ringing…" while the person's device rings; 1 request per ringing tab, the second and later no-ops on the server. Kept so (recommended), because holding it would leave the caller on "Calling…" exactly when the person is being notified; the alternative sends it when the tab is shown. Review round 5s (Codex 2) found a third: a call that was answered and whose join then fails while the tab is hidden sends its hang-up at once (its retry waits until shown). Kept so (recommended), because holding it would leave the other person connected alone until the tab is shown or the 5-minute alone rule ends it; 1 request per failed join. Review round 5t (Gemini 3) named two more under the same rule, both completing the person's own press: a stale ring reply, of a ring the person cancelled, that lands in a hidden tab sends that call's cancel at once, including when two such replies name two calls and the older is withdrawn (it finds the call ended); and an Accept the server refuses as not this person's (another device took the call, or calls were switched off after the card appeared; review round 5u, Codex claim 4) reads the call once to choose its note. Review round 5u (Gemini 1, Codex 1) adds one more: an expiry the server answers came early takes the call back at once (one cancel, its retry waits), since this tab already shows No answer. Only the call handed on to a newer ring waits for the tab to be shown, as the Requests bullet says. |
| Call experience, review round 5o: not taken | — | Disproved: GLM 1 (the expiry's hang-up runs while the expiry is still recorded in `ending`, and a page close or a sign-out hangs up every recorded call, replied or not). |
| Call experience, review round 5p (Codex 3, 4; Gemini 3, 4; Opus 1) | MITIGATE | The upper bound for a hang-up owed through its backoff is 3, not 2: a cleanup that lands while the retry's reply is still out stops nothing and sends one more (Codex 3; the round-5m handed-on hang-up's bound corrected the same way). The integration pass-request count is 28 before tests 13 to 13e, counted per test, and the log row's one-request lines are 19 (Codex 4, Gemini 3; Gemini's further claim that 13c and 13d make 16 direct calls double-counts 13d's cleanup hang-up, recounted as 14). Tests added, each failing when its fix is undone (mutation run): End and accept with the old call's hang-up lost, then a page close (Gemini 4); End call's hang-up lost, then an account change during the backoff, the case only the retry's own liveness decides (Opus 1). |
| Call experience, review round 5q (Gemini 1 to 3; Codex 1 to 3) | MITIGATE | Spec text and one test, no application source: the dropped Accept's hang-ups are bounded at 5 when a cleanup lands while a retry's reply is out, one cleanup request per call however many hang-ups are owed for it (Gemini 1); a Decline while its Accept is out is bounded at 6, the decline's own retry and the late hang-up's retry now counted, and 7 with a cleanup (Codex 2); the integration log lines name the tests behind the 19 (Gemini 2); the End and accept test also asserts that the page close stops the old call's retry, and fails when the switch's retry ignores the owed entry (Gemini 3, mutation run); the founder-decision row names the third hidden-tab case, the expiry's follow-up hang-up (Codex 1); the not-taken row states when End reaches the other device (Codex 3, checked against migration 20261125234241: the newest pass's session decides). |
| Call experience, review round 5r (Gemini 1 to 5; Codex 1 to 3; round 5q Opus) | MITIGATE | Spec text and one test, no application source: one general bound for every Requests bullet (first try, one retry, and at a cleanup the call's own cancel or expiry once more and 1 hang-up, once per call), with the cancel or expiry path and the handed-on withdrawal each bounded at 5 (Gemini 1 and 2, Codex 1); a ring request still out per Call press each sends its own cleanup cancel, outside that limit (Codex 2); the pass-function log lines credited to the right tests, test 4's being a refused sweep-mode call and test 13 sending none (Codex 3, checked against the file's `callPass(` sites); the Decline bound's cleanup applies after the decline's reply too while a hang-up is owed (Codex); the founder-decision row stated as one rule and naming the Cancel's follow-up hang-up (Gemini 3); the not-taken row matches the migration before any pass (Gemini 5); the failed join's test also asserts that the page close stops its retry, and fails when that site retries with the default liveness (Gemini 4, mutation run); round 5q Opus: the accepted row's reason for an account change corrected, seven `sendWithRetry` callers (grep), and the handed-on bullet names a sign-out and an account change. |
| Call experience, review round 5r: accepted | ACCEPT | Corrected in review round 5s (Gemini 1): the round-5r entry here said a page close during a sign-out's wait sends a ring's cancel twice; it cannot, since a page close never touches ring requests still out (only the sign-out step and the account cleanup take them). The real case: a page close that unloads the page (not one kept in the back-forward cache, which sends nothing) reads the caller's ring, the call left to a new ring and the call in progress without clearing them, so a sign-out or an account change landing before the page is gone sends that call's cancel or hang-up once more. At most one extra request per call, outliving the page; it finds the call ended (no error line), or, if the session is already gone, is refused (one database error line). The general bound's once-per-call limit excludes this path. |
| Call experience, review round 5s (Codex 1; Gemini 1, Codex 3) | MITIGATE | Codex 1: Call and Cancel pressed again before the ring requests reply could leave several stale replies naming the same call (one call per chat), and each sent its own cancel; a probe saw 7 requests for one call. Fixed in `withdraw`: a call whose cancel is already out is not sent another (narrowed in review round 5t, Gemini 1, from "a cancel or an expiry": an expiry sent early is a no-op on the server, so a Cancel pressed while it is out still sends; test "a Cancel while the expiry of that call is out still sends the cancel", failing first). Test `src/tests/p1711-round5s.test.ts` (two stale replies send 1 cancel; three, then a page close, send 1 cancel, 1 more at the close and 1 hang-up; a withdraw after the first cancel's reply still sends), failing first with 2 and 3 cancels. Gemini 1 and Codex 3: the round-5r accepted entry named the wrong duplicate, corrected in that row. |
| Call experience, review round 5s: accepted | ACCEPT | Gemini 3: a sign-out that hangs past the 10-second mark lets Call work again (as it lets Accept, accepted in round 5n); a call placed then is not cancelled by the sign-out step, which already ran, so if the sign-out then completes the account cleanup's cancel is refused (one database error line) and the other person rings to the 45-second deadline, then reads No answer. Corrected in review round 5t (Gemini 4): if the other person answers before the sign-out completes, the cleanup's hang-up is refused the same way and they are left in the call alone until the 5-minute alone rule ends it, as for an Accept in round 5o. |
| Call experience, review round 5t (Gemini 1, Codex 1; Codex 2) | MITIGATE | Gemini 1 and Codex 1: the round-5s guard skipped a Cancel while that call's expiry was out, but an expiry sent early (the client's clock ahead) is a no-op on the server, so the call rang on; the guard now skips only a second cancel. Codex 2: in a hidden tab a call handed on to a newer ring whose reply named the same call sat in both the ring and the handed-on record, and a page close cancelled it from each; it is now cancelled once. Both in `src/tests/p1711-round5s.test.ts`, each failing first (0 cancels; 2 cancels), with a control that a handed-on call is still cancelled when the ring sends none. Codex 3: stale replies landing one after another each send a cancel, at most one per Call press, now stated in the Requests bullet. |
| Call experience, review round 5u (Gemini 1, Codex 1; Gemini 2; Codex 2; Gemini 3, Codex 3) | MITIGATE | Gemini 1 and Codex 1: the deadline shows No answer before the server agrees, and an expiry sent early (this clock ahead of the server's) changes nothing, so the other phone rang on while Close, which sends nothing at No answer, left it ringing; the expiry's "still ringing" reply now takes the call back (one cancel), unless Call pressed again has made that same call the ring on screen, whose own deadline then ends it. Gemini 2 (taken, correcting the round-5t row below): No answer and Close set the screen only, and the ring's ref followed at the next render, so a reply landing first read the old ring; both now write the ref at once, as Call already did. Codex 2: a page close or a sign-out while that early expiry was out sent no cancel for the ring on screen, only the expiry again and a hang-up the server refuses while it rings; only a cancel already out now stops the ring's cancel. Gemini 3 and Codex 3: a call handed on and at No answer got both a cancel and a late-answer hang-up at a page close; the cancel alone ends it either way (it means hang up once answered). In `src/tests/p1711-round5k.test.tsx` (an early expiry, and Close pressed before its reply) and `src/tests/p1711-round5s.test.ts`; each new assertion failed with its fix reverted (5 of 5). Residual (ACCEPT): a page close while an early expiry is still out and nothing else names the call sends that expiry again and a refused hang-up, so the call rings to its server deadline, which by then is at most the clock difference away. |
| Call experience, review round 5v (Gemini 1, 5, Codex 1; Gemini 3, Codex 2; Gemini 4, Codex 3; Codex 4) | MITIGATE | Gemini 1 and 5, Codex 1: the round-5u take-back checked only the ring on screen, so it cancelled the same call when Call pressed again was still out (the server hands that press this call) or had already joined it (a cancel of an answered call means hang up); the early expiry's "still ringing" reply now goes through the stale ring reply's own rule, which hands the call to a press still out, leaves a call joined or shown alone, and takes back only what nothing here holds. Gemini 3 and Codex 2: round 5u wrote 4 of the ring's 14 screen writes through to its ref; the screen state's setter now writes every one through, read inside `act` before any render in `src/tests/p1711-round5v.test.ts`. Gemini 4 and Codex 3: at a page close, a handed-on call with only an expiry out got no cancel; only a cancel already out now stops it, as for the ring on screen. Codex 4: the Requests bullet's per-call ceiling is now per withdrawal. Tests: `src/tests/p1711-round5k.test.tsx` (Call pressed again, its ring shown, and still out), `src/tests/p1711-round5s.test.ts`, `src/tests/p1711-round5v.test.ts`; with the three fixes reverted, 6 of 6 new tests failed. Residual (ACCEPT, Gemini 2): a cancel still unanswered when a ring that took the same call back reaches its own deadline is replaced by that ring's expiry, so a hang-up the cancel owed if the call was answered across it is not sent, and the next take-back sends one more cancel; it needs a cancel request outstanding for a whole ring (45 seconds), and the server's sweep ends the call. |
| Call experience, review rounds 5w and 5x (Codex 1-4, Gemini 1-5; Gemini 1, Codex 1-3) | MITIGATE | Round 5w. Codex 2, Gemini 3: a page close or a sign-out that cancels a ring or a handed-on call itself also re-sent its recorded expiry and hung it up (3 requests, and a refused hang-up); the cancel now ends it alone. Gemini 1: a handed-on call the newer ring took was let go only when a hidden tab was shown, so showing the tab cancelled it, or a page close cancelled it and hung it up; it is let go at once. Gemini 2: a sign-out that failed during a direct call left the engine connected, media live, with no call on screen (the account stays, so nothing remounts); the sign-out step leaves the call. Codex 1, Gemini 4: tests for the hand-off when the newer press fails, and for a call joined before the early expiry's reply. Codex 3, 4, Gemini 5: request ceilings corrected (Requests bullet). Round 5x. Gemini 1: a page close on No answer whose expiry had replied hung up a call that had ended (refused for one never answered); it now does so only while the expiry is out. Codex 1: a page close between the newer ring joining a handed-on call and the effect that lets go of it cancelled that call and hung it up; the hang-up alone goes. Codex 3: the joined-call test now uses the server's reply for that call (answeredHere false) and checks a failed join hangs it up. Codex 2: the 7-request shape is ACCEPT (Requests bullet). Not taken: Gemini 2 (5x), a last-moment answer waits for a newer press still asking for the microphone, by design (the person pressed Call; a refused microphone hangs it up); Gemini 3 (5x), a takeover record left after a failed sign-out changes no request or outcome; Gemini 4 (5x), every path that joins a handed-on call (connectTo from that ring's reply or its own row) also clears the live ring, so the effect re-runs. |
| Call experience, review round 5y (Codex 3, Gemini 3; Codex 1, 2) | MITIGATE | Codex 3: the early-expiry tests moved the server's deadline between replies (the server never does); they now keep it and make the expiry early through a wrong first clock sample. Gemini 3: the round-5x page-close guard also made the round-5w hidden-tab test pass without the round-5w fix; a new test checks that fix where only it applies (the call ends while the tab is hidden; showing the tab sends nothing for it), and fails with the fix removed. ACCEPT, Codex 1: a page close in the moment after the end of a missed call has arrived but before the expiry's reply sends the expiry again and a hang-up, 2 requests to a call already over; it needs a page close inside one request, and comes from round 5d. ACCEPT, Codex 2: a handed-on call joined by a newer ring while its expiry is out, then a page close before the effect runs, sends that expiry again besides the hang-up; it needs three Call presses with replies out of order and a page close inside one request. |
| Call experience, review round 6e (Gemini 1-3) | ACCEPT | All three are one class: with an Accept of another call in flight while my call shows No answer, a release on my call's side (Close on No answer, a last-moment answer whose end is heard after it reused the Accept's microphone, or a ring given up during its camera prompt after an Accept reused its microphone) stops the Accept's held copy of the microphone or camera before its join. Nothing the person sees changes and no request is sent: held media only cover the time before the join, each holder owns its own copy of the microphone track (mic-owner.ts), and the join opens its own microphone and camera (call-mic.ts) with permission already given. The round-6d fix is of the same class and is kept because it is tested; the round-6c Codex 1 fix was a real outcome (a microphone left live with nobody using it). |
| Call experience, review round 6d (Gemini 1-3; Codex not run) | MITIGATE | Fixed, with a test that failed first: the round-6c fix for Codex 1 let go every held medium when a last-moment answer's end was heard during its prompt, and held media are shared, so the microphone an Accept of another call had just taken was stopped while that Accept's reply was out (Gemini 1). Now an attempt given up during its camera prompt lets go only the microphone it took itself (takeMedia), and the late answer releases only media it got; each half fails a test when removed. ACCEPT, Gemini 2: a page close or sign-out after a handed-on call ended, before the hand-off settled, sends one request the server refuses (same class as round 5y). Not reproduced, Gemini 3: a video Accept whose call ends during its camera prompt lets go its microphone and camera and sends nothing (new test in p1711-accept-media.test.tsx, which fails with the abandon path's release removed). Codex did not run this round (usage limit). |
| Call experience, review round 6c (Codex 1-3; Gemini 1-3) | MITIGATE | Fixed, each with a test that failed first: a video last-moment answer whose end is heard during its camera prompt let the camera go but kept the microphone live (Codex 1), now both go (mechanism revised in round 6d); a call handed on to a newer ring whose end is heard before that ring settles is no longer hung up or cancelled when it fails (Codex 2; p1711-round5k.test.tsx, R1 its control); an end heard during a video answer's microphone prompt opens no camera prompt, a test that fails when that check is removed (Codex 3, test power). ACCEPT, Gemini 1 and 3: a stale ring or cancel reply for a call whose end this tab already heard sends one cancel or hang-up the server refuses; it needs the end to arrive inside that request's round trip, and nobody sees a change. Not reproduced, Gemini 2: removing the check after the microphone prompt fails the prompt test (a hang-up is sent). |
| Call experience, review round 6b (Codex 2; Codex 1, 3; Gemini 1-3) | MITIGATE | Codex 2: a last-moment answer the other person hung up before the expiry's reply landed, or during its microphone prompt, was still joined (a microphone prompt and a failed join); the end this tab has heard now wins: nothing joins it, hangs it up or hands it to a new ring, and the microphone goes (use-outgoing-timers.ts; three tests in p1711-direct-call-flow.test.tsx, Close pressed before the reply among them, each failing with its guard removed). ACCEPT, Codex 1: the newer-call fixtures start a little after the fake clock; the code compares a call's start only with another call's, never with the clock, so the tests prove the same. ACCEPT, Codex 3: a stale ringing reply that clears a takeover's mark needs Call, Cancel and Call with a delayed reply, a join from the person's other device meanwhile, and then a failed join here; the call is then ended for both. Not taken, Gemini 1-3: no code runs after a non-persisted page hide; a last-moment answer waiting on a newer Call press's microphone prompt is by design (round 5x); and the card's timer is cleared once the call shows answered (it is no longer ringing). |
| Call experience, review round 6a (Codex 2; Codex 1; Gemini 1-5) | MITIGATE | Codex 2: the newer-call fixtures in the late-expiry and three-ring tests now carry the deadline the server sets, 45 s after their own start (one had a deadline before its start). ACCEPT, Codex 1: an early expiry's cancel still in transit when Call is pressed again in that chat ends the ring the server hands back (one call per chat); it needs a press within that request's round trip, and the caller sees the call end and can press Call again. By design, Gemini 1: starting a group call, or calling someone back, while a direct call is moving over from the person's other device ends it for both, as End call and End and accept do (round 5p row): a chosen exit. Not taken, Gemini 2: Close on No answer while the person's other device is joining and has no pass yet; once it has one the server refuses this tab's hang-up. ACCEPT, Gemini 4: as round 5z Codex 2 (a lost expiry reply then a sign-out leave the person called to the sweep, D23). Gemini 5 does not reproduce: an unreadable server clock gives an offset of 0 (src/app/data/chat-calls.ts, `Number.isFinite`), never NaN. |
| Call experience, review round 5z (Codex 3; Codex 1, 2; Gemini 1-3) | MITIGATE | Codex 3: two more early-expiry tests answered "still ringing" past the deadline with no clock offset to explain it; they now carry the same corrected sample (`skew`). ACCEPT, Codex 1: a takeover (D8) whose join on the second device fails before it connects (microphone refused, tab hidden, network) still holds the newest pass, so End on the first device, which is still in the call, is refused; that device leaves, and the other person sees them go and is ended by the sweep within about 2 minutes (the pass hold, then D23's minute). The fix is a server rule change (the session counted is the newest one actually seen in the room, which needs the session on `chat_call_seen`), left for a follow-up rather than changed at the end of review. ACCEPT, Codex 2: an expiry whose request and retry both lose their replies after a last-moment answer, then Call pressed again and a failed join, leaves the person called alone until the sweep ends it (D23); it needs two lost replies and a failed join. Not taken (Gemini 1-3, 5z): Accept's deadline timer, the reported-ringing set and a hidden-tab join listener outlive their use and then do nothing; no request or outcome changes. |
| Call experience, review round 5t: not taken | — | Gemini 2: Close on a ring does not clear the ring's ref at once, only through the next render. Corrected in round 5u: this was wrong. A reply can land before that render, and the round-5u test showed it (the deadline's No answer, then a reply reading the old ring); the ref is now written at once. Gemini 4 (tests): the round-5s fix sits inside `withdraw`, shared by all five callers, so it is tested once at the function, with the expiry case that crosses two callers (the deadline's expiry and Cancel). |
| Call experience, review round 5p: accepted | ACCEPT | Gemini 2: a sign-out that fails after its steps ran has already taken the owed hang-ups and sent each as a request that outlives the page; if that request is also lost on the network, nothing retries it and the alone rule ends the call after 5 minutes. Opus 2: a Decline pressed during a sign-out sends nothing (accepted in round 5n); if the sign-out then fails, the person stays signed in and the caller reads "No answer" after the deadline. Opus 3: a retry's liveness asks whether its call is owed, not whether its own hold is. A sign-out and a page close also stop the retry another way (the sign-out marks; the page goes away), but an account change stops it only through the owed entry (the test for it says so). It stays safe because nothing owes that call again in the old account's map once the provider remounts; a change that re-owes a call in a live map after a cleanup would bring a stopped retry back (reason corrected in review round 5q, Opus). Gemini 5: `sendWithRetry` keeps a default liveness for its unit tests; all seven production callers pass their own (counted by grep in review round 5q, Opus, which corrected six). |
| Call experience, review round 5p: not taken | — | By design: Gemini 1, Codex 2 (a person who presses End call, or End and accept, on a call being taken over from their other device ends that call for both, D8 and D21, until another device of theirs holds a newer pass (before any pass, the person called is limited to the device that answered and the caller is not limited; review round 5r, Gemini 5, from migration 20261125234241); once the other device's pass is newer the server refuses it, CC020, and the call stays with the other device, which is the takeover the person started there (timing stated in review round 5q, Codex 3); only the exits the person did not choose, a failed join, a page close, a sign-out or an account change, leave a taken-over call alone). |
| Call experience, review round 5m: not taken | — | Disproved: Gemini 1 (a refunded pass of a direct call has its login cleared, round 5i, so the newest pass with a login is still the device in the call); Gemini 4's claim that a local sign-out makes no request (the auth library sends one for any scope). By design: Gemini 2 (the self-hosted TEST migrate step does not stamp the manifest's deploy time). |

Review round 1, Codex 6, was disproved: a direct chat is deleted only by the erase path, once the other person is
already gone, so a ringing call never loses its chat.

## Acceptance Criteria

- [x] On Android Chrome and desktop Chrome, two people in a chat with calls switched on start or join
      an audio call from the room, hear each other, and the transcript of a spoken script still
      holds its words (the P1688 measure: script words found in the capture room's transcript). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] Turning the camera on in a room call shows that person's video to the others on Android Chrome
      and desktop Chrome, and the camera indicator goes off when it is turned off or the call ends. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] A person removed from the chat, blocked, signed out everywhere, or in a chat whose switch is
      turned off is out of the call within 150 seconds of the change (one sweep run may be missed)
      and is refused a new pass, observed on a second device. A pass fetched before the change can
      rejoin until it expires (at most 5 minutes) and is removed again within one sweep (recorded
      limit). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] A room opened after a call started shows it; a crashed tab's call state clears. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] A ninth person is refused a pass with its own message, and what the engine does with a ninth
      join on a held pass is run and recorded. A call reaching 60 minutes is ended by the server,
      including when a tab in it is frozen or hidden. A person alone for 5 minutes is ended. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] With the sweep stopped, new passes are refused within 3 minutes while a call is unended; a pass
      held across the end of its call cannot produce a call the sweep does not end. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] The spending protection is in place and tested before calls open: the monthly minute and data
      lines, the per-person 450 minutes, the pass rate limit and the 90-person account line each
      refuse with their own message (database-level tests). `[waiver]` Founder waiver 2026-11-30 for the founder-only release: NOT done. Must be done before calls open to anyone outside the founder's own accounts (the founder-only invariant holds until then).
- [x] Unplugging the microphone with a call and capture both running behaves as D11 states, tested
      with both running. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] The three call-panel defects are fixed, and the panel does not cover the transcript bar at 375
      and 320 pixels. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] Mute pressed during a microphone replacement sends no sound: a test holds the engine's publish
      open, presses Mute inside it, and the track the engine holds is off. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] On the production-header server, a two-person call with video connects and the page's
      policy-violation listener records nothing, after it first records a deliberately blocked
      request (the control). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] The transcribing line (D10) is observed in a call for a late joiner, for someone who starts
      transcribing mid-call, for a participant on another page (in the call bar), and for one whose
      tab was hidden (on return). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] No call is offered on an iPhone or iPad, including an iPad that presents as a desktop. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] Joining on a second device takes the call over with its own message on the first; each end
      reason in D8 shows its own message; pressing "switch to this call" in another chat leaves the
      first call and joins the second. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] While a call runs, the composer's dictation and voice notes are hidden and the microphone is
      opened once; pressing Call while recording stops the recording first. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] P1688 Decision Criteria 4 (carried here by name) passes its threshold, or the founder accepts
      the recorded result; Criteria 3's result is read from P1688. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] Ending capture on the phone during a call is reproduced and fixed, or recorded as not
      reproduced in 10 phone runs, or accepted by the founder. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] Two people on different networks (Wi-Fi and mobile data) hear and see each other in a room call. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] Moving to another chat or page during a call keeps it running, with a bar to return or leave. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] The founder approves every call label and message and the privacy line on one page before
      calls are turned on for anyone but the founder's test chats. `[waiver]` Founder waiver 2026-11-30 for the founder-only release: NOT done. Must be done before calls open to anyone outside the founder's own accounts (the founder-only invariant holds until then).

**Call experience (D15 to D28).** Two browsers in a direct chat on TEST, unless a line says otherwise.
Where a line below changes an earlier criterion, the earlier one is read with this change: AC "three
call-panel defects" now means the strip (D24) does not cover the transcript bar at 375 and 320 px, and
AC "switch to this call" is checked from the header label D24 names.

- [x] **Incoming, any page:** with B on the home page, on another chat and on a profile page, A presses
      Call.
      - Within 3 seconds B sees the incoming card (desktop) or the incoming screen (375 and 320 px),
        with the caller's name, Accept and Decline.
      - After B has pressed anything on the page, the ringtone plays.
      - A's status goes from "Calling…" to "Ringing…" and the ringback starts.
      - The engine has no room for this call until B accepts (integration test reads the engine). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Accept:**
      - B accepts. Both are connected and hear each other, both see the call screen, and A's status
        goes "Connecting…", then the timer.
      - A video call opens with both cameras on.
      - With B's microphone blocked, Accept shows the help, nothing connects, and Decline still works. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Decline:**
      - A sees "Call declined" and the screen closes within 5 seconds.
      - The chat shows "Call declined" to A and "Declined call" to B, with no unread count for either.
      - Neither person's microphone stays open. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Cancel:**
      - A cancels while it rings, and B's card is gone within 3 seconds.
      - The chat shows "Cancelled call" to A and "Missed call" to B.
      - B's chat list shows "Missed call" as the preview, with an unread count of 1. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **No answer:**
      - At 45 seconds, both screens leave the ringing state within 2 seconds. A sees "No answer" with
        Call again and Close, and both get the line.
      - With A's tab closed during the ring, B's card still closes at the deadline, and the sweep ends
        the call as missed on its next run (integration test).
      - With B signed in but no tab open, A never sees "Ringing…". `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Both press Call:** A and B press Call in the same chat within a second. One call results, both
      are connected, and neither sees "Calling…" afterwards (integration test of the ring function,
      plus one browser run). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Busy:** while B's phone rings for C, A calls B. A sees "Busy", and B's chat with A shows "Missed
      call". `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **End call:**
      - Either person ends an answered direct call. The other's screen closes within 3 seconds, with
        the end tone and no end message.
      - The line reads "Outgoing call · {duration}" for A and "Incoming call · {duration}" for B, from
        the answer to the end ("14 sec" under a minute).
      - With B's tab closed mid-call, A's call ends within about 2 minutes as a normal end. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Two tabs:** B has two tabs open. Both ring, and answering or declining in one stops the other
      within 3 seconds. Accepting in both at once connects exactly one (integration test). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Hidden tab:**
      - With B's tab hidden and notifications allowed, B gets "{name} is calling you".
      - Clicking it shows B's tab with the card; on the deadline the notification goes away.
      - The tab title shows the calling line while hidden and is restored after.
      - With notifications refused, the card, title and sound still work, and no prompt appears on
        page load. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Already in a call:** B is in a group call, A rings B, and B's card reads "End and accept".
      Pressing it connects to A and leaves the group call; if A cancelled meanwhile, B stays in the
      group call. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Caller leaves without Cancel:** A closes the tab while it rings, and B's card is gone within 3
      seconds, or at the deadline at the latest. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **A dialog open:** with a dialog open on B's page, the card shows above it and Accept works. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Long-hidden tab:** B's tab is hidden for 15 minutes, then A rings, and B gets the notification
      and the card. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Unread during a call:** B sends a message while A's Chat panel is closed. A's unread count
      rises and the Chat button shows a dot. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **No false lines:** a group call whose only pass fails at the engine leaves no line and no
      unread count; an hour-old call ended by the sweep's start step writes "Call ended". `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Too many rings:** A's fourth unanswered ring of B within 15 minutes is refused. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Sign-out:** B signs out while ringing, and the sound, title and notification stop at once. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Not offered:** a person not offered calls (outside the founder-only list, or calls switched off
      for the chat) is never rung: the ring function refuses, and their tab shows nothing. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Chat deleted while ringing:** B's card closes within 3 seconds. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Call screen, desktop:** the call fills the window.
      - Chat opens the side panel with the chat's messages, composer and transcript bar; dictation and
        voice notes are hidden in it.
      - A message arriving while the panel is closed puts a dot on Chat.
      - The transcribing line (D10) shows in the screen's header.
      - Minimise shows the green strip on every page, and tapping it returns.
      - End call or Leave is red and set apart from Mute. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Call screen, phone (375 and 320 px):**
      - The call fills the screen, and Back minimises it.
      - Chat shows the chat with the strip on top.
      - Nothing covers the composer or the transcript bar.
      - Every control is at least 44 px.
      - These were checked by a separate visual QA agent from screenshots only. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Groups and events:**
      - The header shows one Call button. Starting a call rings nobody.
      - Members see "Call in progress · N in call · Join" under the header and the green phone icon in
        the chat list. N becomes correct within about a minute.
      - The chat shows "{name} started a call" (unread for the others) and, at the end, "Call ended ·
        {duration}" (not unread). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **iPhone and iPad:** an iPhone tab called in a direct chat shows the notice-only card, with no
      sound and no ringing report, and it closes when the call ends. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **The server refuses wrong responses** (integration test): a non-member; a decline or accept by
      the caller; a cancel by the person called; a cancel or decline after the answer; an accept after
      the deadline; an accept from a signed-out session; a pass for a ringing call; a callee pass from a
      session other than the one that accepted; and any response on a group call. Each is refused,
      and a lost race returns the winning state. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Grants:** the ring and respond functions can be run by signed-in users and not by anonymous
      ones; the deploy assertion checks it. `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] **Erasure:** account erasure removes the person's call lines like their other messages
      (integration test). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.

**Founder's asks, 2026-11-27** (Google Meet style transcription in a call; added in review round 123, Gemini 6).
- [x] One person presses Transcribe in a call and the others in it begin transcribing on their own, with no
      dialog, toast or countdown (e2e `A starts transcribing in the call`; unit `p1711-call-auto-transcribe`). A
      join that fails because the microphone will not open still says so; whether that should stay is open for
      the founder (review round 119, below; round 125, Gemini).
- [x] Anyone pressing Stop stops it for everyone in the call; any other end (End call, a closed tab, the
      sweep, a microphone that would not open) stops only that person (same e2e, both directions;
      integration `20261103090000_p1604_…`; unit `p1711-stop-by-hand`).
- [x] The joiner's bar reads "{name} is transcribing" and the starter's reads "Transcribing"; neither
      shows "Transcribing into {chat}" during this chat's call (same e2e; unit `p1711-capture-bar-in-call`).
- [x] Clarify in the call's panel on the chats home opens the Mirror there, with its input at the bottom
      and its messages scrolling (e2e `Clarify in the call's panel`).
      Verified 2026-11-27 on TEST, round 124's code: the calls e2e file 13 passed; the unit suite 17809 passed,
      none failed; the integration file's five stopped-list cases passed in round 122 (the migration's SQL is
      unchanged since). Round 127's code: the p1711 unit files 990 passed, the calls e2e file 13
      passed, and the whole unit suite 17826 passed, none failed.

## Done-When

- [x] Each founder decision above is answered or delegated, and recorded in this spec and in
      decisions.md (2026-11-24 entry). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] A design for requirements 1 to 8 is recorded (founder delegated approval to the agent,
      2026-11-24; the founder may overturn any item at the wording review). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.
- [x] The Cost Budget table is filled with arithmetic, the paid-tier decision is made, and our own
      server is costed (requirement 11). `[waiver]` Founder waiver 2026-11-30 for the founder-only release: NOT done. Must be done before calls open to anyone outside the founder's own accounts (the founder-only invariant holds until then).
- [x] The privacy items (requirement 9) are done before the founder-accounts-only invariant is lifted. `[waiver]` Founder waiver 2026-11-30 for the founder-only release: NOT done. Must be done before calls open to anyone outside the founder's own accounts (the founder-only invariant holds until then).
- [x] P1688's regression tests for the shared call logic (`e2e/p1688-calls.spec.ts`) still pass
      against the room build, and the two items carried here by name (Decision Criteria 4; the
      unplug choice) are each run or decided (build order above). `[waiver]` Founder waiver 2026-11-30: shipped on the founder's hands-on testing ("we tested it, it works ... just ship it"); not separately evidenced in this spec.

## Cost Budget

Metered service: the call engine (LiveKit Cloud), registry rows dated 2026-11-17 added to
`docs/technical/metered-services.md` by P1688 (on its branch until P1688 ships). Filled 2026-11-24 from
the design (D3); the free plan's numbers are from the vendor's pricing page read that day.

Engine numbers use D5's estimates: 0.6 MB a minute per voice received, 5 MB a minute per camera
received.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | one pass per join: 1 to 2 an hour (the rate limit caps it at 6 per 5 minutes), each join 5 requests (the pass function, its sign-in check, the database pass step, the engine's room, the person's name); a join refused past the rate limit stops at the database pass step, 3 requests; a pass that fails in a way that can clear is tried at most 3 times in all (`CALL_PASS_MAX_ATTEMPTS`, `src/lib/calls/call-pass.ts`); a try whose engine step fails adds the pass's refund, 6 requests, and ends the join, since that answer is never retried (`supabase/functions/call-pass/handler.ts`), so one join sends at most 2 x 5 + 6 = 16 on that failure path (round 97, Gemini 1; round 98, Gemini 1); the realtime start and end events of each call in their chats; a chat open on screen re-reads its running call on the chat's 60-second safety poll and on each return to the tab (resyncs within 2 seconds make one read now and at most one more 2 seconds later, so a reconnect just after a read is still read), about 60 reads per visible chat-hour plus up to 2 per return, none while hidden or covered by a thread (review round 14, Codex 2); opening a chat costs 1 offer read the first time in a page load (a "yes" is kept for the page per chat and account, so reopening the chat, switching between chats or covering it with a thread reads nothing more, review round 19, Opus L1; a "no" is kept 10 minutes, then read again at once while the chat is open and the tab visible, or when it is next opened, at most 6 more reads per chat-hour, review round 20, Opus 6, and round 21, Codex 5; none while a thread covers it; a read with no answer after 15 seconds is cancelled and counts as failed, round 19, Codex 5; after a failed read it is read again on the next resync or uncover, at most 3 more times, the second and third only after about 20 seconds and about a minute with a random spread, so at most 4 failed offer reads in a row per chat and account, review round 17, Codex 2; an answer starts the count again, so a page left open through outages 10 minutes apart can fail 4 more after each answer, round 21, Opus 4, and round 22, Gemini 4) plus 1 running-call read where the call is offered (review round 15, Gemini 5, Codex 2, Gemini 3) | sweep: 60 runs x (4 fixed requests: lease, room list, running-call lookup (only when a room is listed, review round 25, Gemini 2), finish; plus 1 per running call, its participant list, and 1 database request per 50 running calls (review round 19, Codex 1; round 20, Opus 2: 2 a minute at the cap of 90 places); plus 1 per removal, plus 1 per person still in an ended call and 1 room delete per ended call (round 19, Opus L5), plus, per leftover room, 1 participant list, 1 removal per person still in it and 1 delete (round 20, Codex 3), none but the first started past 40 seconds into the run and no request of that pass past 42 (round 21, Gemini 3; rounds 23 and 24)) (review round 13, Codex 4; round 14, Codex 2) while a call is running or ended in the last 15 minutes; idle, one run whenever the last success is 14 minutes old, 4 runs an hour (the success is written just after a once-a-minute tick, so it is first more than 14 minutes old at the 15th) x 3 requests (no room, so no running-call lookup) = 12 requests an hour, plus the 4 calls to the function itself (review round 26, Gemini 2, Opus 5) (corrected in review round 14, Gemini 3, and round 25, Gemini 2); the database's own once-a-minute check that decides whether to call the sweep is 60 database ticks an hour and no request (review round 12, Codex 5). The call's transcribing line: one read per 15 seconds while a call is up, whether the call screen or the call bar shows it, 3,600 / 15 = 240 database reads per visible call-hour (none while the tab is hidden; with the call minimised to the bar and its chat open, the chat's own 15-second read adds 2 requests each time, the same line and the chat's sessions still being prepared, so another 480, 720 in all per visible hour (corrected in review round 35, Codex 2; the second read is P1604's and is not new here); an open chat's pair also starts again at once on each change of this person's own capture, its phase or its room, 2 requests each, so starting a transcription (starting, then capturing) adds 4, and ending one adds a pair per change (P1604's, not new here, round 48, Codex 2), review round 13, Codex 2; the call screen's chat panel adds none, as it leaves out the chat's top and its read, review round 20, Codex 3, correcting round 19), plus one per call event, one per return to the tab, and, for the call's transcribing line, one when the call connects (round 74, Gemini 6); each reader keeps one request open at a time, and the request itself is cancelled when it has no answer after 10 seconds or when the reader is replaced (a call event, another chat), so a stalled connection never has more than one request open per reader, and the chat's own read of the line follows the same rule (review round 33, Codex 1; round 34, Codex 1 and 2, Gemini 2 and 3; shared `src/lib/one-read-at-a-time.ts`) | browser e2e: 2 test people and one organization created and deleted, 2 joins = 2 passes, the call signals (3 rings, one for each of A's calls; B's device reporting each as ringing, 3; 1 accept, 1 decline, 1 cancel, and the hang-up or two that end the answered call; so 10 to 11, round 49, Codex 1; the rings, the ringing reports and the accept go once each, and the decline, cancel and hang-ups go at most twice when the first fails, round 50, Codex 1; the ringing reports come from B's desktop page, as the iPhone sends none; an Accept dropped at its deadline that the server took anyway is hung up from two places, up to 4 more, so at most 19 in all, round 51, Codex 2) and each signed-in page's read of its own calls: the file opens 4 (A's and B's pages, the phone, the iPad), so 4 when they load, more when a call event names a call that page does not know yet: one read, and at most one queued follow-up when a second event for it arrives before the page has drawn the first read's answer, so at most two per page per call and at most 16 (two pages each for the first two calls, four for the third; fewer when reads coalesce, round 51, Codex 1; the follow-up, round 52, Codex 3), and one per resync (P1688's read, not new here, round 50, Codex 1), and three transcription rooms of under a minute each (the room checks at three widths, review rounds 11 and 15), deleted with their sessions afterwards (review round 12, Gemini 4), plus the transcribe test's two rooms, about 44 requests each, so five rooms and about 88 more requests in all (counted once, in the Stop section's "Per test run" paragraph; round 127, Codex 4); the app's own reads while the two people use it: 5 chat opens in the file, each 1 offer read and 1 running-call read, plus the 60-second running-call poll, the 15-second bar read and, on each open chat, the chat's own 15-second pair of reads (review round 35, Codex 2) for the few minutes the run takes; each chat entry also makes its first pair at once: 8 entries in the file (A's first, A's return from the full-screen pages, A's three returns from the room loop, B's after hang-up, the phone and the iPad), up to 10 counting the two that reopen a chat already shown, so 16 to 20 such reads (review round 36, Codex 2); and a chat covered by the call screen reads again once when it is uncovered: 4 times in the file, all on A's side (the minimise, the end of the call, the declined call's Close, the cancelled call; B takes the calls from the chat list, which has no such read), 8 more reads (review round 37, Codex 1; corrected in round 38, Codex 3); and the file's own setup and cleanup: 6 setup requests (2 memberships, 1 sign-in, 1 chat start, 1 calls switch, 1 allow-list insert) and 9 cleanup requests (8 fixed, plus 1 filtered delete for all the rooms, never one per room, review round 45, Codex 4), besides the person and organization helpers' own requests (review round 39, Codex 1); 1 more, the test's own seat check before the desktop Transcribe press (16 the test makes itself since round 45), with up to 4 more when the setup sign-in is rate-limited and retried (review round 40, Codex 1, Gemini 3; round 41, Gemini 4); and the browser's own sign-in for each person, 2, cached for their later pages, with up to 5 more each when rate-limited, so 18 normally and up to 32 (round 41, Codex 2; 2 fewer since round 45); and the profile check each of the 4 browser sessions makes (the two people's, the phone's and the iPad's), 1 each, up to 5 each while a new profile is not yet readable, so 22 normally and up to 52 (round 42, Codex 1; 2 fewer since round 45); and the person and organization helpers: each person 1 request when claimed from the worker's pool of released test users, or 2 when made fresh (the account and its profile); a refused claim costs 1 and the next released user is tried, until one is claimed or the pool is empty, then 2 for a fresh one, so each refused claim adds 1 (round 44, Codex 1); the organization 1; each person's delete 1 (released back to the pool, or purged), 2 when the release is refused and a purge follows, 3 when that purge defers the person and tries once more (round 45, Codex 3); so 5 to 7 more, 27 to 29 normally, and up to 63 plus 1 per refused claim (round 43, Codex 1; recounted in round 45); the run's global teardown is shared by every file in it and bounded in P1532's Cost Budget ("Teardown per run" and "Failure paths"): 1 purge request per 50 users the run made (none when it made none), plus the older-leftovers sweep when no other run is live (1 count and usually at most 7 purges: up to 300 users at 50 a request, plus one empty request that finds the sweep done when the last batch came back short, round 46, Codex 1; a batch can also come back short while users remain, as a user locked elsewhere is skipped, and the sweep goes on after any request that deleted someone, so the hard bound is 1 count and at most 300 purges (each deletes at least one user, except a final empty one that only follows fewer than 300 deleted), and in practice the sweep's time budget, round 47, Codex 1), and after a failure or a deferral a halved batch sent again, ended by its time budget and by three failed requests in a row (round 44, Codex 2; round 45, Codex 1 and 2); the app's first-time check on that press is 1 more of the app's own reads; integration e2e: 3 test people and one organization created and deleted, through the same helpers, so 7 to 10 requests normally, plus 1 per refused claim and up to 2 more per person on a refused release (round 45, Gemini 3), sharing the run's teardown above; 28 pass-function requests before tests 13 to 13e (counted per test in review round 5p, Gemini 3: tests 1 to 4, 7 and 9 one each, test 4's in sweep mode and refused, tests 5 and 10 two each, test 12 five, test 6 seven, test 8 six; the sweep steps are direct calls, below) and 18 direct database function calls: 1 chat start, 3 offer checks, 3 pass issues, 5 pass refunds, 2 sweep steps, 4 sweep finishes (recounted from the test file in review round 13, Codex 4; since round 19 these call `chat_call_sweep_complete`, plus 1 call of the old finish wrapper and 1 batched sweep call in test 8b, and test 5 retries its meter restore at most 6 times, 5 seconds apart); tests 13 and 13b (review rounds 5g and 5h) add 2 sign-ins and 2 sign-outs of a second login, 2 pass-function requests (each, when it gets that far, makes the 4 requests every join makes after the function itself: its sign-in check, the database pass step, the engine's room and the person's name, so up to 8 more; review round 5i, Codex 5), about 10 direct database function calls (rings, accepts, hang-ups and their cleanup hang-ups, 2 of them refused on purpose, each one database error line) and 5 table calls; tests 13c and 13d (review round 5j, counted in round 5k, Codex 5) add 2 sign-ins and 2 sign-outs of a second login, 2 pass-function requests (up to 8 more behind them), 14 direct database function calls (5 rings, 2 accepts, 5 hang-ups, 2 cancels; 2 of them, the hang-up and cancel from the device left behind, refused on purpose, each one database error line) and 11 table calls (3 ring agings of 2 filtered updates each, never one per row, 2 pass agings, 1 pass read, 1 pass backdate and 1 state read; the pass read and backdate recounted in round 5o, Codex 6); test 13e (review rounds 5m and 5n, counted in round 5o, Gemini 4) adds no pass, 5 direct database function calls (1 ring, 2 hang-ups, 1 accept, 1 cancel; the caller's hang-up refused on purpose, one database error line) and 3 table calls (1 ring aging of 2 filtered updates, 1 state read); plus fixture, polling and cleanup traffic, counted from the file in review round 15 (Codex 1): about 67 direct table calls (67 call sites: setup, state reads, cleanup; recounted in review round 17, Gemini 5: 63 table calls plus 4 through the sweep-state helper), 7 sweep-lease holds that each retry every 2 seconds for at most 70 seconds (at most 35 attempts each, about 245 requests in the worst case, one each when no sweep holds the lease) and one sweep-end wait that reads every 10 seconds for at most 5 minutes (at most 30 reads); plus sweep runs for each run's length. Retries: the browser file turns retries off, so it costs its count once; the integration file keeps the config's retries (`playwright.config.ts`: once locally, twice on CI) and runs as one serial group, so a failure repeats the group with its fixtures, at most 2x (3x on CI) that file's count (corrected in review round 38, Codex 4) |
| Egress (bytes) | received by one person in a two-person hour, both cameras on: 60 x (0.6 + 5) = 336 MB (the call as a whole: 672 MB) | eight people, all cameras on: 60 x 8 x 7 x (0.6 + 5) = 18,816 MB, about 19 GB per call-hour | about 4 two-person call-minutes with sound: 4 x 2 x 0.6 = 4.8 MB (review round 13, Codex 4); plus one browser's fake camera, seen by the other (review round 19, Codex 9): a few seconds in a passing run, and under 2 minutes with every wait at its limit (seven 15-second waits, then off; review rounds 20 and 21, Codex 6 and Gemini 6): at most 2 x 5 = 10 MB, so at most about 15 MB a run |
| Log lines | the function writes an error line only on a failure, one per failed step (most sweep failures go through one helper, review round 22, Gemini 5), and a warning line when a sweep run leaves leftover rooms to the next run, or is too slow to start or finish its leftover-room check, whether or not rooms are left, at most 1 a minute while that lasts (round 23, Gemini 4; round 26, Gemini 3); the platform's request log adds 1 per pass request and 1 for the preflight before it, 2 to 4 an hour (at the rate limit's 6 passes per 5 minutes, 12; round 95, Gemini 2), plus 2 for each join refused past that limit, which still reaches the function and gets a refusal (`supabase/functions/call-pass/handler.ts`; round 96, Codex 2), plus, for a pass tried again after a failure that can clear, 2 more for each of at most 2 more tries and the pass function's error lines, at most 2 for each failed try (a failed engine step, and its refund if that fails too), so at most 6 platform lines and 6 function lines for one join (round 97, Gemini 2) | 60 platform lines for the sweep's runs, plus 1 per failed engine or database step, plus up to 60 warning lines while a leftover-room backlog or a slow engine lasts (round 24, Gemini 3) | platform lines: about 34 (2 browser passes + 32 integration requests to the pass function, one line each: 19 from the tests other than 6 and 8 (tests 1 to 5, 7, 9, 10, 12, 13b and 13d; test 4's one is a sweep-mode call the function refuses, and test 13 sends none), 7 from test 6 and 6 from test 8; recounted in review round 5m coverage, Codex 4, in rounds 5p and 5q, Gemini 3 and 2, and from the file's `callPass(` sites in round 5r, Codex 3; test 13e adds no pass, review round 5m); the browser file's recordings also call the slice function (49 slices and 3 warm-ups) and the signing function (23) at first tries, one platform line each, 75 more, so about 109, plus one line for each of those functions' failure-path tries in the Requests row and for each of the up to 4 retried passes, counted in the Supabase egress section's failure-path note below (round 88, Codex 3; round 100, Gemini 3); plus the room-end function the database calls once for each of the 3 recorded rooms, 3 more, about 112 (round 89, Gemini 2); a browser call of a function can follow a preflight, which reaches the function and logs a platform line too, so at most 1 more for each of the 77 browser function calls at first tries (49 slices, 3 warm-ups, 23 signing, 2 passes), up to about 189, and 1 more for each failure-path try and retried pass above (round 94, Codex 3; the room-end call is the database's and has none); the integration group runs up to 3 times on CI (the Requests row's retries), so on that failure path its 32 pass calls log up to 3 x 32 = 96, 64 more (round 89, Codex 3); they are Node `fetch` calls (`e2e/integration/p1711-room-calls.spec.ts`), which send no preflight (round 96, Gemini 2); plus 1 per minute of run; function lines: only from the tests that make a step fail on purpose (corrected in review round 13, Codex 4), and in the browser file only when a join's pass fails unplanned: at most 2 lines a failed try (`supabase/functions/call-pass/handler.ts`: a failure before the engine step, a malformed pass answer or any thrown error such as the pass issue, logs 1 and runs no refund; a failed engine step logs 1, and 1 more if its refund fails), so at most 2 joins x 3 tries x 2 = 12 (round 89, Codex 4; round 93, Codex 2); the same 2 a call for any of the integration group's 32 pass calls that fails unplanned (a call refused with a reply, such as test 4's sweep-mode call, logs none; round 92, Codex 2), at most 32 x 2 = 64 an execution and 3 x 64 = 192 across its CI repeats (round 90, Codex 3; round 91, Gemini 2); the sweep's runs during the run log as the per-hour column says, 1 a failed step and up to 1 warning a minute while a backlog lasts; a failed profile read is caught by the same engine step and logs nothing of its own (`getDisplayName`, `supabase/functions/call-pass/index.ts`) |
| Service unit: participant-minutes (free plan, $0) | 60 for one hour in a call | 60 x people in calls | about 8 to 10 (on the test project's own separate account) |
| Service unit: transcription audio minutes (`gemini-3.5-transcribe`, paid; review round 124, Codex 3) | each person recording sends their own audio, transcribed on its own: 60 min x $0.005 (the registry's $0.003 audio + $0.002 text a minute) = $0.30 for an hour of recording | eight people, all recording: 8 x 60 x $0.005 = $2.40 per transcribed call-hour; automatic joins add the 7 who before recorded only if they pressed Transcribe: 7 x 60 x $0.005 = $2.10 | at most 2 people record at once in the calls e2e file. An observed run took 2.4 minutes end to end: 2 x 2.4 x $0.005 = $0.024, an estimate, not a bound. Ceiling: every test running to its timeout with both people recording, about 43 minutes (eleven tests at 3, two at 5): 2 x 43 x $0.005 = $0.43 a run. The file sets `retries: 0`, so a failed run is not retried (round 126, Codex 6) |

**Transcription (review round 124, Codex 3).** The table's transcription row is new spend this feature adds: a call's
transcript used to cost one person's audio, and with automatic joins it costs everyone's who is in the call and not muted.
Monthly: transcribed call-hours a month x people recording in them x 60 x $0.005. At 10x: the same x 10. The Gemini row has
a price and no cap, and no free tier for this model, so both verdicts need the spend the founder has accepted for
transcription: [FOUNDER DECISION: accept this per-call-hour cost, or limit automatic joins (for example to calls of up to
N people)]. No upgrade applies (pay per use). The guard the registry names for Gemini is a budget-capped key
(`/slava:util:ai-keys`); whether the production transcription key carries a cap was not checked in this round.

**Supabase egress (review round 60, Codex 1).** The table's egress row is the call engine's media. The
app's own reads also count against Supabase's separate egress quota (5 GB a month on the free plan,
shared by the organisation; `docs/technical/metered-services.md`; revised in review round 61, Codex 1
and 2, Gemini 1; round 62, Codex 1 to 3, Gemini 1; round 63, Codex 1 to 3, Gemini 1 and 2). All sizes
below are estimates from the fields returned, not measurements, and every read counted here is one the
Requests row names.
- **Reads per visible person-hour:** 1,260 + 10 x T + 4 x N + 3 x E + 2 x C + 38 x O + 4 x U + 6 x S + 3 x M + A + Q + W + L + 2 x K + D, where 1,260 =
  720 (a minimised call with its chat open, the bound in the review records above) + 60 (the chat's
  60-second safety poll) + 480 (the transcript-ready watcher, for at most 4 hours after a Stop or
  hang-up), and (checked in one pass in review round 64 against every per-return, resync, event and
  entry read the Requests row and "Requests per page" name):
  - T, returns to the tab or the window, counted once for each event the chat page answers (`visibilitychange` to
    shown and window `focus`, `src/app/pages/chat/chat-provider.tsx`), so a tab return that fires both counts twice
    and a click back from another app counts once (round 96, Codex 1), at most 10 reads each: the call's transcribing line 1, the chat's pair 2, the
    safety poll's read and its second read 2 seconds later 2, the watcher's status read and its room read
    2 ("480 plus 2 per return", below), the page's own calls 1, and 1 more when a read of them waited
    while the tab was hidden, since the chat page's own return resync then queues one behind it
    (`src/app/contexts/use-direct-calls.ts`, `src/app/pages/chat/chat-provider.tsx`; round 95, Codex 1), an
    offer read again after a failure 1;
  - N, reconnects of the realtime channel without a return to the tab, at most 4 reads each: the
    page's own calls 1, the chat's running call, read now and once more 2 seconds later, 2, and an offer
    read again after a failure 1;
  - E, call events, at most 3 reads each: the transcribing line's re-read 1, and 2 for the page's own
    calls when the event names a call the page does not know yet;
  - C, changes of this person's own capture, its phase or its room, 2 reads each (starting a
    transcription is 2 changes, 4 reads);
  - O, chats opened in the hour (an entry, a switch to another chat or a return from a full-screen page),
    at most 38 reads each: the chat's first pair at once 2, 1 offer read and 1 running-call read, up to
    6 offer re-reads while the answer is "no", and up to 4 failed reads after each of those 7 answers;
  - U, uncovers of an open chat (a thread or the call screen closing over it), at most 4 reads each:
    the chat's pair again 2, the safety poll's running-call read, which a thread pauses, 1, and an offer
    read again after a failure 1 (review round 66, Gemini 1);
  - S, transcriptions this person starts in the hour, about 6 requests each: the first-time check on the
    press 1, the slice function's warm-up 1 (round 80, Gemini 1), and P1604's start, consent, capture and
    end 4 (the same the test run counts; review round 66, Gemini 3); these 6 are requests, mostly
    writes with small answers, so counting each at a read's 2 KB overstates them (round 81, Gemini 2);
    the recording's slices, chunks and finishing requests are counted per test run below, and its
    once-a-minute room check is M;
  - M, minutes this person records in the hour, at most 3 reads each: the capture's room check, 2, and
    3 when a next room exists (P1604's capture, unchanged here; round 80, Codex 3);
  - A, calls a read of the page's own calls no longer returns that are the call this tab is in or its own
    ring going out, 1 read each of that call's row for its end reason, at most one out per call (review
    round 66, Codex 1; round 67, Codex 1 and 3; none while hidden); any other call that leaves the list
    ends with no read;
  - Q, ends of the call this tab is in that the call itself reports (the server closed it, or removed this
    person, which is how the server ends a group or event call: round 74, Codex 1) with no reason
    handed over by the flow, 1 read each of that call's row for its end reason (D8), at most one per end,
    read when the tab is next visible; it can fall in the same minute as that call's A read (review
    round 70, Codex 3);
  - W, signed-in page loads (a load, a reload, a sign-in), 1 read each of the page's own calls, sent at
    once when the page is visible or when it is first shown (review round 71, Codex 4);
  - L, thread lookups for transcripts that turn ready, 1 read per attempt; a lookup is sent again only
    after a failure while the tab was hidden, with the backoff of a failed read (at most 7 attempts in
    10 minutes);
  - K, joins this person starts, from any tab (a join can start in a hidden tab when an outgoing ring is
    answered there; round 100, Gemini 1), at most 2 requests each: the join's pass request, sent
    whether or not the call then connects (a refused or failed pass still answers; round 99, Gemini 1), its
    tries after a failure counted by their cap in the Requests row (round 98, Gemini 2), and, once the call
    connects, its transcribing line read at once, before the first 15-second tick (review round 73, Codex 5);
  - D, direct-call requests this person sends, as "Requests per direct call" below counts them (ring,
    ringing reports, the response and the hang-up, with their retries and cleanup), from any tab, a hidden
    one included, such as the cleanup a tab sends as it closes (round 99, Gemini 2), all counted here; these
    are writes with small answers, so counting each at a read's 2 KB overstates them (round 98, Gemini 2);
    plus, for an Accept the server refuses as not this person's, 1 read of the call's row, from any tab,
    to say whether it was answered elsewhere (`refusedNote`, `src/app/contexts/use-incoming-call.ts`;
    round 102, Gemini 1 and 2).

  The retry paths are counted by their caps in the Requests row and "After that Stop", which bound
  each one; this line does not restate them (review round 65: the severity table in
  `metered-services.md` makes a missing input here a thin rule 6 count, not a number without
  arithmetic).

  A hidden tab polls nothing and reads only for an incoming ring (the requests it can send, K's pass, D's
  direct-call requests and S's requests, its start too when the tab is hidden after the press; round 100,
  Gemini 2; round 101, Gemini 1, are counted in the formula above), apart from a recording this person keeps running there,
  whose requests are P1604's capture and unchanged here; the ring's read and the recording's room check
  are counted in "Per month".
- **Bytes per read:** about 0.5 KB of headers + 0.5 KB per row, where a row is one running call in the
  person's chats, or one room of this chat still being prepared in the last 24 hours, or, for the
  transcript-ready watcher's reads, one room it watches in its 4-hour window (round 101, Gemini 3); a
  read of one call's row, one chat's transcribing line or one chat's offer, the first-time check and the
  thread lookup each return at most one row (round 103, Gemini 3; round 104, Gemini 1). No list read caps its rows; with up to 3 rows a read is about 2 KB, so a steady hour (T, N, E, C, O, U, S, M, A, Q, W, L, K and D small) is about
  1,260 x 2 KB = 2.5 MB.
- **Per month:** org egress + the sum over visible person-hours of reads x bytes per read + 3 x the
  minutes people record in a hidden tab x 2 KB, because the capture's room check runs while the tab is
  hidden too (P1604's timer, unchanged here; round 81, Codex 2) + the incoming direct rings that reach
  a hidden tab x at most 2 reads of the page's calls each x bytes per read: 1 for the ring, and 1 more
  when it arrived while a read was out and is still ringing when that read answers (`read` and
  `onChatCall` in `src/app/contexts/use-direct-calls.ts`; round 82, Gemini 2, Codex 3; round 83, Gemini
  2) + the K, D and S requests a tab sends in an hour it is hidden throughout x bytes per read, since
  no visible hour holds them (round 104, Gemini 3). The org's
  egress is read from the registry row's "Where usage is read".
- **Fits the plan limit today?** Fits: calls are not on prod yet, and today's org egress leaves room for
  thousands of steady hours a month (private reading: `.private/docs/usage/p1711-cost-budget.md`).
- **Fits at 10x?** Not established: today's visible chat hours on prod are not measured. It fits while
  they stay under the threshold in the same private reading; the first month on prod is read against
  it (task inbox).
- **Past the limit:** Supabase Pro, from $25 a month with 250 GB of egress, then $0.09 per GB (registry row).
- **Per test run** (the test project's own organisation, rule 6), an estimate for a browser file that
  runs D minutes (10 used here; a passing run takes a few) and the CI retries, at about 2 KB per answer.
  The browser file: 13 app reads a minute per person (the bar's 4, the chat pair's 8, the safety poll's
  1) x 2 people x D = 260; the watcher's 8 reads a minute on A's page after the first room ends, at most
  8 x D = 80; its counted requests, at most 163: 63 for the fixture chain (the Requests row's running
  total, which already holds the 16 setup, cleanup and seat-check requests, the sign-ins, the profile
  checks and the people and organization, plus 1 per refused claim), 19 call signals, 20 reads of the
  page's own calls (4 on load, at most 16 on events), 20 chat-entry reads, 8 uncover reads, 10 offer
  and running-call reads, 1 first-time check, 10 for the 2 joins (5 each) and about 12 for the three
  transcription rooms (about 4 each: start, consent, capture, end); 503; plus the transcribing line's
  re-read on each call event while a person is connected, at most 19 x 2 = 38 (each of the 19 call
  signals' events, on each person's page; review round 66, Codex 3); 541; plus up to 2 reads of the
  answered call's row for its end reason, one on each person's page, when the engine's disconnect (an
  end, or a removal, which is how the server ends a group or event call) ends the call there before the
  row event does (review round 67, Gemini 4; round 75, Gemini 4); 543; plus the transcribing line's
  first read when the answered call connects, one on each person's page, 2 (review round 73, Codex 5);
  545 (D's read after an Accept refused as not this person's is not reached here: each Accept in the run
  is pressed by the person the call rings, and the integration file calls the server's functions
  directly, so no app code sends it there; round 103, Gemini 2; round 104, Gemini 2); plus the recording's own requests in the three transcription rooms, which record for at most D
  minutes in all: a slice every 13 seconds and a last slice per room, at most 60 x D / 13 + 3 = 49, and
  an archive chunk every 30 seconds and a tail per room, each its number's reservation, a signed-URL
  request and its upload, at most 3 x (2 x D + 3) = 69, and for each room's last chunk the recording's
  record and the report that its audio is in, 2 x 3 = 6; 124 in all, about 48 at the under-a-minute
  rooms a passing run records (5 slices and 3 chunks a room; review round 75, Codex 5; round 76, Codex
  3; the transcription of each slice is priced by P1596 and P1604, not here). These are first tries. A
  chunk whose upload fails costs more: its signed-URL request and its upload are each tried up to 3
  times on a network failure (`withRetry` in `src/app/data/api.ts`), and the archive queue then tries
  the chunk again with its number kept, at most 3 times on a lasting refusal, so at most 1 + 3 x 6 = 19
  requests a chunk, and for at most 10 minutes on a failure that can clear, waiting 2 seconds and
  doubling up to 30, each wait drawn between 0.8 and 1.2 times that, only while the tab is shown, so at
  the shortest waits at most 29 tries of at most 6 requests, 1 + 29 x 6 = 175 a chunk
  (`src/app/contexts/room-capture-uploads.ts`; review round 77, Codex 3; round 78, Codex 2). The two
  limits are counted apart, so a chunk can fail in both ways: the 10 minutes run from its first failure,
  which at the shortest waits leaves room for 28 tries, and after them only refusals go on, at most 3 in
  all, so in any mix at most 28 + 3 = 31 tries, 1 + 31 x 6 = 187 a chunk (round 79, Codex 1). A reservation that fails is tried again in the same tries, 1 request each, so it stays
  inside that bound. Each slice is sent once and not tried again, and the recording's record and the
  audio-in report are each sent once (round 78, Gemini 3). Only a failing upload makes these retries,
  and a run that sees one is read from its log, not from this estimate. Each recording start also
  sends one warm-up request to the slice function (`prewarmSlicePath`), 3, and each room's ready
  transcript one lookup of its chat thread on A's page, at most 3 (round 79, Codex 2 and 3); 675; plus
  the capture's own room check once a minute while it records (`ROOM_STATE_POLL_MS` in
  `src/app/contexts/room-capture-timers.ts`), 2 reads, 3 when a next room exists and its seat is
  checked, at most 3 x D = 30, none in a passing run's under-a-minute rooms (round 80, Codex 3); 705.
  These are the requests the browser and the test send; the 19, 175 and 187 above are counted the same
  way. **Where this count stops (known limitation, round 81):** it does not count the requests a
  function makes on the server after the browser or the test calls it: its sign-in check, its member
  and room reads, a refused slice's successor reads, its own writes. For the two functions the recording
  calls, these come before the main work and are at least 4 each: each slice request, warm-ups
  included, checks the sign-in, the member row, the room row and the person's open rooms (a refused one
  up to 5, with its successor reads), and each signing request checks the sign-in, the member row and
  the room row and calls the signing Cloud Function (`supabase/functions/transcribe-slice/handler.ts`,
  `supabase/functions/gcs-signed-url/handler.ts`; round 80, Codex 1 and 2; round 81, Codex 1). At the
  run's largest volumes and first tries that is 300 when every check lets the request through, fewer
  when a check refuses it early (a signing request refused after its member and room reads makes 3 and
  does not call the Cloud Function), and at most (49 + 3) x 5 + 23 x 4 = 352 before any writes (round
  82, Codex 2); the call-pass and other functions this file and the integration file call are not
  counted this way (round 81, Gemini 1). Three of these reach a metered service outside Supabase, and
  each is at most 1 per call the browser count already holds: the signing Cloud Function (at most 23 at
  first tries), the call pass's LiveKit request (the LiveKit row), and Gemini, once for each slice that
  passes every check, at most 49, none for a warm-up or a refused slice
  (`supabase/functions/transcribe-slice/handler.ts`, after the warm-up return; priced by P1596 and
  P1604; round 82, Codex 1). Ending a recorded room is a fourth path, P1604's and unchanged here: each
  room's end can dispatch one transcription job, a Cloud Tasks create and a Cloud Run `/process` call,
  after which the worker reads the room's audio and calls Gemini; the browser file ends at most 3 rooms,
  so at first delivery at most 3 x 4 = 12 requests before the worker's own: the database's own call of
  the function, made by its dispatch and not by the browser, so with no preflight
  (`transcribe_room_job_dispatch`), then the function's Google sign-in token exchange, the create, and
  one delivery, which P1604 prices (round 89, Gemini 2 and 3; round 91, Gemini 1 and Codex 1, which
  undid round 90's wrong merge of the first two); the TEST queue delivers a task up to 3
  times (P1626), so at most 3 x (1 + 1 + 1 + 3) = 18 for one dispatch a room
  (`supabase/functions/enqueue-room-transcription/index.ts`; round 83, Codex 1; round 84, Codex 1). A
  job whose processing fails in a way that can clear goes back to pending, and the worker's own
  `/sweep` finds, claims and processes it itself, with no redispatch from the database and no new task (its own
  reads are P1604's; round 93, Codex 1), up to 3
  processing attempts (`MAX_ATTEMPTS`, `services/transcribe-room-batch/main.py`; round 92, Codex 1,
  which corrects round 91's 54), and a job not
  ready yet is put back without using an attempt; these are P1604's worker retries, outside this count
  as a known limitation, read from the worker's log when a run sees one (round 85, Codex 1). The rest stay inside
  the project, and whether Supabase bills a function's own reads of its project as egress is not stated
  on the pricing page as fetched, so it is not verified here. The browser also sends a CORS preflight
  (`OPTIONS`) before an upload `PUT` to a signed storage URL it has not checked yet, at most one per
  upload attempt, 23 at first tries; a failing chunk tries its upload up to 3 times in each of its at
  most 31 tries, so at most 31 x 3 = 93 preflights a chunk on the failure path above; these are
  requests to the storage host, neither storage writes nor Supabase egress, and are kept apart from
  the totals below (`uploadToGCS` in `src/app/data/api.ts`; round 83, Codex 2; round 84, Codex 2,
  Gemini 2). Every signed-in request the browser sends to Supabase is cross-origin too, whether to a
  function, the database API (the call RPCs and table reads) or sign-in, and each can follow one
  preflight when none is cached, never more; so these preflights are at most the browser's own share of
  the requests counted here, at first tries and on each failure path alike: the function calls alone
  are (49 + 3) + 23 + 2 = 77 at first tries, and a failing chunk's signing requests 31 x 3 = 93 more.
  They are kept apart from the totals, and whether Supabase bills a preflight is not verified here
  (`src/app/data/transcribe-service.ts`, `src/app/data/api.ts`, `src/app/data/chat-calls.ts`,
  `src/lib/calls/call-pass.ts`; round 85, Codex 2; round 86, Codex 1, Gemini 1 and 2; round 87, Codex
  2, Gemini 1). A join's call pass is tried again after a failure that can clear, up to 3 tries
  (`CALL_PASS_MAX_ATTEMPTS` in `src/lib/calls/call-pass.ts`), so the 2 joins send at most 2 x 2 = 4
  more pass requests on that failure path, each with at most one preflight, and read from the run's
  log when a run sees one (round 87, Codex 1). A try can fail after the function has made its LiveKit
  request, so on that path the 2 joins make at most 2 x 3 = 6 LiveKit requests, not 2 (round 88, Codex
  2, Gemini 2). 705, plus 3 x R + F,
  where R is
  the file's reconnects (each resyncs its page's calls list 1, and an open chat's running call 2; the
  file's pages stay visible, so R is usually none) and F those of them that also read the offer again
  after a failed read, 1 each (F ≤ R; review round 67, Codex 5), plus Aₑ, the reads of an ended call's
  row when a read of the page's calls no longer returns it before its row event arrives: at most 1 per
  call on each page whose call or own ring it is, so in this file A's 3 rings and B's answered call,
  Aₑ ≤ 4, usually none (review round 68, Codex 2, Gemini 4).
  The integration file in its worst case: about 482 (245 lease attempts, 30 sweep-end reads, 67 table
  calls, about 130 function and pass calls, about 10 for its people and organization), 3 times on CI =
  1,446. The run's shared teardown runs once per run, not once per retry: usually about 9 (1 purge of
  the run's own users, 1 count and at most 7 purges of older leftovers), and in its worst case 302 (1 +
  1 + 300) plus the retries P1532's Cost Budget bounds by the sweep's time budget ("Teardown per run",
  "Failure paths"). About 705 + 1,446 + 9 = 2,160 requests, plus 3 x R + F + Aₑ, x 2 KB = 4,320 + 6 x R
  + 2 x F + 2 x Aₑ KB, about 4.3 MB a run; with the teardown's worst case 705 + 1,446 + 302 = 2,453
  requests, plus 3 x R + F + Aₑ, x 2 KB = 4,906 + 6 x R + 2 x F + 2 x Aₑ KB, about 4.9 MB, plus its
  retries. The 2 KB is each answer; the audio the slices and chunks carry goes into the test project and
  its bucket, not out (review round 66, Codex 4, Gemini 4; round 67, Gemini 4, Codex 5; round 68, Codex
  2, Gemini 4; round 73, Codex 5; round 75, Codex 5).

**Call experience addition (2026-11-25, D15 to D28, revised after review).** These lines are added to
the table above.
- **Requests per direct call:**
  - 1 ring;
  - 1 "ringing" report per ringing tab of the person called (the second and later are no-ops);
  - 1 response (accept, decline, cancel or expire), plus 1 hang-up for an answered call;
  - **the general bound (review round 5r, stated once for every bullet below):** each request below is
    sent at most twice, its first try and one retry; a cleanup (a page close, a sign-out or an account
    change) then sends the call's own cancel or expiry once more if its reply is not in, and 1 hang-up,
    each at most once per call however many requests are owed for it, and cannot recall a try already
    out. So any one bullet's count grows by at most 2 at a cleanup, and a request can be sent 3 times when
    the cleanup lands while its retry's reply is out;
  - a page close or a sign-out while a cancel or an expiry is still out sends it once more (unless its
    reply is already in and only its follow-up hang-up is out) and 1 hang-up, as requests that outlive
    the page: at most 2 more on that path, each sent once per call (review round 5f, Codex 2 and 3); with
    the cancel or expiry and its follow-up hang-up each retried once, at most 5 for that call (review
    round 5r, Gemini 2);
  - an Accept that is dropped while its reply is still out (at its deadline, or when the account
    changes) sends 1 hang-up at once, in case the server took it, and 1 more if the reply then says the
    server did, since the first may have reached the server before the accept (since review round 5n the
    server ends a still-ringing call as missed on that hang-up rather than refusing it, so the second
    finds the call ended; noted in round 5r, Codex); each has
    one retry, and at a page close or an account change the first goes as a request that outlives the
    page instead (review round 5f, Codex 1; round 5g, Codex 1, Opus N2 and N5): at most 4 more requests
    for that call, and only an Accept whose reply is late or lost takes this path; at most 5 when the page
    closes or the person signs out while a retry's reply is still out, since that cleanup sends the call's
    hang-up once more and cannot recall the retry (review round 5q, Gemini 1; one such request per call,
    however many hang-ups are owed for it). Since review round 5h
    (Gemini, Codex, Opus): an Accept whose reply fails, or a second Accept while the first is still out,
    sends the same 1 hang-up with one retry; in a hidden tab that hang-up waits until the tab is shown
    (metered rule 3) unless the page closes or the person signs out first, when it goes as a request that
    outlives the page; the Accept deadline waits once more, 10 seconds, for a call the server shows answered,
    and sends nothing extra;
  - signing out ends the person's calls before the sign-out request (the server stops answering their
    session afterwards): the same requests a page close sends, at most 2 per call (review round 5h,
    Opus F3), and for each ring whose own request is still out (a second Call press can leave two, review round 5j; repeated Call and Cancel presses can leave one per press, and each sends its own, outside the general bound's once-per-call limit, review round 5r, Codex 2), 1 cancel or hang-up of the call its reply names
    (review round 5i, Opus F3). The sign-out waits at most 2 seconds for them: that is a cutoff, not a
    promise they arrive; a request not answered by then still goes out with the page, but may reach the
    server after the session it is sent from has ended, and is then refused (one database error line),
    leaving the call to the sweep (review round 5i, GLM 3);
  - Call, Cancel and Call again in one chat, when the first request's reply comes after the second
    request is out: the first call is handed to the second ring, which takes it (the same call, 0 more),
    or, if that ring ends any other way, 1 cancel with one retry (one per call, however many stale ring
    replies of Call and Cancel pressed again name it while it is out, review round 5s, Codex 1; a stale reply
    that lands after that cancel's reply starts one more, which finds the call ended, so at most one withdrawal per
    Call press, review round 5t, Codex 3; each withdrawal is this cancel with its one retry, review round 5u, Codex
    4), plus 1 hang-up with one retry if the
    server says it was answered; at a page close or a sign-out before that cancel starts, 1 cancel as a
    request that outlives the page (review round 5l, Codex 1, Opus N1 and N3), and once it has started,
    the cancel once more and 1 hang-up, as the general bound says: at most 5 for that call for each withdrawal
    (review round 5r, Gemini 1; review round 5v, Codex 4: N Call presses whose stale replies land one after another
    can start N withdrawals, so up to 2N cancels while the page stays open; only one of them ends the call, and the
    rest find it ended; review round 5w, Codex 4). An expiry the server answers came early (this clock ahead of
    the server's) is taken back the same way, after its own 2 (the expiry and its retry): at most 6 for that call
    (review round 5w, Codex 3), or 7 when the cancel and its follow-up hang-up each fail in transit, the call has been
    taken over on another device, and the page closes during the hang-up's retry (review round 5x, Codex 2; ACCEPT:
    three failures at once, and the extra hang-up is refused by the server). A page close or a sign-out that cancels a ring or a handed-on call itself sends that
    cancel alone for it, not its recorded expiry again and a hang-up (review round 5w, Codex 2). One shape adds to
    these: a call already taken over on another device of mine refuses each of those cancels and then each follow-up
    hang-up (that device holds it; a refusal is not retried), so every withdrawal sends 1 cancel and 1 hang-up, each
    refused with one database error line, and the call goes on there untouched (review round 5w, Gemini 5; ACCEPT: it needs a
    takeover and stale Call replies at once). Since review round 5m: in a hidden tab that cancel waits until the tab is shown
    (metered rule 3), as do the hang-ups above; the person called who withdraws such a call sends 1 cancel
    that the server refuses (one database error line) and then hangs up, as before; a hang-up still owed
    when the page closes goes as a request that outlives the page, so it is sent at most twice, or 3 times
    when a page close, a sign-out or an account change lands while its retry's reply is still out (review
    round 5p, Codex 3; round 5q, Opus);
  - the person called hanging up a call still ringing ends it as missed (review rounds 5m, 5n): the hang-up a
    sign-out or page close sends for an Accept still out is no longer refused when it arrives first, so it
    costs no error line on that path, and the Accept that follows is answered "ended" without a pass;
  - Decline while an Accept of the same call is still out (review round 5n, Opus 1): 1 decline with one
    retry, and 1 hang-up with one retry only if the decline did not end the call (the server took the
    Accept, or the decline failed); 1 more hang-up with one retry if the Accept's reply then says the
    server took it, as before: at most 6 (corrected in review round 5q, Codex 2); a page close, a
    sign-out or an account change while any of these is still out, before the decline's reply or after it
    while a hang-up is owed, sends 1 hang-up more as a request that outlives the page (review round 5o,
    Gemini 1; round 5r, Codex), so at most 7;
  - End call, a join that failed and a switch to another direct call each send 1 hang-up with one retry;
    a page close, a sign-out or an account change before its reply sends it once more as a request that
    outlives the page, and the retry then stops (review round 5o, Codex 2): at most 3 for that hang-up, 3
    only when the cleanup lands while the retry's reply is still out (a cleanup can stop a retry, not
    recall one already sent; bound corrected in review round 5p, Codex 3);
  - Call, Accept and a group or event Join do nothing while a sign-out is under way (review round 5m
    coverage, Gemini 5; round 5n, Opus 3): 0 requests. The mark lasts until the sign-out settles, 10 seconds
    at most (round 5n, Opus 2), so a sign-out that hangs never leaves them dead until a reload;
  - a retry never goes out after a sign-out from this tab has begun, and from a hidden tab it waits until
    the tab is shown (review round 5n, Codex 3, Gemini 2 and 3): at most the requests above, fewer on those
    paths; a page close no longer adds a hang-up the server refuses for a call that may still be ringing
    (round 5n, Gemini 1): 1 cancel only, one database error line fewer;
  - an account change in another tab while a ring request is still out ends that ring once its reply names
    the call, as a sign-out does (review round 5n, Codex 1): 1 cancel or hang-up, sent once;
  - the server refuses a cancel, an expiry or a hang-up that no longer applies (the call answered, ended
    or never answered, or a hang-up from a session of the person called that did not answer it) with an
    error code, and each refusal is one database error line; at most the requests above per call;
  - 2 passes for an answered call (as today), 0 for an unanswered one;
  - 0 for the call line, written inside the ending request;
  - so about 3 to 6 requests per call, and up to about 10 when an Accept's reply is late or lost, plus the
    1 + K engine calls a pass already makes (recounted in review round 5g, Gemini 4 and Codex 5).
- **Requests per page:** `chat_calls_mine()` once per subscribe and once per resync, plus at most one
  per unknown call event (coalesced). For a page left open with a resync every minute, at most 60 an
  hour; normally once per load and once per return to the tab, twice when a read waited while the tab was
  hidden and the chat page's return resync queues one behind it (round 95, Codex 1), and once more for the window
  focus that usually comes with a return, or a click back from another app (round 96, Codex 1).
- **Realtime events per direct call:** 3 to 4 row changes (insert, rang, answered, end), plus the call
  line's INSERT, delivered to each member's open tabs.
- **The sweep:** 1 write per run per call whose people count changed, and 1 update per ringing call it
  ends past the deadline.
- **Engine:** ringing creates no room and uses no participant-minutes, because nobody connects before
  Accept (D17, D18). The first draft's up-to-300 unanswered minutes a month is gone.
- **Per test run:** the browser file places 3 two-browser calls, one answered and connected for the few
  minutes the file takes, the other two declined and cancelled while ringing, so under 40 participant-minutes on the
  test project's own account (corrected in round 49, Codex 1); the new integration
  tests make the requests itemized in the Requests row's integration column (its 18 direct database function calls and
  28 pass-function requests, plus the test-people helpers and retries counted there; the earlier "about 40" was a round
  figure, corrected in round 50, Codex 2) and use no engine minutes.
- **Free:** the notification, the sounds (made in the browser) and the wake lock cost nothing.
- **"Stop with the call" (founder decisions 1 and 2, 2026-11-26):** when a call ends, each person
  whose transcript started in that call sends 1 end-of-transcript request (the recording's own Stop:
  one request under a deadline, not retried; the last audio's upload retries on its own path, as for
  any Stop), so at most 2 per direct call and 1 per person recording in a group call;
  a start pressed in the call that begins only after it ended adds its 1 Stop. This can go from a
  hidden tab, when the other person hangs up while this tab is in the background. Metered-services
  rule 3 names two hidden-tab exceptions (a recording's uploads, a call's sound and video) and not
  this one. The request ends the recording, which stops the hidden-tab uploads the first exception
  would otherwise keep sending, so it lowers the tab's requests. **Open for the founder (review,
  Codex 3):** record this as a third exception to rule 3, or have a hidden tab stop the microphone
  locally and send the Stop when the tab is shown again. The second keeps the recording's room
  open on the server until then.
- **After that Stop (review round 18, Codex 2):** as after any Stop pressed by hand, the ended room
  joins the existing transcript-ready check, which ticks every 15 s in a visible tab and sends
  nothing while no room is watched: when this room is the only one waiting, it adds 1 batched
  status read per tick until the room reads ready, failed or ended-with-nothing, plus, while it
  reads `none`, 1 room read per tick (has it ended; it read the next room and a seat in it too
  before review round 20, Codex 2), and 1 thread lookup once ready: at most 2 requests per tick,
  about 480 per visible hour, for at most 4 hours per watched room (review round 19, Codex 1).
  With N rooms watched at once (several Stops or hang-ups within 4 hours while others kept those
  rooms open), the batch read and the room read each stay 1, however many rooms read `none`
  (one read for all of them, review round 21, Codex 1, which found 1 + N; Gemini 2 found the
  single-room wording), so still at most 2 per tick and 480 per visible hour, plus 1 thread
  lookup per room the tick it turns ready (one per room, as before this work; a batch for it is
  open for the founder, round 22, Codex 5), sent side by side so one that stalls holds back no
  other (round 24, Codex 1), starting beside the room read rather than after it, and given up at
  10 s, which counts as failed: the toast opens session history and that room's lookup is not
  sent again (round 25, Codex 1 and 3). Only when the tab was hidden as a lookup failed or timed out does
  the watch stay, and then the lookup is sent again only at a later visible check after the backoff (a
  failed lookup backs off like a failed read: at most 7 checks in 10 minutes while it keeps failing),
  and an answered one is kept rather than sent again (rounds 30 to 32). Each return to the tab also checks at once and restarts the 15 s
  clock (shared P1604 poll), so the hourly figure is 480 plus 2 per return; returns are the
  person's own tab switches, and a return while a check is still out adds nothing (round 24,
  Codex 2: 10 returns a minute for an hour, the clock then never reaching 15 s, is about 1,200). A room the status read gives no answer for joins that
  same room read rather than adding one (round 22, Codex 1). A tick that comes while the last
  check is still out is skipped, so a slow read is not doubled (round 21, Codex 2); a check is
  given up after 30 s, so one stalled request cannot stop the rest (round 22, Codex 2), and a
  check given up sends nothing more when its answer comes late (round 23, Gemini 1, Codex 1),
  though a thread lookup it already sent still tells, so it is not sent again (round 26, Codex 1);
  after a check given up, or one where a read failed (round 28: either one, Codex 1 and Gemini 2), no check starts for 2, then 4,
  then at most 8 poll intervals, plus up to one more at random, so a server that stopped
  answering gets a check about every two and a half minutes, not every 30 s, and returns to the
  tab do not shorten that wait (round 26, Codex 2: measured in a test as 14 checks in 10 minutes
  without it, at most 7 with it; round 27, Codex 1: 40 in 10 minutes for reads failing at once
  without it, at most 7 with it, each a status read and a room read that fail, so at most 14 failed requests (round 28,
  Gemini 4); round 27, Codex 2); a status read that fails while the tab is hidden counts as a failure too, so the
  return to the tab does not ask again at once (round 28, Gemini 1, Codex 2; round 29, Gemini 2);
  moving between pages keeps the one poll rather than starting another (round 22, Codex 6,
  Gemini 3). A room that is gone is let go at once (round 21, Gemini 1); an ended room reading
  none is let go one check later, which costs that one check's two reads (round 23, Codex 2). A batch read that answers after the tab is
  hidden sends no follow-up; the next visible tick reads again (review round 19, Codex 2). This
  is the Stop's existing cost, now lower; what is new is that a hang-up can trigger it.
- **Error reports (Sentry, review round 33, Codex 5; round 34, Codex 3):** the call screen's two optional parts (the
  chat panel and the chat's Transcribe action) each report a failure at most once per page load, and a part this tab
  could not download after a new deploy is not reported at all. Nothing is sent while the parts work. The budget is the
  broken case, both parts failing on every load: events a month = 2 x call-screen page loads a month while broken,
  sharing the Developer plan's 5,000 errors a month (registry row) with every other error. Today: fits (calls are not on
  prod yet, and the org's other errors are far under the quota; private reading in `.private/docs/usage/`). At 10x: fits
  while 10 x (2 x call-screen page loads + the other errors) stays under 5,000, so a month-long break with more than
  about 250 call-screen page loads at today's scale would not fit. Then the plan drops the excess rather than charging,
  and the cost is lost visibility of other errors, not money. Upgrade named: Team, $29 a month, 50,000 errors (registry
  row).
- **Session replays (Sentry, review round 41, Codex 1):** a page load that sends one of those reports also sends its
  masked replay (`src/main.tsx`: replays only on error, for every such session), at most 2 per page load: 1 per report,
  since the 2 parts report once each and a replay session can renew within a page load after 15 idle minutes (round
  42, Codex 2). They count against the Developer plan's 50 replays a month shared with every other error. Nothing is
  sent while the parts work. Today: fits while 2 x call-screen page loads during a break, plus the org's other replays
  (far under the quota; private reading in `.private/docs/usage/`), stay under 50, so a month-long break with more than
  about 22 call-screen page loads would not fit. At 10x: fits only while 10 x (2 x those page loads + the other
  replays) stays under 50, so, with the other replays as read, any month with a break of
  more than 1 call-screen page load at today's scale does not fit (round 43, Codex 2; the arithmetic is in the
  private reading `.private/docs/usage/p1711-cost-budget.md`). A month with no break adds none. No upgrade adds
  replays at a price the registry row states (Team keeps 50; more is "see pricing"); the other way is code, leaving
  replays off for these two reports. ACCEPT, as P1730 did for its own reports, and for the founder to confirm (listed
  under "Open for the founder"). Past the
  quota the plan drops replays rather than charging (the same verdict P1730 recorded for room errors); the cost is
  that month's replays of other errors, not money. Upgrade named: Team keeps 50 replays (registry row), so more replays
  is not bought by the error upgrade.

1. **Fits the plan limit today?** Monthly participant-minutes = per-user minutes x active callers +
   per-run minutes x runs per month; monthly data likewise. D3 refuses passes at 4,500 minutes and
   45 GB, 90% of the registry row's 5,000 minutes and 50 GB. Minutes are counted from each
   connection's own join time; data is D5's estimate, so the data line caps the estimate, not the
   real bytes (cameras toggled between the sweep's looks can run past it; see Risks). Fits,
   because the stop holds use under the limit; the binding cost is that calls stop for the rest of
   the month once a line is reached. Data, not minutes, binds for calls of more than two people with
   cameras: an eight-person hour with every camera on uses about 19 GB, so two of them leave little
   for the rest of the month.
2. **Fits at 10x?** No. Ten times today's callers reach the pool early in the month, and the stop
   ends calls until the next month.
3. **Upgrade:** the vendor's paid plan (list price on the vendor's pricing page). Not taken: free plan
   with hard limits (founder, 2026-11-24). Our own call server (requirement 11) is the other route:
   its costing from the cloud provider's list prices is still to be read (the price pages render by
   script and the fetch returned nothing on 2026-11-24), so Done-When 3 stays open until it is.

**Transcribing for everyone in a call (founder, 2026-11-27).** One Start now starts a recording on every device in the
call, each of its own microphone: audio uploaded and transcribed per minute is N x the minutes, N the people recording,
at most 8 at the call cap (before, each person pressed Join). Each automatic join is P1604's start, consent, capture and
end, the 4 requests S counts, without the first-time check; each automatic stop is 1 end request, and none is sent from
a hidden tab (sent when the tab is shown). The live read is the call's existing 15-second read with one more count in
its answer: who records and who stopped, and the room's start, no new request (round 117). Each person who recorded in
the room is in at most one of the two lists (one member row per person per room; a seat ended other than by Stop is in
neither: round 125, Codex 5), so the lists grow by at most about 37 bytes per profile id returned, and the sizes below
are upper bounds: every past recorder listed, not per person in the call (review round 118, Codex 5: the call's cap of 8 does not
bound them). A room of 8 adds about 300 bytes a read; a group chat whose 50 members all recorded in one room adds about
1.9 KB a read, every 15 s per tab with this chat's call open, while that room is live. Nothing caps a chat's members, so
this grows with the chat; it is bounded by the room's life, since the read returns a room only while someone records in it.
Round 121's one time per person recording was removed again in round 122 (the read lists only Stops now, which is never
more than the ended seats it listed before). Egress (round 121, Codex 6; recounted in round 122): a read of a room of 8
grows by about 300 bytes, about 72 KB per tab-hour at 240 reads an hour; the 50 worst case grows by about 1.9 KB, about
0.46 MB per tab-hour. At an assumed 100 tab-hours of open calls a month (not measured: no call has run on prod), that is
about 7 MB a month for rooms of 8 and about 46 MB in the worst case, and about 72 MB and 0.46 GB at ten times the use,
against the Free plan's 5 GB of egress (Pro: 250 GB, then the overage rate in `docs/technical/metered-services.md`). A
Stop's request carries one more argument and no new request. Per test run (metered-services rule 6; review round 116, Codex 6): the calls
e2e adds one transcription room with two recorders, one of them joined automatically, and two stops: about 8 lifecycle
requests (start, consent, capture and end for each recorder), about 32 recording requests at a passing run's rate of
about 16 a recorder (5 slices and 3 chunks, as counted above), and one more room end that can dispatch a transcription
job, 4 requests before the worker's own: about 44 a room. The transcribe test makes two such rooms per run (round 118,
Codex 6: the joiner's stop is proven end to end too), so the browser file ends at most 5 rooms, not 3, and its counted
requests rise by about 88 (round 119, Codex 5: this total had stayed at one room). The Mirror test presses Clarify once per run (review round 117, Codex 4): one Clarify draft, so one model call
under the same caps as any Clarify (cost per draft: P1631's figure in `.private/`) and at most 3 invocations of the draft
function (the call and up to two re-asks on a 202), plus the draft start and the thread's reads, about 6 requests. In all,
about 94 counted requests a browser run more than before this work, before the transcription worker's own. The integration
file adds one read of the live line after the first stop (round 120, Codex 8), and round 122 adds about 21 more (two
rejoins with their sessions, four ends, five reads of the live line, and a sweep case of two joins, one sweep, three admin
calls, one read and one end; recounted in round 123, Opus 5), so about 116 across both lanes.

## Related

- P1688 (step one; "Carried to step two", "Proof results so far", Decision Criteria 3 and 4)
- P1709 (meeting invitations; names P1688)
- P876 (earlier two-person video spike; closure is a founder decision above)

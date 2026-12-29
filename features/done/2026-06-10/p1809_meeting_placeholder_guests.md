---
status: all-done
type: story
rank: 404
workstream: clarity-chat
created_date: '2026-12-09'
tags: [clarity-chat, meetings, guests, p1748]
disclosure: public
depends_on: [p1825, p1748, p1820]
related: [p1748, p1825, p1820, p1822, p1302, p1494, p747, p1711, p396]
intent: cold-start
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 01ce574c74a656a4b114cb10d902d653d87e89e1a764c4fa0e50e253f1c77ab9
spec_review_vendors: [codex, openrouter]
completed_at: 2026-12-17
superseded_by: p1955
---

# P1809: Guests join a meeting from a link with a name, as a held account they can claim later

## Problem

> Founder framing, verbatim, 2026-12-10: *"if i want to demonstrate or anybody wants to demonstrate
> lowering the friction of access is the argument is very important"* · *"a way for guests to enter
> meetings without registraiton"* · *"when he joins ... they will be accepting terms and conditions ...
> We kind of hold for them an account, but they didn't register. But they accepted everything. So if
> they register later ... we can keep this data and transfer it to their account."*

**Situation:** P1748 (meeting chats and links) and P1820 (meetings start and fill like Google Meet) are
built on `feature/p1748-meeting-mockups` and await the founder's test. P1748 decision 2 makes everyone
join with a real, registered account: a person with a copied link signs in or signs up at the door, then
waits to be let in. P1825 makes that waiting and admission work like Google Meet.

**Complication:** The product's argument is low-friction access, and every demo starts with "first
create an account". This spec was filed on 2026-12-09 as "measure drop-off first, build guests only past
a threshold"; on 2026-12-10 the founder replaced that trigger and chose a held account (D1-D5).

**Question:** How does a person get from a meeting link into the call with a name and a terms tick, use
the meeting fully, and keep everything if they sign up later?

## Decisions already made

- **D1 (founder, 2026-12-10): build right after P1825, no measurement gate.** The earlier measure,
  threshold, build stages are retired.
- **D2 (founder, 2026-12-10): a held account.** At the door the guest types a name and accepts the terms;
  the system creates a real account with no email or password. Accepting the terms covers transcription
  and the meeting's other functions; no separate consent step.
- **D3 (founder, 2026-12-10): signing up later keeps everything.** The guest adds a login (Google or email)
  to the held account, so all their data stays theirs. If the build finds this is a large build with
  problems, the founder may drop it (Open Question 1).
- **D4 (founder, 2026-12-10): everything inside this meeting, nothing outside it** (agent proposal,
  accepted). A guest uses the meeting's call, chat, points and stories shown in it, transcript and Mirror
  agent. Anything leading outside the meeting (other chats, profiles, starting meetings or chats, inviting)
  shows "sign up to continue".
- **D5 (founder, 2026-12-10): guests use the host's limits.** They count toward the call's size and draw on
  the host's allowance. Billing that to the host's plan belongs to P1822 (pricing enforcement). Until P1822
  ships, cost is bounded by what the server already enforces: each held account gets its own per-person
  monthly call share, and all calls share the site-wide monthly limit; guests do not yet draw on the host's
  own share.
- **D6 (founder, 2026-12-10): this reverses the 2026-04-09 rejection of anonymous sign-in** (docs/decisions.md,
  "Alternatives rejected (A)", a technical call on a /live bug, restated in the 2026-12-08 [product] entry for
  P1748) and P1748 decision 2, for the copied-link door. The email-invite door stays account-based.

- **D7 (founder, 2026-12-14): the door copies Google Meet.** First screen: "Continue as guest" (primary), then
  "Or sign in to join" with the sign-in ways we have. Second screen: "Enter your name to join", the field
  "Enter your name" (60 characters), "Ask to join". Meet's "Do you want people to see and hear you" popup is left
  out (founder unsure about it; P1825's waiting page asks for a device only when it is turned on). The terms tick
  stays ("I accept the Terms of Service and Privacy Policy", the sign-up words), though Meet has only a footer
  line: D2 makes it cover transcription. Agent decision, open to the founder at UAT. (Replaced by a line, D13.2.)
- **D8 (founder, 2026-12-14, "orient on Google Meet"; agent reading): after the call**, Meet's "You left the
  meeting" with Rejoin. Meet never turns a guest into a user, so the offer keeps this spec's words: "Sign up to
  keep this", "Sign up to continue", button "Sign up".
- **D10 (founder, 2026-12-15): for a guest the call is the meeting.** "After ending the call ... the person cannot
  continue." Pressing Leave also leaves the meeting chat, and when the chat's call ends every guest in it leaves (a
  database trigger on `chat_calls.ended_at`). Out of the meeting, the server already refuses the chat, the Mirror, Clarify
  and recording. The guest's screens show only the meeting chat (no chat list, so no "My code", "New meeting", "New
  message" or Mirror); a chat they are not in now shows "Sign up to continue", whose Back goes to the meeting link.
  Rejoin after Leave goes through the meeting link and asks the host again. A lost connection does not leave. This
  replaces D8's "Back to chat" for a guest.
- **D11 (founder, 2026-12-15): for a guest the call screen is the whole product.**
  1. No Minimise and no chat page, also during the call. Chat, threads, the Mirror and Clarify are used in the call screen's
     panel, on a phone too. The chat page is not a guest's route any more: the guest stays on the meeting link, the call
     screen lies over it, and it cannot be closed while the call is on. This replaces D10's "the guest's screens show only
     the meeting chat". Anything in the panel that leads outside says "Sign up to continue" over the call, which goes on.
  2. Limits: a guest counts as a free user, only during a live call. No extra limits. (Replaces D5's "draw on the host's
     allowance" for the guest's own use.)
  3. As in Google Meet, a guest may stay after the host leaves. The call ends on its hour or when the room is empty.
     Checked 2026-12-15: the length comes from the host's plan, not one hour. A Free host's call ends after 90 minutes, any
     other after 180 (`_plan_limits()`, `_chat_call_limits()`); it also ends when the room is empty. Someone alone for 20
     minutes who does not press Stay is taken out (P1825).
  4. The screen after the call is the conversion moment: see D12.
- **D12 (founder, 2026-12-15): the after-call offer and the join screens.** Replaces D8's "Sign up to keep this" and D7's two
  sign-in buttons.
  1. After the call a guest is offered "Host your own meetings" with "Sign up". It lands on Chats, where New meeting is (agent
     decision: the offer is to start a meeting, so it does not return to the one that is over).
  2. The same offer shows when the call ends by itself (its time limit, the month's limit, or the guest taken out of it).
     The call's end also ends the guest's seat, so a guest may read the ended call's row (only that, only a call they were
     in): the screen says why the call ended, not "You were removed from the call".
  3. Join screens, like Meet: the person's own tile with microphone and camera from the first screen on, nothing asked of the
     device until they turn the camera on, and the choices hold into the call; no site header or footer; one "Sign in" (an
     account is made from there); "{host} invited you to a meeting" before any account exists. (The terms checkbox stayed here; D13.2 replaced it.)
     The name comes from `circle_door`, the one thing a signed-out person can read with a link: the host's display name, or that
     the link is dead.
  4. Found by the founder the same day: a browser left signed in as a guest shows "Sign up to continue" on every page, the home
     page too, and "Sign in" was hidden behind "Sign up". "Sign in" is now on that screen and goes to the page they opened.
     Decided 2026-12-16: the home page ends a leftover guest session (D13.3).
- **D13 (founder, 2026-12-16): after the founder's test of the built flow.**
  1. **Signing up keeps the meeting, also after leaving.** D10 takes a guest out when they leave or the call ends, so the new
     account had no meeting and the host's member list lost them, against D3. The seat now comes back in the database when the
     account gains its login (email or Google, whichever browser opens the mailed link), without the "guest" label. Not when the
     host removed or refused them, not in a closed or full meeting, not with a block between them and a member.
  2. **No terms tick box at the door.** One line under "Ask to join": "By joining, you agree to our Terms. Read our Privacy
     Policy." The press accepts them; time and terms version are still recorded (as `notice`, like sign-up's line). Same change
     sign-up made in P1781. Replaces the tick in D7 and D12.3.
  3. **A leftover guest's home page is the normal site.** Out of the meeting, opening `/` ends the guest session in that browser.
     Not while they are in or waiting for a meeting. The after-call screen keeps its guest, so signing up there still works: the
     session is also kept while that screen is open in another tab, or a sign-up email is on its way (agent decision).
     Other pages still say "Sign up to continue".
  4. The message at the call's time limit says "it reached its time limit", not "one hour" (the length depends on the plan, D11.3).
  5. Asking to join and then switching tabs still knocks: accepted as an exception to metered rule 3.
  6. The empty chats page is P1852's. The sign-up email reuses the normal confirmation email's design and words.
- **D14 (agent decision, 2026-12-16, found while joining this with main): a guest is told when a call is recorded.** Studio recording
  (P1799) reached main after the guest rules, so the server refused its reads and a guest saw nothing, against P1799's rule that
  everyone in a recorded call is told. A guest now sees the notice before joining and the label in the call, and may stop the
  recording, like anyone in it. Their own device records nothing and says "Not recorded on this device": they appear in the file as a
  phone caller does. Recording guests too needs uploads that outlive their seat. **Decided (founder, 2026-12-16): guests are recorded
  too.** They accept the terms by joining and see when a recording runs. Not built in this ship; until then a guest records nothing.
  Also closed: a guest the host refused stays out after a new link, and nobody comes back to a meeting whose host has left.
- **D15 (founder's second test, 2026-12-16): two bugs after a refused Google sign-up.** (1) The next try led into the meeting's call
  instead of Chats (D12.1): the destination is now carried over the refusal, for "Sign up" and "Sign in". (2) An email that has an
  account too gave the same message again, so the press looked dead: the message now names the email (agent wording, from the
  existing line). Also: the home page's automatic sign-out sends nothing once its tab is hidden, and starts again when it is shown.
- **D9 (founder, 2026-12-14): a held account has no email.** `profiles.email` may be empty for held accounts only; a
  database rule still requires it for everyone else. Condition set by the founder: it must not be a security issue.

## Appetite

Blast radius: high. Anonymous sign-in is a project-wide auth setting (`supabase/config.toml`:
`enable_anonymous_sign_ins = false` today). Every function a guest reaches must handle an account with no
email. The call pass (`supabase/functions/call-pass/handler.ts`) admits any signed-in session, so a held
account gets one, but the meeting-only scope must be enforced in the database. Reversibility: medium (the
setting and the door can be turned off; held accounts remain). Decision density: low after D1-D6.

## Solution

0. **First, prove the claim path.** Both `enable_anonymous_sign_ins` and `enable_manual_linking` are
   `false` in `supabase/config.toml` today; the claim needs both on. Before building the door, confirm on
   the TEST server that a held account can add Google and email sign-in and keep its id and rows. Record the result here. If it fails,
   stop and ask the founder (D3).
   **Result on TEST, 2026-12-14.** Email: works. An anonymous account confirmed an address through the real mailed
   link, kept its id, stopped being anonymous, and its open session refreshed into a normal one. Google: refused with
   `manual_linking_disabled` until the setting is on; founder approved switching it on for TEST the same day.
   Also found: TEST already allows anonymous sign-in (the stack's default, whatever `config.toml` says), and
   `profiles.email` was `NOT NULL`, so a held account could not have a profile (D9).
   With the setting on, Google linking starts and reaches Google's own sign-in page; the last press there needs a real
   Google account, so it is the founder's (last Acceptance box below).
1. **The door.** A signed-out person opening a meeting link sees whose meeting it is, a name field, a line
   linking the terms (D13.2), and a way to sign in instead. A signed-in person skips the door.
   Wording: D7. The acceptance (time and terms version)
   is stored on the held account. No account is made before the server has said the link is good; when it cannot be read, the press
   says so and can be repeated.
2. **The waiting room.** A signed-in person asks to join through P1825's flow unchanged. A guest asks to join and waits exactly like anyone in P1825; the host sees them
   marked "guest" in the same chip and list and lets them in or not.
3. **Inside the meeting.** Per D4. The meeting-only scope is enforced by the database, not only by hiding
   buttons: a held account's reads and writes succeed only in the meeting chats it was let into.
4. **Limits.** Per D5: a guest counts toward the call's size; the existing per-person monthly cap applies.
5. **After the meeting.** Offer "sign up to keep this". Signing up adds a login to the held account (D3),
   and from then on it is a normal registered account: the meeting-only scope lifts, and the meeting they had left is theirs again (D13.1).

## Invariants

- **Held accounts are denied by default.** A held account is an ordinary signed-in user to the database,
  and the migrations grant to any signed-in user in hundreds of places. Every policy and function a held
  account must NOT reach refuses it (for example, by checking the token's anonymous flag); only the
  meeting surfaces in Solution 3 admit it. The build lists them.

- A held account reads or writes only meeting chats it was let into by a host; enforced by the database
  (row-level security or the function's own check), proven by a test that tries another chat.
- A guest is seated only by a host's press (P1825). A link alone never seats anyone. Signing up gives back a seat the host had
  already given (D13.1), never a new one, and never one the host took away.
- A held account never becomes the meeting's host. P1748 picks the creator while a member, else the
  earliest member (`p1748_meeting_chats.sql`); that choice skips held accounts.
- For a guest, leaving the call is leaving the meeting (D10). A lost connection is not.
- A guest's call screen cannot be closed while their call is on, and no route shows them a chat page (D11).
- Every chat, Clarify, round and call function a guest can reach is listed in the build and tested with
  a held account (P1748 decision 2's reason, docs/decisions.md 2026-12-08 [product]).
- A freed or re-used seat never shows a previous occupant's history (private ruling 2026-11-02, P1494).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Turning on anonymous sign-in opens sign-up abuse site-wide | MITIGATE | Keep the built-in per-IP limit on anonymous sign-ins; held accounts can do nothing outside a meeting (Invariant 1) |
| A leaked link floods the host's waiting list | MITIGATE | P1748 already caps a meeting at 20 waiting asks, for every kind of account; guests use the same cap |
| Unregistered held accounts pile up | DEFER | Fine at demo volume. Unblocked when held accounts exceed 300 (count reviewed monthly, task inbox): delete unregistered accounts unused for 30 days |
| Someone with the guest's device links their own Google account and takes over the held account | ACCEPT | Same exposure as any signed-in device; a held account holds only that meeting's data |
| Many held accounts drain the site-wide monthly call pool | MITIGATE | Host admission plus the waiting-guest cap; P1822 later bills guests to the host |
| iPhone and iPad behaviour is unverified: the branch's iOS guard covers ringing only, not joining from a meeting link | MITIGATE | The build checks a guest join on an iPhone and records the result |
| The claim path (D3) fails or is much larger than expected | MITIGATE | Solution step 0 proves it first; the founder decides before the door is built |

**Non-Goals**
- Do NOT change the email-invite door; it stays account-based.
- Do NOT build pricing or plan billing here; that is P1822.
- Do NOT let held accounts start meetings, invite others or create chats.

## Acceptance Criteria

- [x] A signed-out person opens a meeting link, types a name, asks to join (the terms are in a line under the button; changed from a tick, D13.2), and after the host lets them in is in the call with no email or password given. (`e2e/p1809-meeting-guest.spec.ts`, two browsers on TEST, 5 passed 2026-12-15)
- [x] Within the meeting the guest can send chat messages and open points and stories shown in it; anything leading outside the meeting shows "sign up to continue".
- [x] A held account's attempt to read or write a different chat is refused by the server (shown by a test, not only the UI).
- [x] The host sees the guest marked "guest" in the waiting chip and list within 5 seconds of the guest pressing Ask to join, with the host's tab in front (P1825's bar).
- [x] The guest signs up with Google afterwards and finds the meeting and their messages in their account. (Same path by email: proven on TEST, same id, meeting and messages. Google: opens Google's page; the founder presses once as a test guest.) — founder 2026-12-17 on localhost:5500 against TEST: guest left, signed up with Google, landed on Chats with the meeting ("works").
- [x] A signed-in person opening the link skips the guest door and asks to join through P1825's flow.
- [x] A held account is refused by the server on a sample of non-meeting surfaces (another chat, profiles, creating a chat), shown by tests.
- [x] After the guest signs up, the same account can use the rest of the site normally.
- [x] A guest seated in a freed seat does not see a previous occupant's history (P1494), shown by a test. (Each guest is a new account, so nothing personal carries over: not the Mirror, not the messages as their own. The meeting's chat itself is open to everyone let in, P1748 decision 8.)
- [x] The door, waiting page and call fit at 375 and 320 wide. (Screenshots at 1280, 768, 375, 320; the call's button row was cut off at 320 and now fits, measured by the test.)
- [x] A guest has no way out of the call screen while the call is on (no Minimise, no Escape, no chat page), and has the meeting chat, threads, the Mirror and Clarify in its panel, at 1280 and at 375. (D11.1; live on TEST 2026-12-15, `e2e/p1809-meeting-guest.spec.ts` step 3, 7 of 7 steps passed. The same run leaves from a phone with Clarify open and the sign-up screen stays.)
- [x] When the host leaves, the guest's call goes on. (D11.3; two browsers on TEST, 2026-12-15: 90 s after the host left, the guest was still in the call and its row was still open)
- [x] A guest who left, or whose call ended, signs up and is in the meeting again, shown to members without "guest"; one the host removed or refused, or whose meeting is closed, full or has a block, is not. (D13.1; `e2e/integration/p1809-held-accounts.spec.ts`, 14 of 14 passed on TEST 2026-12-16, migration `20261216050100` applied there)
- [x] The door has no tick box; the terms line is under "Ask to join"; a dead link makes no account. (D13.2; `src/tests/p1809-guest-door.test.tsx`, `src/tests/p1809-d13.test.tsx`)
- [x] A guest out of their meeting gets the normal home page; one in or waiting for a meeting does not lose it. (D13.3; `src/tests/p1809-d13.test.tsx`)
- [x] A guest in a recorded call is told, may stop it, and records nothing. (D14; `e2e/integration/p1809-held-accounts.spec.ts` on TEST, `src/tests/p1809-recording-guest.test.ts`)
- [x] Browser check owed: `/` as a leftover guest, and the door's terms line at 375 and 320. (2026-12-16, live test on TEST in Chromium, pictures read by a separate reviewer: the home page is the normal signed-out site, the terms line wraps inside the margins at both widths.)
- [x] Browser check: /m/:code, guest door, name, waiting page, call and after-call screen in iPhone Safari: the guest joins, and no button hides under the browser's bars. Seen 2026-12-16 in Xcode's iOS Simulator (iPhone 17, iOS 27.2, real Mobile Safari with its toolbars; the founder has no iPhone and asked for Xcode): every button inside the visible 714 px on all five screens; Safari asks for the microphone; with a stand-in microphone the call connects and shows both people.
- [x] Browser check owed: the call's sound on an iPhone: the guest hears the host and is heard. Not shown by the Simulator run: without a real tap Safari kept the sound off (the app showed "Turn on sound") and the stand-in microphone stayed silent. — founder: ship unseen, [post-deploy] look on prod (2026-12-17)

## Done-When

- [x] Solution step 0's result (claim path works on TEST, or the founder's decision if not) is recorded here.
- [x] The founder's wording decisions are recorded here. (D7, D8)
- [x] The build lists every surface a held account can reach (call, chat, points, stories, transcript, Mirror, Clarify, rounds) with a held-account test for each.

## What a held account can reach

The lists in force are `_held_tables()` and `_held_functions()` in `supabase/migrations/20261214163515_p1809_guests_held_accounts.sql`
and `supabase/functions/_shared/guest-allow-list.ts`; everything else is refused, and a test derives the full set of tables from
the live database and fails on one without the rule. How it works: [authentication.md](../../../docs/technical/authentication.md#held-accounts-meeting-guests-p1809).

| Surface | Held-account test (`e2e/integration/`) |
|---|---|
| Door, waiting, admission, host label | `p1809-held-accounts`: the door; a link alone seats nobody |
| Call | `p1809-held-surfaces`: call; `p1809-held-accounts`: never becomes the host |
| Chat, reactions, threads, live messages | `p1809-held-surfaces`: chat; `p1809-held-accounts`: inside the meeting |
| Points and stories shown in the chat | `p1809-held-surfaces`: points and stories |
| Transcript | `p1809-held-surfaces`: transcription |
| Mirror and Clarify | `p1809-held-surfaces`: the Mirror agent and Clarify |
| Listening rounds | `p1809-held-surfaces`: listening rounds |
| Signing up | `p1809-held-accounts`: signing up keeps the account; signing up after leaving puts them back |

Read-only inside the meeting: a guest opens points and stories but taking a position or adding a story says "Sign up to continue",
because those are public records under a profile.

## Pre-deploy Checklist

Order matters: the rules before the door.

0. Count the anonymous accounts that already exist on prod (the old /live flow made some). Each becomes a guest the moment the migration runs: decide what happens to any that are still in use.
1. Apply migration `20261214163515` to prod in a quiet hour. It briefly locks every table; if it meets a busy one it rolls back whole and can be run again. Then `20261215150933` (the host's name on the door) and `20261215155020` (a guest reads why their call ended); both only add, and go before the app code. Then `20261216050100` (signing up keeps the meeting; the door's terms line) and `20261216090000` (guests are told of a recording; two gaps in giving seats back), also before the app code.
2. Deploy the changed server functions.
   Check that the gate is on: `authenticator` must carry `pgrst.db_pre_request = public._held_gate`, and no other function was set there before. After step 3, one guest token must get a 403 on `/rest/v1/events` and on `/graphql/v1`; if not, switch anonymous sign-in off again.
3. Only then turn on anonymous sign-in and manual linking in prod's Auth settings. Keep the per-IP limit on anonymous sign-ins.
4. Deploy the site. Off switch: anonymous sign-in off.
5. On prod, join once as a guest and sign up by email from that account: it must keep its messages and stay signed in.

## Cost Budget

Added at /finish round 2 (Codex, HIGH: the change runs a check on every request, adds a kind of user and spends call minutes in
its live test). Services: Supabase (registry row "Supabase, Free plan") and LiveKit (row "LiveKit Cloud, Build plan") in
[metered-services.md](../../../docs/technical/metered-services.md). "Measured" is the live test's own count of the guest's browser on TEST
(`TRAFFIC` lines of `e2e/p1809-meeting-guest.spec.ts`), recorded audio included in requests where it goes through our server.

| Measure | Per user (one guest, one hour in a meeting; a visit is at most 1.5 hours with a Free host, 3 hours otherwise) | Per hour | Per test run |
|---|---|---|---|
| Requests | Door to the waiting screen: 30 (measured), plus 1 for the host's name (D12). In the call: 46 in 90 s (measured; 43 to 50 across runs, so up to 160 more an hour) x 40 = 1,840. The press reads the profile 1 time, at most 4, plus one session check (unstable network; own test), and the link once more: at most 6 more. Recording (D14): one read every 15 s in a visible tab = 240 an hour, and while a recording runs one "present" write beside each = 240 more, and two requests for each press of Start or Stop by anyone; a hidden guest tab starts neither. Each return to the tab reads once more at once: at most 2 requests and 2 log lines (2 KB), so 20 an hour at 10 returns (assumed), under 1% of the hour; not in the hour's total, counted in the monthly one below. An hour in a call: about 32 + 1,840 + 480 = 2,352, taking every call as recorded. Waiting is separate: one read every 4 s with the tab visible (P1748) = 900 an hour waited | 2,352 x guests in meetings + 900 x guests waiting in that hour | Guest's browser 265 (measured up to the last test) + about 60 for that test = about 325; host and member taken as the same each: 325 x 3 = 975. The leftover-guest test adds about 28 to its waiting screen (measured for the same steps) and about 60 for three home page loads (estimate): about 1,063 in all. Users: 2 created through the admin API + 2 guests, all 4 deleted. The server test (`e2e/integration/p1809-held-accounts.spec.ts`, 15 tests) runs against TEST only: 2 registered accounts and 14 guests a run, all deleted; 205 requests (counted) |
| Egress (bytes) | 44,035 (measured) + 14,933 in 90 s (measured) x 40 = 597,320, so about 0.64 MB; plus recording 480 x 1 KB (assumed) = 0.48 MB; so 1.12 MB | 1.12 MB x guests in that hour | 148,836 (measured) x 3 browsers = about 0.45 MB, plus the last test's about 0.1 MB |
| Log lines | A guest's page load provokes about 10 refused background reads (the gate's 403), 2 lines each (API and database) = 20. One load per visit, 2 with a reload: at most 40. Leaving adds 1 refused write and its one retry = 4 | 44 x guests in that hour | About 8 page loads x 20 = 160, plus 4 |
| Service unit: LiveKit participant-minutes | 60, so at most 90 a visit with a Free host and 180 otherwise | 60 x guests in that hour | About 4 minutes x 2 people = 8. Opt-in (`P1809_LIVE=1`), never in CI |
| Service unit: transcription (Gemini, only while the guest's transcript is on) | 60 min x $0.005 a minute ($0.003 audio + $0.002 text, registry) x 14 / 13 (each 13 s slice repeats 1 s) = $0.32. Charged to the host's monthly allowance (Free 240 minutes, Premium 2,400), so a guest adds no allowance of their own | $0.32 x guests transcribing in that hour | On for about 2.5 minutes x $0.0054 = about $0.01 |
| Service unit: Mirror and Clarify replies (Gemini) | At most $0.105 reserved a reply, or $0.225 in a Clarify thread over a whole transcript; usually about $0.04 (P1547). A guest has a Free person's allowance (D11): 100 replies a month, and at most $2 a day | All guests share everyone's ceiling for replies, $5 a day | 2 Clarify presses, at most 2 x $0.225 = $0.45 |

Signed-out visitors who never become guests (review rounds 7 and 8). Every visible signed-out opening of a meeting link asks for
the host's name once (`circle_door`): also a dead link, a visitor who leaves, and one who chooses Sign in. With V such openings a
month: V requests, V API log lines, V x 1 KB of egress (17 body + 343 headers = 360 bytes measured on TEST for a dead link; a
working one adds the host's name). Nothing repeats it, and a hidden tab asks nothing.

API log lines of the guests themselves: one per request, so 2,352 a guest-hour beside the 44 refusal lines in the table, = 2,396 (the sums below keep 2,394: 168 lines a month at the bound);
and 900 an hour waited. Waiting spends no LiveKit minutes, so LiveKit does not limit it; a hidden tab stops it.

A leftover guest's home page (D13.3) reads their meeting once (`circle_peek`) and then signs out: 2 requests, once per leftover
session, or 1 per opening while the session is kept. Signing up adds no request: the seat comes back inside the sign-up itself.

The check on every request (`_held_gate`) adds no request and no egress: it reads the caller's token and returns at once for a
registered or signed-out person. The migration's triggers write nothing new except closing what a guest leaves open.

1. **Fits the plan limit today?** Yes. With H guest-hours in calls, W hours waited and V signed-out openings a month, the feature adds to the organisation's
   existing use E (egress) and L (log ingestion), both without this feature:
   - Egress: E + H x 1.12 MB + W x 0.9 MB (900 reads x 1 KB, size assumed) + V x 1 KB, against 5 GB.
   - Log ingestion: L + (H x 2,394 + W x 900 + V) lines x 1 KB (line size assumed, not measured), against the limit on the dashboard.
   LiveKit bounds H, but not at our own check: the server refuses new passes once 4,500 minutes are counted, calls already running go
   on, and minutes are counted with a delay, so the total can pass 4,500. The plan's own 5,000 is the bound: H is at most
   5,000 / 60 = 83.3, taken as 84. Nothing bounds W but people's patience. Taking V = 10,000 and W = 84 (as long waiting as in
   calls): egress + 84 x 1.12 MB + 84 x 0.9 MB + 10 MB = + 180 MB; logs + (84 x 2,394 + 84 x 900 + 10,000) x 1 KB = 286,696 lines.
   With what the table names beside its hour: the measured high end, 84 x 160 = 13,440; returns, 84 x 10 x 2 = 1,680; and 10 presses of Start or Stop an
   hour (assumed), 84 x 10 x 2 = 1,680: 303,496 lines = + 304 MB, and egress + 17 MB = + 197 MB. The leftover guest's home page adds 2 requests per guest session, plus 1 per return to a tab hidden mid-read: with 1,000 guests
   a month (assumed) 2,000 lines = 2 MB; 1,000 openings while the session is kept and 1,000 returns (both assumed) are 2,000 more = 2 MB. TEST is another organisation's quota: a browser run is about 1,063 requests and a server run 205, so 20 and 40 runs a
   month (assumed; this branch's own pace, none in CI) are 21,260 + 8,200 = about 30 MB of logs there. Checked 2026-12-16 against that day's private reading of E and L, carried to a full cycle: at today's number of guests both fit; at the bound above egress fits and logs pass the limit by a few percent, so the Pro plan (3.) is needed shortly before guests reach LiveKit's bound. The daily usage check warns at 70% of a limit. [FOUNDER DECISION: accept the Pro plan at that point] Each guest is one monthly active user of 50,000.
   Gemini: transcription spends the host's allowance, which exists without guests too. Mirror replies cannot pass the $5 a day
   for everyone (P1604), so guests add no new ceiling; many guests could use it up for that day.
2. **Fits at 10x?** Gemini: yes, the same two ceilings hold. LiveKit: not if guests and hosts together pass 75 to 83 person-hours a month;
   then new calls are refused, with no surprise bill. Supabase: ten times the openings (V = 100,000: + 100 MB of egress and of logs)
   fits in egress, and no longer fits in logs beside calls and waiting at their bounds; ten times everything, the existing use included, does not fit the Free plan.
3. **Upgrade if not:** LiveKit Cloud, Ship plan, from $50 a month for 150,000 participant-minutes (the paid-tier decision is P1750's).
   Supabase, Pro plan, from $25 a month with 250 GB of egress.

## Known limits (review, 2026-12-15)

- The mailed sign-up link works in the browser that asked for it. Opened on another device, the account is still confirmed, but the person has to sign in there with that email, and the first browser is signed out too. The site's other mailed links have the same limit.
- After "We sent a link to…" a mistyped address can only be corrected by reloading the page.
- "Sign in" on "Sign up to continue" names the page they opened, but the sign-in callback sends some pages (those not on its
  redirect allowlist, such as `/prepare`) to the feed, and the part of an address after `#` is dropped.
- The policy that lets a guest read an ended call was checked on TEST by hand in a rolled-back transaction (another guest, a
  registered person and a running call all get nothing); no stored test repeats the refusals.
- While the camera opens on the join screens, its button still says "Turn on camera"; a second press cancels it.
- A guest who presses "Ask to join" and switches tab at once still knocks from the hidden tab: at most two requests per press (the
  account's name, then the knock), one more, the sign-in, when the link's answer was still on its way, and the link's read itself
  when the press had to wait for another tab that was signing out. Every profile read waits
  until they are back, and is dropped if they leave the page. Accepted by the founder as an exception to metered rule 3 (D13.5).
- A leftover guest who is on Google's sign-up page in one tab and opens the home page in another loses that sign-up attempt: the
  app cannot see a tab that is on Google. They can sign in with Google again; the meeting is then not kept.
- The home page's automatic sign-out checks the tab right before its request; hidden in the few milliseconds after that check,
  the request (and, with notifications on, one that ends them) still goes out, once.
- After a refused Google sign-up the "Sign up to continue" window keeps that answer for this visit of the page: it shows again
  after a reload, or when something else is refused.
- Tagging people (P1521) is not for guests: the server refuses them the list of people. Whichever of P1521 and P1809 lands second
  turns the @ list off for guests (`useMentionPeople`), or typing @ shows them "Could not load the people in this chat".
- A home page left open on "Sign up to continue" stays on it after the meeting in the other tab is over; a reload shows the normal site.
- A guest who was declined, or whose link is full or dead, gets one line and no button. [FOUNDER DECISION: offer "Host your own meetings" there too?]
- The meeting page's loading shape is not centred like the screen that follows, so it moves once.
- A guest who hides the tab while a recording read is on its way may still send up to three requests for it; then nothing until the tab is shown.
- A guest's browser keeps the queue that uploads recordings, empty: the recording notice needs its parts. It sends nothing.
- Signing up gives no seat back when the meeting could not be locked within 3 seconds; the sign-up itself goes on.
- If the last registered person leaves the meeting chat, guests still in it keep the chat but nobody is host.
- A guest who closes the call tab without pressing Leave stays in the meeting chat until the call ends (its time limit, or the
  room empties); the server has no per-person call presence to end it sooner.
- A guest who reloads the page, or opens the link in a second tab, while still let in gets a Rejoin button. The call never
  starts by itself there: that would open the microphone, and a second tab takes the call over from the first.
- If the host makes a new link during the call, a guest who then reloads sees "This meeting link no longer works" and needs the
  new link. The old code is not kept, so the server cannot tell which meeting it meant.
- Finishing an email sign-up during the call: the mailed link opens a new tab, which joins the meeting as the registered person
  and takes the call over from the first tab.
- Rejoin waits for the leave to land, at most 5 seconds. A leave slower than that could still land after a fast re-admission and
  take the guest out.
- If both tries of a guest's leave fail, the server still has them in the meeting, and Rejoin puts them back without asking the host.
- A tap that leads outside from an open Mirror thread closes that thread in the panel; it opens again with Clarify or from the chat.
- After a reload the address can keep `?clarify=` from before. An address with more path after the meeting code opens a "not found"
  page in a new tab.
- A link in the chat to a thread or a message of this same meeting does nothing for a guest: the call's panel cannot open an
  address. The app never makes such links; someone would have to copy one from a browser's address bar.
- A guest who was removed can still change counters on their own ended recording seat, and upload to recording rows they made (at most 100 a day). They read nothing.

## Related

- [P1748](p1748_ad_hoc_meeting_links_for_guests.md) — meeting chats and links; decision 2 deferred guests to this spec.
- [P1825](p1825_meeting_admission_like_google_meet.md) — the waiting room and admission guests pass through.
- [P1822](p1822_plan_record_limits_and_upgrade_prompts.md) — pricing enforcement; owns billing guests to the host's plan.
- P1820 — meetings start and fill like Google Meet (on the same branch).
- [P747](../../p747_guest_live_with_claim.md) — guest /live with a claim moment.
- P1302, P1494 — /live guest seats and seat takeover.

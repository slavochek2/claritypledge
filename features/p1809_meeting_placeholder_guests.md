---
status: week
type: story
rank: 404
workstream: clarity-chat
created_date: '2026-12-09'
tags: [clarity-chat, meetings, guests, p1748]
disclosure: public
depends_on: [p1825, p1748, p1820]
related: [p1748, p1825, p1820, p1822, p1302, p1494, p747, p1711, p396]
intent: cold-start
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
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
  the host's allowance. Billing that to the host's plan belongs to P1822 (pricing enforcement); until P1822
  ships, the per-person monthly call cap that already exists on the server caps each held account's cost.
- **D6 (founder, 2026-12-10): this reverses the 2026-04-09 rejection of anonymous sign-in** (docs/decisions.md,
  "Alternatives rejected (A)", a technical call on a /live bug, restated in the 2026-12-08 [product] entry for
  P1748) and P1748 decision 2, for the copied-link door. The email-invite door stays account-based.

## Appetite

Blast radius: high. Anonymous sign-in is a project-wide auth setting (`supabase/config.toml`:
`enable_anonymous_sign_ins = false` today). Every function a guest reaches must handle an account with no
email. The call pass (`supabase/functions/call-pass/handler.ts`) admits any signed-in session, so a held
account gets one, but the meeting-only scope must be enforced in the database. Reversibility: medium (the
setting and the door can be turned off; held accounts remain). Decision density: low after D1-D6.

## Solution

0. **First, prove the claim path.** Before building the door, confirm on the TEST server that a held
   account can add Google and email sign-in and keep its id and rows. Record the result here. If it fails,
   stop and ask the founder (D3).
1. **The door.** A signed-out person opening a meeting link sees whose meeting it is, a name field, a terms
   checkbox linking the terms, and a way to sign in instead. A signed-in person skips the door.
   [FOUNDER DECISION: the button, field and terms-line wording.]
2. **The waiting room.** A guest asks to join and waits exactly like anyone in P1825; the host sees them
   marked "guest" in the same chip and list and lets them in or not.
3. **Inside the meeting.** Per D4. The meeting-only scope is enforced by the database, not only by hiding
   buttons: a held account's reads and writes succeed only in the meeting chats it was let into.
4. **Limits.** Per D5: a guest counts toward the call's size; the existing per-person monthly cap applies.
5. **After the meeting.** Offer "sign up to keep this". Signing up adds a login to the held account (D3).

## Invariants

- A held account reads or writes only meeting chats it was let into by a host; enforced by the database
  (row-level security or the function's own check), proven by a test that tries another chat.
- A guest is seated only by a host's press (P1825). A link alone never seats anyone.
- Every chat, Clarify, round and call function a guest can reach is listed in the build and tested with
  a held account (P1748 decision 2's reason, docs/decisions.md 2026-12-08 [product]).
- A freed or re-used seat never shows a previous occupant's history (private ruling 2026-11-02, P1494).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Turning on anonymous sign-in opens sign-up abuse site-wide | MITIGATE | Keep the built-in per-IP limit on anonymous sign-ins; held accounts can do nothing outside a meeting (Invariant 1) |
| A leaked link floods the host's waiting list | MITIGATE | Cap waiting guests per meeting [FOUNDER DECISION: the number]; the host can clear the list |
| Unregistered held accounts pile up | DEFER | Fine at demo volume. Unblocked when held accounts exceed a few hundred: delete unregistered accounts unused for 30 days (filed to the task inbox) |
| Calls do not run on iPhone and iPad today (branch `call-provider.tsx` returns early on iOS) | ACCEPT | Same limit as registered users; the door says so instead of failing silently |
| The claim path (D3) fails or is much larger than expected | MITIGATE | Solution step 0 proves it first; the founder decides before the door is built |

**Non-Goals**
- Do NOT change the email-invite door; it stays account-based.
- Do NOT build pricing or plan billing here; that is P1822.
- Do NOT let held accounts start meetings, invite others or create chats.

## Acceptance Criteria

- [ ] A signed-out person opens a meeting link, types a name, ticks the terms, asks to join, and after the host lets them in is in the call with no email or password given.
- [ ] Within the meeting the guest can send chat messages and open points and stories shown in it; anything leading outside the meeting shows "sign up to continue".
- [ ] A held account's attempt to read or write a different chat is refused by the server (shown by a test, not only the UI).
- [ ] The host sees the guest marked "guest" in the waiting chip and list within 5 seconds with the host's tab in front (P1825's bar).
- [ ] The guest signs up with Google afterwards and finds the meeting and their messages in their account.
- [ ] A signed-in person opening the link skips the guest door.
- [ ] The door, waiting page and call fit at 375 and 320 wide. `Browser check owed:` until a browser has seen them.

## Done-When

- [ ] Solution step 0's result (claim path works on TEST, or the founder's decision if not) is recorded here.
- [ ] The founder's wording decisions and waiting-list cap are recorded here.

## Related

- [P1748](p1748_ad_hoc_meeting_links_for_guests.md) — meeting chats and links; decision 2 deferred guests to this spec.
- [P1825](p1825_meeting_admission_like_google_meet.md) — the waiting room and admission guests pass through.
- [P1822](p1822_plan_record_limits_and_upgrade_prompts.md) — pricing enforcement; owns billing guests to the host's plan.
- P1820 — meetings start and fill like Google Meet (on the same branch).
- [P747](p747_guest_live_with_claim.md) — guest /live with a claim moment.
- P1302, P1494 — /live guest seats and seat takeover.

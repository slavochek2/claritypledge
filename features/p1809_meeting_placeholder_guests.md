---
status: week
type: story
rank: 404
workstream: clarity-chat
created_date: '2026-12-09'
tags: [clarity-chat, meetings, guests, p1748]
disclosure: public
depends_on: [p1825, p1748, p1820]
related: [p1748, p1825, p1820, p1302, p1494, p747, p1711, p396]
intent: cold-start
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1809: Guests join a meeting from a link with just a name, no account

## Problem

> Founder framing, verbatim, 2026-12-10: *"if i want to demonstrate or anybody wants to demonstrate
> lowering the friction of access is the argument is very important"* and *"a way for guests to enter
> meetings without registraiton"*.

**Situation:** P1748 (meeting chats and links) and P1820 (meetings start and fill like Google Meet) are
built on `feature/p1748-meeting-mockups` and await the founder's test. P1748 decision 2 makes everyone
join with a real account: a person with a copied link signs in or signs up at the door, then waits to be
let in. P1825 then makes that waiting and admission work like Google Meet.

**Complication:** The product's argument is low-friction access, and every demo currently starts with
"first create an account". This spec was filed on 2026-12-09 as "measure drop-off first, build guests only
if a threshold is crossed". On 2026-12-10 the founder replaced that trigger (D1 below): the demo needs
no-account entry whatever the drop-off count says.

**Question:** What is the smallest guest that gets a person from a meeting link into the call by typing a
name, and what may that guest see, do and keep?

## Decisions already made

- **D1 (founder, 2026-12-10): build right after P1825, no measurement gate.** The earlier Stages 1-3
  (measure, threshold, then build) are retired. Counting the door stays as a Done-When item, not a trigger.
- **D2 (founder, 2026-12-10): a guest gives a typed name only**, as /live guests do today. No email, no code.
- **D3 (founder, 2026-12-10): this reverses P1748 decision 2 for the copied-link door only.** P1748
  deferred name-only guests (docs/decisions.md 2026-12-08 [product], which records anonymous sign-in as
  rejected 2026-04-09). The email-invite door stays account-based.

## Appetite

Blast radius: high. A new kind of caller reaches the meeting page, the waiting room, the call pass
(`supabase/functions/call-pass`, which today serves only signed-in users) and the chat beside the call.
Reversibility: medium (a feature flag can close the guest door; guest rows need cleanup). Decision
density: several founder calls remain (Open Questions).

## Solution

1. **The door.** A signed-out person opening a meeting link sees whose meeting it is and two ways in:
   **join as a guest** (type a name) or sign in. [FOUNDER DECISION: the button and field wording.]
2. **The waiting room.** A guest asks to join and waits exactly like a signed-in person in P1825; the
   host sees them in the same waiting chip and list, marked as a guest, and lets them in or not.
3. **In the call.** A let-in guest gets a call pass for that one meeting and nothing else. What they see
   beside the call is Open Question 1.
4. **Identity.** The guest's identity is scoped to one meeting and is not a site account. Whether it is a
   name-plus-secret held in the browser (the /live guest seat pattern, P1302, P1494) or something else is
   the implementing agent's design, within the Invariants. Using the platform's anonymous sign-in
   (rejected 2026-04-09 because it is a project-wide auth change) needs its own founder decision first.
5. **After the meeting.** Offer the guest to sign up. What, if anything, carries into the new account is
   Open Question 3.

## Invariants

- A guest of any kind never reaches a chat, Clarify, round or call function that has not been re-checked
  for that caller (P1748 decision 2, docs/decisions.md 2026-12-08 [product]).
- A guest is admitted only by a host's press (P1825). A link alone never seats a guest.
- A guest's access ends with the meeting: the same name and link cannot be used to read the meeting chat
  afterwards, and a freed guest seat never shows its previous occupant's history (private ruling
  2026-11-02, P1494 seat takeover).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A guest reads the chat's earlier history, transcript or points | MITIGATE | Open Question 1 decided before build; default is the live call only |
| Transcription of someone with no account and no recorded consent | DEFER | Open Question 2 decided before build |
| Spam or strangers knocking with a leaked link | MITIGATE | Every guest waits for the host's press (Invariant 2) |
| Guest rows pile up in the database | MITIGATE | Guest identity expires with the meeting; cleanup named in the build |
| iPhone and iPad guests cannot join calls (P1711 D13) | ACCEPT | Same limit as signed-in users; the door says so instead of failing silently |

**Non-Goals**
- Do NOT change the email-invite door; it stays account-based.
- Do NOT turn on the platform's anonymous sign-in without a recorded founder decision (Solution 4).
- Do NOT let guests start meetings, invite others or create chats.

## Acceptance Criteria

- [ ] A signed-out person opens a meeting link, types a name, asks to join, and after the host lets them in is in the call with no account created.
- [ ] The host sees the guest in the waiting chip and list, marked as a guest, within the same time as a signed-in asker (P1825).
- [ ] A guest who is not let in never reaches the call, and the same name and link cannot read the meeting chat after the meeting ends.
- [ ] The door, waiting page and call fit at 375 and 320 wide. `Browser check owed:` until a browser has seen them.

## Done-When

- [ ] Open Questions 1-3 have founder answers recorded here before `/dev` starts the build.
- [ ] Counts of signed-out link openings → guest joins vs sign-ins are visible in production analytics (no meeting codes or names in events).

## Open Questions

1. What does a guest see beside the call: nothing, the chat from the moment they joined, or the whole history? Transcript and points?
2. How does a guest consent to transcription without an account (P1711 reuses the transcribe banner)?
3. On signing up afterwards, what moves into the new account: nothing, or this meeting (reuse the /live guest claim, P747, P1494)?

## Related

- [P1748](p1748_ad_hoc_meeting_links_for_guests.md) — meeting chats and links; decision 2 deferred guests to this spec.
- [P1825](p1825_meeting_admission_like_google_meet.md) — the waiting room and admission guests pass through.
- P1820 — meetings start and fill like Google Meet (on the same branch).
- [P747](p747_guest_live_with_claim.md) — guest /live with a claim moment.
- P1302, P1494 — /live guest seats and seat takeover.

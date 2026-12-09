---
status: backlog
type: story
rank: 338
workstream: clarity-chat
created_date: '2026-12-09'
tags: [clarity-chat, meetings, guests, p1748]
disclosure: public
depends_on: p1748
intent: cold-start
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1809: Placeholder guests for meeting chats, only if people drop off at the door

## Problem

Filed by the agent as the follow-up P1748's Done-When requires. The founder did not discuss guests in the
filing conversation; the intent comes from P1748 decision 2 and docs/decisions.md 2026-12-08 [product].

**Situation:** P1748 makes everyone join a meeting chat with a real account. An email invite creates or signs
in the account with one press. A copied link asks the person to sign in or sign up at the door, then to
wait until the host lets them in.

**Complication:** P1748 decision 2 deferred placeholder, anonymous and name-only guests on purpose. They
would add a new kind of caller to every chat, Clarify and listening-round function, and they reverse the
ruling against anonymous sign-in (recorded in docs/decisions.md 2026-12-08 [product], P1748, as rejected on
2026-04-09; that original entry was not located when this spec was filed). The same entry names the
trigger: "invited people drop off at the sign-in door rather than join". P1748's risk row calls that
drop-off "Measured", but as built **nothing measures it**. Neither the link page nor the invite page sends
an analytics event, and invite rows are deleted a day after they expire.

**Question:** What is the measurement, what threshold of drop-off triggers this work, and only then: what
is the smallest kind of guest that gets a person into a meeting without an account?

## Appetite

Low blast radius while this sits in backlog: the first deliverable is a measurement, not a guest. If it is
triggered, the blast radius becomes high (a new kind of caller across chat, Clarify, calls and rounds), and
decision density is many founder calls. Reversibility of the measurement: easy (events and a query).

## Solution

**Stage 1, measure (build this first):**
- Count the two doors from the moment a person arrives:
  - email invites sent → invite page opened → pressed → seated (member) or waiting;
  - link page opened signed out → signed in or signed up → asked → let in.
- The email door's server side is already in the tables: sent, used, pending and member rows with
  `way = 'email'`. The link door's signed-out half is visible only in the browser, so it needs client
  events (production analytics only, docs/technical/analytics.md).
- Counts must not depend on keeping third-party addresses: invite rows are deleted a day after expiry
  (P1748). Count without the address, or record counts before the purge.

**Stage 2, decide:** [FOUNDER DECISION: the drop-off threshold that triggers Stage 3. For example, what share
of people who open a meeting link signed out never reach "asked", over how many arrivals.]

**Stage 3, only if triggered:** design the guest. Open, and every option is a founder call: a name-only
guest scoped to one meeting chat, an anonymous auth account (reverses the 2026-04-09 ruling), or a
placeholder account claimed later by email (the P747 claim pattern). Whichever is chosen, every function
P1748 lists in its Technical design must be re-checked for the new caller.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Too few real meetings to tell drop-off from noise | ACCEPT | State the minimum number of arrivals with the threshold; until reached, the answer is "not yet" |
| Client events on the signed-out link page record the meeting code | MITIGATE | The code is redacted like a /live code (P1748); events carry no code or ticket |
| Building guests before the trigger | MITIGATE | Stage 3 starts only after the Stage 2 decision is recorded here |

**Non-Goals**
- Do NOT build any guest, placeholder or anonymous account before Stage 2 is decided.
- Do NOT change P1748's door (email invite, copied link, waiting list) as part of measuring it.
- Do NOT keep invited email addresses longer to make the count easier.

## Invariants

- A guest of any kind never reaches a chat, Clarify or round function that has not been re-checked for that
  caller (P1748 decision 2, docs/decisions.md 2026-12-08 [product]).

## Done-When

- [ ] Both doors are counted step by step on production, and the query or dashboard that reads them is named here.
- [ ] The founder's threshold for building guests is recorded under Stage 2.
- [ ] Either the threshold is reached and Stage 3 is specified, or the spec records "not triggered" with the counts and date.

## Related

- [P1748](p1748_ad_hoc_meeting_links_for_guests.md) — meeting chats; decision 2 deferred guests to this spec.
- [P747](p747_guest_live_with_claim.md) — guest /live from a letter with a claim moment (a placeholder pattern to compare).
- [P1800](p1800_new_group_from_chats.md) — New group, the other P1748 follow-up.

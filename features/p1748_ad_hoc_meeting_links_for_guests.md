---
status: backlog
type: story
rank: 332
workstream: events
created_date: '2026-11-30'
tags: [calls, meeting-room, guests, invitations]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1746
  - p1711
  - p747
---

# P1748: Ad hoc meeting links that people without an account can join

## Problem

> Founder framing, verbatim, 2026-11-30: *"do we need a separate spec where people can create meeting links ad hoc and invite people who are not users ... these temporary users can become proper users"* and, on placement: *"From chat? But why from chat? Does it make sense to do it from chat?"*

**Situation:** P1746 gives online **events** a meeting room, reached by registered, signed-in people.
P1711's calls live inside chats and need an account: the call pass is issued only to a
signed-in user (`supabase/functions/call-pass`). Clarity Live already lets a guest join a session
through a shared code (guest seats, P1302, P1494), but its guests are ephemeral and keep nothing
(P396). Claiming guest data into a later account exists only as a backlog proposal for letters
(P747), not as a built flow.

**Complication:** Outside events and Clarity Live there is no way to send someone a link to
a video meeting, and someone without an account cannot join a P1711 call. The founder agreed on 2026-11-30 that this waits
until the event meeting room works: *"ok so this is follow spec after i guess but not needed now"*.

**Question:** Where does a host create a meeting link, who can join it without an account, and
what does a guest keep if they sign up afterwards?

## Appetite

Blast radius: high. It opens calls to people without an account, which touches access control,
consent and who can read a chat's transcript and points. Reversibility: medium. Decision density:
high. Every Open Question below needs a founder decision (3 and 4 also have a legal side: processing a non-account's voice). Backlog: designed only after P1746 has run one real online event, and released to guests only after P1711's founder-only waiver items are done.

## Solution

Not designed yet. Starting direction from the 2026-11-30 conversation (agent's recommendation, not
a decision): a call always belongs to a chat, so the link is a share link to a group chat's
meeting room ("Start a meeting → copy invite link"). A **New meeting** button would create that chat
quietly, so the host never thinks about chats. A guest opens the link, sees whose meeting it is,
enters a name and joins, then may create an account and keep what they are entitled to keep.

### "Your meeting is ready" (founder-requested, 2026-12-04)

> "when we do in meetings room meeting for guests we can also have this thing … You see this add others and this cool thing that pops up and you can close."

When a meeting is created from a link, the host gets a small card inside the call with the meeting link, a copy button, and a way to add people. The card can be closed and does not cover the controls or a round. Closing it only hides the card; the link stays valid. How it is found again, who sees it, and what "add people" offers depend on Open Questions 1, 6 and 7, so it is designed with them. Wording: [FOUNDER DECISION: card title and buttons. The example was "Your meeting's ready" and "Add others".]

## Open Questions

1. Where is the link created: from a chat, from a **New meeting** button, or both?
2. Per link, may the host choose "registered people only" versus "anyone with the link"? (The founder raised this.)
3. What can a guest see: the chat history before they joined, the transcript, the points?
4. Consent: how does a guest consent to transcription without an account (P1711 reuses the transcribe banner)?
5. On signing up afterwards, what is claimed into the new account? Reuse Clarity Live's guest-claim (P747, P1494) or design new?
6. Abuse: what stops a forwarded link from filling a meeting or draining the shared monthly minutes (account-wide limits, P1746)? Who may create links?
7. What does a link admit to: one meeting, every future meeting in that chat, or chat membership? How long does it live, and can the host revoke it?
8. Guest identity: a typed name only, or a verified email? How is the guest tied to their later account across devices?
9. iPhone and iPad guests, where calls are not offered (P1711): what do they see?
10. Read access for account-less guests: P1302 existed because guests had no identity for row-level security to test. What identity does a call guest carry?

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Guests read a chat's private history or transcript | DEFER | Open Question 3, decided before any build |
| Forwarded links consume the account-wide call capacity | DEFER | Open Question 6; P1746's limits apply |

**Non-Goals**
- Do NOT design before P1746 has run one real online event; do NOT release to guests before P1711's waiver items are done.
- Do NOT change event meeting rooms (P1746) or the in-person event flow.

## Acceptance Criteria

- [ ] Open Questions 1 to 10 are answered by the founder and recorded here before `/dev`.
- [ ] In a signed-out browser on a second device, a person opens a host's meeting link, enters a name and appears in the host's meeting.
- [ ] A host who creates a meeting from a link sees the card, copies the link with one press, and closes the card; the link still admits the guest afterwards. The card fits at 375 and 320 wide and does not cover the call controls.
- [ ] That guest signs up afterwards and finds in their account each item Open Question 5 listed, and a second guest from the same meeting who did not sign up sees nothing from it.

## Related

- P1746 (event meeting rooms), P1711 (calls in chats), P747 (letters guest flow with claim), Clarity
  Live guest seats (P1302, P1494), ephemeral guests (P396).

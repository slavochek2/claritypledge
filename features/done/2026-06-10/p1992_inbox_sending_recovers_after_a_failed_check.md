---
status: all-done
type: story
rank: 493
workstream: infrastructure
created_date: '2027-01-02'
tags: [kanban, inbox, outreach]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
related: [p1873, p1880, p1883, p1991]
spec_review_hash: f4db3368bb230c5023075094e074f3e97e54942042703f396721cfa0db8aae2a
spec_review_vendors: [gemini, openrouter]
completed_at: 2027-01-02
---

# P1992: The Inbox says which part failed, and sending comes back by itself when Beeper does

## Problem

**Situation:** The private command behind the Inbox reads two sources: the outreach app on a server, and Beeper on this
Mac. Send is offered only while the last stored check could read Beeper (P1880).
**Complication:** On 2027-01-02 a check ran while Beeper was closed. Beeper was opened again, but the page went on saying
"Sending is not possible right now" until the next check, and did not say why. The same afternoon the reads of the
outreach app failed for about twenty minutes, and every send needs such a read first.
**Question:** How does the founder see what is wrong, and get Send back without having to know about checks?

> Founder, 2027-01-02: "Say which part failed and what to do" · "When Beeper is back, sending becomes possible without me
> pressing Check now." · "Log each read's duration and failing step. Retrying this read once is fine, because it changes
> nothing."

**Cause of the failed reads (from the logs of that afternoon).** Not the app and not its server: between 16:31 and 16:51
this Mac's connections to three Google addresses were reset or hung, for every tool that used them. Of the six reads in
that time three never got as far as the server's tunnel and three hung in it. The Mac moved to another Wi-Fi network at
16:52:06, and the next read took its usual 10 s.

## Appetite

Blast radius: normal. Founder-local Inbox and its private command. The sensitive surface is Send. Reversibility: git
revert; every new field is optional. Decision density: none open. Whether a send needs the outreach app's read at all is
the founder's decision and is **not** changed here.

## Solution

**Contract additions.** Optional, read by P1880's lenient readers. `version` stays 1.

| Where | Field or command | Meaning |
|---|---|---|
| top level | `sources.beeper`: `ok`, `not-open`, `connecting`, `failed` | How the last read of Beeper went |
| top level | `sources.linked_helper`: `ok`, `no-answer`, `failed` | The same for the outreach app |
| command | `beeper-check` | Asks Beeper whether it is ready. If so, reads the chats from Beeper alone and stores them. Prints `state`, one of the four above. Sends nothing, and does not read the outreach app |
| refusal | `beeper-not-open`, `beeper-connecting`, `linked-helper-no-answer` | New, beside `beeper-not-read` and `linked-helper-not-read`, which exist but have no words of their own yet |

**1. Words.** Shown beside Send when it is off for this reason, or when a send was refused for it. In the header the line
that says when the last check ran also names the part that failed.

| State or refusal | Text |
|---|---|
| Beeper not open | Beeper is not open. Open it, and sending comes back by itself. |
| Beeper connecting | Beeper is still connecting. Sending comes back by itself when it is ready. |
| Beeper could not be read | Beeper could not be read. Copy the answer and send it in LinkedIn. |
| Linked Helper, no answer | Linked Helper did not answer. Nothing was sent. Try again in a minute. |
| Linked Helper answered with an error | Linked Helper could not be read. Nothing was sent. |

In the header: "Last check failed: Beeper is not open." and then the time of the last check, as today. When both failed, both
are named, Beeper first. Once Beeper is read again only what still fails is named. Without `sources` the line is today's.

The first parts of these texts are the founder's words of 2027-01-02.

**2. Sending comes back.** While the view says Beeper is `not-open`, `connecting` or `failed` (a missing or unknown value is
none of these) and the Inbox is open and visible, the page runs `beeper-check` at once and then 5 s after each answer. The
server runs one at a time, never beside a Check now, and answers "busy" otherwise. Each answer updates the words. On `ok` the view is read again.
This never sends anything and never touches a draft. It rests while Check now or a send of this page runs.

**3. The read of the outreach app** (private half): at most two tries, the second only when the first got no answer. Before
a send 30 s and then 15 s, together the 45 s of today, far from the 120 s after which the board ends a send. In a check
80 s and then 40 s, where one try had 150 s. Each try, and each read of Beeper, is
written to a log beside the stored data: time, source, try, seconds, result, and the step that did not finish (sign-in
with Google, tunnel, server, reading the data). No names, no text. The look every 5 s is no such
read and is not logged: it would bury the rest.

## Invariants

- A send still needs a fresh read of both sources (until the founder decides otherwise), and is never repeated by itself.
- The automatic look at Beeper cannot send, and cannot lift any other hold.
- The server logs nothing of the command's output. What it passes on is a code, and the page shows its own words for it (P1873, P1883).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A page left open asks every 5 s | ACCEPT | Only while Beeper is down and the tab is visible; one local call |
| LinkedIn is signed out in Beeper: "still connecting" stays | ACCEPT | The founder opens Beeper and sees it there |
| A send gets less time per try, and a slow read that would have finished fails | MITIGATE | The first try gets twice the time of the second; one of the 57 good reads in the logs took longer than that |

**Non-Goals**

- Do NOT change what a send checks, or send without the outreach app's read.
- Do NOT start Beeper from the board, or repair the network.
- Do NOT run a real send in any test.

## Acceptance Criteria

- [x] With Beeper closed at the last check, Send is off with "Beeper is not open", and the header names it too
- [x] While Beeper reports that it is connecting, the words say so. Within 15 s of Beeper being ready Send is on, without a
      click, and the text typed meanwhile is still in the box
- [x] Nothing is sent by this, and a person held for another reason stays held
- [x] A send refused because Linked Helper or Beeper did not answer says so in the words above, and the text stays
- [x] The page does not ask while Beeper is ok, while the tab is hidden, or after the Inbox was left
- [x] A view without the new fields, or with nonsense in them, loads and behaves as before
- [x] Private command: a read without an answer is tried once more and no third time; one that answered with an error is not;
      the log has every try with its seconds and step. A send makes at most one post in every case
- [x] At 1440, 768, 375 and 320 px the new texts are not cut off

## Evidence (2027-01-02)

- Board: 167 unit tests and 78 Inbox browser tests, 13 of them new in `e2e-inbox/p1992-recover.spec.ts`. Private command: 130
  tests, all against a fake Beeper and a fake reader.
- Read for real, without sending: the outreach app in 9.3 s, Beeper in 0.5 to 1.9 s. A read cut off after 4 s on purpose named
  the step it was in.
- Not exercised for real: a send, and Beeper being closed and opened again.
- Three server tests fail on main as well (`api`, `opportunities`, `security`).
- Known limit: with both parts failed, the header's line is long and "Check now" moves to a second row at 1440 px.

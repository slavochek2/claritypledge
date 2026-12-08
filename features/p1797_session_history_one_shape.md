---
status: backlog
type: comment
rank: 335
workstream: live
created_date: '2026-12-08'
tags: [sessions, history, listening-round, transcripts]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 0935f86848ba5012ef7efae808e4ee24b51df81dc7476113e4320cc616bf5d25
spec_review_vendors: [gemini, openrouter]
---

# P1797: Session History has no shape: what is it for, and one form for its three kinds of entry

## Problem

**Situation:** Session History (`/sessions`) is a list by day. Today it has two row kinds (`src/app/components/sessions/session-list.tsx`): a `/live` session row (partner, time, "N rounds", or a faded "no rounds completed" when abandoned), which opens a detail view listing its rounds and a link to its transcript; and a transcribed room/event row (P1307, `TranscriptionSessionRow`). P1778, about to ship, adds a third: a listening round from a call or meeting room, one row that opens the chat, where the reader sees the topic (a story or a point) and the end result. Transcripts appear either inside a `/live` session's detail or as their own room/event row.

**Complication:** No one decided what the page is for. The founder looked at it during the P1778 UAT (2026-12-08):

> "now it has, it seems, at least three different kinds of items. One is session history from live call. It's very different than the one from a meeting room or a call. And then we have just transcripts. We put it there in the middle. And right now, it seems like there is no strategy at all. So session history is kind of a dumpster."

> "what we don't see, I think, is necessarily how the person went there. Because in Slash Live, the session history shows all rounds, right?"

> "I don't know, what is the purpose of session history? But I guess it's about finding out what was being clarified and then seeing how it was verified or not."

> "in the meeting room or in the call, I guess the difference is that sometimes the transcript is there, right? if it was transcribed, in which case it's in a thread, I guess. So, maybe it's good to see this thread"

**Question:** What is Session History for, and what shape follows from that for every kind of entry?

### The founder's intent, steelmanned

Session History is where a person goes back to **what was clarified and how it was verified**. Every entry answers the same three questions, whatever the setting: *what was being clarified* (the story, point or topic), *how the pair got there* (the rounds, the numbers on the way, the transcript if there is one), and *where it ended* (understood, a badge point, or not yet). A `/live` session already shows the "how" through its rounds. A call round shows the "what" and the "end" but hides the "how". A transcript is part of a session's "how", not a separate kind of entry. If every entry had one form built on those three questions, the page would stop being a pile of three formats and become a record of a person's clarifying work.

The founder judged this **not urgent** (2026-12-08): the work that mattered in P1778 was badges in calls, and that works.

## Appetite

- **Blast radius:** one page (`/sessions`) and the entry points into it.
- **Reversibility:** high. It is display only, and no data changes are expected.
- **Decision density:** high. The purpose and the shape are both founder calls.

## Research Questions

1. **Purpose.** Is Session History a journal of everything the person did (P813), a record of what was clarified and verified, or both: the journal as the order, with "what, how, end" as each entry's form?
2. **One form.** Can every entry kind share one form showing what, how and end? The kinds to cover: a `/live` session (with rounds; abandoned with none; with or without a transcript in each state), a transcribed room or event (P1307), and a call or meeting-room round (P1778). For each, what is there today for what, how and end, and what is missing? A call round's row shows no "how"; a `/live` row shows a count, and its "how" sits one tap deeper.
3. **Transcripts.** Should a transcript stay its own entry, or belong to the session or call it came from? When a call was transcribed, should its round's entry open the transcript thread?
4. **Grouping.** Should several rounds in one call group under that call, as `/live` rounds group under their session?
5. **Where an entry opens.** Should it open the chat (as P1778 does today), the round's thread, or a history detail view?

## Decision Criteria

1. **Purpose** → [FOUNDER DECISION: what Session History is for]. Research questions 2 to 5 are answered after it, not before.
2. **One form** → adopt it for a kind when each of what, how and end can be shown from data already recorded for that kind (an empty part, such as an abandoned session's "end", shows as empty, not invented). A kind with no recorded data for a part keeps its own form, and the decision names the missing part.
3. **Transcripts** → where a transcript's link to its session or call is already recorded, the decision is the founder's: show it inside that entry, as its own entry, or both. Where no link is recorded, it stays its own entry, since making one would be a data change (a non-goal here).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Re-shaping hides entries people rely on finding | MITIGATE | Nothing that appears today disappears from the page; an entry may move inside another (a transcript inside its call) only if the founder decides so under criterion 3 |
| A shared form flattens `/live`'s richer round detail | ACCEPT | The "how" part can carry more for `/live` than for a call |

**Non-Goals**
- Do NOT change how rounds, badges or transcripts are recorded. This spec is about display and purpose only.
- Do NOT build anything before the purpose decision is made.

## Invariants

- A session that happened does not vanish because it "did not count" (decisions.md 2026-04-25, P813). This holds whatever purpose is chosen in research question 1; it limits what may be hidden, not how entries are shaped.

## Deliverable

A decision: the purpose, one entry form (or the reason a kind keeps its own), and where transcripts belong. Then a feature spec or a change-request against P1778 / P405 for the build.

## Related

- P1778: added call rounds to Session History.
- P1307: event transcription into sessions.
- P1289: Session History avatars.
- decisions.md 2026-04-25 (P813, journal not curated list); 2026-03-17 (transcript row above rounds).

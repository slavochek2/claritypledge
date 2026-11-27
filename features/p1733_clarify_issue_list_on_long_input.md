---
status: in-progress
type: story
rank: 359
workstream: clarify
created_date: '2026-11-26'
tags: [clarify, mirror, transcription, ux]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 0362f4ddf3582c3bd79426a1d9ee0bc5d1c592b099b42759d2a885675a7e6123
spec_review_vendors: [gemini]
---

# P1733: Clarify drafts the best point, and "Other topics" lists the rest

## Problem

**Situation:** Clarify drafts one point per press. On a recording, a thread or a whole chat it reads a window of lines, newest first, capped by size (`clarify_start_recording` / `_clarify_begin_recording`). "Another point" asks for a different point, but the owner cannot see or choose which topics exist.

**Complication:** found in P1722 founder UAT on 2026-11-26. On a long recording with several disagreements, the point was about the last one. The likely cause is the newest-first read window plus the model's recency bias. No row is marked as pressed for these scopes, so it is not the press anchor (review finding, `clarify-model.ts:56`).

> Founder, verbatim: "it remembers only the last thing. So when he drops a point, he drops it about the last thing. But what if, you know, the conversation can be long and have many things? I don't know how am I supposed to navigate."

> Founder, on scope: "it has to work not only in live transcription it has to work from anywhere I mentioned for example in a specific chat there is a big text right and I use clarify"

**Question:** how does the owner see every topic Clarify found, and turn any of them into a point?

## Appetite

- **Blast radius:** medium-high. It changes the Clarify draft call, the stored Clarify thread, and the draft card for every Clarify press.
- **Reversibility:** medium. A migration adds topic storage. Without topics, the card falls back to today's "Another point".
- **Decision density:** low after the founder's choice of option A (2026-11-26). The card layout is picked from mockups (Solution step 0).

## Solution

**Founder decisions, 2026-11-26** (copy and caps answered 2026-11-27: control "Other topics (N)", list heading "Topics the Mirror found", no-more line "No more topics found.", 3 "Show 5 more" presses, 80-character labels, the D6 label exception accepted):

- **A: draft first.** Clarify drafts the best point straight away, as today. The topic list is one tap away and never forced.
- **Up to 5 topics at a time.** The list is flat, with related topics merged by the model. "Show 5 more" finds new ones. When none are left it says "No more topics found." (founder, 2026-11-27).
- **Only one topic: no list control at all.**
- **No "or type what you mean" hint.** It is a chat ("I don't think it needs extra redundancy").
- **Works anywhere Clarify works:** a single message (including one long pasted text), a thread, a whole chat, and a recording.
- **The whole card has to stay clear.** Founder: "whatever we do, it should take into consideration the whole experience". The card already carries Publish, Another point, Edit, Delete and the visibility pill.

**0. Mockups first, founder picks.** Before any backend work, build `/tree/clarify-topics` (dev-gated) with 2–3 card layouts. Each mockup shows every state: fresh draft, list open, after "Show 5 more", no more topics, a single topic (no control), a topic already drafted, and a topic whose draft was refused. Candidate layouts:
- (a) "Other topics (N)" replaces "Another point".
- (b) "Other topics (N)" is a quiet text link below the card's action row.
- (c) Topics appear as tappable chips above the draft.

**Picked (founder, 2026-11-27): layout B.** "Other topics (N)" is a quiet link at the left end of the Another point / Publish row where the row is wide enough (measured: 372px), and drops to its own right-aligned line under the buttons where it is not. "Another point" stays. Mockup: `/tree/clarify-topics?view=b`, `src/app/tree/clarify-topics/layout-b.tsx`.

1. **Topics come with the first draft, in the same call.** The draft call's response gains a `topics` list (up to 5, the drafted one included). Each topic carries a short label and the ids of the rows it rests on. That adds output tokens, not a call. A single-message press works the same way: a short message yields at most one topic, so no control shows. That needs no length threshold.
2. **The server owns the topic record.** It validates the cited row ids against the stored read set, and drops a topic that cites no valid row. It derives the anchor from the cited rows, not from model text:
   - a recording: the minutes since the recording started, from `spoken_at`;
   - text: a short verbatim quote the model returns with the topic. The server keeps it only if it occurs exactly in a cited row, and drops it otherwise. This lets one long pasted message, which is one row, carry several topics with different anchors.

   The label is the one model free-text field kept, which narrows D6 (`clarify-model.ts:8`). It is capped at 80 characters, stripped of hashtags, rendered as plain text, and shown only to the thread's owner. The D6 exception is accepted (founder, 2026-11-27).
3. **Topic storage.** Topics are stored server-side per press, as a topic set bound to that press's read set and cutoff. A later press in the same recording makes a new set with its own read set. Older sets keep theirs, and their "Show 5 more" and picks read only that stored set (decisions.md 2026-11-13). Each topic gets a server id, and once picked a `draft_id`, unique per topic. Exact tables are `/dev`'s call. Erasure removes topic sets with the thread.
4. **Picking a topic** sends the topic id, never its label. The server builds the draft request with that topic's cited rows marked pressed (today a run marks at most one row; this marks several), and for a single-row topic its verified quote as a data field, through the existing draft path, charging and caps included. A topic that already has a draft opens that draft. A double tap creates one draft.
5. **"Show 5 more"** is a new run type on the existing Clarify run path, with its own spend reservation, settle and retry like a draft run. It is one call over the same stored read set. It passes the already-shown topics' row ids and labels as quoted data. The server also drops any new topic whose cited rows and quote both equal an earlier topic's. Presses are capped at 3 per set, so at most 20 topics (founder, 2026-11-27). An empty result shows the no-more line and removes the control.
6. **Partial reads are said.** When the read window (server) or the input trim (edge function) dropped older lines, the list says so: "Read the last ~N minutes." for a recording, "Read the latest N messages." otherwise (founder, 2026-11-27).
8. **Counting and refusal.** N in "Other topics (N)" counts topics that are not the drafted one, after validation. If the first call refuses to draft but returns two or more valid topics, the card shows the refusal copy with the topic list open, so the owner can pick one. With fewer than two, it shows today's refusal.
7. **"Another point"** stays where it is (layout B).

## UX Notes

States, each rendered in the mockups:
- **Loading:** the existing Clarify working state.
- **Draft with topics:** the control reads "Other topics (N)", where N excludes the drafted topic.
- **List open:** rows of label and anchor, at least 44px tall.
- **Drafting:** a picked row shows the working state.
- **Drafted:** a row shows "Drafted" and an "Open" action, and tapping it opens the draft.
- **Refused:** the row shows "No clear disagreement here." (the shipped refusal sentence speaks of one message and offers suggestions, so it does not fit a row), and the rest of the list stays usable.
- **Capped:** a 429 shows the existing capped copy, distinct from a failure. Failure shows the existing Retry.
- **More:** "Show 5 more" uses the outline (blue-bordered) variant.
- **No more:** the no-more line.
- **Erased draft:** the row returns to undrafted.

## Acceptance Criteria

- [x] Every `[FOUNDER DECISION]` in this spec is answered and recorded here before the backend build starts.
- [x] The founder picked a card layout from `/tree/clarify-topics`; the pick is recorded here.
- [ ] Clarify on a stub recording with three distinct disagreements drafts one point, and "Other topics" lists the other two, each with a minute anchor.
- [ ] The same works on a long pasted text in a group chat, with quote anchors.
- [ ] A short single message drafts a point and shows no topic control.
- [ ] Picking a topic drafts a point resting on that topic's rows, not on the newest lines.
- [ ] Picking an already-drafted topic opens its draft. A double tap creates one draft.
- [ ] "Show 5 more" adds only new topics, stops at the cap, and shows the no-more line when empty.
- [ ] A second press in the same recording makes a new topic set. The old set's picks still read the old read set.
- [ ] Topics are still there after a reload, and only the thread's owner can read them.

## Done-When

- [ ] The stub model gains a topics mode (a `STUB-TOPICS` marker), so integration and e2e tests can produce topic lists deterministically.
- [ ] Integration tests cover topic validation (bad row ids dropped, hashtags stripped, label capped), pick-by-id, the one-draft-per-topic guard, "Show 5 more" exclusion and cap, and the re-press read-set binding.
- [ ] e2e: stub recording → draft → Other topics → pick → second draft.
- [x] One manual TEST press with the real model logs `costUsd` for a draft-with-topics call and a "Show 5 more" call. The numbers are checked against the budget below. Evidence (2026-11-27, self-hosted TEST, a short recording with three disagreements): the press returned 3 topics anchored at minutes 0, 6 and 12, and "Show 5 more" answered `exhausted` (nothing new). Both settled inside the ceiling below; "Show 5 more" cost more than the "typical" row predicted, because thinking tokens dominate on a short input. Figures in .private/ (`docs/usage/p1733-real-press-2026-11-27.md`).

## Invariants

- The read set is decided at the press and stored with it (decisions.md 2026-11-13, P1631). Every topic operation reads only its own set's stored read set.
- A topic label or quote is data, never an instruction. When passed back to the model (for "Show 5 more" or a pick) it goes only inside a quoted data field, like `already_drafted` today. It is never sent as `owner_instruction` and never promoted into the owner's voice (`clarify-model.ts:72`).
- No system hashtags from model output (src rules).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The model lists near-duplicate topics | MITIGATE | Merge instruction; the server drops topics with identical cited rows |
| The label carries injected text from other people's lines | MITIGATE | Plain-text render, cap, owner-only, never an instruction (Invariants) |
| Oldest topics fall outside the read window | MITIGATE | Partial-read line (Solution 6) |
| Each "Show 5 more" costs a call | ACCEPT | Capped per set (a charged failure counts toward the 3), and bounded by the existing Clarify caps |
| A topic label outlives the owner's access to the lines it summarises (leaving the chat, losing the recording seat, the author deleting the message) | ACCEPT | Founder decision D6: like a draft's statement, the label is the owner's model text, kept owner-only, at most 80 characters, no '#'. The verbatim quote is hidden once no readable row holds it, and erasure deletes the set |

**Known limitations** (end-of-build review; realistic but not fixed)
- A topic whose rows were all deleted since the press opens a draft that says the source is gone. The list still shows it.
- Only the newest set of a thread is drawn. An older press's list is not shown once a newer press exists.
- With the same thread open in two tabs, a "Show 5 more" in one leaves the other showing "working" until its drafts change or it is reloaded.
- The two-transaction races between erasure and a finishing press or "Show 5 more" are fixed by lock order (fix round 4), and since fix round 6 the sweep inside a press skips any set another transaction holds, so a press never waits on a set. Both are checked by reading the code. No test runs two transactions at once.
- The "Read the latest N messages." line may over-report: it counts any older message in the chat, including ones a message press would never read (a forwarded card, another person's transcribed line at an event). A Mirror whose first row is a forward shows the line on every later press. The sentence stays true; it never under-reports.
- When a person erases their own chat data during their own "Show 5 more", their Mirror's deletion cascades the set away before the erasure reaches it, so that run's spend row stays reserved. It counts against only that person's cap, only for that day.
- "Show 5 more" still sends the model the labels of topics already shown, even when their rows are no longer readable. Labels are the accepted exception (D6); quotes are not sent.
- `get_clarify_topics` re-checks each topic's quote with its own access query, so a set of 20 topics makes about 20 of them per read. A read happens only when the drafts change or the tab is shown after a missed read, never on a timer. Accepted for now; one query per set is the fix if reads show up as slow.
- `_clarify_sweep` (P1631) still locks spend rows before drafts, the reverse of erasure's order. This was there before P1733. P1733 only adds two callers (`clarify_topic_pick`, `_clarify_begin_topic`). Filed as a follow-up, not fixed here.
- A topics-store failure is logged by the edge function (`topics_error`), which a unit test covers. No input reaches the SQL exception path, because the store validates and drops bad topics, so no integration test can trigger it.

**Non-Goals**
- Do NOT add grouping or nested lists.
- Do NOT add an "or type what you mean" hint.
- Do NOT change the P1631 read-set rules or the window size.
- Do NOT build the backend before the founder picks a layout.

## Cost Budget

Clarify runs on `MIRROR_MODEL` at $1.50 per million input tokens and $7.50 per million output (`_shared/mirror-limits.ts`). Its own caps are 60,000 input and 8,000 output tokens, thinking included (`clarify-draft/clarify-model.ts:21-23`). The existing per-run reservation is $0.193 against a $0.27 allowance (`clarify-model.ts:22`).

| Measure | Per press | Notes |
|---|---|---|
| Metered requests | First press: 1 call, as today, now also returning topics. +1 per "Show 5 more", capped at 3. +1 per topic picked, as "Another point" today | No new call on the first press |
| Added cost, first press | About 5 topics × 40 tokens = 200 output tokens × $7.50/M = $0.0015 | On top of today's draft call |
| "Show 5 more", typical | A 10-minute recording ≈ 2,000 tokens in × $1.50/M = $0.003, plus about 1,000 out × $7.50/M = $0.0075, so ≈ $0.01. The TEST run came in above this (thinking tokens dominate on a short input), still inside the ceiling | Figure in .private/ |
| "Show 5 more", ceiling | 60,000 × $1.50/M = $0.09, plus 8,000 × $7.50/M = $0.06, so $0.15 | Inside the existing reservation |
| Worst case per press | First call $0.15 + 3 × $0.15 = $0.60 at every cap, before picks | Picks cost as "Another point" does today |
| Test runs | Stub on non-prod, so $0. One manual real-model TEST press and one "Show 5 more" (figure in .private/) | Done-When item 4 |
| Supabase requests | 1 `get_clarify_topics` read when a thread opens, and 1 more each time its drafts change id or state (a press finishing, a pick's draft starting and finishing). A pick adds 1 `clarify_topic_pick` call; "Show 5 more" adds 1 edge call and 1 read. So a press with 1 pick and 1 "Show 5 more" is about 7 requests | No polling, no subscription. A hidden tab makes no read; one read is made when it is shown again |
| Per test run on TEST | Unit and view tests: 0 requests. Integration file: a few dozen RPC calls on self-hosted TEST (about 30 call sites, some in loops), no model call. e2e file: 4 tests, a similar number of direct calls plus the app's own page-load requests; the edge function is intercepted, so no model call | Self-hosted TEST has no per-request charge |

Rules: the existing Clarify caps and budget-capped keys apply unchanged. No polling is added, and nothing runs from a hidden tab.

## Related

- P1722: Clarify alone in the Mirror (where this was found)
- P1631: Clarify, its read set, threads and drafts

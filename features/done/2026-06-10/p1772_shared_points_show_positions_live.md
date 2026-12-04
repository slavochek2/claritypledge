---
status: all-done
type: story
rank: 377
workstream: events
created_date: '2026-12-03'
tags: [calls, chat, points, realtime]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1725
  - p1767
  - p1631
spec_review_hash: 036f5f947a0420e28e9c3c666be7e0b0ee8dd974955b19c2611e0731fbdc3308
spec_review_vendors: [gemini]
completed_at: 2026-12-04
---

# P1772: A shared point looks like a point everywhere, with the right person's position on it, live

## Problem

**Situation:** In a call with a listening round, a point shows up in three places: before the round, when the Speaker picks it; during the round; and as a card in the chat where someone shared it. Today these look and behave differently.

- Before the round, a picked point is one line of text with "Change" and "Remove" (`ListeningTopicPicker.tsx`).
- During the round it is the real point card, with one person's position above it: your partner's, or the Speaker's if you are watching (`listening-round-point-owner.ts`). That position is read once when the card opens, and the row is missing if that person holds none or if the read fails (`listening-round-point-read.ts`).
- In the chat, a public point's card never shows where its sharer stands: nobody's position is passed to it (`PointAttachmentBody` in `AttachmentCard.tsx`). A private point's card in a 1:1 already shows the other person (P1631), read once.

**Complication:** In a live test the founder could not tell where the other person stood, and a change made on one screen did not appear on the other.

> "if it's selected, then it's selected. I can maybe deselect it… but I should see it"

> "render fully with point card and below buttons 'change'; 'remove'? (like we have 'another point' and 'publish' - just below..)" (2026-12-04)

> "when he updates it, the position needs to be updated there as well, right? Live."

They also said positions at the top are "not always" shown and "not updated right away".

**Question:** How do we show one point card in all three places, with the right person's position on it, kept current?

## Appetite

Blast radius: medium. The chat point card is used in every chat, not only calls. Reversibility: high, client code only. Decision density: low; the behaviour below was proposed to the founder, who answered "create a spec" (2026-12-03).

## Solution

1. **Picking shows the card.** Once a listener is picked, choosing a public point shows its full card at once, with `Change` and `Remove` side by side directly below it, like the buttons under a point draft (founder, 2026-12-04; this replaces the small X). `Change` opens the list again, and picking replaces the point; closing the list without picking keeps it. `Remove` takes the point off, brings back the button that opens the list, and puts focus on it. A picked story keeps its one-line preview with the same two buttons below it. A private point shows its full card too (founder UAT, 2026-12-04, replacing the earlier one-line rule for private points): only the speaker sees the picker, and they can read their own point. On a short phone the card scrolls inside its own area; the two buttons, the number and `Submit` stay on screen, as P1767 item 2 requires.
2. **Whose position is at the top.**

   | Place | Whose position |
   |---|---|
   | Draft, before the round (public points) | The person picked to listen |
   | Round, for the pair | Your partner's |
   | Round, for a watcher | The Speaker's |
   | Public point's chat card, and the same card in the chat's Points panel | The person who sent that message, for everyone, also after they left the chat |
   | Private point's chat card | As P1631 decided: the other person in a 1:1, only when they hold a position; nobody in a group or channel. Now live |
   | Quoted, forwarded or link-preview card | Unchanged: no row |

   In a round the partner is shown even if a third person shared the point. Two people sharing one point are two cards, each with its own sharer.
3. **Never silently missing.** In the draft, the round and on a public chat card, a person with no position still has a row, with the owner row's existing "No position" (`quoted-point-card.tsx`). Their name and photo then come from the call or from the message itself (the name and photo shown on it, also after its sender left), because there is no position row to take them from, and `AttachmentCard` must be told who sent the message (it is not today). A failed read must be told apart from "no position": today the read turns a failure into an empty list. On failure the row is left out, the card stays, and the next refresh tries again. Deleted account: the row is left out.
4. **Live, within 5 seconds, no reload**, when a shown person sets, changes or removes a position.
   - Use the chat's existing Realtime connection. An insert or update on a shown point leads to one re-read of that point, with several events within a second joined into one. The re-read replaces the counts, the viewer's own position and the shown person's position together; replacing only the counts would count the viewer's vote twice (`adjustPositionCounts`).
   - A removal carries only the row's id, cannot be filtered by point and is sent to every subscriber. Keep the id of each shown row and react only to those. Someone else's removal updates the spread row at the next re-read.
   - Read positions with both the point ids and the shown people's ids in the filter. Point ids alone would fetch every position in the product on a popular point.
   - Reads for several chat cards go out as one request. Cards off screen are not read or subscribed. Removals are listened to only while at least one card with a known row is on screen.
   - A hidden tab makes no requests. When it is shown, or the connection comes back, it reads once.
   - `point_positions` is in the `supabase_realtime` publication, with a generated primary key and default replica identity (checked on self-hosted TEST, 2026-12-03; prod not checked).

## Invariants

- **A position is shown only to people who can already read it** under today's policies: anyone for a public point; for a private point, the people who can read its card, its author, and each holder their own (P1631, 2026-11-12 and 2026-11-13). No new read path, no policy change, no `SECURITY DEFINER` read.
- **A removal may reach outsiders only as an opaque id** that names no person or point, the rule already set for chat reactions (P1652 in `docs/decisions.md`). `point_positions` must keep its generated primary key and must not get full replica identity.
- **Sealed 0 to 10 numbers are untouched.** Positions and sealed numbers are different tables; nothing here reads or publishes `call_listening_sealed_ratings` (P1725, 2026-12-02).
- **Hidden tabs make no requests** (metered-services rule 3), and a read abandoned mid-way makes no more (the existing `gated` reads).
- **The sharer is the person who sent that message**, never guessed from the point's author.

## Cost Budget

Inputs, read privately at review and never stored here: `O` = chat opens per month, `P` = point cards on screen per open (screen-sized, about 5), `N` = positions on a shown point (largest in prod at review: 40), `E` = position sets and changes per month on shown points, `V` = people showing that point at the time, the one who changed it included, `X` = removals per month in the whole product, `L` = chat clients connected at the time.

One kind of read (review round 3): every position on a batch of points with its person, one query. A read that reaches the API's 1000-row cap fails rather than show a cut spread.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 read per open (one batch for every card on screen), 1 per return to the tab, reconnect or channel recovery, and 1 per change seen | `(O x (1 + returns) + E x V) / 730` | Live reads: 10 opens + 5 changes x 3 viewers = 25. The E2E run itself: 3 users created and 3 deleted, 1 organisation and 2 memberships, 2 points, 6 fixed position writes plus up to 25 control writes (one a second), each write preceded by 2 Auth calls (user lookup, sign-in) so up to 62 Auth requests, cleanup about 10: about 125 |
| Realtime messages | 1 per change on a shown point, 1 per removal anywhere. A channel that keeps failing rejoins on the Supabase client's own schedule (about one try every 10 s) and makes no read until it joins | `(E x V + X x L) / 730` | 5 x 3 + 2 x 3 = 21, plus up to 25 control events |
| Egress | `P x N` rows of about 400 bytes per read (40 x 5 x 0.4 KB = 80 KB at the largest point today; typical points hold a few rows); message: 0.5 KB | `(O + E x V) x P x N x 0.4 KB / 730 + X x L x 0.5 KB / 730` | 25 reads x about 2 KB + 46 x 0.5 KB = about 75 KB |
| Round-picker card | 3 reads per pick (the point, its counts, your own position), public or private (founder UAT 2026-12-04 widened this to private points), plus that point's share of the batched read above | picks x 3 / 730 | about 3 picks x 3 = 9 |
| Log lines | 0 on success; 1 per failed read, no automatic retry | failures x 1 | 0 |

1. **Fits the plan limit today?** Monthly messages `E x V + X x L` against 2 million; monthly egress `(O + E x V) x P x N x 0.4 KB + X x L x 0.5 KB` against 5 GB (Free plan row). The builder fills in values privately and records only "fits" or "does not fit" here before shipping. **Verdict: fits** (2026-12-04, upper-bound inputs read from prod, `N` at its largest for every card; re-checked after the round 3 redesign).
2. **Fits at 10x?** `O`, `E` and `X` times 10, and `L` times 10. Recorded the same way. The `X x L` part grows 100 times, so check it first. **Verdict: fits.**
3. **If not:** Supabase Pro, from $25 a month (registry row).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A removal is missed and a stale position stays | MITIGATE | Match on the kept row id; test a removal, not only a change |
| Every connected chat gets every removal's id | ACCEPT | Opaque id, same rule as reactions; counted in the budget |
| P705 (2026-04-14) chose refetch-on-focus over Realtime for positions | ACCEPT | That page is one nobody stays on; a call is a screen two people look at together, and the founder asked for live |
| Many point cards in one long chat | MITIGATE | One batched read; subscribe only to points on screen |
| Seeing the partner's position before the round biases the listening | ACCEPT | The round already shows it; the founder asked for it earlier |
| The sharer deleted their account | ACCEPT | The row is left out, the card stays |

**Non-Goals**
- Do NOT change who can read a position, a point or a chat.
- Do NOT change story cards, canvas cards or the feed's own cards.
- Do NOT change which points can be picked.
- Do NOT add new text: reuse "Change", "Remove" and "No position".
- Do NOT change the P1767 header, End round or 10/10 screens.

## Acceptance Criteria

- [x] With a listener picked, picking a public point in a draft shows its full card at once, with `Change` and `Remove` below it and no X. `Change` then picking another replaces it; `Change` then closing the list keeps it, with focus back on `Change`. `Remove` takes it off and focus is on the list button. A picked private point shows its full card too (founder UAT 2026-12-04). A picked story has the same two buttons. At 375x667, 320x640, 768x1024 and 1280x800 the two buttons, the slider and `Submit` are fully inside the viewport without scrolling (measured). Evidence: src/tests/p1772-cards.test.tsx, p1767-uat3.test.tsx (46 pass); founder browser test 4, 2026-12-04.
- [x] The row at the top names the right person in every place in the table, including when a third person shared the point, when two people shared the same point, when roles are swapped, for a watcher, and after the sharer left the chat. Evidence: src/tests/p1772-live-positions.test.ts and p1772-cards.test.tsx; e2e/p1772-live-positions.spec.ts (3 passed); founder browser tests 1-3, 2026-12-04.
- [x] In the draft, the round and a public chat card, someone with no position shows their name and "No position". With the positions read made to fail, the row is absent and "No position" is not shown. Evidence: src/tests/p1772-live-positions.test.ts and p1772-cards.test.tsx; e2e/p1772-live-positions.spec.ts (3 passed); founder browser tests 1-3, 2026-12-04.
- [x] With two signed-in browsers: one person sets, changes and then removes a position, and the other sees each of the three within 5 seconds with no reload, in the round, in the draft and on the chat card. The viewer's own vote is never counted twice. Evidence: src/tests/p1772-live-positions.test.ts and p1772-cards.test.tsx; e2e/p1772-live-positions.spec.ts (3 passed); founder browser tests 1-3, 2026-12-04.
- [x] A private point's card in a 1:1 still shows the other person's position, now live, and no row in a group. A signed-in person outside the chat receives no insert or update for it over Realtime, and for a removal only the row's id in the old record (with a control: the same person does receive events for a public point). Evidence: src/tests/p1772-live-positions.test.ts and p1772-cards.test.tsx; e2e/p1772-live-positions.spec.ts (3 passed); founder browser tests 1-3, 2026-12-04.
- [x] A hidden tab makes no request, and showing it reads once. Opening a chat with 10 point cards on screen adds one positions request, not ten. Evidence: src/tests/p1772-live-positions.test.ts and p1772-cards.test.tsx; e2e/p1772-live-positions.spec.ts (3 passed); founder browser tests 1-3, 2026-12-04.

## Done-When

- [x] On prod the publication includes `point_positions`, with default replica identity, and row security is on for it with its read policies unchanged, checked by a read-only query before shipping. (2026-12-04, `supabase-readonly-sql.py --env prod`: in publication, replica identity `d`, RLS on, the same eight policies as TEST; this change has no migration.)
- [x] The Cost Budget verdicts are filled in as "fits" or "does not fit".
- [x] ~~Before and after pictures at 375, 320, 768x1024 and desktop are shown to the founder.~~ Waived by the founder (2026-12-04): tested it in their own browser and asked to ship; no pictures were taken.

## Related

P1725 (built the round card) · P1767 (the phone layout rule this must keep; build this after it is on main) · P1631 (who can read a private point).

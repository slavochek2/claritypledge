---
status: week
type: story
rank: 472
workstream: events
created_date: '2026-12-28'
tags: [events, matching, calls, positions]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: b8141ea93086fce447d49d7654798e324cfbb0108dbf359004f888b1c04b13e2
spec_review_vendors: [gemini, openrouter]
---

# P1951: Two guests who disagree set a time for a 1-on-1 call before they leave the event

## Problem

**Situation:** Guests take positions on points, and members can call each other in the app. At a Clarity Night the
tables can already be set so that people who disagree sit together (P1337).
**Complication:** We see almost no calls between guests. Of 82 calls between 1 and 28 December 2026, 2 were
between two people other than the founder, both by the same pair, and those two had not registered for the same event.
**Question:** Will two guests who disagree on something talk 1-on-1 after the event, without the founder in the call?

> Founder, verbatim, on the statement "Ask every guest at an in-person event to set a time for a ClarityPledge call with
> another guest before they leave" (he agreed with it): "we might want to file a spec where e match our users based on
> topics to speak to each other wonce they put soem positions on points? (within area of interst) - and then they meat
> and discuss 1-on-1 similar like launchclub?"

**Example.** Two people on the hike answered the same point, one "agree" and one "disagree". The founder introduces them on
the trail. Before the drive home they have each other in the app and a time on Wednesday. On Wednesday they talk.

## Appetite

- **Blast radius:** normal. Step one is three pairs at one hike, at a second event only if the criteria below say so. No product
  change.
- **Reversibility:** high. There is no product change to undo. An introduction that feels pushy costs goodwill with those guests.
- **Decision density:** a few, listed under Founder Decisions.

## Solution

### Step one: by hand, at the hike on 10 January 2027

1. **Find candidates.** The day before, list the registered people who took positions, and the points where two of them
   differ. Only positions on public points count: everybody can already read those. The list has names, so it stays in
   `.private/`. For scale: of the 20 people registered for the 26 December hike, 12 had taken positions, and 49 pairs among
   those 12 differed on at least one point.
2. **Choose three pairs.** Prefer a clear difference (agree against disagree, not "unsure") on a point both would enjoy
   discussing. Six different people.
3. **If fewer than six candidates come,** the founder reads two or three points aloud on the walk. Whoever wants to says
   where they stand, and the missing pairs come from them.
4. **Ask each one alone, without naming the other:** "someone here sees this differently, would you want a call with them
   this week?" (words: F2). Only when both say yes are they introduced. A "no" ends it, and another pair is chosen.
5. **Check their devices before introducing them.** Calls do not work on an iPhone or iPad yet. Someone who has one and no
   computer to call from is not paired.
6. **Before they leave:** they add each other in the app (My code, or the exact @handle) and agree a day and a time within
   the next 7 days. The founder writes down the pair, the point and the time in `.private/`.
7. **No reminders from the founder.** The test is whether the call happens without him in it and without a nudge.
8. **Afterwards:** read from the call records which pairs talked and for how long, within 35 days, because records are
   deleted after that. The founder asks each of the six himself: what made it happen, or what stopped it. A pair that
   talked somewhere else (WhatsApp, in person) is asked about too.
9. **Then delete the names.** Once the result is written down without names, the candidate list and the notes go.

### Step two: matching in the product, only if step one passes

It gets its own spec, written with what the six people said. Starting points, not decisions:

- The table grouping from P1337 (`src/lib/round-grouping.ts`) seats people by a disagreement gap that the event
  screen works out from their positions. Check whether both can be reused.
- The person's own calendar owns the time (P1852). No scheduler of our own.
- "Within an area of interest" is not covered by step one: the founder picks the point by judgment.

## Decision Criteria

Set before the test, using the recommendation in F1. A pair talked when both were in the same call for at least 10 minutes,
without the founder, within 14 days of the hike (they plan it within 7; the second week allows one postponement). A talk
outside the app counts if both confirm it, and is noted as such.

1. **At least 2 of 3 pairs talk** → write the step-two spec.
2. **0 or 1 pair talks** → do not build matching. Record the reasons in `docs/decisions.md`.
3. **Fewer than three pairs agree to try** → no result about calls, but a result about willingness: record how many people
   were asked and how many said no. Repeat at one more event before deciding.
4. **A pair tried and the call failed technically** → that pair is replaced once, at the next event, and the count stays
   "2 of 3".

Three pairs is a small test: it can stop a build, it cannot prove that people will keep calling.

## Founder Decisions

| # | Question | Recommendation |
|---|---|---|
| F1 | `[FOUNDER DECISION: what counts]` Is 10 minutes together within 14 days a call that "happened", also outside the app? | Yes. A shorter one may be a failed connection, and the question is whether they talk |
| F2 | `[FOUNDER DECISION: the words]` How the founder asks on the trail | His own words. The one thing to say: the two see it differently, and the call is to understand each other, not to win |

## Decisions already made

- The hand test comes first; matching is built only if at least two of the three calls happen (founder, 2026-12-28).
- Introducing two people who disagree is the point, not a side effect (P1337, decisions.md 2026-10-02 [product]).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Too few people with positions come | MITIGATE | Solution 3: ask aloud on the walk |
| Someone feels singled out for their view | MITIGATE | Only public positions, each is asked alone before anyone is named, answering aloud is optional, a "no" is final |
| The founder's introduction carries the result, which a product could not repeat | ACCEPT | That is what the question to the six people is for. If the introduction made it happen, step two starts there |
| The free plan limits calls (P1892) | ACCEPT | 45 minutes a call and 7.5 hours a month on Free |
| Both forget | ACCEPT | It is the finding. No reminder from the founder |

**Non-Goals**

- Do NOT build matching, a scheduler, reminders or a new page in step one.
- Do NOT turn on calls for iPhone here.
- Do NOT message or email guests on the founder's behalf.
- Do NOT put names, pairs or answers in this file or anywhere public.

## Done-When

- [ ] Three pairs were introduced at an event, or the number of people asked and the number who said no is recorded
- [ ] For each pair it is recorded, in `.private/` (ignored by git), whether they talked, for how long, and what each of the two
      answered, or that they did not answer within a week
- [ ] The result, without names, and the choice (build, do not build, or repeat once) are in `docs/decisions.md`
- [ ] After a "repeat once", the second event's result is recorded too
- [ ] The named notes are deleted
- [ ] If at least two pairs talked, the step-two spec exists

## Related

- P1337: grouping a Clarity Night by disagreement
- P1946: a personal link that rings the sender (a possible way to connect a pair in step two; its founder decisions are open)
- P1751 and P1556: how two people who just met find each other in the app
- P1675: every hike asks for a short introduction first

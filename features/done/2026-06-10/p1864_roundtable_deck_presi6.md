---
status: all-done
type: story
rank: 425
workstream: events
created_date: '2026-12-16'
tags: [events, roundtable, slides]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: low
driver: heuristic
completed_at: 2026-12-16
---

# P1864: Slides for the online roundtable at /presi6

## Problem

The founder hosts an online roundtable on Wednesday 13 January 2027 (60 minutes, up to 12 people, in our own video call) and has no slides for it. The newest deck, `/presi5`, was made for an evening in one physical room.

> Founder framing, verbatim: "a spec to prepare a presentation for this meeting which would be probably a copy of slash prezi 5 so it will be prezi 6 and it will end with something like this"

> Founder, 2026-12-16, after seeing a plan that cut the deck to seven slides: "Maybe just [presi] 5 is fine. It just needs a small adoption of naming and so on. Because if you look how the evolution was from [presi] 4 to [presi] 5, I had to endure huge changes that didn't make sense."

"This" in the first quote is the invitation the founder approved on 2026-12-16 ("i like this one!"), quoted under Solution.

## Appetite

Blast radius: low, one new static page. Reversibility: delete the folder. Decision density: zero. Only the changes listed below.

## Solution

Copy `/presi5` whole to `/presi6` and make these five changes. Nothing else: same slides, same order, same words, same look (ruling of 2026-11-24).

1. **Title slide:** "How to keep your high-stakes meetings from getting stuck" replaces the Sales Mastermind title and subtitle. The link and QR code go to `claritypledge.com/roundtable`.
2. **Agenda slide,** the four lines live on the event page:
   1. Welcome and introductions (5 min)
   2. Your experience: what made a past high-stakes meeting succeed or fail, and what it cost (20 min)
   3. Live example: the host and a partner use the app on something they really disagree about, so you see a hidden gap come up and get bridged (20 min)
   4. Questions and what you take away (15 min)
3. **App screens:** the slide that shows the event page shows the roundtable's page. The two slides that show the Sales Mastermind host screen are left out, because they show another event; `/presi5` keeps them.
4. **One new slide, directly after Q & A,** so the host can stop there:
   > If you'd like to try this on one of your own meetings, I'll do it with you, 45 minutes, free. Send me a message and we'll find a time.
5. **Other names:** any remaining "Sales Mastermind" or `/sales` on a slide or in the speaker notes becomes the roundtable.

**Changed by the founder after seeing the deck (2026-12-16):**

- The invitation slide (4) is deleted: "i would delete it honestly".
- "How the cards help" and the hands-up slide move to the start of the backup block.
- Slide 3, replacing the three points about business owners:
  > **Why high-stakes discussions get stuck**
  > It's hard enough to be clear and to understand the other person. It's even harder to find out how big the gap is in their understanding of you. Without that, it's hard to bridge it.
- The film link moves to the speaker notes of Q & A.

**Changed by the founder after shipping (2026-12-17):**

- Slide 1 says "Roundtable · Online" and has no QR code: everyone in the call has already registered. The link stays.
- The agenda keeps its words; only the label of each line is blue, and the time is grey. Its small heading reads "The next 60 minutes" (agent's choice, the founder said "up to you").
- "Join the communication activism community" is deleted, and with it a speaker note that named an old price.

Slides that only fit a physical evening (group photo, the Chiang Mai calendar) stay where they are. The founder skips them or names the ones to drop after seeing the deck.

## Invariants

- No price or offer terms in the deck, backup block included. Decks are public pages and anyone with the address can open every slide (2026-09-16).
- No slide is added, removed, moved or reworded beyond the five changes and the founder's changes of 2026-12-16. Ideas are offered in chat, not built.
- `/presi5` does not change.
- The QR code and link use `/roundtable`, never a dated address.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Small text is unreadable when shared in a video call | MITIGATE | Check the main slides in a real call from a second device, one of them a phone |
| The partner does not come | MITIGATE | The film link is in the speaker notes of the Q & A slide, to post in the chat |
| `/roundtable` opens a later event after 13 January | ACCEPT | Intended; the deck can be reused |

**Non-Goals**

- Do NOT write new slides.
- Do NOT shorten or reorder the deck.
- Do NOT change the event page or the call.

## Done-When

- [x] `/presi6` opens on the roundtable title and shows the four agenda lines word for word; there is no invitation slide. (`src/tests/p1864-presi6-deck.test.ts`)
- [x] Compared slide by slide with `/presi5`, only the listed changes and the founder's changes of 2026-12-16 differ. (same test: every other slide is identical)
- [x] The QR code reads `https://claritypledge.com/roundtable`, which opens the 13 January event. (decoded from a rendered screenshot; live address opened 2026-12-16)
- [x] No Sales Mastermind wording, link or app screen is left anywhere, and no price on any slide. (An old speaker note copied from `/presi5` mentions a past price; reported to the founder.)
- [x] `/presi5` is unchanged.

**Left for the founder before 13 January** (listed to the founder on 2026-12-16, who then said to ship):

- Scan the QR code with a phone.
- Share the deck in a real call and read the main slides on a second laptop and on a phone.
- Go through it once with the partner.

## Related

- P1616: `/presi5`, the deck this copies
- P1819: the roundtable event page

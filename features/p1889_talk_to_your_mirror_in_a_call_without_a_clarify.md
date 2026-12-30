---
status: week
type: story
rank: 439
workstream: clarity-chat
created_date: '2026-12-19'
tags: [calls, mirror, chat]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
spec_review_hash: cb2b599799795254007e79fa5cbc76d2b61f873d984247c025c56ef3e8d340b8
spec_review_vendors: [gemini, openrouter]
---

# P1889: Talk to your Mirror in a call without pressing Clarify first

## Problem

**Situation:** In a call, "Your Mirror" lists what Clarify made. Each Clarify is a thread, and inside one you can type and your mirror agent answers. On the Mirror's own page, outside a call, you can type to it at any time.

**Complication:** In the call there is nowhere to type until a Clarify exists, and Clarify needs someone to transcribe. So in a call nobody transcribes, the tab only explains itself. The founder, using it on 2026-12-17 and again on 2026-12-19:

> "Am I not supposed to be able to speak to my Mirror agent?"

> "can i not just talk to my mirror agent?"

**Question:** What does a person get when they type to their Mirror during a call, and what does the Mirror know about that call when it answers?

**Not a blocker any more.** [P1857](p1857_calm_call_screen_phone_and_desktop.md) D31 left this out because replies were off in production until the privacy policy covered them. That is done: the Mirror went live with the policy, the terms and a server check in [P1544](done/2026-06-10/p1544_mirror_launch_on_prod.md).

## Appetite

- **Blast radius:** one tab of the call screen, on phone and desktop. High in one respect: a private question must never reach the other people in the call.
- **Reversibility:** easy. A text field in one tab; messages are ordinary messages in the person's own Mirror chat.
- **Decision density:** three founder decisions, below.

## Solution

Your Mirror has a place to type in every state of every kind of call (one-on-one, group, meeting link, event): with no Clarify, with nobody transcribing, while muted, and over the list of Clarifies. Today the tab itself is there only where the call offers transcription and Clarify is available (`useMirrorTab`), and it writes nothing by itself; both change here. The tab then depends on having a Mirror, not on Clarify.

1. **Sending starts a thread of its own** in the person's Mirror chat, the same kind a message typed on the Mirror's page starts. It opens in the tab, the question at the top and the answer under it, and Back leads to the list.
2. **It counts as this call's** and stands in the list with this call's Clarifies, newest at the bottom (P1857 D70). Today that list shows Clarifies only, and so does its "Earlier (n)" count; both take in typed threads started during this call. What is typed on the Mirror's own page outside the call is not this call's. It is there after a reload and on the Mirror's own page.
3. **The existing parts are used:** the same text field, the same answer, the same "thinking", failure and Try again as on the Mirror's page. No new agent and no new way to ask it. Two parts of that field stay out of the call: the voice note button and the list of people to mention.
4. **One filled button (P1857 D19).** Send is an icon in the field, as in every chat, so Clarify and Request to listen keep their places and their fill.
5. **Where the Mirror does not answer** (a guest, a project with the Mirror off, terms not accepted yet) the tab says what the Mirror's page says today for the same person, also when the month's Mirror messages are used up or the Mirror is busy. Nothing it offers then (accepting terms, upgrading) takes the person out of the call. A guest has no Mirror and sees no field.

## Founder decisions

- `[FOUNDER DECISION: what the Mirror knows about the call]` **(a)** Only what it knows on its own page: your Mirror chat and who you are. It cannot answer "what did they mean just now?" and says so. **(b)** The same, and while the call is transcribed, sending also takes the words said so far, as a press of Clarify does. Recommendation: (a) first. With (b) every typed line sends other people's words to the AI, which today happens only on the Clarify press that says so, and it costs about twice as much per question. Clarify stays the way to ask about what was said.
- `[FOUNDER DECISION: the words in the field]` Suggested: "Ask your Mirror, only you see this".
- `[FOUNDER DECISION: typing while a round runs]` Suggested: allowed. The round stays where it is, one press away, as with the chat today (P1857 D26).

## Invariants

- What a person types to their Mirror, and its answer, is never sent, shown or counted to anyone else in the call: no message in the call's chat, no unread mark for them, no sign that you are typing.
- The tab the person types in is always named. Switching between Meeting chat and Your Mirror never carries unsent text from one to the other.
- Text being typed to the Mirror never lands in another field. A round, a request or someone's press that opens another part of the panel takes neither the cursor nor the keys from a field the person is typing in. (Today a round's thread takes the cursor when it opens.)
- Nothing is sent to the AI without a press of Send or Clarify.
- The server's terms check stands before every AI call (decision log, 2026-10-22, P1544).
- User-facing copy says "mirror agent" or "Your Mirror", never bare "mirror" (decision log, 2026-10-22).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Someone types something private into the call's chat, or the other way round | MITIGATE | Each field has its own words and its own unsent text; a test switches tabs with text in both |
| Someone expects the Mirror to have heard the call | MITIGATE | Under (a) the empty tab says in one sentence what it knows, and that Clarify is for what was said |
| A long answer on a phone covers the call | ACCEPT | The tab already opens over the call there, and closes with one press |
| The person shares their whole screen with Your Mirror open | ACCEPT | As with a Clarify today; the call cannot see which window is shared |
| The Mirror is asked for advice on a live disagreement | ACCEPT | Its fixed rules hold in every place: it explains the other side and never argues the owner's case |

- Do NOT let the Mirror speak, show a card or a notice by itself during a call.
- Do NOT change Clarify, what it reads, or what it costs.
- Do NOT add a voice question; the microphone belongs to the call.
- Do NOT build this inside P1857.

## Cost Budget

One question is one Mirror answer, the same request as on the Mirror's page. Upper bound from `mirror-limits.ts`, at the 2027 price: 50,000 tokens in x $1.50 + 1,200 out x $7.50, per million = $0.084. With a whole Clarified session in the thread: 100,000 x $1.50 + 4,000 x $7.50 = $0.18.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | per question: 1 message + 1 answer request + 2 reads of the opened thread (its messages, its answers' state) = 4; opening the tab: 2 reads (the list, the Earlier count); no timer, no read in a hidden tab | 10 questions x 4 + 2 = 42 | 3 questions x 4 + 2 = 14 |
| Egress (bytes) | about 2 KB per question and answer + 20 KB for the list | 10 x 2 + 20 = 40 KB | 3 x 2 + 20 = 26 KB |
| Log lines | 1 per answer request | 10 | 3 |
| Service unit | at most $0.084 per question | 10 x $0.084 = $0.84 at most | 0: the tests use a stand-in answer; one real question before shipping |

1. **Fits the plan limit today?** Yes. The Mirror's own spending stops, per person and for everyone, count these questions like any other.
2. **Fits at 10x?** Yes for requests and bytes. Spending is held by the same stops, which refuse rather than overrun.
3. No upgrade is needed.

## Done-When

Phone at 320 and 375 px, desktop at 1280 px, two real people in a call on TEST. The Mirror's answer is a stand-in in the automatic tests; one real question is asked by hand before shipping.

- [ ] In a one-on-one, a group and a meeting-link call nobody transcribes, with no Clarify yet, a person types to Your Mirror and reads its answer in the same tab.
- [ ] The same with the transcription running, while muted, and with two Clarifies in the list; the question stands in the list after them.
- [ ] While this happens the other person gets no message, no unread mark and no typing sign: checked in their call chat, their chat list and the messages their browser receives.
- [ ] The question and answer are there after a reload of the call and on the Mirror's own page, in the same thread.
- [ ] Text typed but not sent in Your Mirror is still there after a look at Meeting chat and after closing and opening the panel, and is never in the Meeting chat's field; the same the other way round.
- [ ] A round that starts while the person types to the Mirror leaves the cursor and the next keys in the Mirror's field, or takes both away with nothing typed arriving elsewhere.
- [ ] A failed answer (stand-in) offers Try again; with the month's messages used up, and with terms not accepted, the tab says so and the call goes on.
- [ ] A guest in a meeting-link call sees no field.
- [ ] No voice note button and no list of people to mention in the field.
- [ ] At most one filled button in each of these, phone and desktop: no Clarify, two Clarifies, a thread open, muted, a request waiting, a round running.
- [ ] Row 70 of `docs/technical/call-screen-functions.md` ("Your Mirror") says that you can type to it at any time in a call.

## Related

- [P1857](p1857_calm_call_screen_phone_and_desktop.md) (D12, D16, D19, D26, D31, D57, D70), where this was asked and left out
- [P1544](done/2026-06-10/p1544_mirror_launch_on_prod.md), [P1520](done/2026-06-10/p1520_mirror_v2_mira_answers_and_has_a_face.md), the Mirror's answers
- [P1722](done/2026-06-10/p1722_solo_clarify_in_the_mirror.md), Clarify inside the Mirror
- [P1615](archive/2026-12/p1615_mirror_agent_context_loading.md), what the Mirror is given to read

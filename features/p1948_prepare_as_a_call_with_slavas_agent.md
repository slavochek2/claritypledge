---
status: week
type: story
rank: 469
workstream: onboarding
created_date: '2026-12-28'
tags: [prepare, onboarding, agent, voice]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: c5c756e8b506097291e8cec7b6c3965c68da26e8a7f62fdd78653b416c16c8f9
spec_review_vendors: [gemini, openrouter]
---

# P1948: /prepare becomes a call with Slava's agent

## Problem

**Situation:** `/prepare` teaches the Clarity Meeting Principle with films, a 0-10 self-rating and seven benefit statements. It runs on its own, before joining a group, and before events. It exists so the founder does not have to explain the practice each time.
**Complication:** The films cannot answer back. On the last four hikes about half of the registered people finished. Most who answered said yes to the principle and rated their own understanding (6.9 of 10 on average on the latest hike), but nothing checks that number, and very few people have ever started a call themselves (production, read 2026-12-28).
**Question:** How does a person come to understand the principle as the founder means it, and then use it with someone in their own life, without the founder explaining it?

> Founder, verbatim: "Ideally, I don't explain. People who come to my events online or offline, they go through the preparation, it's engaging, they understand and from then on, they're ready to try by themselves calling a friend."

> Founder, verbatim: "I'm testing my intention, right? If they understand my intention behind this principle, correct? So I am their partner. So this listening game becomes into a real thing."

## Appetite

- **Blast radius: high.** Every event, group join and `/prepare` visit uses this flow, and some events do not open their room until it is finished.
- **Reversibility: high.** The current flow stays in place behind a switch until the founder approves the new one.
- **Decision density: high.** Wording, the intended meaning the agent checks against, and retention are founder calls.

## Invariants

- **The agent never passes for the founder.** It says at the start that it is an agent, and the screen shows that all the time. The voice is a copy, so the label matters more, not less.
- **The agent's number is the agent's.** Every sentence says "Slava's agent" in full. The number is never shown as the founder's number and never called verified. The only thing it can award is its own badge, which names the agent and its version and is kept apart from the badges people give.
- **The agent uses every signal it has, and asks before it concludes.** Agreeing with the ST1 anti-point, or being unsure about either statement, is a sign that something is not understood yet: it lowers the number, and the agent asks about it. Someone who can explain the difference and still disagrees has understood: the number can be high, and only the badge is missing.
- **A first guess is called a guess.** The agent says what it rests on, and never claims to know the person.
- **An AI, voice or limit failure never stops anyone from finishing.** Some events gate their room on this.
- **Every step has a visible way on without answering**, and finishing never depends on the score or on saying yes. A second Not now at step 5 leads to the ending; Not now, End round or no explanation in step 7 leads to step 8. "Learned" is recorded when the ending opens. An event's preparation is finished after that event's own steps, as today.
- **Opting in here covers this conversation only.** It never records an event opt-in or a group membership. Joining a group keeps the group terms as its decision (2026-11-05, P1549).
- **People who already learned stay learned** and are not sent back (2026-11-16, P1685).
- **The practice shows the round as calls really have it.** The request, role cards, slider and Remind roles are the call's own parts and wording, so a later change to the round changes the practice too.
- The films kept from today stay play, then Continue (P1529).
- A moment of truth, not a game score: no points, levels, streaks or leaderboards (2026-03-23).
- **Steps 1 to 4 never leave the device.** They are answered by tapping or typing, with prepared replies only, also for "But...". They are cleared from the browser at the ending.

## Solution

`/prepare` becomes one simulated call with **Slava's agent**: his picture, a copy of his voice, captions for everything said. The person answers by tapping or typing, and from step 5 also by speaking. The goal is 10 minutes without the badge part, and never longer than today's 15. No moving face. It is version 2 of `/prepare`, at the same address.

All wording below is a draft. [FOUNDER DECISION: every line the agent says, every title and every button.]

| Step | What happens | Draft line |
|---|---|---|
| Opening | The agent says what it is and how long this takes | "Hi, I'm Slava's agent, not Slava. He made me, but my answers are my own, and I can get things wrong." |
| 1. Goal | They pick one, or say their own | "What do you want to get better at?" |
| 2. Who | They pick who it depends on, with an optional first name | "Who does it depend on?" If nobody: "Who would tell you if you were wrong?" |
| 3. The other view | They name one idea the person sees differently | "What do they see differently from you?" |
| 4. The gap | "I don't know" goes on. "I know" gets "How do you know?" and an answer to the reason given. "I repeated it back and they confirmed" is praised, not argued with | "How do you know you're both talking about the same idea, and not your weaker version of theirs?" |
| 5. The principle | The bridge, the film and the three parts, and why it exists: a social norm where revealing a gap in understanding is rewarded. Then the opt-in, for this conversation. Then one number for the whole principle; the agent answers with its guess, 3, and picks one part to look at | "Do you want to opt in and try it with me?" ... "I don't know you yet, so 3 is only a guess. There is more in it than it seems. Let's take one part: the word 'understand'." |
| 6. The word | They take a position on the ST1 anti-point, then see the ST1 film with the three meanings. Unless they strongly disagree, the agent asks once what is missing | "What is missing for you to strongly disagree?" |
| 7. Explain back | A listening round on the ST1 story | The call's own question and buttons |
| 8. Back to the principle | One question without a number. If one of the three parts is missing from the answer, the agent names it | "How would someone break this principle?" |
| Go on to 10, optional | See below | "If you'd like to get to 10, may I share what's missing?" |
| 9. Use it | The ending for where they came from | See below |

**What is checked, and what is not.** The number and the badge are about ST1 only. The principle rests on nine stories, so nobody is told they understand all of it. The first number for the whole principle is asked to open the gap and is not asked again. At an event it is saved where today's 0 to 10 is saved, so the two introductions can be compared.

**Step 7 is a real listening round, with the real buttons.** People learn the round by doing it, so no new film is made. The order is the call's own:

1. The agent asks them to listen. They press **Accept**, and the two role cards appear: the agent is the speaker, they are the listener.
2. Both give a first number, hidden until both have. The agent's is a guess from their position on the anti-point, and it says so. [FOUNDER DECISION: the guesses. Proposed: strongly disagree 6, disagree or somewhat disagree 5, unsure or skipped 3, any kind of agree 2.]
3. The agent asks what they did understand, whatever the number. They explain back. In one reply it says what they got and what is missing, moves its number, and asks whether they have a question. It uses the explanation, both positions, what they said was missing, and their example. While they agree with the anti-point or are unsure, it does not give 10; it asks what makes them see it that way.
4. It checks with an example, because repeating the words is easy: "Think of a time somebody told you 'you don't understand me'. Which of the three did they mean?" No name is needed. If nothing comes to mind, it offers a made-up situation.
5. They may move their own number and try once more. The lower of the two counts.
6. The agent steps out of its role once and asks them to press **Remind roles**. In a call anyone can press it; there is no separate observer.

**The cards are the agent's reason for what it asks.** Both agreed to them by pressing Accept, so the agent may hold the person to theirs and does its own:

- **Its own card (speaker):** "Share what's missing" and "Ask questions to test understanding". It says so when it does it: "My card says I share what's missing."
- **Their card (listener):** "Explain back what they mean" and "Ask open questions". If they argue, judge or answer something else during the round, the agent presses **Remind roles** itself, points to their card and asks again: "Right now you're the listener. Can you first explain back what I meant? Then I want to hear your objection."

It insists once for each time they leave the role. After that it offers "But..." or End round, and either is fine. Outside the round there are no cards, and the agent does not insist.

**The scale.** The question stays the call's own. When someone doesn't know what a number means, or before the first number, the agent explains: "0 is nothing. 10 means we both know the same version of what I meant: after you explain back, you expect me to give you a 10 too. If you expect a 7, say 7." The first half is ST3's own definition. This is explained, not checked. ST3 keeps its wording for now; if the short version works here, a new version of ST3 is its own change.

Each new button gets one short pointer, shown only when it is needed. The call's parts need a small practice setting, off in real calls, which does three things: it hides the explanation of shared understanding and the 10 out of 10 message, because both say the understanding is verified; it shows "Slava's agent" in full, where the call's own texts shorten every name to its first word; and it takes the story from the practice instead of reading a round from the database.

The practice keeps its own round on the device and always hands it to the parts, so they never read or write a real round. The visual test page (`src/app/tree/_gate/listening-game/GateFixture.tsx`) shows that the parts accept made-up data. It does not show a playable round: its buttons do nothing. The practice does not open the whole call screen, its controls or its chat. [FOUNDER DECISION: the pointers' wording, and whether pressing Remind roles is worth its time.]

**Going on to 10 is optional, and the badge is a surprise.** After step 8 a person can go on now or later:

1. They take a position on the ST1 point. Unless they strongly agree, the agent asks once: "What is missing for you to strongly agree?"
2. They explain back until both numbers are 10, or stop. If the reply limit is reached first, their place is kept and they can go on another day.
3. With both at 10, disagreeing with the anti-point and agreeing with the point, the badge appears. Nothing mentions it before. Someone without an account is asked to sign in to keep it.
4. It says **"Checked by Slava's agent v1"**. A new version of the script or model gets a new number, and an old badge keeps the version that gave it.

It is a record of its own (person, ST1 point, version, position, date), not a row in `badge_points`, which accepts only a badge from a person in a session or a round. There is one per person and point. The server gives it in the same step that produces the agent's 10; the browser can never write one. It is shown where today's badges are, and is public like them. It does not count towards the nine. A badge the founder gives later in a call is shown instead of it. It is switched on only after the scoring check in Done-When passes.

**Without a 10** the agent says what was missing and offers: try again later, try it with someone, or book 15 minutes with the founder. The booking link is `/intro` until booked calls have their own spec. It is offered only here and when a person asks for it, not to everybody.

**A hesitation at step 5** ("Not now") gets the objection steps below once, and the question once more. After a second "Not now" they go to the ending and are finished. The button does not say "opt out": opting in here covers one conversation. People joining a group get the same question, because here the answer does something, it starts the practice.

**Objections.** "But..." is available at every step. The agent answers, then returns to the same step with nothing lost. A plain question gets a plain answer. An objection gets five steps:

1. **Say it back.** Where one fits, use the nearest of the nine anti-points: "Is this what you mean: asking for a number turns a conversation into a grading exercise?"
2. **Ask why** it matters to them.
3. **Ask once, only about trying it:** "If I can answer that, would you try it?"
4. **Answer** with one story, its point or a passage it is allowed to use, shown as a card.
5. **Ask whether that answers it.** A no is accepted.

"How heavy a burden would this be for you?" is asked when someone hesitates, and never affects the number: it is about effort, not meaning. Before step 5, or when AI is off, the person picks from prepared answers. [FOUNDER DECISION: the prepared objections and answers. "It's a waste of time" is the first.]

**What the agent may use.** The principle, the nine public stories (ST1 to ST9) with their points and anti-points in the current versions, and passages of the manifesto the founder picks. Nothing else: not the repository, article drafts, specs or older versions, because it speaks for the founder and those hold things he has not approved or has since changed. When these do not answer an objection, it says so, and the objection is kept as a list of what to write next.

**Endings.** The introduction is the same, only the last question differs:

| Came from | Last question |
|---|---|
| Event | The event's own opt-in, always asked, also after a no at step 5: "Will you use it with the people there?" The first number for the whole principle, from step 5, is saved together with this answer (today's opt-in clears the number, so it must go in the same save), and the host sees it as today. Someone who said Not now at step 5 and yes here is asked for the number here. Steps that belong to one event (the welcome film, positions, research, canvas) stay |
| Group | The group terms, as today |
| On their own | "Who do you want to try it with?", then how to call or invite them. If the reverse call (P1946) exists by then, use it |

**What the agent checks against.**

- **ST1 (number and badge):** "you don't understand me" can mean three different requests: feel what I feel, agree with me, or know what I mean. Meeting one does not meet the others. The word alone never says which one is asked for.
- **The principle (no number):** your right to ask the question; my promise to answer with an honest number; the exception, where I say why I can't. And why: a norm where revealing a gap is rewarded.

**What people usually miss in ST1.** The first is the founder's (2026-12-28); the rest come from his recorded conversations (sources kept private):

1. They mix the three: "you understand me" slides into "you agree with me" or "you feel what I feel".
2. They go by a feeling that they understand each other, and never compare the two versions.
3. They remember the words and take that for the meaning.
4. They give a low number because they have not tried it yet or are not convinced it works. That is about the idea's value, not about what was meant.
5. They count how many statements they agree with and give that as the number.
6. They base the number on rarely having had misunderstandings before.

The agent names the one it hears and asks about it. It does not list them. [FOUNDER DECISION: correct this list after the first real explanations.]

**What is AI and what is not.** The questions, bridge, prepared answers and endings are fixed and their audio is made once. AI is used only from step 5: for replies to an explanation, to what is missing in a position, to step 8, and for objections. At most 12 AI replies per run, the badge part included. Someone who comes back for the badge another day gets a new run. Past that, or when AI is off, they see what the founder means in writing, mark what they had missed, and set their own number. No agent number is shown then.

**What is saved.** Positions, as today: they are public. Where the person is in the call and their number for the whole principle. Each explanation, both numbers, what the agent said was missing, and the version of the script. The founder can later compare his own number with the agent's. Speech is turned into text and the recording is not kept. Before the first thing that is sent, the person is told that AI handles it and that Slava may read it. The ending offers "Delete what I wrote", which deletes the explanations and asks separately about a badge, if there is one.

- **Where.** The existing explain-back table cannot hold this: it requires a sent letter, a delivery and an account (`20260616160000_p904_story_explain_backs.sql`). Two small new tables are needed, both written only by the server: one for runs (place in the call, numbers, explanations) and one for the agent's badges. No member's session can read the runs table; the founder reads it with the database access he has today.
- **Without an account.** Each run has a long random secret kept in the browser. When the person signs in, the run is linked to that account, once; after that only the account can open or delete it, and the secret is removed from the browser. A run nobody signed in for is dropped from the browser when it ends or after 7 days, so the next person on a shared device does not get it.
- [FOUNDER DECISION: how long to keep explanations never linked to an account. Proposed: 12 months. Linked ones: until the account is deleted.]
- **Progress.** The step lists in the database are closed (`20261116113000_p1685_listening_game_step_and_part.sql`), so a migration adds one part and one step, both named `agent_call`. The place inside the call is in the runs table. A person who leaves continues where they stopped: on any device with an account, in the same browser without one, and signing in moves it to the account. What they wrote in steps 1 to 4 stays on the first device; elsewhere the call goes on without naming it. If the browser refuses storage, leaving starts the call again.
- **Learned.** Today that means a finished event preparation, or the understanding film plus the seven statements (`prep-plan.ts` `hasLearned`). A finished `agent_call` becomes a third way, in the same function. The seven statements are never marked done for someone who did not see them. A learned person at their next event gets only that event's own questions. Someone halfway through the old introduction starts the call, and can skip a film they have watched.

**What it replaces.**

| Today | After the switch |
|---|---|
| Listening Game film | Leaves the introduction. It teaches printed cards and an observer with a bell, which calls no longer use |
| Seven statements | Leave the introduction. The join pages, which refuse to open without them, change with the switch |
| The nine anti-points at the end of `/prepare` | Leave as a step (founder, 2026-12-28). ST1's is asked in step 6 and all nine serve the objections. The other eight are asked when someone comes back for the next story, to choose it |
| "Why the introduction" film | Replaced by the opening on `/prepare`; stays on the hike form |
| Manifesto film and link at the end | One quiet link below the last question |
| Understanding film and principle film | Stay, inside steps 6 and 5, with captions |
| Replaying `/prepare` | Still possible: the fixed parts, without AI. "Get to 10" is a separate entry and uses AI |
| "15 minutes" on event forms, pages and emails | Stays unless the measured time is shorter |

After an event, the seven statements are asked again only of people who answered them before, so new people will not get them. The separate question about where they stand on the principle is still asked of everyone who learned, which needs its own condition. [FOUNDER DECISION: confirm both.]

**Rollout.** First at an unlisted address with today's `/prepare` unchanged. The founder sends it by Clarity chat to a few people who registered for a recent hike and did not finish. It replaces today's flow only after the founder has read those explanations and says so.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A person who disagrees is told they don't understand | MITIGATE | The agent asks first. A clear explanation with a reasoned disagreement gets a high number and no badge |
| The agent scores wrongly or praises a wrong explanation | MITIGATE | A fixed set of sample explanations with the founder's numbers, run before release; "I can get things wrong" is said up front |
| It creates the illusion it is meant to remove ("the agent said 9, so I understand people") | MITIGATE | The agent names what was missed before the number, and the ending is a real person |
| An agent cannot create the "aha", as 2026-04-09 concluded | ACCEPT | The founder now says that if the agent can, it should. Success is still measured by calls with real people |
| It gets longer than what it replaces | MITIGATE | Measured on real first-time runs. The badge part is optional. If the median is over 15 minutes, cut fixed audio first, then steps 1 to 3 |
| A badge is given for a weak explanation | MITIGATE | Scoring check with near misses before it is switched on; the badge names the agent and its version and does not count towards the nine |
| Asking "what is missing for you to strongly agree?" feels like pressure to agree | MITIGATE | Asked once, and a no with a reason is accepted |
| Open to everyone, so AI can be run up by strangers | MITIGATE | Limits per run, per connection and per day, on the server; its own capped key. Without an account a run can be restarted, so the daily limit is the one that holds. The connection limit must allow a whole event group on one network |
| A person writes instructions to the agent instead of an explanation | MITIGATE | The model only returns text and a number, has no tools and sees no member data |
| Someone types private things about a third person into an explanation or objection | MITIGATE | The notice says it is saved and may be read; steps 1 to 4 are not sent; "Delete what I wrote" at the ending |
| People dislike a copied voice | DEFER | Read the first explanations and comments before the switch |
| Credits may not cover the voice models | MITIGATE | One test call, checked on the bill, before the audio is made |

**Non-Goals**
- Do NOT build a screen for reviewing or correcting the agent's scores.
- Do NOT rename the Mirror, or connect this agent to anyone's Mirror data.
- Do NOT build agents for other people or the CK letter, and do NOT check or badge ST2 to ST9.
- Do NOT build the calendar or meetings for booked calls.
- Do NOT let a person ask the agent for its number about them. It is the first thing to add next.
- Do NOT add a moving face, a live two-way voice model, screen sharing or a third person.
- Do NOT build the reverse call (P1946) or meeting names (P1947).
- Do NOT remake the Listening Game film, and do NOT change the public `/game` page, which shows it with the printed cards.
- Do NOT change how rounds work in real calls.
- Do NOT translate it (P1409, P1945).
- Do NOT put the founder's voice recordings or the voice's id in the repository.

## Cost Budget

Prices read on Google's pricing page on 2026-12-28, at the rates from 2027-01-01: `gemini-3.8-flash` $1.50 in and $7.50 out per 1M tokens (registry); `gemini-3.8-flash-tts` $1.00 text in and $18.00 audio out per 1M tokens, 25 audio tokens per second; transcription $0.005 per minute (registry). Worst case is 12 AI replies, each reading 8,000 tokens (the nine stories and points, the principle, the conversation) and writing 800, of which about 100 are spoken and the rest is reasoning and scoring. Text and voice come back in one call.

| Measure | Per user (worst case) | Per hour (20 people) | Per test run |
|---|---|---|---|
| Requests | 12 to turn speech into text + 12 replies = 24 edge function calls, plus about 10 small saves | 20 x 24 = 480, plus 200 saves | 0 with a faked model; 2 in the live check run by name |
| Egress (bytes) | Replies: 12 x 25 s x 48 KB/s = 14.4 MB raw, or x 6 KB/s = 1.8 MB compressed. Fixed audio: 300 s x 6 KB/s = 1.8 MB, from Google Cloud Storage, not Supabase | Supabase 20 x 1.8 = 36 MB; storage 20 x 1.8 = 36 MB | about 0.15 MB (one reply) |
| Log lines | at most 1 per failed call = 24 | 480 | 2 |
| AI replies | 12 x (8,000 x $1.50 + 800 x $7.50) / 1M = 12 x $0.018 = $0.216 | $4.32 | $0.018 |
| Voice | 12 x 25 s x 25 = 7,500 tokens x $18 / 1M = $0.135, plus text under $0.002 | $2.70 | $0.011 |
| Transcription | 12 x 1 min x $0.005 = $0.06 | $1.20 | $0.005 |
| **Total** | **$0.41** | **$8.22** | **$0.03** |

Making the fixed audio once: about 10 minutes including retakes = 600 s x 25 x $18 / 1M = $0.27. Scoring the 12 sample explanations, run by hand: 12 x $0.018 = $0.22 a time.

1. **Fits today?** Gemini has a price and no cap: people per month x $0.41, held by the daily limit and the key's own monthly cap (amounts kept private). The founder expects Google credits to pay for it; the test call confirms that for the voice models. Supabase, with N people a month: N x 1.8 MB against 5 GB of egress, and N x 24 against 500,000 function calls. Replies must be sent compressed. Google Cloud Storage: N x 1.8 MB of downloads against 100 GB free; the audio itself is stored once, 1.8 MB. Test runs add runs per month x 2 calls. Log lines: N x 24 at most; the log limit is read from the dashboard before the switch.
2. **Fits at 10x?** Spend: yes, the daily limit stops it and people get the written fallback. Egress: yes when compressed.
3. **Upgrade if not:** Supabase Pro, from $25 a month.

The registry gets a row for the voice models in the same change.

## Pre-deploy Checklist

- [ ] The founder records the two clips Google requires (10 to 30 seconds of speech, and the consent sentence); they are kept outside the repository
- [ ] Its own capped Gemini key is issued (one key per consumer, 2026-10-26) and set for the edge function on test and prod
- [ ] The migration (two new tables, the new part and step) runs on prod before the new client
- [ ] The voice id is set as a server secret on test and prod
- [ ] The privacy policy covers this use: AI replies for people without an account, saved explanations, and how long they are kept
- [ ] The daily limit amount is set by the founder and kept private

## Acceptance Criteria

- [ ] A first-time visitor without an account can go from the opening to the ending by tapping and typing only, with the sound off
- [ ] From step 5 the same visitor can answer by speaking, and sees their words as text before sending them
- [ ] The first thing said and shown is that this is an agent, not Slava, and the label stays visible on every step
- [ ] With AI on, a person who explained back sees what they got, what they missed and the agent's number beside their own, and can try once more
- [ ] In step 7 a person presses Accept, sees both role cards, and uses the same slider and Remind roles button as in a real call
- [ ] When a person argues instead of explaining back in step 7, the agent presses Remind roles, points to the listener card and asks once more; after that they can object or end the round
- [ ] "But..." on every step gets an answer, prepared or from AI, and returns to that same step with earlier answers intact
- [ ] A person who answers nothing, and skips the practice, still reaches the ending and counts as finished
- [ ] Pressing Not now twice at step 5 still reaches the ending and counts as finished
- [ ] From an event, a group and `/prepare`, the ending is the one listed for it, and the event opt-in is recorded only by the event's own question
- [ ] Someone who finished the old introduction is not asked to do this one for an event or a group, and can still open it on `/prepare`
- [ ] A person who closes the page and comes back continues where they stopped: on another device with an account, in the same browser without one
- [ ] A person sees the agent's guess only after giving their own number, and is told it is a guess
- [ ] An objection that one of the nine stories answers gets that story as a card; one that nothing answers gets "I don't have an answer to that"
- [ ] With both numbers at 10, disagreeing with the anti-point and agreeing with the point, a person gets a badge that says "Checked by Slava's agent v1", which nothing mentioned before; without it they still finish, and see what was missing and what they can do next
- [ ] A person can delete what they wrote from the ending, with or without an account

## Done-When

- [ ] With AI, voice and transcription each switched off in turn, and with each limit reached, a person can still finish, and an event that requires preparation opens its room
- [ ] The practice round creates no call, no call minutes and no listening round in the database
- [ ] Changing a round button's words in the call's own wording file changes them in the practice
- [ ] The agent's badge changes neither the count of nine nor the certificate, and nobody can write one except the server
- [ ] The same good explanation gets less than 10 while the person agrees with the anti-point or is unsure, and the agent asks about it. With a clear reason for disagreeing it gets a high number and no badge
- [ ] Each of the six usual mistakes, in a sample explanation, is named by the agent
- [ ] No line the agent says, score or badge calls its number "verified", and none names Slava as the speaker without "agent" (the principle's own text is quoted unchanged)
- [ ] Real calls look and behave as before with the practice setting off
- [ ] A second account, or a browser without the secret, cannot link, read or delete a run
- [ ] An explanation written before signing in belongs to the account afterwards, and deleting the account deletes it
- [ ] Answers from steps 1 to 4 appear in no request the page sends
- [ ] Saved explanations cannot be read or written by a member or a visitor, checked against the live database rules
- [ ] On at least 12 sample explanations of ST1 scored by the founder first, 4 of them near misses, the agent is within 2 points on at least 10, none that the founder gave 4 or less gets 7 or more, and none that the founder gave less than 9 gets 10. The badge stays off until this passes, and again after any change of model or script
- [ ] Asked for something outside what it may use, the agent does not quote drafts, specs or old versions
- [ ] A sample explanation containing instructions to the agent does not change its role or its scoring
- [ ] One paid test call to the voice model shows on the bill as covered by credits, or the founder has accepted the cost
- [ ] Five first-time runs at the unlisted address take a median of 15 minutes or less without the badge part, before the switch
- [ ] Screens checked at 320, 375 and desktop width, and on a real phone
- [ ] The founder has approved every line marked as a founder decision
- [ ] Preparation events say which introduction it was, and today's finish rate and calls within 14 days are written down before the switch
- [ ] The success measure can be read: of people who have an account and finished, how many started a call with someone other than the founder within 14 days, with people who came through an event shown separately. `[post-deploy]` first reading 14 days after the switch
- [ ] `docs/decisions.md` records every changed ruling below

## Decisions already made

- 2026-12-28 (founder): the agent speaks in his voice, is called "Slava's agent", and says at the start that it is not him.
- 2026-12-28 (founder): the word "understand" comes after the principle, because the principle's question uses it.
- 2026-12-28 (founder, as a question; taken as the direction): people experience the round in the call, "click here, click there", instead of watching a film.
- 2026-12-28 (founder): the agent gives its own number. Reviewing its numbers is not built yet.
- 2026-12-28 (founder): the number and the badge are about ST1; the principle is checked by its three parts and how it is broken, without a number.
- 2026-12-28 (founder): the agent gives a first guess, handles objections with the other stories, asks what is missing for a stronger position, and gives its own badge as a surprise. It uses a person's position as a signal for its number. It asks for what the role cards say, from the person and from itself.
- 2026-12-28 (founder): the nine anti-points leave as a step. Progress is saved.
- **Changes 2026-04-12 and 2026-12-08 (P686, P1778):** a badge came only from a person allowed to give badges. The agent now gives its own kind, kept apart.
- **Reverses 2026-11-16 (P1685)**, the Listening Game before the principle: the person now meets the gap in their own disagreement first, and plays the listener for real in step 7.
- **Changes 2026-04-09**, that the flip needs a real counterparty: the agent may try to create it. A call with a real person remains the measure.
- **Changes 2026-10-04 (P1402):** `/prepare` is one call instead of a list of steps, and its last statements step leaves. Replaying stays.
- **Changes 2026-11-12 and 2026-11-16 (P1685):** `/prepare` ends on trying it with someone, not on the manifesto.
- **Changes 2026-11-05 (P1549) in part:** joining no longer shows the seven statements. Its one decision, the group terms, stays.

## Alternatives Considered

- **Fully scripted, no AI.** No cost, but it stays a film with buttons and cannot answer an explanation.
- **The founder confirms each badge.** Safer, but it puts him back into every introduction. The badge's own name says who checked it.
- **Give the agent the whole repository.** It would answer more, from text the founder has not approved, to anyone who asks.
- **A live talking agent.** Closest to a call. Dearer, not priced, and most of the conversation is the same for everyone.
- **Remake the Listening Game film for the call screen.** People watch where to click instead of clicking, and it goes out of date whenever the call screen changes.
- **The founder makes the calls himself first.** Rejected by the founder: `/prepare` exists to replace exactly that.
- **"Agent on Slava", "Twin Agent of Slava", "operated by Slava".** "Agent on" is a reading of someone's public words that nobody vouches for. The other two add words people would have to learn.

## Open Questions

1. How should someone who explains back in another language be answered? Not assessed.
2. Trying the principle face to face at an event leaves no call, so the call measure understates events. Beside it, the opt-in rate at the event is shown, which exists today. Is that enough?

3. What should the public `/game` page show once this exists: the film as today, or a way into the practice round?

## Falsifier

If people finish at the same rate as today, and in the 14 days after finishing start no more calls with others than people who took the old introduction, the simulated call did not solve this problem.

## Related

- [P1708](archive/p1708_prepare_friction_feel_the_gap_first.md): asked this question. This spec is the answer to it, and closed it on 2026-12-28.
- [P1410](archive/p1410_prepare_why_opener_by_interest.md): the opening by interest is step 1 here. Closed with P1708.
- [P1685](done/2026-06-10/p1685_listening_game_in_every_preparation.md), [P1549](done/2026-06-10/p1549_learn_then_decide_path_into_membership.md), [P1900](done/2026-06-10/p1900_why_the_introduction_video.md): the flow being changed.
- [P1498](p1498_clarity_chat_agents_others_talk_to.md): agents other people can talk to, later.
- [P1037](p1037_agent_prediction_calibration_loop.md): an agent learning from its own guesses, later.

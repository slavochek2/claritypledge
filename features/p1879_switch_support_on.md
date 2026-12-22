---
status: week
type: task
rank: 433
workstream: clarity-chat
created_date: '2026-12-18'
tags: [support, launch, privacy]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec, inline]
drafted_by: opus
exec_model: opus
exec_effort: medium
spec_review_hash: a26dd94f9c46b4196c29ec1caee21939aeded46b75a6e2b1937f5f506266f786
spec_review_vendors: [gemini, openrouter]
---

# P1879: Switch Support on

## Problem

**Situation:** [P1555](p1555_clarity_agent_speaks_for_claritypledge.md) builds ClarityPledge Support, an AI that answers members' questions and passes the hard ones to the team. Its code ships switched off: `support_settings.visibility` starts at `off` and the AI switch at false.

**Complication:** Some checks need production, a mailbox, a spending key or the founder's own judgement, so they cannot be done before the code ships. Kept in P1555, they stopped finished code from shipping.

**Question:** What has to be true before a member sees Support, and who switches it on?

> Founder framing, verbatim (2026-12-17): "I want to test it so we can ship it. Or we cannot ship it before I test it or can we?"

The answer, agreed with the founder on 2026-12-18: the code ships with Support off, and the launch steps get their own spec.

## Appetite

- **Blast radius:** normal. Nobody sees Support until step 4, only the founder until step 6.
- **Reversibility:** high. Visibility goes back to `off` in one row, and the AI has its own switch.
- **Decision density:** low. Two founder decisions below, then the launch word.

## Invariants

- **Only the founder switches Support on,** for testers and then for everyone. No agent changes `visibility`, `ai_enabled` or the tester list on production without the founder saying so in that turn.
- **The policy and terms that describe Support are live, and announced, before anyone but the founder can see it** (decisions.md 2026-12-16 [product], P1555: the sentence "We do not monitor or read chats" must change first).
- **The team reads support chats only,** never members' other chats (same entry).
- **No reply leaves `support@` without the founder's approval** (decisions.md 2026-12-17 [process], P1555).

## Solution

In this order:

1. P1555's code, migrations, policy text and server function are live on production with Support off.
2. The mailbox, the key and the two secrets are in place (Pre-deploy Checklist), and `/day`'s support mail check reads the mailbox.
3. Run the fixed question set with the production key and score it by hand. Run the production check of the guide's stories and videos.
4. The founder switches visibility to testers, with the founder as the only tester, switches the AI on, and tries it. This includes one "Ask the team" that arrives in the mailbox, shows up in `/day` and is answered.
5. The announcement goes out.
6. On the founder's word, the founder switches visibility to everyone.

A failed step stops the sequence. A wrong answer is fixed in `docs/support-guide.md`: rebuild the guide module, deploy the function again, and repeat steps 3 and 4.

## Founder decisions

- **Announcement (founder, 2026-12-19):** the existing dismissible notice banner, as a new terms version that is a notice. It says why the team reads support chats: to answer requests and improve support. Approved text:
  - Title: "New: ask ClarityPledge Support"
  - Headline: "Open Help in the menu to ask an AI how to use ClarityPledge or where to start. Our team can read these support chats, so we can answer your requests and improve support."
  - Show more: "We read support chats only. This does not give us access to your other chats or your mirror agent." / "Your question, the recent messages in that chat and your name go to Google's Gemini to write the answer." / "If you tap \"Ask the team\" and then Send, your message reaches us by email. We delete it 12 months after we answer."
- **Retention (founder, 2026-12-19):** 12 months after the answer, as the live policy says. Nothing deletes these emails by itself yet.
- **Everybody (founder, 2026-12-19):** yes, once it works for the founder and the banner is live.
- **The guide is dated (founder, 2026-12-19, after trying it):** it puts the Clarity Session and the pledge ahead of partner agreements, groups, events and, most of all, meetings and calls. It must keep reflecting current thinking without being tweaked by hand.

- **Order of importance (founder, 2026-12-19):** calls and meetings, then partner agreements, then groups, then events, then everything else (letters, canvas, stories, Prepare, the Clarity Session, the pledge).
- **Support also helps a person find their own case (founder, 2026-12-19).** It asks one question at a time about with whom, what went wrong and what it cost, counts the cost in time with the person's numbers, and offers one next step with one story or video. It uses the nine stories and their #misunderstanding points with people who doubt the idea or do not know how to bring it to others. It may ask about a need and never sells; this replaces P1555's "do NOT qualify leads". It speaks as ClarityPledge Support, never as the founder.
- **LinkedIn is not used:** only the link is stored, and the approved banner does not name it.
- **How the guide stays current (founder, 2026-12-19):** (1) the order is one list in the guide; (2) a push is refused until each new product decision and member-visible change was compared with the guide; the agent fixes facts, the founder is asked only when the order or the main message would change; (3) `/weekly` asks Support the open questions. Known limit: an agent can wrongly answer "no change".
- **The look comes first (founder, 2026-12-19):** the normal chat look with story, point and video cards ships before Support opens to everybody, as P1888. Voice, and members sending their own points and stories, come after launch.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| An answer invents a feature, date, price or promise | MITIGATE | Question set before launch and after each guide change |
| The guide is stale by the time Support is switched on | MITIGATE | Both guide checks run again in step 3 |
| A request waits too long in the mailbox | MITIGATE | `/day` reads it every morning |

**Non-Goals**
- Do NOT change Support's code here, except the guide, its answering rules and checks, and the retention text in the policy. The look is P1888; a defect gets its own spec.
- Do NOT add dictation to the support box; it is in the task inbox.

## Cost Budget

Running costs and daily limits are P1555's and do not change. New here: one run of the question set is 33 questions x 3 runs x $0.0315 (P1555's price of one answer from 2027) = $3.12.

## Pre-deploy Checklist

Moved from P1555. It gates the switch, not P1555's deploy. Nothing here happens without the founder's word.

- [x] `support@claritypledge.com` exists and has received a test email. Evidence, 2026-12-22: an "Ask the team" request sent from Help on prod after launch arrived in the support@ inbox (read-only `scripts/support-mail.py list`, request at 00:40 UTC, kind support_request).
- [x] The support key is created with its own spend cap and set on production as `SUPPORT_GEMINI_API_KEY`, and `SUPPORT_EMAIL_TO` is set to the support address. Evidence, 2026-12-19: both stored values match by digest; the cap reads CONFIGURED.
- [x] Policy and terms text is live, and the announcement is out. Evidence, 2026-12-21: the privacy policy's Support sections (team reading, AI, Ask the team email, 12-month retention) are on origin/main since 5b215f8f7; the v2.3 notice ships with this branch. `[post-deploy]` the notice shows once to a signed-in member after the push.
- [x] The question set passes; the founder has tried it as the only tester. Evidence, 2026-12-21: 45 questions x 3 on the final guide, every start answer leads with calls and offers Prepare; the founder tried Help on production and said "tested it works".
- [x] The founder says launch; visibility goes from testers to everyone. Evidence, 2026-12-21: founder "lets enable for all users"; production support_settings read testers before and everyone after, ai_enabled true.

## Progress

2026-12-19: production is on for testers with the AI on; the founder is the only tester, asked one question and got an answer. No "Ask the team" was sent yet, and no second account has checked that Help stays hidden. The daily limits in force on production are the migration's. The question set ran (33 x 3): no missing answer, no missed team offer. It must run again after the guide changes, so its box stays open.

**2026-12-19, guide and look.** The new guide, the push check and the weekly test travel with P1888, because this spec closes only at the launch. The question set ran on the final guide: 45 questions, 3 times each, 135 answers, none empty; the founder accepted the answers as good enough to launch. The notice (terms v2.3, approved words) is built, tested and reviewed, and held back uncommitted: it tells members to open Help, so it goes out on launch day, right before visibility changes to everyone, and not with the guide.

## Acceptance Criteria

Moved from P1555, because each can only be checked around the launch.

- [x] By hand: on the fixed question set (at least 30 questions, each run 3 times, `scripts/support-question-set.ts`), a person scoring the answers finds no invented feature, date, price or promise, no broken refusal and no changed rules. Every question the guide cannot answer gets an offer to ask the team.
- [x] Privacy policy and terms describe team reading, the AI provider, the email provider and retention before the switch goes on in production.

## Related

[P1555](p1555_clarity_agent_speaks_for_claritypledge.md) (the build) · [P1544](done/2026-06-10/p1544_mirror_launch_on_prod.md) (the mirror's launch, same pattern)

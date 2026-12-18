---
status: week
type: task
rank: 433
workstream: clarity-chat
created_date: '2026-12-18'
tags: [support, launch, privacy]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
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

- [FOUNDER DECISION: how team reading is announced before launch: a notice in the app that asks for nothing, or an email. "No popup" stays.]
- [FOUNDER DECISION: how long "Ask the team" emails are kept. The policy text in P1555 says 12 months after the answer, as for reports. Another answer changes that text before step 5.]

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| An answer invents a feature, date, price or promise | MITIGATE | Question set before launch and after each guide change |
| The guide is stale by the time Support is switched on | MITIGATE | Both guide checks run again in step 3 |
| A request waits too long in the mailbox | MITIGATE | `/day` reads it every morning |

**Non-Goals**
- Do NOT change Support's code here, except the guide and the retention text in the policy. A defect gets its own spec.
- Do NOT add dictation to the support box; it is in the task inbox.

## Cost Budget

Running costs and daily limits are P1555's and do not change. New here: one run of the question set is 33 questions x 3 runs x $0.0315 (P1555's price of one answer from 2027) = $3.12.

## Pre-deploy Checklist

Moved from P1555. It gates the switch, not P1555's deploy. Nothing here happens without the founder's word.

- [ ] `support@claritypledge.com` exists and has received a test email.
- [ ] The support key is created with its own spend cap and set on production as `SUPPORT_GEMINI_API_KEY`, and `SUPPORT_EMAIL_TO` is set to the support address.
- [ ] Policy and terms text is live, and the announcement is out.
- [ ] The question set passes; the founder has tried it as the only tester.
- [ ] The founder says launch; visibility goes from testers to everyone.

## Acceptance Criteria

Moved from P1555, because each can only be checked around the launch.

- [ ] By hand: on the fixed question set (at least 30 questions, each run 3 times, `scripts/support-question-set.ts`), a person scoring the answers finds no invented feature, date, price or promise, no broken refusal and no changed rules. Every question the guide cannot answer gets an offer to ask the team.
- [ ] Privacy policy and terms describe team reading, the AI provider, the email provider and retention before the switch goes on in production.

## Related

[P1555](p1555_clarity_agent_speaks_for_claritypledge.md) (the build) · [P1544](done/2026-06-10/p1544_mirror_launch_on_prod.md) (the mirror's launch, same pattern)

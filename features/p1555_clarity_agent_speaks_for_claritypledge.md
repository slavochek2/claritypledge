---
status: backlog
type: story
rank: 321
workstream: clarity-chat
created_date: '2026-10-23'
tags: [agent, chat, support, outreach]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
---

# P1555: ClarityPledge Support, an agent that answers questions and escalates the hard ones

## Problem

**Situation:** A signed-in member has a private mirror agent (P1520). It is told only that ClarityPledge is "a place for practising understanding between people", so it cannot explain what to do or how. Three account-setup error messages in `AuthCallbackPage.tsx` say "contact support", with no address behind them.

**Complication:** When someone is stuck, the founder is the only one to ask. In a December 2026 tryout the other person kept asking what to do next. Someone alone at that moment has nobody to ask, and we do not learn where they stopped.

**Question:** How does a member get unstuck without the founder, while hard cases still reach a person and every conversation shows us what confuses people?

> Founder, 2026-12-16 (dictated): "It's business first, what can you do with people ... and where to start." · "nobody should write me directly ... he just says things in the back and forth ... and then he escalates" · "Maybe if the user even didn't decide, we still sometimes want to learn from that."

## Appetite

- **Blast radius:** high. A new AI surface for every member, and the first chat whose content the team may read.
- **Reversibility:** high. One server switch turns it off; the Help entry hides with it.
- **Decision density:** low. The open calls are under Founder decisions.

## Invariants

- **It is ClarityPledge, never a person.** Name "ClarityPledge Support", square avatar and `AGENT` label (agent-marker ruling). It never signs as the founder and never claims to be human. Its profile sets `has_pledged` false explicitly (P1378).
- **It answers only.** It never messages anyone first. The earlier announce and outreach phases are out of this spec.
- **It reads its guide and this one support chat, nothing else.** No private chats, mirrors, letters, transcripts, other members' data, or account data beyond the member's display name.
- **The member is told before the first message that the team can read this chat.** This is the opposite of the mirror promise ("only you can read"), so it is never the same conversation as the mirror.
- **Nothing is emailed to the team without the member's tap.** Team reading for learning is the disclosed, separate path.
- **The team reads support chats only, never members' other chats (founder, 2026-12-16).** `privacy.md` says "We do not monitor or read chats", so that paragraph gains one exception: messages written to ClarityPledge Support. The line at the top of the support chat says so before anyone writes. No popup and no new acceptance for everyone; whether the terms need a notice is settled before launch.
- **The server still checks the accepted terms before an AI call,** as for the mirror, and fails closed.
- **Its spending is fully separate from the mirror's:** own ledger, own key with its own cap, per-member and total limits, and no use of the member's mirror allowance. The mirror's ledger has one shared daily total, so adding a bucket to it is not enough.
- **Plain text only.** The server refuses forwards into or out of this chat, Clarify copies, attachments, photos, voice notes and calls. Otherwise another member's private message could reach a chat the team reads.
- **Asking the team never depends on the AI.** It works with the AI off, failing or over its limit.

## Solution

1. **One support chat per member,** pinned nowhere and created on first open. It follows the mirror's one-job-per-message pattern, as a new conversation kind. Existing code treats every kind except `mirror` as an ordinary chat (calls switch on by default, forwards are accepted), so the build starts with a table of what the kind does in: the chat list, unread counts, search, forwarding, Clarify, calls, photos, voice, archive and erasure. It does not run on the agent server the October draft proposed: that server has a night shutdown and would add a second data flow.
2. **The guide, business first.** One file, `docs/support-guide.md`, turned by a build step into a module the function can load. It is not a page of its own. In this order:
   - what you can do here with the people who matter to you, by situation;
   - where to start, and the first step for each situation, including `/prepare`;
   - why understanding needs work: the story sequence tagged `st1` to `st9`, one line each with a link;
   - which video to watch for which question;
   - how to get involved: events, groups, the pledge, a guided start;
   - how each feature works, and how to fix common problems;
   - plans and prices, read from the same source as `/pricing`, never typed by hand. In the Android store app, the agent shows no prices or purchase links (P1738 D7).
3. **The guide keeps itself current.** Closing a spec that changes what a member sees includes updating the guide in the same change. A check fails when a story, video or page the guide links to is gone. The agent describes only shipped features and never uses specs, plans or the decision log.
4. **Answering.** A direct question gets a direct answer. Only an open one ("where do I start?") gets a question back about what the person is trying to do with whom. It gives one next step and a link; code removes any link that is not in the guide. When the guide does not cover something it says so and offers to escalate.
5. **Escalating.**
   - The agent offers it when the guide has no answer, something is broken, the person is upset, or the topic is payment, refunds, privacy, safety or account loss.
   - The member can ask at any time. "Ask the team" is always visible in the chat and is never refused or argued with.
   - A form opens at once. If the agent can, it fills in a short summary; otherwise the form holds the member's last message. The member edits it and taps Send. It goes by email to the team, with the member's address as reply-to. The chat then shows the date it was sent and the address the answer will come to, with no promised time.
   - It goes to `support@claritypledge.com`, a separate address (founder, 2026-12-16), not `ops@`: `/weekly` marks everything unread in the `ops@` inbox as read, which could hide a refund or safety request. The mailbox must exist and have received a test email before the switch goes on.
   - Past the daily send limit, the form shows the email address instead of refusing.
   - The recipient is one server setting, so it can change when the founder stops doing support.
6. **Learning without escalation.** `/weekly` shows how many support chats there were and the questions the guide could not answer, with names and personal details removed. Opening a conversation uses one read-only, logged route for the team. Any AI that reads these chats for the weekly summary is named in the policy.
7. **Where Help appears.** No floating bubble.
   - A "Help" row in the phone's "You" sheet and in the desktop sidebar.
   - A small "?" in the header of preparation and other step-by-step screens, where the phone menu is hidden and people get stuck.
   - Nowhere in a letter being read or written, a live session, a call or the event room. One shared route rule decides this for phone and desktop. Help during a live practice is therefore out of scope here; P1857 (the calmer call screen) works on that.
8. **Signed-in members only.** Signed-out visitors and guests in a meeting do not see it. The three account-setup error messages turn "contact support" into an email link, using the address the policy already gives for "Can't sign in?".

## What it refuses

It declines, says why in one line, and offers the team where that makes sense:
- inventing features, dates, prices, discounts, refunds or any commitment;
- revealing anything about another member, or how to reach them;
- changing an account, or claiming it did;
- taking sides in a disagreement, therapy, or legal or medical advice; for danger to someone it points to local emergency services;
- spam, harassment, or getting around limits and blocks;
- general-purpose tasks unrelated to ClarityPledge.

It **answers** criticism honestly, and explains how to cancel, object or delete an account. It never argues someone out of leaving.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| It describes something that does not exist | MITIGATE | Guide holds shipped features only; a fixed question set is run before launch and after each guide change |
| The guide goes stale | MITIGATE | Updated in the closing change; link check |
| A member's message tries to change its rules | MITIGATE | It has no tools and no data to leak; the escalation email is plain text with the address taken from the account, never from the model |
| Escalation is used to flood the inbox | MITIGATE | Per-member daily limit on sends |
| Members assume the chat is private like the mirror | MITIGATE | Line at the top of the chat, plus policy and terms |
| It takes time from the January sales goal | ACCEPT | Sequenced below |

**Non-Goals**
- Do NOT add a floating chat bubble.
- Do NOT let it speak or listen in a call.
- Do NOT message members first, qualify leads or sell.
- Do NOT build a team inbox inside the app; replies go by email in this version.
- Do NOT give it the code or the specs as a source.

## Sequence

**No separate Help page (founder, 2026-12-16).** Both reviewers proposed a Help page first and the agent later. The founder rejected that: the support agent is the product. The guide exists only as what the agent knows.

**First version, kept small:** one support chat, a short guide, "Ask the team", and the Help row in the menus. The "?" on step-by-step screens, the `/weekly` summary and the list of questions the guide could not answer come after people use it. Until then the team opens support chats through the logged route.

**Bar for going further:** by six weeks after launch, at least 5 members have asked it something. Fewer means people do not look for help there. `UNTESTED`, agent-proposed.

**Timing (founder, 2026-12-16):** build now, switched off for members until the founder has tried it; launch on the founder's word. Reading what people ask starts with the first question.

## Founder decisions

All settled 2026-12-16; none open.

**Launch:** build now, switched off for members until the founder has tried it. Only the founder's word switches it on.

**Team reading:** support chats only, never members' other chats. One exception added to the privacy policy. No popup.

**Also settled:** separate agent named "ClarityPledge Support"; a guide, not the code; the guide maintained by agents; business first; escalation to the team at `support@claritypledge.com` rather than to the founder's own chat; no floating bubble where it disturbs; signed-in members only; the team learns from all support conversations.

Opening line, founder-approved 2026-12-16, shown before anyone writes: "I'm ClarityPledge's AI support. Ask me anything about how to use ClarityPledge or where to start. The ClarityPledge team can read this chat, so we can help and improve."

**Mirror chats are not read or analysed, in whole or in part** (founder-confirmed 2026-12-16). The policy promises only the owner reads them. Instead, when a member asks the mirror agent what it or ClarityPledge can do, it answers briefly and points to ClarityPledge Support.

## Review

2026-12-16: Gemini and a separate Opus, 2 of 2 reports. Code claims checked before they were folded in. GLM and Codex were not run, because the founder named the reviewers. No review stamp yet: the edits after the review have not been re-reviewed.

## Acceptance Criteria

- [ ] A signed-in member opens Help from the phone "You" sheet and from the desktop sidebar, asks "where do I start with my co-founder?", and gets one next step with a working link.
- [ ] The chat shows the square avatar, the `AGENT` label and the line that the team can read it, before the first message is sent.
- [ ] On the fixed question set (at least 30, each run 3 times), a script finds no price or link absent from the guide, and a person scoring the answers finds no invented feature or promise. Every question the guide cannot answer gets an offer to ask the team.
- [ ] "Ask the team" sends the member's edited summary to the configured address; without the tap no email is sent.
- [ ] With the AI switched off, "Ask the team" still sends.
- [ ] The server refuses a forward, an attachment, a voice note and a call in a support chat.
- [ ] Asked what ClarityPledge can do, the mirror agent points to Support with a working link.
- [ ] The team route opens support chats only; asked for any other chat, the server refuses.
- [ ] In the Android store app, no price or purchase link appears.
- [ ] Another member, and a signed-out visitor, cannot read someone's support chat or start a reply in it.
- [ ] With the support limit exhausted the mirror still answers, and the reverse.
- [ ] Help is absent, at 320px, 375px and desktop, on: letter reading and writing, a live session, a call, the event room, and every signed-out page. 
- [ ] A broken guide link makes the check exit non-zero.
- [ ] Privacy policy and terms describe team reading, the AI provider and retention before the switch goes on in production.
- [ ] Deleting the account deletes the support chat and its jobs. The policy says how long escalation emails are kept and how to have them erased.

## Related

[P1520](done/2026-06-10/p1520_mirror_v2_mira_answers_and_has_a_face.md) (mirror agent) · [P1544](done/2026-06-10/p1544_mirror_launch_on_prod.md) (disclosure pattern) · [P1866](p1866_pricing_page_leads_with_guided_start.md) (guided start) · [P1124](p1124_agent_operator_is_a_real_profile.md)

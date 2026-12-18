---
status: in-progress
type: story
rank: 321
workstream: clarity-chat
created_date: '2026-10-23'
tags: [agent, chat, support, outreach]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
spec_review_hash: 5107962e5d075d4de659024d3d777d29172aa7c27df85814cb2352d0852311f2
spec_review_vendors: [gemini]
---

# P1555: ClarityPledge Support, an agent that answers questions and escalates the hard ones

## Problem

**Situation:** A signed-in member has a private mirror agent (P1520). It is told only that ClarityPledge is "a place for practising understanding between people", so it cannot explain what to do or how. Three account-setup error messages in `AuthCallbackPage.tsx` say "contact support", with no address behind them.

**Complication:** When someone is stuck, the founder is the only one to ask. In a December 2026 tryout the other person kept asking what to do next. Someone alone at that moment has nobody to ask, and we do not learn where they stopped.

**Question:** How does a member get unstuck without the founder, while hard cases still reach a person and every conversation shows us what confuses people?

> Founder, 2026-12-16 (dictated): "It's business first, what can you do with people ... and where to start." · "nobody should write me directly ... he just says things in the back and forth ... and then he escalates" · "Maybe if the user even didn't decide, we still sometimes want to learn from that."

## Appetite

- **Blast radius:** high. A new AI surface for every member, and the first chat whose content the team may read.
- **Reversibility:** high. A server setting says who sees Support: nobody, listed testers, or everyone. A second one turns only the AI off.
- **Decision density:** low. The calls still open are launch questions, in P1879.

## Invariants

- **It is ClarityPledge, never a person.** Name "ClarityPledge Support", square avatar and `AGENT` label (agent-marker ruling). It never signs as the founder and never claims to be human. It has no profile and no account.
- **It answers only.** It never messages anyone first. The earlier announce and outreach phases are out of this spec.
- **It reads its guide and this one support chat, nothing else.** No private chats, mirrors, letters, transcripts, other members' data, or account data beyond the member's display name.
- **The member is told before the first message that the team can read this chat.** This is the opposite of the mirror promise ("only you can read"), so it is never the same conversation as the mirror.
- **Nothing is emailed to the team without the member's tap.** Team reading for learning is the disclosed, separate path.
- **The team reads support chats only, never members' other chats (founder, 2026-12-16).** `privacy.md` says "We do not monitor or read chats", so that paragraph gains one exception: messages written to ClarityPledge Support. Support also gets its own part under AI features, and a line each in legal bases, processors (Gemini, Mailgun), erasure and retention. The line at the top of the support chat says so before anyone writes. No popup. `privacy.md` also promises that a new purpose is announced before it starts; how is an open launch question (P1879).
- **The server checks the accepted terms before an AI call** and fails closed. Support has its own list of accepted versions, and it holds every version the mirror accepts plus the one that names team reading: that one asks for nothing (no popup), so nobody gets a record of accepting it. What tells a member that the team can read is the line above the first message, and the policy.
- **Its spending is fully separate from the mirror's:** own ledger, own key with its own cap, per-member and total limits, and no use of the member's mirror allowance. The mirror's ledger has one shared daily total, so adding a bucket to it is not enough. Numbers: Cost Budget.
- **Plain text only, and nothing from other chats can get in.** Support has its own tables, so forwards, Clarify, attachments, photos, voice notes, transcription, reactions and calls have no path to it. Otherwise another member's private message could reach a chat the team reads.
- **Asking the team never depends on the AI.** It works with the AI off, failing or over its limit.

## Solution

1. **One support chat per member, in its own tables,** created on first open, at its own signed-in page, `/support`. On the phone the bottom bar hides there, as in an open chat, so it cannot cover the message box; the header has a back button. It is not a conversation kind in Clarity Chat: code there treats every kind except `mirror` as an ordinary chat, so about 30 places would each need an exception, and one missed place could leak another member's words. So Support is reached from Help and is not in the chat list, chat search, unread counts or message alerts. The chat and its jobs are deleted with the account. Spending and send rows stay without the member, so deleting an account cannot reset a daily total. Members read their own rows; all writes go through the server. Shared demo accounts do not get Support. Session recording is off on the page, as on chat pages.
2. **The guide, business first.** One file, `docs/support-guide.md`, turned by a build step into a module the function can load. It is not a page of its own. In this order:
   - what you can do here with the people who matter to you, by situation;
   - where to start, and the first step for each situation, including `/prepare`;
   - why understanding needs work: the story sequence tagged `st1` to `st9`, one line each with a link;
   - which video to watch for which question;
   - how to get involved: events, groups, the pledge, and a guided start once [P1866](p1866_pricing_page_leads_with_guided_start.md) is live;
   - how each feature works, and how to fix common problems;
   - what the plans are for, without amounts. The agent never writes a price: it offers a button to `/pricing`, which is the only place amounts live. The Android store app does not render that button, also on answers given earlier in a browser (P1738 D7).
   The guide has a size limit (Cost Budget), because it is sent with every question.
3. **The guide keeps itself current.** Closing a spec that changes what a member sees includes updating the guide in the same change. A check fails when a page the guide links to is not a route in the app; a script run before launch and by hand checks stories and videos against production. The agent describes only shipped features and never uses specs, plans or the decision log.
4. **Answering.** A direct question gets a direct answer. Only an open one ("where do I start?") gets a question back about what the person is trying to do with whom. It gives one next step and a link. The model names links only by their id in the guide; the server drops unknown ids and removes web and email addresses and amounts with a currency sign or word written in the text, and the app draws the known ones as buttons. The privacy contact is one of the guide's links, so the agent can always say how to object or get data deleted. The newest messages are sent and older ones left out, so a long chat never locks. When the guide does not cover something it says so and offers to escalate.
5. **Escalating.**
   - The agent offers it when the guide has no answer, something is broken, the person is upset, or the topic is payment, refunds, privacy, safety or account loss.
   - The member can ask at any time. "Ask the team" is always visible in the chat and is never refused or argued with.
   - A form opens at once. It holds what is typed but not sent, otherwise the member's last message, otherwise nothing. Opening it never starts an AI call. When the AI is off or cannot answer, the chat says so and points to this form. The member edits it and taps Send. It goes by email to the team, with the member's account address as reply-to, as plain text with a length limit and no line breaks in headers. It names the member and an id the team can open the chat with. A double tap sends once. If sending fails, the text stays in the form and the form shows the address. The chat then shows the date it was sent and the address the answer will come to, with no promised time.
   - It goes to `support@claritypledge.com`, a separate address (founder, 2026-12-16), not `ops@`: `/weekly` marks everything unread in the `ops@` inbox as read, which could hide a refund or safety request. The mailbox must exist and have received a test email before the switch goes on.
   - Past the daily send limit, the form shows the email address instead of refusing.
   - The recipient is one server setting, so it can change when the founder stops doing support.
6. **Learning without escalation.** Admins get a list of support chats (name, number of messages, last time; never message text) and can open one. Both are server functions that check the admin right; opening writes a log row (who, whose chat, when) in the same step, or returns nothing. Log rows are kept 12 months and lose the member's name when the account is deleted. *Later, not this version:* a `/weekly` count and the questions the guide could not answer, with names removed; any AI that reads chats for that is named in the policy.
7. **Where Help appears.** No floating bubble.
   - A "Help" row in the phone's "You" sheet and in the desktop account menu behind the sidebar's avatar (founder, 2026-12-18; it was first built as a sidebar row).
   - *Later, not this version:* a small "?" in the header of preparation and other step-by-step screens, where the phone menu is hidden and people get stuck.
   - Nowhere in a letter being read or written, a live session, a call or the event room. The row hides on `/letter/*` (except `?done=1`), `/letters/drafts/*`, `/events/:slug/room|ready|meet|host|close` and in a running live session; a full call screen covers the menu anyway, and a minimised call leaves Help visible. On the phone the whole menu is already hidden on more pages; that stays. Help during a live practice is therefore out of scope here; P1857 (the calmer call screen) works on that.
8. **Signed-in members only.** Signed-out visitors and guests in a meeting do not see it. The three account-setup error messages turn "contact support" into an email link, using the address the policy already gives for "Can't sign in?" (`privacy@`; these messages are live for everyone before `support@` exists).
9. **The mirror agent points here.** Its rules forbid links, and code removes them. So it names ClarityPledge Support in words, only for a member who can see Support (the server adds the instruction per member), and the app shows an "Open Support" button under that answer, only to members who can see Support.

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
| A member's message tries to change its rules | MITIGATE | It has no tools and no data about anyone else; the escalation email is plain text with the address taken from the account, never from the model |
| Escalation is used to flood the inbox | MITIGATE | Daily limits on sends, per member and in total |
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

Everything the build needs was settled on 2026-12-16. The two questions open before launch (how team reading is announced, whether the policy's 12 months for escalation emails stays) are in P1879.

**Launch:** build now, switched off for members until the founder has tried it. Only the founder's word switches it on.

**Team reading:** support chats only, never members' other chats. One exception added to the privacy policy. No popup.

**Also settled:** separate agent named "ClarityPledge Support"; a guide, not the code; the guide maintained by agents; business first; escalation to the team at `support@claritypledge.com` rather than to the founder's own chat; no floating bubble where it disturbs; signed-in members only; the team learns from all support conversations.

Opening line, founder-approved 2026-12-16, shown before anyone writes: "I'm ClarityPledge's AI support. Ask me anything about how to use ClarityPledge or where to start. The ClarityPledge team can read this chat, so we can help and improve."

**Mirror chats are not read or analysed, in whole or in part** (founder-confirmed 2026-12-16). The policy promises only the owner reads them. Instead, when a member asks the mirror agent what it or ClarityPledge can do, it answers briefly and points to ClarityPledge Support.

## Review

2026-12-16, first: Gemini and a separate Opus. Second, after the founder's decisions: Gemini and Opus again, 2 of 2, 24 findings, 22 held when checked against the code. They changed the storage, the two switches, the mirror pointer, prices, limits and the criteria. Third, on the changed design: Gemini, 11 findings, all held and folded in. GLM and Codex were not run: the founder named the reviewers.

## Cost Budget

Model `gemini-3.8-flash` at the 2027 price ($1.50 in, $7.50 out per 1M tokens, registry row "Gemini API").

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 edge call + 1 Gemini call per question; 30 a day at most | the total daily limit, spread over 24 hours | 0 Gemini calls (faked); question set 30 x 3 = 90 |
| Egress (bytes) | about 2 KB per answer x 30 = 60 KB a day | the total daily answer limit x 2 KB / 24 | under 1 MB |
| Log lines | 1 per failed question, at most 30 a day | under 4 | under 100 |
| Tokens x price | one answer: (15,000 x $1.50 + 1,200 x $7.50) / 1M = $0.0315; reserved x 1.25 = $0.0394; 30 answers is the per-member daily limit | the total daily limit / 24 | question set: 90 x $0.0315 = $2.84 |

Limits the server enforces: 15,000 tokens in (guide at most 24,000 characters, chat at most the newest 6,000), 1,200 out including thinking, 2,000 characters per question, 30 answers and a daily spend limit per member and one in total (amounts in the private cost note). "Ask the team": 3 a day per member, 30 in total, 4,000 characters.

1. **Fits today?** Gemini has a price and no cap: at most the total daily limit x 31 (amount in the private cost note), and the key carries its own spend cap. Expected use is `active users x questions x $0.0315`. Mailgun: at most 30 of the plan's daily emails.
2. **Fits at 10x?** Yes; the daily total holds and people then see the "ask the team" form instead of an answer.
3. Not needed.

**Launch steps** (mailbox test email, production key and secret, live policy and terms with the announcement, the founder's try-out and question set, the launch word) and the two criteria that can only be checked around launch moved to P1879 (`p1879_switch_support_on.md`, "Switch Support on") on 2026-12-18, so this code ships with Support off.

## Acceptance Criteria

- [x] A tester opens Help from the phone "You" sheet and from the desktop account menu, asks "where do I start with my co-founder?", and gets one next step with a working link. Evidence: `e2e/p1555-support.spec.ts` "Help opens the chat, an answer links onward" passes at 320, 375 and 1280px with this question (answer stubbed, link followed to `/prepare`); on TEST with the real AI, one question got an answer with the known link `prepare`.
- [x] With visibility on testers, a member who is not listed sees no Help row, and the server refuses to open a chat, answer or send for them. Evidence: `test-p1555-support-db.sh` parts 1a to 1i; `e2e/p1555-support.spec.ts` "someone who cannot see Support has no Help and no page" at all three widths; `support-agent/handler.test.ts` answers 404.
- [x] The chat shows the square avatar, the `AGENT` label and the opening line word for word before the first message is sent. Support never writes first. Evidence: `p1555-support-ui.test.tsx` "shows the founder's opening line, the agent label and the square mark" (exact text, no call made); `e2e/p1555-support.spec.ts` smoke.
- [x] Code removes an unknown link id, a web or email address and an amount with a currency sign or word from an answer, and leaves other numbers alone. Evidence: `p1555-support-agent.test.ts` "the answer" and "what the answer filter removes".
- [x] "Ask the team" sends the member's edited text to the configured address with the member's address as reply-to; without the tap no email is sent, and a double tap sends one. Evidence: `support-agent/handler.test.ts` "goes to the configured address", "the email to the team is plain text with the member as reply-to", "a second tap ... send nothing"; `p1555-support-ui.test.tsx` "sends the edited text once"; `test-p1555-support-db.sh` part 3 (double tap, one receipt).
- [x] With the AI switched off, failing or over its limit, "Ask the team" still sends. Past the send limit, or when sending fails, the form keeps the text and shows the address. Evidence: `support-agent/handler.test.ts` "works with the AI off and without accepted terms", "still works after the AI failed and when its limit is reached"; `test-p1555-support-db.sh` 2e, 2f and 7f; `p1555-support-ui.test.tsx` "keeps the text and shows the address when not sent" (429 and 502); `e2e/p1555-support.spec.ts` at all three widths.
- [x] No server function outside Support reads or writes the support tables, and a direct write by a member is refused. Evidence: `test-p1555-support-db.sh` parts 4 and 6 (every database function, every browser write right); `p1555-support-agent.test.ts` "no server function outside support-agent names a Support table" (fails when one does).
- [x] Asked what ClarityPledge can do, the mirror agent names Support and the app shows a working button; for a member who cannot see Support it does neither. Evidence: `p1555-support-agent.test.ts` "the mirror points to Support" (instruction only for someone who can see it); `p1555-support-ui.test.tsx` "the mirror's button needs both the name in the answer and the right to see Support"; `mirror-reply/handler.test.ts`.
- [x] The team list and the team view refuse a non-admin; each opening leaves a log row, and nothing is returned when the log row cannot be written. Evidence: `test-p1555-support-db.sh` part 5 (non-admin refused, one log row per opening, nothing returned when the log row cannot be written).
- [x] In the Android store app, no price or purchase link appears, also on an answer first given in a browser. Evidence: `p1555-support-ui.test.tsx` "hides the plans in the store app, also on an old answer"; amounts are removed for everyone (`p1555-support-agent.test.ts`).
- [x] Another member, and a signed-out visitor, cannot read someone's support chat or start a reply in it. A shared demo account gets no Support. Evidence: `test-p1555-support-db.sh` 4g to 4j, 1j to 1l (guest and demo account).
- [x] A member without an accepted version on Support's list gets no AI call; "Ask the team" still works for them. Evidence: `support-agent/handler.test.ts`: no terms gives 409 and no model call; send works without accepted terms.
- [x] With the support limit exhausted the mirror still answers, and the reverse. Evidence: `test-p1555-support-db.sh` part 7, both directions.
- [x] Help is absent, at 320px, 375px and desktop, on: letter reading and writing, a live session, a call, the event room, and every signed-out page. Evidence: `p1555-help-visible.test.tsx` (the rule on every one of these pages, in a running session and signed out, with Help present elsewhere as control); `e2e/p1555-support.spec.ts` at all three widths: no Help in the menus of the pages that have one, no menu on the others, none on six signed-out pages. A chat call's screen covers the whole window (`p1711-call-screen.test.tsx`).
- [x] A guide link to a page that does not exist makes the check exit non-zero, and so does a guide over its size limit. Evidence: `p1555-support-agent.test.ts` "the guide check", six ways to fail on the real guide.
- [x] The sent email is cut at 4,000 characters and has no line breaks in its headers; the chat then shows the date it was sent and the address the answer will come to. Evidence: `p1555-support-agent.test.ts` "no line breaks in its headers and is cut at 4,000 characters"; `p1555-support-ui.test.tsx` "the chat shows the date and where the answer comes".
- [x] A script checks the guide's stories and videos against production and exits non-zero when one is missing; another runs the question set. Evidence, 2026-12-18: `support-guide-live-check.mjs` on production says ok, 11 stories and videos, and exits 1 with a missing story; `support-question-set.ts --list` prints its 33 questions, and it exits 2 without a key. Its scored run is in P1879.
- [x] On `/support` at 320px and 375px the bottom bar is gone and the message box is fully visible. Evidence: `e2e/p1555-support.spec.ts` (message box fully in view, no "You" button); `p1555-support-agent.test.ts` "the bottom bar is gone on /support".
- [x] The three account-setup messages show an email link. Evidence: `p1555-support-ui.test.tsx` "the account-setup messages link"; all three messages in `AuthCallbackPage.tsx` use the words it links.
- [x] Session recording is off on the support page. Evidence: `p1555-support-ui.test.tsx` (recording stopped on the page).
- [x] Deleting the account deletes the support chat and its jobs, and takes the member off spending, send and log rows. The policy says how long escalation emails are kept, that deleting the account does not reach them, and how to have them erased. Evidence: `test-p1555-support-db.sh` part 8 (the database's delete rules: chat and messages go, spending, send and log rows lose the member); policy text in `privacy.md`, "How long" under ClarityPledge Support.

## Related

[P1520](done/2026-06-10/p1520_mirror_v2_mira_answers_and_has_a_face.md) (mirror agent) · [P1544](done/2026-06-10/p1544_mirror_launch_on_prod.md) (disclosure pattern) · [P1866](p1866_pricing_page_leads_with_guided_start.md) (guided start) · [P1124](p1124_agent_operator_is_a_real_profile.md)

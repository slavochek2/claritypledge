---
status: in-progress
type: story
rank: 396
workstream: clarity-chat
created_date: '2026-12-09'
tags: [chat, notifications, email, hikes]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: ccfeb13529c63bf97eaad85fed7f11ca71683147386d622eb047908a87ace066
spec_review_vendors: [gemini, openrouter]
---

# P1810: Message alerts by email — people learn that someone wrote to them

## Problem

**Situation:** Clarity Chat sends no notification of any kind. P1512 decision 8 ruled it for v1:
*"No notifications or email about messages in v1; unread counts in the app only."* The mail the system
sends from the email provider's EU region on `mg.claritypledge.com` is event mail (confirmation,
reminder, starting soon, removal, update) from `events@mg.claritypledge.com`, and letter mail from
`letters@mg.claritypledge.com`. The **Ghost newsletters
send from the same subdomain** (decisions.md, P942 rejection). No event mail carries an unsubscribe.
Signup mail is separate and goes through a different provider (P1258).

**Complication:** Hike ride coordination is moving out of WhatsApp into each event's chat channel
(P1811). That only works if a person learns that someone wrote to them. Today a message to a driver
with free seats is never seen:

> Founder, verbatim (2026-12-09): *"I go on the participants page and I see, oh yeah, this person has
> two seats. I messaged this person on Clarity Pledge. I know they don't get notification when somebody
> messages them anyway. And done, you know, nothing."*

> *"I guess we must develop notifications when people are being messaged."* … *"we don't want to spam
> the inbox so there could be like limits to how many emails we should, probably not more than one per
> day so it's like aggregated"* … *"if somebody's messaged like multiple times per day or per week, do
> we aggregate and send them somehow or we send and then we stop for a while and then we send only
> after a while. All of that has to be thought through. But I just also want to avoid spam."*

> *"Do all our emails carry unsubscribe? And if people unsubscribe then they don't get notifications,
> right?"* … *"Should system notifications be switched to some other domain or we keep it as this?"*

**Question:** Which chat events earn an email, how often may one person get one, how do they stop
them, and which address sends them? The answer must get replies to people without filling inboxes or
risking the deliverability of event mail and newsletters.

## Appetite

- **Blast radius:** high. Mail reaches real people, and the sending subdomain's reputation is shared
  with event mail and newsletters.
- **Reversibility:** medium. A kill switch stops future sends, but a sent email cannot be recalled.
- **Decision density:** several founder calls, listed under Solution.

## Solution

### 1. One rule decides what earns an alert, shared with every delivery channel

A single server-side rule answers "does this person get alerted about this message, and when". The
channel (email here; phone push in P1812) is a parameter of the rule, not a copy of it.

**What earns an alert** (the person is a recipient, never the author):

| Trigger | When it counts |
|---|---|
| A direct message to you | Always |
| An @mention of you | Once P1521 ships; this spec adds no mention UI and its criterion waits for P1521 |
| A reply to your message: a message whose `reply_to_id` is yours, or a message in a thread whose root (`thread_root_id`) is yours | Always |
| New messages in an event chat you are in | **Chatter window:** from [FOUNDER DECISION: recommended 7 days] before the event's start until its grace window ends (`event_grace_interval()`, 12 h; events have no end time) |

**The event window, defined once.** For every event (not only hikes), the **event window** runs from
24 hours before its start until its grace window ends. It is the only event-specific timing in the
rule. Email uses it for the fast cadence (Solution 2), and phone alerts (P1812) use the same window.
No hike-only setting exists anywhere in the rule.

**Muted chats.** A person can mute any chat ("Mute alerts" in the chat's menu, or "Only mute this
chat" on the P1815 unsubscribe page). A muted chat produces no alert in any channel, email or phone,
until unmuted. Direct messages can be muted too.

**Only messages after joining.** A person is never alerted about a message written before they
joined the chat (P1817 opens older history to new members, but never as an alert).

**Unread at send time decides.** Read state is one `last_read_at` per person per conversation; there
is no per-thread read state. A message counts as read once that person's `last_read_at` for the
conversation is at or past it. Marking a conversation unread by hand is a reminder the person set after
reading, so it never makes a message alertable (spec review 2026-12-09). This applies to thread
replies too, and is an accepted approximation (Risks).

**What never earns an alert:** your own messages; anything read by send time; a chat you archived; a
person you blocked or who blocked you; any message the recipient could not read in the app (the same
access rule as reading — see Invariants). **A message that was already listed in an earlier alert
email is never listed again.**

### 2. Cadence

The founder's ceiling is *"not more than one per day"*. The cadence keeps to it everywhere except
one window that needs his explicit decision:

- **Every send waits a grace delay** after the newest message it would list, so a person who is in
  the app reads it there and gets no email. [FOUNDER DECISION: recommended 30 minutes]
- **One email gathers everything unread and not yet alerted**, grouped by chat.
- **Normal: at most one alert email per person per day** (a 24-hour cool-down after each). What arrives
  meanwhile goes into the next email, if still unread then. This counts message alerts only. Event
  reminders and other kinds keep their own schedules (founder, 2026-12-09: separate counting is fine).
- **The gap grows while a person ignores the emails.** A person "responds" when they open Clarity
  (any signed-in visit) after an alert email. Each alert email that gets no response before the next
  one is due moves the person one step down the ladder:
  **1 day → 3 days → 7 days → 14 days → paused.** The email that moves someone to "paused" says so:
  "We'll stop emailing you about messages until you next open Clarity." Any visit puts the person back
  on 1 day. [FOUNDER DECISION: recommended these steps.] Visits are the signal, not opens or clicks,
  so the email carries no tracking (P1815 Non-Goals).

  > Founder, verbatim (2026-12-09): *"if they don't click for example we do like three days and then
  > if they don't click we aggregate every 10 days and so on until we don't modify them anymore …
  > Otherwise imagine I send a dot every day, they get an email every day, very annoying."*
- **Fast cadence inside the event window** (decided, founder 2026-12-09): inside the event window of
  an event the person is registered for, **direct messages, @mentions and replies** may be emailed with
  a 1-hour cool-down, at most 3 such emails per window. This is the hike-morning case ("I'm 10 minutes
  late"). It has **its own budget**, separate from the daily one, so evening coordination cannot use up
  the morning, and it **ignores the ladder**: registering for the event is itself a response. Chatter
  stays in the normal cadence.
- **What happens to held-back items:** an item held by the cool-down, the fast-window budget or the
  global ceiling is **deferred** to the next allowed send, never dropped. It is still sent only if it
  is unread by then. A send that fails after its claim is retried with backoff (at most 3 attempts),
  then recorded as failed.
- **Global ceiling and priority:** a daily ceiling on all alert mail, set below the plan's cap minus
  the peak day of event mail and newsletters. When it is reached, direct messages, mentions and
  replies go before chatter.

### 3. The email looks like a note, not a newsletter

The 2026-06-16 ruling (Feedback email to Gmail Primary) found that a branded wrapper, a button, two
links and a brand sender name pushed mail into Promotions; the winning shape had one plain link and
a person's name. Alert emails follow it as closely as an alert can:

- Plain HTML paragraphs with a plain-text twin; no branded table, no button.
- **One link to the chat**, or to the chat list when several chats are listed, plus the unsubscribe
  link. Each chat appears as text: sender name and the start of the message, with no per-chat links.
- **Sender name:** the person's name when one person wrote (e.g. "Anna (Clarity Pledge)"); "Clarity
  Pledge" when several did. [FOUNDER DECISION: copy, subject lines, sender names]
- **Message text:** the start of the message, about 140 characters (decided, founder 2026-12-09).
  Every piece of user-written text and every display name is escaped, has links removed
  (shown as plain text, not clickable), and names are header-sanitised, as the 2026-06-16 ruling did
  for `profiles.name`.

### 4. Stopping them

P1815 owns unsubscribing for every kind of email. This spec plugs into it:

- Every alert email ends with P1815's **"Unsubscribe or choose emails"** link. From a message alert,
  that page also offers "Only mute this chat" for each chat the email named.
- Message alerts are a **notification**-tier kind in P1815's registry: **On by default for everyone,
  existing members included** (decided, founder 2026-12-09). The first alert email says in one line
  why it arrived ("You're getting this because someone wrote to you on Clarity Pledge") and how to
  stop it. Members joined under P1512 decision 8 (no message email); this first email is how the
  change reaches them.
- Settings On/Off lives in P1815's Emails section; per-chat mute lives in each chat's menu
  (Solution 1).
- **`List-Unsubscribe` header:** none now (decided, founder 2026-12-09, as recommended). The
  2026-06-16 ruling calls it a bulk-sender signal toward Promotions. P1258 found it made no measurable
  difference in its own A/B test. Revisit if volume makes large mailbox providers require one-click
  unsubscribe (UNVERIFIED: their threshold and whether alert mail counts).

### 5. Which address sends them

**Decided (founder, 2026-12-09): a new subdomain, `notify.claritypledge.com`**, the notification
class of P1815 Solution 4. Alert complaints are judged mostly on their own. It needs DNS records, the
provider's domain verification and a warm-up at low volume. The send helper gains an optional
sending-domain parameter. Event mail keeps calling it without one and is unchanged. Rejected: the
same `mg.` subdomain (alert complaints would hit hike reminders and newsletters, which share one plan
cap), and a different root domain (no reputation; reads as phishing).

### 6. Known delivery risk to Outlook

P1258's A/B test (2026-09-07, PROVISIONAL) found mail from this provider to Outlook was **accepted
and then vanished**. Alerts to Outlook addresses may never arrive, and nothing would report it. The
inbox-placement check (Acceptance Criteria) includes Outlook, and its result feeds P1258.

### 7. A kill switch

One server-side setting stops every alert email at once, without a deploy.

### 8. Build decisions from the spec review (2026-12-09)

Gemini, GLM and Opus reviewed this spec before the build (Codex was held back by its run budget).
Their verified findings are settled here. Items marked [FOUNDER DECISION] were built with the
recommended value and can be changed in one settings row.

- **Which messages can alert at all.** A message that is deleted, has no author (Mirror answers,
  erased accounts), is a system row (calls, round roots, listening rounds), is a transcription line,
  or is in a Mirror chat never alerts. Voice notes show as "Voice message", shared points and stories
  as "Shared a point" / "Shared a story", forwards and clarifies show the copied text.
- **Launch start.** Only messages written after the kill switch is first turned on can alert
  (`alerts_since`). Turning it on does not email anyone their backlog.
- **The grace clock starts at the oldest waiting item.** Once the oldest unlisted item is past the grace
  delay, the email goes and lists everything unread and unlisted. A newer message never pushes an
  older one back.
- **Visits.** The app records a signed-in visit (`note_clarity_visit`, at most one write per 5 minutes).
  A visit resets the ladder and ends a pause.
- **The ladder, exactly.** k = normal emails ignored in a row (no visit after the last one). The next
  normal email waits 1, 3, 7, then 14 days for k = 0, 1, 2, 3. At k = 4 it waits 14 days and is the
  last one: it says alerts are paused. Fast emails (below) never move the ladder.
- **Two named windows.** The **chatter window** (7 days before the start until the grace window ends)
  decides when event chatter alerts at all. The **fast window** decides when the fast cadence applies:
  [FOUNDER DECISION: built with 3 hours before the start until the grace window ends, with a 5-minute
  grace delay inside it]. A 24-hour fast window would let ride messages the evening before use up the
  3 fast emails, and a 30-minute grace would deliver a "10 minutes late" message after the start. The
  24-hour event window remains P1812's to use.
- **Fast cadence scope.** Personal items only (direct messages, replies, mentions). A reply qualifies in
  the event's own chat; a direct message qualifies only between two participants of that event. Hosts
  count as participants everywhere. Budget: 3 fast emails per event AND 3 per person per rolling 24
  hours, 1 hour apart. Fast emails go even while the normal cadence is paused (registering is a
  response), and the paused email says so.
- **Worst day per person:** 1 normal + 3 fast = 4.
- **Three send outcomes.** Accepted by the provider: done. Refused by the provider (a definite
  not-sent): retried with backoff up to 3 attempts; after the last refusal its items are released and
  roll into the next email. Unknown (timeout, network error, a pass that never reported back): never
  retried and never listed again, so nobody gets a message twice.
- **Not on TEST.** Outside production, an alert is handed to the provider only for addresses on an
  allowlist (`MESSAGE_ALERTS_TEST_RECIPIENTS`); any other address is cancelled and logged. An unknown
  environment counts as not production.
- **Sender name.** Sanitised from scratch (the 2026-06-16 helper was removed with P1771): control
  characters, quotes, angle brackets, commas and semicolons removed, length capped, and a name that
  contains "Clarity Pledge" is replaced by "Clarity Pledge" so nobody can pose as the brand. The note
  shape of Solution 3 is a hypothesis the placement check tests, not a measured result.
- **First message from a stranger.** [FOUNDER DECISION: built as recommended] For a direct message
  in a conversation where the recipient has never written, the email names the sender but not the
  text ("Anna sent you a first message"), so a new 1:1 cannot carry someone's own words to a stranger.
- **Replies.** The email says replies do not reach the sender and links to the chat.
- **The heartbeat** is `message_alerts_health()`, read by P1815's `/day` mail-health check; until that
  ships it is read by hand.
- **Built on P1815, not beside it (revised during /dev, 2026-12-09).** P1815 was built in parallel
  and owns the stop table (`email_kind_stops`, preference `messages`), the per-chat mute table
  (`chat_alert_mutes`, written by the client under its row rules), the stop ticket, the unsubscribe
  page, the Settings Emails switch and the `message_alert` kind in its email registry. This spec only
  reads those tables and adds the "Mute alerts" chat-menu item. The alert sender hands each email to
  P1815's send helper, which re-reads the Stop and adds the "Unsubscribe or choose emails" link. Until
  P1815 is on the same branch the sender refuses to send (fail closed: no alert ever goes out without
  that link). The migration applies in either order; **ship P1815 first, or with this.**

## Invariants

- **An alert never reveals more than the app would.** Three checks, all required: the access rule
  that decides who can read a conversation (`_chat_access_since`), the person's own join time
  (`_message_alert_joined_at`, kept separate so P1817 can widen reading without widening alerts), and
  blocks (`_chat_blocked_either`, which the access rule does not consult). A blocked pair, a person who
  left (their registration row is deleted), or a non-member is never alerted and never shown message
  text. For group and event chats this is stricter than reading: a blocked author's message is
  readable there but never alerted.
- **A Stop takes effect before the next send,** including a send already claimed but not yet handed
  to the provider: immediately before handing over, the kill switch, the person's choice, mute, block,
  access, deletion and unread state are all re-read, and items that fail are dropped; nothing is sent
  if none remain.
- **A message appears in at most one alert email per person.** Every send is claimed per person and
  message before it goes, so a crashed or concurrent pass cannot send twice. This is the lesson of the
  duplicate-reminder incident (one attendee got the same 24h reminder 13 times; decisions.md
  2026-10-06, P1425, the per-key claim protocol).
- **The caps fail closed.** If a cap or the global ceiling cannot be checked, nothing is sent.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| People mark alerts as spam and hurt deliverability | MITIGATE | One a day, grace delay, unread-at-send check, a growing gap for people who ignore them, P1815's unsubscribe page; its own subdomain isolates the reputation |
| Alerts land in Promotions or Junk | MITIGATE | Note shape per the 2026-06-16 ruling; live placement check below |
| Outlook silently discards alerts (P1258, PROVISIONAL) | MITIGATE | Outlook in the placement check; P1258's outcome decides the fix |
| A thread reply counts as read when the person opened the conversation but not the thread | ACCEPT | No per-thread read state exists; adding one is out of scope |
| User-written text turns alert mail into a phishing channel | MITIGATE | Escaping, link stripping, name sanitising (Solution 3) |
| The scheduled sender stops and nobody notices | MITIGATE | Each pass records a heartbeat; an alert fires when alerts are due and no pass ran for 30 minutes (the mechanism the hosting scheduler already offers, or the daily run as a backstop) |
| Alert mail crowds out reminders or newsletters at the plan cap | MITIGATE | Global ceiling below the cap minus their peak; Cost Budget |

**Non-Goals**
- Do NOT build phone push (P1812).
- Do NOT change event mail or newsletters, their sender, template or helper behaviour.
- Do NOT build @mention UI (P1521) or per-thread read state.
- Do NOT add WhatsApp or SMS delivery.
- Do NOT alert about reactions, edits or deletions.

## UX Notes

Times assume the recommended numbers: grace 30 minutes, a pass every 5 minutes (so a send lands
30 to 35 minutes after the newest message it lists), normal cool-down 24 hours, fast-window cool-down
1 hour.

- **Happy path:** Anna replies to Bob's ride post at 18:00. Bob is not in the app. Between 18:30 and
  18:35 he gets one email from "Anna (Clarity Pledge)" with the start of her reply and one link to the chat.
- **Already read:** Bob opens the app at 18:10. No email.
- **Busy day:** five more messages reach Bob after his email. He gets nothing until the next day;
  then one email lists whichever are still unread, none of them repeated.
- **Hike morning:** the hike starts at 08:00; the fast window opens at 05:00. At 06:40 Anna, also on
  the hike, writes Bob directly. He gets an email between 06:45 and 06:50 (5-minute fast grace), even
  if he had an email the evening before. The next fast-window email goes no sooner than an hour after
  that one. At 07:50 Anna writes the host "I'm 10 minutes late"; the host has it by 08:00.
- **Ignored:** Carol gets alert emails but never opens Clarity. The gap grows to 3 days, 7, 14, then
  one last email says alerts are paused. Her next visit puts her back on one a day.
- **Stopped:** Bob opens the unsubscribe link, unchecks Event reminders, presses Stop the checked
  emails (P1815). His message emails stop; his hike reminders keep arriving.

## Acceptance Criteria

- [ ] A direct message the recipient does not read within the grace delay produces exactly one email
      to them, within grace plus one pass interval, naming the sender and linking to that chat.
- [ ] A message read before the grace delay ends, on any device, produces no email.
- [ ] Outside the fast window, no person gets more than one alert email in 24 hours; later messages
      wait and appear once in the next email, only if still unread.
- [ ] A message listed in one alert email never appears in another for the same person.
- [ ] Inside the fast window, a direct message reaches the recipient even after an email the evening
      before, with at most 3 fast-window emails; channel chatter does not use the fast window.
- [ ] A reply (`reply_to_id`) or thread message (`thread_root_id`) to a person's own message alerts
      that person once, not twice through both rules.
- [ ] Every alert email links to P1815's unsubscribe page; stopping Messages there means no alert
      email reaches that person afterwards, including one already claimed.
- [ ] A muted chat produces no alert email; other chats still do.
- [ ] A person who does not open Clarity after an alert gets the next one after 3, then 7, then 14
      days, then a last "paused" email and no more; a visit resets them to one a day (tested with an
      injected clock).
- [ ] No alert is sent about a message written before the recipient joined the chat.
- [ ] A cap or ceiling check that errors sends nothing (tested by forcing the check to fail).
- [ ] Held-back items are sent later, not lost; at the global ceiling, direct messages go before chatter.
- [ ] A blocked pair, a non-member, a person whose registration was removed, and the author never
      receive an alert for a message.
- [ ] A message containing a link or HTML arrives as plain text in the email.
- [ ] With the kill switch off, no email is handed to the provider, including one already claimed.
- [ ] Turning alerts on for the first time emails nobody about messages written before that moment.
- [ ] A direct message to a hike's host 10 minutes before the start reaches the host before the start.
- [ ] On TEST, an alert to an address that is not on the test allowlist is not handed to the provider.
- [ ] A sender whose display name contains a line break, quotes or "Clarity Pledge" cannot change the
      email's headers or pose as the brand.
- [ ] Deleted messages, system rows, transcription lines and Mirror answers never produce an alert.

## Cost Budget

Registry row: email provider, *"Free: 100 emails per day … Basic: from $15/month, 10,000 emails/month
included, then from $1.80 per 1,000"*, and *"Plan in use not yet checked"*. The same plan carries
event mail and the Ghost newsletters.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Emails | Normal: at most 1/day. Fast window: at most 3 per event. Worst day = 1 + 3 = 4 | alerted people per hour x 1 | 0 real sends: tests use the provider's sandbox or a local sink (the test environment already relays mail through a sink, decisions.md mailpit entry); which one is chosen at build |
| Scheduled passes (edge function invocations) | n/a | 60 / 5 = 12 | 0 (tests call the rule directly) |
| Database reads per pass | one batch query over due alerts (rule 1, never per user) | 12 | n/a |
| Log lines | 1 per pass + 1 per failed send | 12 + failures | n/a |

**Monthly conversion:** alert emails/month = alerted people per day x average emails each per day x
30. Invocations/month = 12 x 730 = 8,760. Total mail/month = alert emails + event mail + newsletters,
compared with the plan's cap.

1. **Fits the plan limit today?** Cannot be stated until the plan in use is read (registry: *"Plan in
   use not yet checked"*). On Free, 100 a day is shared by alerts, event mail and newsletters, so a
   hike day with many registrants could crowd out reminders. The global ceiling MUST sit below the cap
   minus the peak day of event mail and newsletters.
2. **Fits at 10x?** Not on Free once alerted people per day x average emails reaches what is left of
   the cap. On Basic, 10,000 a month is about 330 a day across all three kinds.
3. **Upgrade if needed:** Basic, from $15/month (registry row). [FOUNDER DECISION if the plan read
   shows Free.]

**Rule 2 (scheduler) reason:** sends are deferred by design (grace delay, cool-downs) and depend on
unread state at send time, so they cannot be sent when the message is written. A pass every 5 minutes
bounds the delay; it does nothing when no alert is due.

## Pre-deploy Checklist

- [ ] Founder decisions above answered and recorded in this spec.
- [ ] Email plan in use read from the provider dashboard; the global ceiling set below its cap minus
      the peak day of event mail and newsletters.
- [ ] The `notify.` subdomain's DNS records added and verified with the provider (set by the
      founder), a warm-up plan agreed, and the sending key stored in the hosting secrets for test and
      prod and registered per P834.
- [ ] New edge function deployed to prod and its schedule enabled on prod.
- [ ] Kill switch present and verified off on prod.
- [ ] Live placement check (needs the `notify.` domain and real mailboxes): an alert to a Gmail and an
      Outlook address lands in Gmail Primary and in the Outlook inbox, checked again 30 minutes later;
      results recorded on this spec and P1258. Re-check from prod after deploy.
- [ ] Daily ceiling (`message_alert_settings.daily_ceiling`, built at 60) confirmed against the plan.
- [ ] Privacy page updated: message text is emailed, through which provider, kept how long.
      [FOUNDER DECISION: wording]
- [ ] Whether `notify.` gets an inbox (MX) or a no-reply answer for replies.
- [ ] The email plan allows a second sending domain in the EU region.

## Related

- **P1512** decision 8: no message notifications in v1. This spec is the step it deferred.
- **P1815** email preferences and mail health: owns the unsubscribe page, settings and the
  sending-class rule. **This spec ships after P1815, or with it.**
- **P1817** new members see chat history: alerts stay limited to messages after joining.
- **P1521** @mentions: plugs in as a trigger when it ships. Not a blocker. Its own criterion (an
  @mention alerts the mentioned person) belongs to P1521.
- **P1258** signup mail junked in Outlook: a different provider for signup, but its A/B through this
  provider found Outlook discarding mail (Solution 6).
- **P942** rejection (decisions.md): `mg.claritypledge.com` also sends the Ghost newsletters.
- **P573** assessment notifications by email (backlog): a different trigger the shared rule could carry later.
- **P1811** hike rides in the event chat: the first feature that depends on this one.
- **P1812** phone alerts for messages: reuses the rule in Solution 1 as a second channel.
- decisions.md 2026-06-16 "Feedback email sends as a plain personal note" (email shape, `List-Unsubscribe`).

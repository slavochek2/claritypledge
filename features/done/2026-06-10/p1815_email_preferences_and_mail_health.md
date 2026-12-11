---
status: all-done
type: story
rank: 399
workstream: clarity-chat
created_date: '2026-12-09'
tags: [email, notifications, unsubscribe, deliverability]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: fa3802b32d0a781aeb03f97e3fb3751a7d94a55d0fef8cde8aa0ed8c0a43ff31
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-11
---

# P1815: Email preferences in one place, and a daily check on mail health

## Problem

**Situation:** The site sends several kinds of email from different places in code: sign-in links
(through two providers, P1258), event confirmation, reminder, starting soon, update and removal
mail, letter and partner agreement mail (`send-event-emails`, `send-letter-emails`,
`send-agreement-emails` and the shared helpers they call), and Ghost newsletters. The terms
(`tos.md` § Communications, decisions.md 2026-03-19 "ToS v1.2") split them into **service emails**
(mandatory, no unsubscribe; event reminders are listed there) and **product communications**
(optional, opt-out link in every email, sent by Ghost). The settings page holds only the public
profile. Nothing records a person's email choices. P1810 adds a third kind, message alerts, which is
neither of the two.

**Complication:** Every new kind of mail so far has decided its own unsubscribe and sender. The
founder wants one approach that new kinds fit into:

> Founder, verbatim (2026-12-09): *"I guess you might need also a spec that kind of makes unsubscribe
> more structured. So probably in settings where people can be more granular and unsubscribe from
> some things and not from others and put the unsubscribe button in all of them and when they click
> on not subscribe they maybe per default we ask if they like to unsubscribe from everything but then
> they can uncheck and keep something on if they want for example messages or not … we need a more
> structured approach that also is sustainable in the sense that when we get new kinds of emails that
> we have an approach for example that we create subdomains or other domains and it kind of can
> reflect. And also monitoring, put it in slash day where we can monitor the health of all that and
> fix issues."*

> *"Also in terms of unsubscribe, can they unsubscribe on notifications from specific channel or
> chat? Or always only on all?"*

Nobody watches whether mail arrives. Two failures were found only by accident: P1258 (signup mail
junked, then Outlook silently discarding mail) and the newsletter delivery limit (decisions.md 2026-03-27 "Mailgun account fully enabled").

**Question:** Where does every kind of email get registered, how does a person choose which ones they
get, and how does the founder see each day that mail is being delivered?

## Appetite

- **Blast radius:** high. It touches every outgoing email and the terms.
- **Reversibility:** medium. Preferences are new data. A terms change is announced to users and is
  not taken back lightly.
- **Decision density:** a few founder calls, listed below.

## Solution

### 1. One list of every kind of email

One registry in code names every kind of email the product sends. Each entry carries:

| Field | Meaning |
|---|---|
| kind | e.g. `event_reminder`, `message_alert` |
| tier | **service** (always sent), **notification** (on by default, can be stopped), **product** (Ghost; its own opt-out) |
| sending address class | which subdomain sends it (Solution 4) |
| owner | the spec that introduced it |

Every send goes through the registry: a send whose kind is not registered fails. A test finds every
send site in `supabase/functions` at run time (no hand-kept list, epistemic gate 7e) and asserts each
passes a registered kind. It asserts at least one known send site was found, so a broken finder
cannot pass.

**Initial tiers:**

- **Service:** sign-in, confirmation of a registration, update to an event you registered for,
  removal, letters and partner agreements.
- **Notification:** message alerts (P1810), and the event reminder and "starting soon" emails,
  [FOUNDER DECISION: recommended — move reminders from service to notification]. They can be stopped,
  but people who stop them may miss the hike. The terms list reminders as service today.
- **Product:** newsletters (Ghost).

### 2. Settings: a "Notifications" section

The settings page gains an **Email notifications** section (founder 2026-12-09: renamed from "Emails";
each row says in one line what it covers: "New messages", "Your events", "Newsletter" as a switch for Ghost
members, Resolved Decision 7 as changed 2026-12-10; the Muted chats list shows only when a chat is muted):

- One switch per notification kind: "Messages", "Event reminders".
- One line for the newsletter: subscribed or not, changed through Ghost's own member status.
  How it is read and written (Ghost's API or a link to Ghost's page) is the implementer's call,
  UNVERIFIED until checked.
- No line for service mail (founder 2026-12-09: Settings lists only what a person can change). The
  always-sent line stays on the unsubscribe page and in the terms.
- **Per chat:** "Mute alerts" in each chat's menu turns off email and phone alerts for that chat only
  (P1810 owns the rule; this spec owns where the list of muted chats is shown in settings).

### 3. The unsubscribe page

Every notification email carries one link, **"Unsubscribe or choose emails"**, to one page:

- It lists every notification kind, **all checked** for stopping, as the founder described. When the
  email was a message alert, the chats it named appear too, unchecked, as "Only mute this chat".
- One button, **Stop the checked emails**. Opening the page changes nothing, so link scanners
  (Outlook Safe Links fetches links and runs their scripts, P1258) cannot unsubscribe anyone.
- The link carries a single-use opaque ticket for that person (Resolved Decision 5), in the parameter
  `ticket` so the address redaction covers it. It can only **stop** emails, signs no one in,
  and expires after 90 days. Turning anything back on needs sign-in, from settings.
- The newsletter line on this page links to Ghost's own unsubscribe.

Service emails carry no unsubscribe link. They carry a footer link to the settings Emails section.

### 4. Which subdomain sends which class

One rule for every current and future kind: **mail is grouped by how likely people are to mark it
as spam, and each group sends from its own subdomain of claritypledge.com.** One group's complaints
then cannot sink another group's delivery. Never a separate root domain, per decisions.md
2026-03-19: no reputation, and it looks like deception.

| Class | Subdomain | Kinds |
|---|---|---|
| Service | `mg.claritypledge.com` (today's) | sign-in, confirmations, changes, letters |
| Notification | `notify.claritypledge.com` (P1810 option B) | message alerts, reminders if moved |
| Newsletter | [FOUNDER DECISION: recommended its own, e.g. `news.claritypledge.com`] | Ghost newsletters |

Today the Ghost newsletters share `mg.` with event mail (decisions.md, P942). A newsletter marked as
spam lowers delivery of hike reminders. Moving it is a Ghost mail setting plus DNS, done once.

**A new kind of email** joins an existing class. A new class (a new subdomain) needs a founder
decision and its own warm-up.

### 5. The terms follow

`tos.md` § Communications gains the notification tier: message alerts (and reminders, if moved), on
by default and stoppable at any time from any such email or settings. This bumps the terms version,
so existing users see the dismissible notice (Resolved Decision 8). [FOUNDER DECISION: terms wording.]

### 6. A daily mail-health check in `/day`

`/day`'s ClarityPledge half (`day-cp`) gains a mail-health check, one line per sending subdomain, for
the last 24 hours and 7 days:

- **Delivery:** sent, delivered, failed (permanent and temporary), from the email provider's
  delivery statistics.
- **Complaints:** spam complaints and the complaint rate. Gmail's sender guidelines ask senders to stay
  below 0.1% and never reach 0.3% (UNVERIFIED here, re-read at build). Warn at 0.1%, fail at 0.3%.
- **Suppressions:** new bounces and unsubscribes added to the provider's suppression lists.
- **DNS:** SPF, DKIM and DMARC records resolve for each subdomain.
- **Our own sends:** failed or held-back message alerts (P1810's records) and the alert sender's last
  run.
- **Signup mail:** the second provider's delivery for sign-in links, if it offers statistics
  (UNVERIFIED).

Each line reads `ok`, `warn` or `fail` with the reason, in the day report, so a problem is seen the
next morning instead of weeks later.

## Resolved Decisions

From the spec review at `/dev` entry (2026-12-09). Each was checked against the code before it was
folded in; where the spec's text above and this list differ, this list wins.

1. **A stop also withdraws mail already queued.** Reminders and "starting soon" emails are handed to
   the provider up to 72 hours before delivery (`DISPATCH_WINDOW_MS`, `o:deliverytime` in
   `event-dispatch.ts` and `starting-soon.ts`). Re-reading the preference before handover cannot stop
   those. So a stop (page or settings) also cancels that person's already-queued emails of the
   stopped kinds, with the existing `cancelScheduledEmail`. The dispatcher re-reads the preference
   before it claims, again just before the send, and once more after the provider accepted a
   scheduled email; if the kind was stopped meanwhile, it cancels the email it just queued. Either
   the stop sees the stored id or the dispatcher sees the stop, so no queued email survives a stop.
   A skipped or withdrawn email leaves the marker `STOPPED` in its `mailgun_message_ids` key, never
   an empty key: an empty key is what `/day`'s "reminder overdue and unsent" alarm counts, and the
   cron would re-select it every tick. `STOPPED` is not a cancellable id. Turning the kind back on
   clears the markers of events that have not started, so their reminders go out again.
2. **One sender in code.** Five functions (`send-letter-emails`, `send-agreement-emails`,
   `create-and-sign`, `create-and-open-letter`, `request-letter-response-signin`) post to the
   provider with their own helper. They move onto the shared `sendEmail`, which requires a
   registered kind, keeps each function's own From address, and tags each message with its kind.
   The registry test asserts that only the shared sender posts to the provider, and that every call
   to it names a registered kind.
3. **Mail we do not send ourselves is registered but not gated.** Sign-in links (sent by the auth
   service and the second provider, P1258) and newsletters (Ghost) appear in the registry with
   their sender named, so the list is complete; the "no unregistered kind" rule covers what our code
   sends.
4. **Preferences are keyed by account.** Every notification email today goes to an account holder
   (`dispatchReminder` and `dispatchStartingSoon` skip a registration with no account email). The
   service footer link goes on event emails, whose recipients all have accounts. Letter, agreement
   and sign-in emails, which can reach people with no account, keep their current footer.
5. **The stop link is an opaque ticket, not a signed token.** Same pattern as event email links
   (P1380): 32 random bytes in the email, only their hash stored, so no signing secret is needed.
   The ticket names the person and, for a message alert, the chats it named; nothing else is in the
   URL. It can only stop, works once, and expires after 90 days. A used or expired ticket shows
   "This link has expired. Choose your emails in Settings" with a sign-in link. A forwarded email
   lets its reader stop the owner's notification emails (ACCEPT: it can only stop, and the owner
   turns them back on in Settings with one switch).
6. **Message alerts are not built yet (P1810).** This spec registers the kind, stores the
   "Messages" switch and creates the muted-chats table; P1810 reads both when it sends. The settings
   list of muted chats shows any rows (with Unmute); the chat menu's "Mute alerts" is P1810's. The
   `/day` line about P1810's own sends reads "n/a until P1810".
7. **Newsletter switch in Settings (founder 2026-12-10, replaces "link to Ghost").** The blog link
   landed people logged out, so it is gone. The `newsletter-subscription` function reads and changes
   only the signed-in person's own Ghost subscription, matched by the email on their account (never
   one sent by the browser), using the Ghost admin key "App newsletter switch" (`GHOST_ADMIN_API_KEY`,
   set by the founder). Off removes them from every newsletter, on adds every active newsletter. It
   never creates a Ghost member: a person who is not one, or an environment without the key, sees no
   newsletter row. TEST and prod share one Ghost, so it is tested only with the founder's own email.
   "Your events" keeps stopping reminders only, and its line now says changes and cancellations
   always arrive.
8. **Terms v2.1, a notice version.** `CURRENT_TERMS_VERSION`, `SERVER_CURRENT_TERMS_VERSION` and the
   `consume_pending_terms_acceptance` migration move together (P1487 parity test),
   `ACCEPTED_TERMS_VERSIONS` becomes `['v2.1']`, and the three letter functions accept only v2.1
   (`request-letter-response-signin`'s own list, and the shared `SERVER_CURRENT_TERMS_VERSION` that
   `create-and-sign` and `create-and-open-letter` check): one version, as at the v2.0 bump, and the p839
   parity test checks client and server agree. `'v2.0'` is added to
   `MIRROR_CONSENT_VERSIONS` as a literal so v2.0 acceptances keep the mirror consent. Returning users
   see the dismissible notice banner, not the blocking popup.
9. **Sending class, before the subdomains exist.** The registry names each kind's class. Until the
   founder adds the `notify.` subdomain, the notification class sends from today's domain (one env
   var per class, falling back to today's). Cancelling a queued email reads the domain from the
   message's own id, so a later move between subdomains cannot strand a queued email.
10. **The check runs on a schedule; `/day` reports it.** `.claude/rules/skills.md` and decisions.md
    2026-08-09 (P1031) put automated detection in a scheduled GitHub workflow, never inside a skill,
    so a problem is found on time even on a day nobody runs `/day`. A daily workflow runs the
    mail-health script, keeps its lines as the run's output, and opens an ops alert issue on `warn`
    or `fail` (the issue path `/day` already reports). `/day` prints the latest run's line per
    subdomain, which is what the founder asked for. The workflow reads a separate read-only
    statistics key from the repo's Actions secrets, never the sending key (which sits in the locked
    keychain half). Complaint rate is judged only with at least 100 delivered in the window; below
    that, any complaint is a `warn`. The provider sees complaints only from mailbox providers that
    report them (Gmail reports only through its own Postmaster Tools), so a clean line is not proof
    Gmail users are happy.
11. **Event invitations are registered, and their unsubscribe is narrowed.** The invitation
    campaigns sent by `/promote-email` use the provider's domain-wide unsubscribe link, which puts
    the address on a list that silently drops every later email from that domain, sign-in letters
    and reminders included. They are registered as product mail (`event_invitation`, sent by a
    skill, not by our functions), and the skill switches to the provider's per-tag unsubscribe link,
    so leaving the invitations leaves only the invitations. The `/day` line reports new domain-wide
    unsubscribes and complaints, because those also block service mail.
12. **`List-Unsubscribe` points at the page.** Notification emails carry a `List-Unsubscribe` header
    naming the unsubscribe page, with no one-click POST header, so a mail app's "Unsubscribe" button
    opens the page and the invariant "only a press on our page changes a preference" holds.
13. **Footer lines are the one change to event email text.** The Non-Goal "do not change what event
    emails say" excludes the footer links this spec adds (Solution 3); nothing else in the emails
    changes.

## Invariants

- **A person who stopped a kind never receives that kind again** until they turn it back on while
  signed in. Every send re-reads the preference immediately before handing mail to the provider.
- **Service emails can never be stopped** by any page or token, so nobody can lock themselves out
  of sign-in links.
- **No email is sent under an unregistered kind.**
- **Opening any link in an email never changes a preference.** Only a press on our page does.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A person stops reminders and misses an event | ACCEPT | Their choice; the confirmation email and the event page still say when it is |
| "Everything checked" stops more than someone wanted | MITIGATE | The page names each kind; turning one back on is one switch in settings |
| The `/day` check needs the provider's statistics key, which may be in the locked keychain (a dialog every morning) | MITIGATE | Use a key that can only read statistics if the provider offers one (UNVERIFIED); otherwise the founder decides between the dialog and a plaintext read-only key |
| Moving newsletters to a new subdomain drops their delivery during warm-up | MITIGATE | Low volume at first; the `/day` check watches the new subdomain |
| Moving reminders to `notify.` puts hike reminders through a warm-up too | MITIGATE | The move is a founder step after the DNS is ready; until then they send from today's domain (Resolved Decision 9) |
| "Starting soon" carries working links ("I'm here", "Not yet", the online room), so stopping event reminders also removes those for that person | ACCEPT | The event page carries the same actions; founder to confirm |
| Subdomains share the provider's IPs and the account's daily cap, so the split isolates domain reputation only | ACCEPT | Stated so nobody expects more from it |

**Non-Goals**
- Do NOT change what event emails say or when they are sent.
- Do NOT build a newsletter system; Ghost stays the newsletter system.
- Do NOT add open or click tracking to service or notification mail.
- Do NOT add SMS, WhatsApp or other channels.

## Dependencies

- None to start building.
- **P1810 ships after this, or with it:** its Stop link is this page, and its on/off is a row in this
  spec's preferences.

## UX Notes

- **From a message alert:** Bob opens "Unsubscribe or choose emails". He sees "Messages ☑, Event
  reminders ☑, Only mute 'Doi Suthep hike' ☐". He unchecks Event reminders and presses Stop the checked
  emails. He sees "Done. Message emails are off. Turn them back on in Settings."
- **Settings:** Bob turns Messages back on with one switch, signed in.
- **Morning check:** the day report shows "mail notify.claritypledge.com warn: complaint rate 0.15%
  (3 of 2,000) in 7 days".

## Acceptance Criteria

- [x] Every email the product sends is registered with a kind, tier and sending class (mail sent
      outside our functions, by the auth service, Ghost or a skill, is listed with its sender); a test finds
      every send site itself and fails on an unregistered one (verified by adding an unregistered
      send in a scratch branch and watching it fail).
      Evidence 2026-12-09: a scratch `supabase/functions/zz_p1815_control/index.ts` calling `sendEmail` with kind
      `not_a_registered_kind` failed `src/tests/p1815-email-registry.test.ts` naming that file and kind; removed, 6 of 6 pass.
- [x] Settings shows an Emails section with a switch per notification kind, the newsletter line
      (a link to Ghost's own subscription page, Resolved Decision 7), the line about service mail and
      the list of muted chats.
      Evidence 2026-12-09: localhost:6300/settings#emails on TEST, screenshots at true widths 1512, 768, 390 and 320
      (no overflow; switches 40px tall); a muted chat in the list is covered by `p1815-emails-section.test.tsx`.
- [x] Every notification email links to the unsubscribe page; opening it changes nothing; pressing
      Stop with everything checked stops every notification kind and no newsletter or service mail.
      Evidence 2026-12-09: Deno `p1815-email-stops.test.ts` (a notification carries the stop link, List-Unsubscribe and
      its tag; a service email carries none) and `p1815-email-stop-endpoint.test.ts` (describe changes nothing;
      stop with everything checked stops both preferences and spends the ticket once). The page itself: owed below.
- [x] A message alert's page offers its chats, unchecked, as "Only mute this chat"; checking one mutes
      only that chat, and a chat the ticket did not name is refused. Evidence 2026-12-09: endpoint tests
      "an unchecked preference keeps coming; a named chat is muted" and "a chat outside the ticket is
      refused and spends nothing"; page test "sends checked chats and words a chat-only stop".
- [x] Unchecking a kind on the page keeps that kind coming. Evidence 2026-12-09: endpoint test "an unchecked
      preference keeps coming"; the page sends only checked kinds (`p1815-email-stop-page.test.tsx`).
- [x] A stop token cannot turn anything on, cannot sign anyone in, and is refused after it expires.
      Evidence 2026-12-09: endpoint tests "it only ever stops (no request turns a preference on)" and "used, expired,
      unknown and malformed tickets answer alike"; grep finds no auth or session call in the stop path.
- [x] No service email can be stopped by any request to the page. Evidence 2026-12-09: endpoint test "a service
      preference is refused and spends nothing" (sign_in_link, event_confirmation, service, newsletter: 400).
- [x] A kind stopped while a send is in flight is not delivered (the preference is re-read before
      handing over). Evidence 2026-12-09: Deno dispatcher tests: stopped before the claim, stopped between claim and
      send (sendEmail re-reads, EMAIL_STOPPED), and "a stop that arrives after the provider accepted the
      email cancels it"; a not-stopped control still sends.
- [x] The terms show the notification tier; a person who accepted v2.0 sees the dismissible notice once, and
  someone further behind still gets the blocking dialog for the versions they missed (`termsPrompt`).
  Evidence 2026-12-09: `terms-change-summary.test.ts` ("v2.1 is a notice for someone who accepted v2.0", and the
  existing block test); the notice "New: choose which emails you get" rendered on localhost:6300 for a TEST account.
- [x] A daily scheduled check produces one mail-health line per subdomain with delivery,
      complaints, suppressions and DNS, opens an ops alert issue on `warn` or `fail`, and `/day` prints
      the latest run's lines; a forced bad value (a test complaint rate over 0.3%) prints `fail`.
      `[post-deploy]` re-check against prod statistics.
      Done so far: the script's lines and exit codes (10 tests, a 0.40% fixture prints `fail` and exits 1),
      and the `/day` block run on that real output: `CHECK cp.mail problem`, ok, a 40-hour-old run and no
      run both `not-run`. Open: the workflow has never run on GitHub (it needs the push and the
      `MAILGUN_STATS_KEY` secret), so the alert issue is unproven.
      Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).
- [x] Browser check owed: /emails/stop with a valid ticket (needs `email-stop` deployed where the page
      can reach it): both kinds checked, chats unchecked, "Stop the checked emails" shows the done message;
      and /settings#emails switches turning a kind off and back on (needs `email-preferences`).
      Seen 2026-12-09 on the dev server against self-hosted TEST, where neither function is deployed (both
      answer "could not find an appropriate entrypoint"): a bad ticket on a full page load shows the retry
      state, the ticket leaves the address and other parameters stay; /settings#emails scrolls to Emails
      with both switches on, the newsletter link and the muted-chats empty line. That check found a bug the
      unit tests could not: on a full load the shell mounts the page twice and the second mount had lost the
      ticket, so every real link showed "expired". Fixed (ticket kept per history entry) with a regression test.
      Seen 2026-12-11 on :6300 against TEST: "Your events" switched off, still off after a reload, then back on.
      `[post-deploy]` the valid-ticket half needs a real stop email: Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).

## Known limitations

Recorded from the P1815 review, not fixed (each needs a crash, a database error or a raw API call):
- An email the dispatcher handed over just before a stop can survive it if the dispatcher dies before
  its re-check, or the re-check cannot read the stop (`withdrawIfStopped` docblock).
- Deleting an `email_kind_stops` row directly through the API, instead of the Settings switch, leaves
  the `STOPPED` markers, so that kind stays silent for registrations already marked.
- `email_stop_tickets` rows are never purged (filed to the task inbox).
- A failed ticket give-back after a failed stop leaves the link spent; the person stops from Settings.

## Cost Budget

Registry row (`docs/technical/metered-services.md`): the email provider, *"Free: 100 emails per day
… Basic: from $15/month, 10,000 emails/month included, then from $1.80 per 1,000"*. This spec sends
no new mail. It reads statistics once a day.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Statistics API reads | n/a | n/a (once per `/day`: 3 subdomains x ~4 endpoints = 12 calls a day) | 0 (fixtures) |
| Emails | 0 new | 0 | 0 |
| New subdomains | n/a | n/a | n/a |
| Supabase `my_reports` RPC (Settings decides whether to show "Your reports") | 1 per Settings visit, none while the tab is hidden | ~visits/hour (Settings is rarely opened) | 0 (mocked) |

**Monthly conversion:** 12 calls x 30 = 360 statistics reads a month. Reports check: 1 RPC per Settings visit; at 100 visits a month that is 100 small RPCs, well inside the Supabase plan's request allowance and unchanged in kind at 10x. Whether the plan meters API
reads is UNVERIFIED; the registry row prices sends only.

1. **Fits the plan limit today?** Sends: unchanged. Statistics reads: unverified whether metered.
2. **Fits at 10x?** The read count does not grow with users.
3. **Upgrade:** none from this spec. Domains on the plan: whether the plan allows 3 sending domains is
   UNVERIFIED and is checked before the Pre-deploy Checklist.

## Pre-deploy Checklist

- [x] Settings has a Newsletter switch for Ghost members only, changing only the signed-in person's own
      subscription; the "Change on the blog" link is gone; "Your events" says changes and cancellations
      always arrive; a signed-in person on an expired stop link gets "Open Settings".
      Evidence 2026-12-10: `ghost-newsletter.test.ts` 5/5 (match by account email only, never creates a member,
      unsafe email never reaches Ghost), `p1815-*` vitest 42/42.
- [x] Browser check owed: localhost:6300/settings#emails signed in on TEST — "Your events" line ends "Changes and
      cancellations always arrive."; no "Change on the blog" link; no Newsletter row while TEST has no Ghost key; no
      "Could not load" line. And /emails/stop with a used ticket while signed in shows "Open Settings".
      Seen 2026-12-11 on :6300 against TEST: "Your events" ends "Changes and cancellations always arrive.";
      no blog link; no Newsletter row; no "Could not load" line; a bad link while signed in shows
      "This link has expired. Choose your emails in Settings." with "Open Settings".
- [x] Founder: Ghost custom integration "App newsletter switch" created, its Admin key set as
      `GHOST_ADMIN_API_KEY` on prod (and TEST to test), `newsletter-subscription` deployed. [post-deploy]
      Turn the switch off and on with the founder's own account and see it in Ghost's member page.
      Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).
- [x] Founder decisions answered: reminders' tier, the newsletter subdomain, terms wording.
      Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).
- [x] The email plan allows the sending domains needed; DNS records for each new subdomain added and
      verified with the provider (set by the founder).
      Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).
- [x] If newsletters move: Ghost's mail settings point to the new subdomain (set by the founder).
      Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).
- [x] A read-only statistics key is created at the provider and added to the repo's Actions secrets
      as `MAILGUN_STATS_KEY` (never the sending key), and registered per P834.
      Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).
- [x] Terms version bumped on prod.
      Moved to P1829 at ship (founder chose to ship what is done, 2026-12-11).

## Related

- **P1810** message alerts by email: the first notification kind; ships after or with this.
- **P1812** phone alerts: per-chat mute applies to phone alerts too.
- **P1258** signup mail: the second provider and the Outlook finding.
- **P942** (decisions.md): newsletters share `mg.claritypledge.com`.
- decisions.md 2026-03-19 "ToS v1.2 — Communications section" (the two tiers this extends) and
  2026-03-19 newsletter strategy (no separate root domain).
- decisions.md 2026-06-16 "Feedback email sends as a plain personal note" (email shape).

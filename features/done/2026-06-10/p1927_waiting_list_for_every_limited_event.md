---
status: all-done
type: story
rank: 455
workstream: events
created_date: '2026-12-25'
tags: [events, registration, waiting-list, capacity]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: e965b1c348d80a4bd692745f1dc88f1bde71ae2d2fe417bb7c1b4c59694e7c08
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-26
---

# P1927: Every event with a limited number of places has a waiting list

## Problem

> Founder, verbatim: "every event with a limited number of places has a waiting list, automatically. When it is full,
> people see "Join the waiting list" instead of a dead end. Events without a limit don't change."

**Situation.** The waiting list exists only for the sales-mastermind flow (P1529 D24). `join_event_waitlist` refuses
every other flow ("this event has no waiting list"). `EventDetail` gates every piece of the list on `asksMastermind`:
`registrationFull` (`:477`), the early return in `handleRsvp` (`:594`), the toast suppression in `showRefusal` (`:452`),
the `waitlist` prop (`:762`), and `EventWaitlistList` (`:1467`). On every other full event, the card and the phone bar
show a disabled "Event Full" button (`RsvpButton.tsx:109-110`), a dead control (P955). The bottom repeat is not shown
on a full event (`shouldShowRsvpRepeat` requires `!isFull`, `rsvp-repeat.ts:17-29`).

**Complication.** The first real case is the roundtable on 13 January 2027. In prod (read with the anon key on
2026-12-25) it has 12 places, no flow (so it is clarity-night), `asks_meeting_questions = true`, is not hidden, and has 2
registrations, so it is not full yet. Registering on it goes through `register_with_meeting_answers`, which returns
`'full'` once the limit is reached, before it saves anything. So the person's meeting answers are lost, and the form closes with a toast. The founder rules out
switching the event to sales-mastermind, because that changes how the event runs.

**What happens today, checked in code (2026-12-25):**

| Registration path | Limit checked where | Host counted? | Removes a waiting-list entry? |
|---|---|---|---|
| One tap, event page (`events-service-real.ts rsvpToEvent`, direct insert) | **browser only**, "KNOWN LIMITATION: not fully atomic" | yes | no |
| One tap, sign-in return (`finish-event-rsvp.ts` → `api.ts rsvpToEvent`) | browser only (`getEventAttendeeCount`) | yes | no |
| One tap, the close page's "Reserve my place" for the next event (`EventClosePage.tsx:939`) | browser only (same service) | yes | no |
| Hidden event (`rsvp_to_event_by_slug`, P1603) | server, row lock | **yes** | no |
| Meeting questions (`register_with_meeting_answers`, P1858) | server, row lock | no | no |
| Hike with questions (`register_for_hike`, P1675) | server, row lock | no | no |
| Sales mastermind (`register_for_event` + seat trigger) | server, RPC and trigger | no | **yes** |
| Host's Add (`host_add_from_waitlist`) | exempt (the host decides) | n/a | yes |

- **The seat trigger enforces the limit only for sales-mastermind** (20261209155145 section 6: the clarity-night and hike
  branches `RETURN NEW` before the lock and the count). So two people taking the last place of a one-tap event at once
  can both get it: both browsers count 11 of 12, both insert, and nothing on the server stops the second.
- **Both one-tap services return `Promise<boolean>`**, so a server "full" can't reach the page as "full"
  (`events-service.interface.ts:70`).
- **The host is counted inconsistently.** On the detail page, `attendeeCount` is `attendees.length` and counts a
  registered host (`events-service-real.ts:350`). List pages set `attendeeCount` and `hostHasRsvp` separately
  (`event-list-reads.ts:106-107`). `isEventFull` / `getSpotsRemaining` compare the raw count (`:516-524`), and so do the
  one-tap pre-counts and the hidden-event RPC. The meeting and hike RPCs, the mastermind and `PlainPlacesLeftLine` leave
  the host out. The decisions log rules that statistics exclude the host (2026-09-21, restated in the P1366 entry).
- **A hidden event cannot know it is full on page load.** For a viewer with no registration, RLS shows no rows of a hidden
  event's registrations (`viewer_sees_event`, 20261103040000:71-114). So `attendeeCount` is 0, and such a viewer always
  sees Register.
- **When a place becomes free (P1529 D24 + founder UAT round 1):** nothing automatic happens, and nobody is emailed or
  promoted. Someone on the list sees Register only if they come back to the page, prefilled from their entry. Any other
  visitor can take the place first. The host can move a person in with one tap. That sends the normal confirmation email
  (`hostAddFromWaitlist` calls `invokeEventEmails` on `'ok'`), and the Add may take the event past its limit. A raised
  limit behaves the same way.
- **Emails today:**
  - a registration gets the confirmation and the reminders;
  - when the event is cancelled, reinstated or changed, only registered people are emailed;
  - a removed person gets the removal email;
  - joining the list sends nothing (D24);
  - a person the host adds gets the normal confirmation.

  People on a waiting list get nothing when the event is cancelled or changed.
- **What the host sees today.**
  - Mastermind: the list in order in the host panel (`EventHostPage.tsx:1920-1922`) and below Participants on the event
    page, with one-tap Add.
  - Clarity-night with meeting questions: participants with their meeting answers (`use-meeting-answers-for-host.ts`), and
    no waiting list.
- **Past events:** no registration RPC, no join and no host Add checks the date. Only the page hides the button
  (`isPast`, 12 h grace, `event_grace_interval()`).

**Question.** How do we give every limited event the mastermind's waiting list? Each flow must keep its own questions and
validated answers, the limit must be enforced in one place, and no event may change how it runs.

## Appetite

- **Blast radius: high.** Registration is the seat path for every event. Moving the limit check onto the server touches
  the one-tap path most events use, three client entry points, four RPCs and the seat trigger.
- **Reversibility: medium.** A migration (functions, the seat trigger, the waiting-list table's storage contract) plus
  client code.
- **Decision density: a few.** The founder answered three decisions on 2026-12-25 (below). Two copy lines remain
  `[FOUNDER DECISION]`, each with a proposed draft. All other copy is reused from P1529, where the founder already set it.

## Invariants

- **The join call itself never gives a place.** Only a registration gives one: the person's own, the host's Add, or the
  automatic promotion when a place frees up (Solution 7). If a
  place turns out to be free when a person asks to join, the join returns `not_full` and the page registers them with
  the same answers. This is the mastermind's existing behaviour (`use-registration-step.ts`), and the page says
  "You're registered", not "on the list".
- **Every registration, on every path, removes the person's waiting-list entry in the same transaction.** A registered
  person is never also on the list. One tap is a direct insert, so this is an `AFTER INSERT` trigger on `event_rsvps`,
  not code in each RPC.
- **The limit is enforced in one place, the database, for every flow, under the event row lock.**
  - **Lock:** the seat trigger locks the event row on every insert, with one lock mode and no upgrade, so a limit
    being set, raised or removed can never race a registration in flight (an unlocked read of a `NULL` limit would
    admit a registration after the host has just set one). The cost is one row lock per registration, held for
    milliseconds (Cost Budget). The RPCs that already lock the event row first keep doing so.
  - **Lock order, every path:** the event row first, then registration and list rows. The host's removal is changed to
    lock the event row before it deletes (today it does not). A cancellation is a direct delete, which locks the
    registration row before any trigger runs. A host removal of the same person at the same moment can then deadlock;
    PostgreSQL detects it and aborts one side, and the page retries that delete once. A concurrent test covers it.
  - **Count:** registrations other than the host's.
  - **Exempt:** the host's own registration, and the host's Add, which may go past the limit (P1529 founder UAT round
    1: "the host decides").
  - **Not exempt:** inserts with no signed-in user (service role, seeders).
  - **Client pre-counts** may remain as a fast path only if they use the same rule. The database decides.
  - **The host's Add exemption is carried explicitly** (an argument or transaction-local flag set by the Add itself),
    never inferred from `auth.uid()`: an automatic promotion triggered by the host raising the limit must still respect
    the limit.
- **Refusal precedence, the same on every path:** removed → already registered → cancelled → past (join and host's Add
  only) → full. Every early return in every RPC and client service follows it, so a removed person is never told
  "full", and someone already registered is never told "full". This changes code that exists today: the meeting, hike
  and hidden RPCs return `'full'` before the removal trigger can fire, and `join_event_waitlist` checks cancelled first.
  Each gets an explicit removal check and the order above. The seat trigger itself lets a removed or already-registered
  insert through to the removal trigger and the unique index, so a duplicate one-tap at capacity returns `'already'`.
- **A removal and a join cannot interleave.** Both lock the event row first (the removal path gains that lock), so a
  join that passed the removal check can't leave an entry behind for a person removed in the meantime.
- **Events without a limit (`max_attendees IS NULL`) look and work as today:** no button change, and no new requests
  for anyone but the host (Solution 6). In the database they gain the event row lock above.
- **Answers of a waiting person are stored on the waiting-list side, never in the registration answer tables**
  (`event_registration_answers`, `event_meeting_answers`, `event_hike_answers`). A row in those tables keeps meaning
  "registered with these answers", so the `answers_required` guard can't be met by a waiting entry, and the host's
  registered-answers views stay correct. Every new free-text field, `own_meetings` (a `text[]`) included, is covered by
  the P1763 restricted-account guard.
- **The roundtable keeps its flow.** Do NOT set `flow = 'sales-mastermind'` on it or on any event as part of this work.
- **No seat without the flow's own valid answers** (P1529 D24(e), P1819, P1675). Answers stored at join pass the same
  checks as that flow's registration. The checks are shared, not copied. The host's Add checks them again at the moment
  of the Add (see Solution 3).
- **A removed person:**
  - cannot join the list;
  - is told they were removed, never "full", whatever the order of the triggers;
  - loses their waiting-list entry when the host removes them;
  - never appears on any list view.
- **Who sees what.** Names and position on the list: the host and registered attendees (the P1529 round 1 rule; the
  2026-12-03 decision keeps names on event pages public and has the privacy policy cover waiting lists). Raw answers of
  a waiting person, and why a promotion skipped them: that person and the host only, never registered attendees.
- **Hidden events: the exact link is the proof** (P1603). Joining a hidden event's list needs the slug. Being on the list
  grants no access to the event by id. Only a registration does.

## Solution

1. **One limit rule, enforced in the database.**
   - The seat guard enforces `max_attendees` for every flow, per the Invariants.
   - The one-tap services (`events-service-real.ts` and `api.ts`) return a typed result instead of `boolean`:
     `'ok' | 'already' | 'full' | 'cancelled' | 'closed' | 'failed'`. `'full'` maps from the trigger's `full` hint, and
     `'already'` from 23505. `SessionMismatchError` keeps its existing behaviour. Tests that pin today's `false` for a
     duplicate change to `'already'`; this is a named change.
   - Every caller maps the result: the event page, the sign-in return and the close page.
   - The meeting, hike and hidden RPCs keep their `'full'` return but use the same host rule.
   - The page's full state is computed by one helper used by the detail and list pages: non-host registrations ≥ limit.
     It reads `attendees` on the detail page and `hostHasRsvp` on list pages. When `attendees` was not loaded (thank-you
     and room pages load the event without them), the helper returns "unknown", and those pages show no full state.
   - A server `'full'` refusal is held as its own page state until the next read. It no longer fakes `attendeeCount`,
     which would be undone by the new rule.
2. **The page knows a hidden event is full before the tap.** A viewer who can't read a hidden event's registrations
   gets its full state from a count-only server read keyed by the slug. That read returns places left, computed by the
   same rule as the helper (non-host registrations against the limit, never below 0), and nothing else. It is made only
   for events with a limit. For every other viewer, the helper in 1 decides.
3. **The waiting list accepts every flow.**
   - **Storage.** The waiting-list side holds each flow's answers (Invariants). A one-tap entry needs none. Existing
     mastermind entries keep their constraints. The exact columns are `/dev`'s call.
   - **What the join takes.** None for a one-tap event. Meeting answers (LinkedIn, frequency, kinds, own meetings) for a
     meeting-questions event. Hike answers for a hike with questions. The mastermind's answers as today.
   - **Join signature.** A new function with its own name takes the generalized arguments, so no call is ambiguous;
     a one-tap join cannot pass the six-argument version's mastermind checks. The current six-argument
     `join_event_waitlist` keeps working for a page opened before the
     deploy (new arguments carry defaults, or a new function sits beside it, with no ambiguous overload).
   - **Join validation.** The join validates the answers with the same functions as that flow's registration. A hike's
     `'later'` inside the reminder window gets `'now_only'`, the same as registration. For meeting events, LinkedIn is
     written to the profile only when the profile has none, and only on an `ok` or `already` join; no other result
     writes anything.
   - **Updating answers while listed.** A listed person can reopen the form and change their answers without losing
     their place (`joined_at` is kept).
   - **The host's Add.** It is generalized: it copies the person's answers into their flow's registration table and
     registers them, which passes the `answers_required` guard. Before adding, it checks the answers again with today's
     rules:
     - If the host turned the questions off since the person joined, nothing is required, and the Add registers them.
     - If the answers no longer pass (questions turned on or changed, or a hike's `'later'` now inside the reminder
       window), the Add is refused with the reason named to the host. The person stays on the list, and can update their
       answers (above).
   - **Answers lifecycle.** All of it is atomic.

     | Event | Entry | Answers |
     |---|---|---|
     | Leave | deleted | deleted |
     | Host's Add succeeds | deleted | become the registration's |
     | Host's Add fails | unchanged | unchanged |
     | Person registers themselves | deleted (trigger) | the answers they just submitted, under registration's own rules (a LinkedIn already on the profile wins, as today) |
     | Removal | deleted | deleted |
     | Cancelled registration | n/a | cleared, as today (`event_rsvps_clear_meeting_answers`) |
   - **Join results.** `ok`, `already`, `registered`, `not_full`, `cancelled`, `not_found`, plus the existing `closed`
     (removed, 42501), plus two new ones:
     - **`past`**: now ≥ start + `event_grace_interval()`, on every flow, the mastermind's included. The page shows its
       past state.
     - **`now_only`**: hikes, as above. The hike form shows its existing now-only state.
   - **The host's Add also refuses** a past event (same rule) and a cancelled one (as today). Its new refusals (past,
     answers no longer pass) reach both host surfaces with a named reason: the event page's list and the mastermind's
     `EventHostPage`, which otherwise stays unchanged.
   - **One internal helper** does the answer copy-and-check and the insert for both the host's Add and the automatic
     promotion. It is not callable by clients. The host's Add keeps its host check before calling it; the promotion
     calls it from inside the transaction that freed the place, where the caller is not the host.
   - **Restricted accounts.** Any new free-text column on the list is added to the P1763 restricted-account guard, as
     `event_waitlist.hope` is today.
4. **Every registration path that finds the event full offers the list, answers kept.**
   - **On the event page** (meeting form, hike form, one tap, sign-in return), a `'full'` result shows the mastermind's
     line "This event just filled up." with "Join the waiting list" under it, and no toast.
   - **On the close page,** "Reserve my place" for the next event shows "This event just filled up." with a link to that
     event's page, where the list is. The close page itself shows no list.
   - **Answers kept.** Form answers stay filled in. The meeting form's `full` branch keeps them, as its invalid-answer
     branch already does. The answers carried across sign-in (meeting draft, hike draft) are scoped to the event, as
     today.
   - **Signed out.** Question-asking flows open the form first and keep the draft across sign-in, as the mastermind does
     today. Only a one-tap event goes straight to sign-up, carrying the intent "waiting list" instead of `action=rsvp`.
     Coming back signed in, that person joins the list, or is registered if a place is free (first Invariant).
   - **The `not_full` fallback.** If a join returns `not_full`, the page registers the person. If that registration then
     returns `full`, the page offers the list again with the same answers, as the mastermind's hook does today.
5. **The event page.**
   - **Button.** A limited event that is full shows "Join the waiting list" for every flow, in the card and the phone
     bar. Once joined, the page shows the joined line, "Leave the waiting list" and, on an event that asked questions, a
     link to change the answers (copy below). The bottom repeat stays hidden on a
     full event, as today.
   - **New prop.** The waiting-list branch of `RsvpButton` gets its own prop, separate from `asksBeforeSeat`, which keeps
     controlling the label and the mastermind's places line. A one-tap event keeps "Reserve a seat" and its places line
     under the button (`PlainPlacesLeftLine`, rendered by `EventDetail`).
   - **The five `asksMastermind` gates.** Each is re-pointed to "the event has a limit" (plus, for the host only, the
     no-limit case in 6).
   - **"Event Full" disappears.** The removed viewer keeps the P1700 notice. Past and cancelled keep their states.
6. **The host.**
   - **Where the list shows.** `EventWaitlistList` appears below Participants on the event page of every limited event,
     for the host and registered attendees, with one-tap Add for the host. The mastermind host panel
     (`EventHostPage.tsx`) is unchanged and stays mastermind-only.
   - **Removing or restoring the limit.** Removing the limit promotes everyone waiting (Solution 7). Entries can remain
     after that only for people who were skipped, or when the event has already started. On an event with no limit, only
     the host's own page reads the list (1 read per host visit), so the host still sees those entries and can Add them.
     Other viewers make no reads there. Restoring a limit changes nothing for the entries.
   - **Answers.** For a meeting-questions event, the host also sees a waiting person's meeting answers in the same form as
     a registered person's (decision 3).
7. **Automatic promotion (decision 1 = C).** Whenever a place frees up on a limited event, the first person in line
   gets it.
   - **What frees a place:** a cancellation, the host removing a registered person, the host raising the limit, the
     host removing the limit (then everyone eligible is promoted), and a cancelled event being reinstated with places
     free. A listed person whose answers were skipped and who then updates them is registered at once if a place is
     free (the join's `not_full` path).
   - **What does not:** deleting the host's own registration (it was never counted), and deletes that cascade from the
     event itself being deleted. An account deletion frees a place like a cancellation.
   - **Same transaction.** The promotion happens in the transaction that freed the place, after taking the event row
     lock, and counts in a fresh read after the lock (so it sees a concurrent cancellation that committed first). So a
     stranger never sees a free place while an eligible person is waiting, and two cancellations at once promote two
     different people. If everyone waiting was skipped, the place is open to anyone, as today.
   - **Limit.** The promotion counts registrations itself and stops at the limit. It never uses the host's Add exemption,
     even when the host's own change triggered it.
   - **Failure boundary.** A candidate whose answers fail, or whose insert hits an expected refusal (removed, already
     registered), is skipped and the reason stored on their entry. Any other error is not caught: it aborts the whole
     transaction, so the cancellation fails visibly rather than committing with a silently broken promotion. A test
     makes the first entry invalid and the cancellation still commits.
   - **Order and repeats.** It promotes in line order (`joined_at`, then id), and repeats while non-host registrations
     are below the limit and people are waiting.
   - **Answers.** It uses the internal helper shared with the host's Add (Solution 3). A person whose answers no longer
     pass stays on the list with the reason stored, and the next person is promoted. A removed person has no entry
     (Invariants). The host's view shows the reason; registered attendees never see it.
   - **When it stops.** The same cutoff as registration and joining: no promotion once now ≥ start +
     `event_grace_interval()`, and none on a cancelled event. One cutoff everywhere means the joined line never promises
     a place the server would refuse to give.
   - **Email: an owed-email record, not a direct send.** The canceller's client cannot send it (`send-event-emails`
     sends to another person only for the event's host), so the promotion writes one owed-email row per promotion in
     the same transaction, unique per registration. A server sender claims the row, re-checks that the person is still
     registered and the event not cancelled (if not, it marks the row void and sends nothing), sends through the normal
     confirmation path (which also schedules reminders, P1922 coordinates), then marks it sent.
     - **Guarantee:** at most one email per promotion. A send that failed is retried up to 3 times. A send whose result
       is unknown (timeout after the provider may have accepted it) counts as sent, so it is never duplicated and may
       rarely be lost; the person is registered either way.
     - **Timing:** within 10 minutes of the promotion while the email provider is up.
     - **Trigger:** `/dev`'s call. Either the client that caused the promotion pokes the sender right after its write
       returns (the sender only sends owed rows, so any caller is safe), with a `pg_cron` tick as the fallback, or the
       tick alone. A tick checks for owed rows in SQL first and makes no request when there are none (unlike
       `send_message_alerts_tick`, which calls out whenever it is enabled).
   - **Analytics.** Mixpanel is client-side only, so a promotion is not a Mixpanel event. The owed-email rows are the
     record: promotions are counted from them.
   - **The host's Add stays.** The host can still add anyone from the list, out of order and past the limit.
8. **Emails.**
   - Joining: none (D24).
   - The host's Add returning `'ok'`: the normal confirmation (exists). `'already'`: no email.
   - Promoted automatically: the "you got a place" email (7).
   - Event cancelled, reinstated or changed: registered people plus listed people, minus removed people, one email each,
     with recipients read in one query, one row per person, when the email is sent (decision 2). This touches `send-event-emails` (Pre-deploy Checklist).

**Copy.** Reused from P1529 (founder-set): "Join the waiting list" · "This event just filled up." · "Leave the waiting
list". Two lines need founder copy because decision 1 changed what happens:
- **[FOUNDER DECISION: copy]** The joined line, replacing P1529's "If a place opens and the host adds you, you'll get an
  email." Proposed: "You're on the waiting list. If a place opens, the next person in line gets it, and we'll email you if it's
  you."
- **[FOUNDER DECISION: copy]** The promotion email's subject and first line. Proposed subject: "A place opened: you're
  registered for {event title}". First line: "A place opened and you were next on the waiting list, so you're now
  registered. If you can't come anymore, please cancel so the next person gets it."

- **[FOUNDER DECISION: copy]** The link to change answers while listed. Proposed: "Change my answers".

`/dev` builds the proposed drafts and shows them at UAT for the founder to change.

### Founder decisions (answered 2026-12-25)

1. **When a place frees up: C, the first in line gets it automatically**, with an email (Solution 7). This reverses D24's
   "nothing is emailed or promoted automatically" (P1529). The founder chose it over A (the host adds by hand,
   recommended) and B (email the whole list), accepting that it can book someone whose plans have changed. The email
   asks them to cancel if they can't come, which frees the place for the next person.
2. **Waiting people get the cancelled, reinstated and changed emails: yes** (Solution 8).
3. **The host sees a waiting person's meeting answers: yes** (Solution 6).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Scripts, seeders and e2e fixtures that insert registrations with the service role exceed a limit and now fail | MITIGATE | `/dev` greps `scripts/` and `e2e/` for `event_rsvps` inserts and runs each that remains on a limited event |
| An event already past its limit (lowered limit, or the host's Add) | MITIGATE | Nobody is removed. New registrations are refused and the list stays open. ACs cover occupancy above, at and below the limit after a cancellation or a raise |
| Pages opened before deploy call the old one-tap insert | ACCEPT | The trigger enforces the limit whatever the client is. An old page shows its old toast |
| The generalized seat trigger breaks the mastermind's or the hike's guards | MITIGATE | P1529, P1675, P1819 and P1855 suites run. Only assertions that encode the reversed "no waiting list" rulings change, and each is listed in the commit |
| Reverses P1819 ("A plain event has no waiting list: full stays Event Full") and P1675 ("Do NOT build a hike waiting list") | ACCEPT | The founder's request of 2026-12-25 supersedes both. `/kdd` records the reversal |
| A host's Add refused because the answers no longer pass today's rules | ACCEPT | The host sees why. The person can update their answers while listed and keep their place |
| Automatic promotion books someone whose plans have changed | ACCEPT | Founder decision 1 (C). The email asks them to cancel, and their cancellation promotes the next person |
| Promotion runs inside someone else's cancellation, so a failure in it could block that cancellation | MITIGATE | A person who can't be promoted is skipped, never raised as an error. A test cancels with an invalid first entry and the cancellation still commits |
| The promotion email is late or lost (server send path) | MITIGATE | Owed sends are recorded in the database and retried. AC: sent once, within 10 minutes. The person is registered whatever happens to the email |
| A promotion late before the start reaches someone who can't come | ACCEPT | Promotion stops at start + grace, the cutoff of every join (Solution 7). No email goes out once the event has started: the owed row is voided with "event already started", so a person promoted during the event is registered without being told. [FOUNDER DECISION: stop promotion at the start instead? /finish review 2026-12-26, open] |
| Rollback leaves non-mastermind list rows that the old functions misread | MITIGATE | Rollback Strategy below deletes them before restoring the old bodies |
| Registration RPCs have no date check (pre-existing) | DEFER | Out of scope: the join and the host's Add check the date. Filed via `/note` when `/dev` starts |
| `event_meeting_answers.own_meetings` is missing from the P1763 guard (pre-existing) | DEFER | Same: filed via `/note`, not fixed here unless the new list column makes it the same change |

**Non-Goals**
- Do NOT change any event's `flow`, `asks_meeting_questions` or limit, the roundtable included.
- Do NOT email the whole list when a place opens (decision 1 option B was not chosen). Only the promoted person is
  emailed.
- Do NOT change the mastermind's form, host panel, places line or copy beyond what generalizing the list requires.
- Do NOT add a list to events with no limit and no entries, or add a fullness bar.
- Do NOT add a new screen for someone the host adds from the list (P1855: they are told by email).

## Acceptance Criteria

Database criteria are proven by database tests on TEST. Page criteria are proven by component or e2e tests and by a
browser check at 375 px, 320 px and desktop (`.claude/rules/visual-qa.md`).

- [x] **Full event, every path.**
  - **Shown:** on a full event of each kind (one tap; hidden by link, one tap and with meeting questions; meeting
    questions; hike with questions; mastermind), a person with no place sees "Join the waiting list" in the card and
    the phone bar. No "Event Full" anywhere.
  - **Joining:** puts them on the list and gives them no place.
  - **Hidden events:** show this on page load, before any tap.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "full on every path"; browser `e2e/p1927-waiting-list.spec.ts` (roundtable, one tap, hidden by link, hike with questions, at 375/320/1280; visual QA: the waiting-list state passes on all; an older date-line overflow at 320 is outside P1927, INBOX-656); `p1927-waiting-list-client` RsvpButton and useEventFullState (hidden: one count read on load). The mastermind full state is the P1529 one, unchanged.
- [x] **Meeting answers kept.**
  - **Joining:** on a clarity-night, meeting-questions, limited event, a person who finds it full joins the list with the
    answers they gave, checked like a registration.
  - **The host's Add:** registers them with those answers, and they are never asked again.
  - **Signed out:** answers saved, then sign-in, then full: the person gets the waiting list with their answers. If the
    browser refused to store the draft, they are told, as today.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "host Add registers with the stored meeting answers"; browser "signed in: the roundtable form opens as the waiting list, and joining keeps the answers"; `p1927-review-fixes-client` "sign-up return on a hidden limited event" (saved draft kept, filled line, no registration attempt); the draft-refused notice is P1819's, unchanged.
- [x] **Last place, two people at once.**
  - **Database:** two concurrent sessions race for one place on each path (one-tap insert, hidden RPC, meeting RPC, hike
    RPC, mastermind RPC). Exactly one registration commits, and the other gets `full`.
  - **Page:** the loser sees "This event just filled up." and "Join the waiting list", answers kept, no toast.
  - **Second race:** a join returns `not_full`, someone else takes the place, and the fallback registration returns
    `full`. The page offers the list again with the same answers.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "race for the last place, every path"; `p1927-second-race` (mastermind, hike, meeting: join not_full then full keeps the answers and offers the list, no toast; control fails); `p1529-registration-step-hook` full keeps the answers and marks filled.
- [x] **Registering clears the list.** A listed person who registers themselves, through any path, is no longer on the
      list in the same transaction. Self-registration racing the host's Add ends in exactly one registration, and leave
      racing Add ends in either a registration or no entry, never both.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "races: self-registration vs the host Add, leave vs Add, removal vs join" and "updated answers" (registering takes them off the list).
- [x] **Updating answers while listed.** A listed person reopens the form, changes their answers and keeps their place
      in line. After a refused Add, the updated answers let the host's next Add succeed.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "updated answers: after a refused Add the host's next Add succeeds" (place in line kept, asserted).
- [x] **Someone cancels: the first in line gets the place.**
  - **Promotion:** on a full limited event with three people waiting, one registered person cancels. In the same
    transaction, the first in line is registered with their stored answers and leaves the list, and the second becomes
    first. A stranger opening the page right after still sees "Join the waiting list".
  - **Email:** the promoted person gets one "you got a place" email within 10 minutes. A failed send is retried (up to
    3 times) and never sent twice. If the person cancels, is removed or the event is cancelled before the send, no email
    goes out. The email's normal confirmation path schedules their reminders, checked on the registration row.
  - **Still at or above the limit** (the host added past it): a cancellation promotes nobody.
  - **Removal:** the host removing a registered person promotes the first in line the same way.
  - **Two at once:** two concurrent cancellations promote two different people, never the same one twice (concurrent
    database test).
  - **Skips:** a first-in-line whose answers no longer pass is skipped and stays listed with a reason the host sees. The
    next person is promoted, and the cancellation still commits.
  - **When it stops:** no promotion once now ≥ start + grace, or on a cancelled event. Reinstating a cancelled event
    with places free promotes in order.
  - **Updated answers:** a listed person skipped for their answers updates them while a place is free and is registered
    at once.
  - **Lock order:** a cancellation racing the host's removal of the same person ends with the person gone and no
    duplicate promotion; a deadlock, if PostgreSQL reports one, is retried by the page (concurrent database test).
  - **Failure boundary:** an unexpected error inside the promotion aborts the cancellation; an invalid first entry does
    not (database test that injects each).
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts`: "a cancellation gives the place to the first in line", "two cancellations at once", "at or above the limit", "skipped with its reason", "past and cancelled ... reinstating promotes", "updated answers ... registers at once", "a cancellation racing the host removing the same person" (with `P1592_INTERLEAVING=1`), "failure boundary", "owed emails" (once, retried, voided), "the deployed function ... schedules the reminder", "removal: promotes the first in line"; page retry of 40P01 in `p1927-deadlock-retry` and `p1927-removal-deadlock-retry` (controls fail).
- [x] **Limit raised or removed.**
  - **Raised:** raising the limit from 12 to 14 with three waiting promotes the first two, in order, each emailed.
  - **Removed:** removing the limit promotes everyone waiting whose answers pass, in order. Skipped people stay listed
    with their reason; the host still sees them and can Add them, and they can change their answers or leave.
  - **In flight:** the host setting a limit while a one-tap registration is uncommitted ends with the limit respected
    (concurrent database test).
  - **Lowered:** lowering the limit promotes nobody and removes nobody.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "limit raised promotes in order, lowered changes nothing, removed promotes everyone eligible" and "limit set while a one-tap registration waits on the lock".
- [x] **No limit.** An event with no limit shows no list and no new button. A viewer other than the host makes no
      waiting-list read and no count-only read. Registrations on it still succeed concurrently (the event row lock is
      held only for the insert).
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "no limit: no list, and registrations still succeed at the same time"; browser "an event without a limit is unchanged"; `p1927-waiting-list-client` useEventFullState "no limit: ... no server read".
- [x] **Past and cancelled.**
  - **Page:** no join button.
  - **Join:** returns `past` after start + grace, and `cancelled` on a cancelled event, on every flow. A hike `'later'`
    inside the reminder window returns `now_only`, and the form shows its now-only state.
  - **The host's Add:** refuses both.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "past and cancelled: joins refused, the host Add refused" and "the old six-argument join follows the one order"; `p1927-waiting-list-client` joinOutcome past/cancelled; hike now_only in the hike step tests.
- [x] **Host count.** A host registered for their own limited event does not make it full one place early on any path:
      the detail page, list cards, both one-tap services, the hidden RPC, or the server. A `'full'` refusal still shows
      full after the count fix.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "full on every path: the host is not counted" and "register_for_event: the host is never refused as full"; `p1927-waiting-list-client` eventPlacesLeft/eventIsFull host cases.
- [x] **Removed person.**
  - Registering on a full event tells them they were removed, not "full", on every path, the sign-in return and the
    close page included. A person already registered who taps again is told "already", not "full".
  - Joining is refused.
  - Removing a listed person deletes their entry.
  - A removal racing a join leaves no entry (concurrent database test).
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "removal: ... deletes a listed person's entry, and is told before full", "races: ... removal vs join", "the old six-argument join follows the one order"; `p1927-waiting-list-client` rsvpErrorResult removal is closed.
- [x] **Who sees what**, checked by database reads as the entry's owner, the host, a registered attendee, an unrelated
      signed-in viewer and an anonymous viewer:
  - names and position: host and registered attendees only;
  - raw answers: owner and host only.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "who sees what: names for the host and registered; raw answers for the owner and the host only".
- [x] **Host view.** The host of a meeting-questions limited event sees the list in order below Participants, sees the
      waiting person's answers (per decision 3), and adds with one tap. The person gets the confirmation email, and the
      host's view shows them as registered. A refused Add names its reason.
  - **Evidence:** browser "the host sees who waits, in order, with their answers and an Add button"; `p1529-waitlist-promote` hostAddFromWaitlist (one confirmation on ok, none on already); refused Add names its reason (`waitlistReasonText`, integration "updated answers").
- [x] **Emails.**
  - Joining sends nothing.
  - An `'ok'` Add sends one confirmation; `'already'` sends none.
  - An automatic promotion sends one "you got a place" email.
  - Cancel, reinstate and change go to the registered and the listed, minus removed people, one each.
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "owed emails", "the deployed function", "event-wide emails reach the listed too"; joining sends nothing (no email call in `joinWaitlist`/`joinWaitingList`; the only owed-email insert in the migration is in the promotion); `p1529-waitlist-promote` Add ok/already.
- [x] **No regression.** The P1529, P1675, P1819, P1855 and P1365 (bottom repeat) unit and e2e suites pass. The only
      assertions that change are these named contracts, each listed in the commit message: the reversed "no waiting
      list" rulings, a duplicate one-tap registration returning `'already'` instead of `false`, the refusal precedence
      (removed and already-registered before cancelled and full) on the meeting, hike, hidden and join paths, and the
      one-tap duplicate at capacity returning `'already'` (its own concurrent test).
  - **Evidence:** P1365, P1819, P1855, P1858 e2e and `p1529-db-schema` (16/16), `p1529-reserve-after-gap`, the P1529 mastermind registration, seat-guard and sign-up tests pass on TEST lane1; full vitest suite in pre-commit. One P1529 assertion changed (limit raise now promotes), proof in commit eadcb3366. `p1529-publish-return` fails for a reason outside P1927 (preparation steps changed on main; INBOX-655).
- [x] **Old page, new database.** A page opened before the deploy still registers where a place is free and still
      joins a mastermind list. On a full event it shows its old refusal toast (accepted in Risks).
  - **Evidence:** integration `e2e/integration/p1927-waiting-list.spec.ts` "the old six-argument join still works" and "follows the one order"; registration RPC signatures unchanged; the P1529/P1819/P1855 page suites register on the new database.

## Rollback Strategy

1. Stop automatic promotion first: drop the promotion triggers (on registration delete and on the event's limit and
   status changes), so nobody else is booked while rolling back. People already promoted stay registered.
2. Drain owed emails: let the sender finish every owed row (or send them by hand), then drop the tick. A promoted
   person is never left registered without being told.
3. Refuse new generalized joins in the database (the new join function returns `closed` for non-mastermind events)
   before any cleanup, because tabs still open on the new client keep calling it.
4. Revert the client. An old client against the new database still works (AC "Old page, new database"), while the new
   client against the old database does not: its generalized join and count-only read would fail.
5. Delete waiting-list rows of non-mastermind events. This is founder-confirmed on prod (`db-access.md`, destructive
   SQL).
6. Restore the previous body or signature of every changed function: the join, the host's Add,
   `get_event_waitlist_public`, `rsvp_to_event_by_slug`, `register_with_meeting_answers`, `register_for_hike`, the seat
   trigger, `remove_event_attendee`, and the P1763 guard. Drop the new functions (generalized join, internal helper,
   count-only read, sender), the new triggers, and the owed-email table once it is drained. Restore the table's
   previous constraints. Redeploy the previous `send-event-emails`.

## Cost Budget

Applies because the work changes a per-row trigger, adds page reads, a server send path and emails
(`docs/technical/metered-services.md`).

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | **Registration:** 0 new on RPC paths. The one-tap path drops its separate count read once the trigger decides (−1), or keeps it if `/dev` keeps the fast path (0). **Waiting-list reads, per visit to a limited event:** 1 own-entry read for a signed-in viewer without a place; 1 `get_event_waitlist_public` for the host or a registered attendee. **Hidden limited events:** 1 count-only read per visit by a viewer without a place. **Events with no limit:** 0, except 1 list read per host visit. **Host, meeting or hike event with people waiting:** +1 host-only read for their answers and skip reasons. **Joining or leaving:** 1 RPC each | Page reads do not poll (as in P1529's budget): visits to limited events per hour x 1 to 3 | Race tests: 2 sessions x 5 paths = 10 registrations plus 5 joins. List and lifecycle tests: about 20 RPCs. Existing suites unchanged |
| Database work | **Per insert on a limited event:** 1 row lock plus 1 `count(*)` over that event's registrations (at most a few dozen rows). The RPCs' own pre-count adds 1 more unless `/dev` removes it. **Events with no limit:** 1 primary-key read of `max_attendees` with the row lock, held for the insert only | n/a | n/a |
| Promotion (database) | Per freed place: the same lock and count as a registration, plus 1 ordered read of the list (`event_waitlist_order` index) and one answer check per candidate until one passes. Worst case, every entry is skipped: one check per listed person (lists are expected in the tens; no cap, UNVERIFIED until a real list forms). Removing the limit checks and writes the whole list under one lock. 0 when nobody waits | n/a | Promotion tests: about 15 (cancel, removal, raise, remove, lower, reinstate, skip, failure, lock-order and email cases) |
| Promotion email send path | A `pg_cron` tick, if used, is a poll: every 5 minutes = 12 x 24 = 288 database reads a day. It checks for owed rows in SQL and calls the edge function only when one exists, so 0 edge invocations when idle. Edge invocations = promoted people x (1 + at most 3 retries) | 288 database reads a day | n/a |
| Emails (Mailgun) | 1 per promoted person. Event-wide: 1 per listed person per cancel, reinstate or change (decision 2) | n/a | 0 (TEST email setup as today) |
| Test users | About 3 per path x 5 paths = 15, plus 5 for the role-read checks = about 20 created and deleted per run (UNVERIFIED: `/dev` reuses existing fixtures where it can) | n/a | as left |

1. **Fits the plan limit today?** Fits.
   - Requests: visits to limited events x at most 2.
   - Emails: (promoted people + listed people x event-wide changes) per day, at most the event's list size per event, a
     small fraction of the Mailgun row's daily cap.
   - Edge invocations (Supabase row: 500,000 a month): promoted people + retries a month, far below it.
2. **Fits at 10x?** Fits. Page reads scale with visits and do not poll; the tick's 288 reads a day do not scale with
   users.
3. No upgrade needed.

## Pre-deploy Checklist

- [x] Migration applied to TEST and recorded. The prod migration runs only at `/push`, with the founder's OK.
- [x] The changed email edge functions (event-wide emails to the list, the "you got a place" email) are deployed to
      prod with or before the migration that starts promoting (P1529's deploy-order rule for `send-event-emails`), and
      `/push` step 7 reports them as not stale.
- [x] If the send path uses a `pg_cron` tick: the job exists on prod and reads its vault secrets (the existing
      `dispatch_event_emails_cron_secret` and `dispatch_event_emails_anon_key`, or a named new one created on each
      environment first). A missing secret logs a warning and sends nothing, so `/push` checks the first owed send went
      out.

Evidence (TEST lane1, 2026-12-26): migrations 20261225170353, 20261225191138 and 20261225193107 applied and listed under
`test.migrations` in `supabase/deploy-manifest.json`. `send-event-emails` deployed with the branch's `_shared` (every
integration run reports `FUNCTIONS: trusted`; the deployed-function test sends an owed email through it). The
`send_promotion_emails` job exists (`*/5 * * * *`, active) and both vault secrets it reads exist. `[post-deploy]` on prod:
`/push` applies the migrations, deploys `send-event-emails` before or with them (step 7 reports it not stale), and confirms
the job, the two secrets and the first owed send — only with the founder's OK.


## Related

- P1529 (done): D18, D24, founder UAT round 1. Built the list, `host_add_from_waitlist` and the copy. D24's "no
  automatic emails, no automatic promotion" is reversed here by founder decision 1 (2026-12-25); `/kdd` records it.
- P1819 (done): meeting questions. Ruled "a plain event has no waiting list"; reversed here.
- P1675 (done): hike registration. Ruled "Do NOT build a hike waiting list"; reversed here for hikes with a limit.
- P1855 (done): someone on the waiting list never sees "You're registered"; no new screen for the host's Add.
- P1603 (done): hidden events registered through the link. P1700 (done): removed viewer notice. P1763 (done):
  restricted-account free-text guard.
- P1714 (open): counts registration-form opens, including a waiting-list join after a signed-in open.
- P1922 (open): late reminder scheduling in `send-event-emails handleRsvp`, which the host's Add also goes through.
- decisions.md 2026-12-03 (names public, policy covers waiting lists); 2026-09-21 (statistics exclude the host).

---
status: all-done
type: task
rank: 415
workstream: infrastructure
created_date: '2026-12-14'
tags: [email, mail-health, edge-function, testing]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
spec_review_hash: c3ab721183ba7bfd6bff287a18f87a11a5c01588aa92794f319f32e37c6a4efb
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-16
---

# P1850: The daily mail check reads counts from our own function, and made-up test addresses are never mailed

## Problem

**Situation:** P1815 built a daily mail-health check (`.github/workflows/mail-health.yml`, `scripts/mail-health.mjs`). It needs a read-only statistics key for the mail provider, in `MAILGUN_STATS_KEY`.
**Complication:** That key cannot be created: the provider plan allows no further account keys, and the existing ones must not be deleted. So the check has never given a verdict and GitHub issue 47 stays open. Separately, browser tests on TEST send through the live mail account to addresses nobody owns. Every one bounces on the domain that also carries event, letter and newsletter mail. Those bounces are most of the provider's bounce list (counts kept private).
**Question:** How does the check get its numbers without a new provider key, and how do made-up addresses stop reaching the provider?

> Founder framing, verbatim: *"a protected function that returns only mail counts to the daily check, using the key the site already holds, and for refusing made-up test addresses before anything is sent. Do not create or delete any Mailgun key."*

Facts checked 2026-12-14:

- Two shapes of made-up address reach the provider. Reserved domains: `e2e/p684-signup-flow.spec.ts` builds `e2e-test-p684-…@example.com`, and its runs that day match the bounces by time. Gmail: `generateTestEmail()` (`e2e/helpers/test-user.ts`) builds `e2e-test-<digits>-<digits>@gmail.com`, and its comment says no emails are sent to them; the bounce list shows they are. A guard on reserved domains alone would miss the larger group.
- The check counts failure events. A message deferred many times and then delivered adds many temporary failures though the person got it.
- `sendEmail` returns `null` for "not sent". `send-letter-emails` releases its claim on `null` so a retry can send, and the three sign-in functions throw on it.

## Appetite

Blast radius: high. Every edge function that sends mail does it through `sendEmail`, so a wrong refusal silently withholds real mail. Reversibility: high (code only, no migration). Decision density: zero open founder decisions.

## Solution

**1. A counts-only function.** A new edge function reads the provider with the `MAILGUN_API_KEY` the functions already hold and returns numbers only. It takes no domain, path, date or filter from the caller. It answers for the sending domains its own environment names (`MAILGUN_DOMAIN`, and `MAILGUN_DOMAIN_NOTIFY` when set) and returns one entry per domain, with the domain's name. Each entry has a fixed list of fields: for 24 hours and 7 days, messages accepted, delivered, permanently failed, temporarily failed and complained; new suppressions by kind in 7 days; the number of invalid sending DNS records per record type, from a fixed list of types; and, for 24 hours, people not reached and people waiting. Each provider request has a timeout. Provider response bodies are never logged.

**2. Its own caller secret.** The caller sends a dedicated secret in its own header, at least 32 random bytes, compared with `secretMatches` (`_shared/secret-matches.ts`). The gateway's JWT check stays on and is satisfied with the public anon key. It does not reuse `CRON_SECRET`: that secret opens other functions' sweeps, so it must not be placed in GitHub (same reasoning as `chat-media`).

**3. The check calls the function.** `mail-health.mjs` takes its numbers from the function and keeps its thresholds, exit codes and DMARC lookup. The `MAIL` line keeps its wording and gains the two people counts. A domain that could not be read keeps the phrase "could not read statistics", which `/day` matches on (`day-cp.md`). `MAIL_HEALTH_DOMAINS`, `MAILGUN_REGION` and `MAILGUN_STATS_KEY` are removed from the script and the workflow. Today's script reads a missing number as 0 and stops silently after 20 pages of suppressions; both become errors. `src/tests/p1815-mail-health.test.ts` is rewritten for the new input, keeping every threshold case.

**4. People, not events.** "People not reached" is the number of distinct recipients in the last 24 hours with a permanent failure and no delivery. "People waiting" is the number of distinct recipients with a temporary failure and neither a delivery nor a permanent failure. Someone who got one email and permanently missed another counts as reached: a stated limit. The provider keeps message events for about a day on this plan, so this number exists for 24 hours only; the 7-day figures stay message counts and are labelled so.

**5. Refuse made-up addresses in `sendEmail`.** After the kind check, and before the stop lookup or any request, `sendEmail` refuses:
- reserved names (RFC 2606 and RFC 6761): `example.com`, `example.net`, `example.org`, their subdomains, and the top-level names `.test`, `.example`, `.invalid`, `.localhost`;
- the test suite's own address, the pattern `E2E_EMAIL` in `e2e/helpers/e2e-namespace.ts`. Functions cannot import from `e2e/`, so this is one more copy: a parity test compares the two, and that file's header lists it.

Before matching, the address is trimmed and lower-cased, the domain is taken after the last `@`, and a trailing dot is dropped.

It returns the existing `SENT_NO_ID` and writes one log line saying a made-up address was refused, without the address. Every caller already treats that value as handled: not retried, its claim kept, never passed to a cancel, skipped by the stop sweep. So no caller, database constraint or migration changes.

**6. Tests that mail something else.**
- Specs that send to other unowned Gmail addresses (for example `p488-new-<digits>@gmail.com`) move to a reserved domain where TEST's sign-up accepts one, otherwise to `generateTestEmail()`. The guard is not widened to guess at them: a looser Gmail pattern could match a real person.
- Two integration specs prove a send by reading the provider's accepted events for a made-up address: `p1178-reproduce` and `20261014130000_p1225_mail_rate_limits`. They use one project-owned mailbox for those assertions.
- The functions' own unit tests mail `@example.com` and expect a provider request (the letter, agreement, sign-in and `p1815-email-stops` tests). Their fixture addresses change. The guard gets no test-only switch.

## Invariants

- The function's reply never contains an address, a subject, a message id, a provider error text or the key. Errors are fixed codes.
- No caller secret, an empty configured secret, or a wrong one: refused before any provider request.
- A number that could not be read is an error, never zero. The check then exits 2, as today.
- The guard has no off switch, in any environment.
- `null` from `sendEmail` keeps its one meaning, "not sent, may be retried" (P1256). A 2xx without an id stays "sent".
- Every email names a registered kind (decisions.md 2026-12-11, P1815). The guard runs after that check and does not bypass it.
- No provider key is created or deleted.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The guard withholds mail from a real person | MITIGATE | Only reserved names and the exact test shape; a test list of look-alike real addresses must pass |
| The send log records a refused address as sent without an id | ACCEPT | Only made-up addresses; a new result value would need a migration, and as a string it would pass every caller's null check unnoticed |
| The leaked caller secret exposes mail volumes | ACCEPT | Counts only, no addresses; rotate the secret. Each call costs a bounded number of provider reads |
| Prod's `MAILGUN_API_KEY` may lack rights to read statistics | MITIGATE | The keychain copy could read statistics, suppressions and events on 2026-12-14; whether prod holds the same key is UNVERIFIED, so check it first |
| A person who types an `example.com` address sees "check your email" though nothing was sent | ACCEPT | Today the same message bounces |
| Email not sent by `sendEmail` (newsletters, the auth server, `scripts/send-ops-email.mjs`) is not guarded | ACCEPT | Different senders, not fed by the browser tests' letter flow |

**Non-Goals**

- Do NOT create, delete or rotate any mail provider key.
- Do NOT return lists, addresses or per-recipient rows from the function, even to a correct secret.
- Do NOT clean up the provider's existing bounce list.
- Do NOT change the check's alert thresholds.

## Alternatives Considered

- **Create the read-only statistics key** (P1815, P1829): not possible on the current plan without deleting a key whose use is unknown.
- **Put the live key in GitHub:** rejected by P1815; it can send mail and read addresses.
- **Return a new "refused" value** (this spec's first draft): rejected in review. The send log's status allows only `sent` and `failed`, a kept reminder claim would be retaken after its timeout, the stop sweep would throw on an unknown marker, and message alerts have no outcome that fits.
- **Return `null` for a refused address:** rejected; letter delivery would release its claim and retry.
- **Refuse reserved domains only:** rejected; it misses the Gmail-shaped addresses, the larger group.
- **Point TEST at a sandbox sending domain:** TEST lanes already do this. It would not protect the live account from a test that reaches prod, and founder mail on TEST depends on the live domain.

## Cost Budget

| Call | Arithmetic | Limit |
|---|---|---|
| Our function | 1 a day × 31 = 31 a month, plus manual runs | 500,000 edge function invocations a month |
| Provider reads | 2 statistics + 3 suppression lists + 1 domain + event pages (1 page per 300 events); each list also reads the empty page that ends it, so at 1 page each 11 per run and domain × 2 domains × 31 = 682 a month | The vendor page names only extra emails and validations as billed |
| Emails sent | 0 from the check; the guard lowers sends. Tests that prove a real send mail the owned mailbox: 2 per `p1178-reproduce` run, 1 per P1225 run, and `p1380-live-send` by hand. The test users those specs create and delete are unchanged (3 for `p1178-reproduce`) | n/a |

Worst case per run and domain: 2 + 1 + 3 lists × 21 pages + 21 event pages = 87 requests, all inside one 100-second limit. Suppression lists and event pages each have a cap of 20 pages. Hitting the cap is an error, never a partial count.

## Rollback Strategy

Revert the commit and redeploy the functions that import the sender. The workflow, the script and the test addresses revert with it. The check returns to "not running" and test addresses bounce again, the state today. No data changes.

## Done-When

- [x] On TEST, the function with the right secret returns every listed field as a number for each configured domain, and a test fails if the reply holds any key outside the fixed list or any `@`. Evidence 2026-12-16: status 200, every field a number, no `@`; a wrong secret makes the check exit 2; `mail-counts/handler.test.ts` holds the fixed list.
- [x] No secret, a wrong secret and an unset configured secret are each refused, with zero provider requests made. Evidence: `mail-counts/handler.test.ts` (five cases, zero provider requests each).
- [x] With a stubbed provider, an error, a timeout, a page-cap hit and a 200 reply missing one number each make the check exit 2 with a fixed reason code. Evidence: `mail-counts/handler.test.ts` (the function's codes) and `src/tests/p1815-mail-health.test.ts` (each code exits 2).
- [x] With a fixture of one recipient deferred five times then delivered, one permanently failed, and one still waiting, the function returns 1 not reached and 1 waiting, and the check's line prints both. Evidence: `mail-counts/handler.test.ts` and `src/tests/p1815-mail-health.test.ts`.
- [x] With a stubbed provider, `sendEmail` makes zero requests and returns `SENT_NO_ID` for an address at `example.com`, the same one in mixed case with a trailing space, one at a subdomain of `example.org`, one at a `.test` domain, and an `E2E_EMAIL` address. It makes one request each for look-alikes: an address at `example.co`, one at `myexample.com`, and two Gmail addresses that start with `e2e-test` but lack the two digit groups. Evidence: `_shared/p1850-made-up-address-send.test.ts`, 9 cases.
- [x] The full test run of `supabase/functions` passes apart from the 16 `p1762-demo-login` tests that need a live database (the same 16 fail without this work), and on TEST `p684-signup-flow` (4), `p884-reproduce` and `p1700-removal-email-db` pass. Changed 2026-12-16: `p1178-reproduce` and the mail part of `p1225_mail_rate_limits` were named here and cannot pass; see Known limitations. A real address is still passed to the provider: two sends to our own mailbox reached it and were refused for the daily limit (429), not by the guard.
- [x] After that run, the provider's accepted events for its time window show no reserved or `E2E_EMAIL` address. Evidence 2026-12-16: none from 10:05 UTC, when the guard went live on TEST, to 10:17, across all five specs. The daily limit was also active then; the server log shows the guard itself refusing made-up addresses.
- [x] A check over `e2e/`, helpers included, fails when an address literal or template passed to a page form or an email function is neither a refused shape nor on a short allowlist of owned addresses, shown by planting one. Evidence: `src/tests/p1850-e2e-addresses.test.ts`, five planted addresses. It reads every address in the suite, not only those passed to a form or function.
- [x] `MAILGUN_STATS_KEY` appears in no file outside `features/` and `docs/decisions.md`, and P1829's two lines that ask for it point here. Evidence: `grep -rn MAILGUN_STATS_KEY` finds only `features/`.
- [x] The check, run locally against TEST, prints the `MAIL` line and exits 0 or 1. Evidence 2026-12-16: `warn permanent failures 49.62% of sent in 7 days`, exit 1. `[post-deploy]` a manual workflow run does the same on prod, after which the agent closes issue 47.

## Pre-deploy Checklist

- [x] The caller secret is generated and set in three places: TEST functions, prod functions (digest checked), GitHub Actions secrets (pasted by the founder, proven only by the first workflow run). Registered per P834.
- [x] The public anon key and the function's address are available to the workflow.
- [x] The `MAILGUN_API_KEY` held by TEST can read statistics, suppressions, events and the domain record. `[post-deploy]` the same for prod's key, shown by the first workflow run.
- [x] The numbers may appear in a public issue and run log, as P1815's already do; the two new people counts are the same kind.
- [x] Deploying to prod is not a step before the merge: `/push` deploys the new function and every function that imports the shared sender, with the founder's yes. `[post-deploy]` confirm it did.

## Known limitations (review, 2026-12-16)

- **The sending domain may send 100 emails a day, and TEST shares it with production.** Found 2026-12-16: the provider answered 429, "daily request limit (100) exceeded". Test mail had used the allowance that real people's mail needs. The guard stops most of that; the limit itself is the founder's decision.
- Two outdated tests, neither caused here. `p1178-reproduce`'s second test: since P1487, `create-and-sign` waits for the partner to open an emailed link. `p1225_mail_rate_limits`, the deployed part: its setup reads a terms row that `confirm-letter-response` stopped writing in P1768. Tracked in P1829. `p1178-reproduce`'s control needs free daily allowance.
- `p1700-removal-email-db` and `p884-reproduce` prove claims and log rows, no longer that the provider accepted a mail. `p1178-reproduce`'s control, the P1225 control and `p1380-live-send` prove that.
- The alert issue quotes the first `MAIL` row, which can be the healthy domain when there are two. All rows are in the run's artifact.
- The address scanner does not see a domain that is itself a variable.
- The sign-in server and the newsletter system are not guarded: 1 of 90 bounces at made-up addresses in the last day.
- Whether the ops mailbox accepts tagged addresses (`ops+e2e-…`) is unproven; check the first run's delivery.

## First result against the live provider, 2026-12-16

The function and the check, run on this machine with TEST's mail key, gave a verdict for the first time: `warn`, about half of sent mail failed permanently in 7 days. Of the people not reached in the last day, all but one were made-up test addresses.

## Related

- [P1829](../../p1829_mail_health_and_email_setup_followup.md): its Done-When and checklist ask for the statistics key; this spec replaces those two lines.
- P1815 (the check and the one sender), P1256 (`null` against sent without an id), P1225 (limits on the functions anyone can call).

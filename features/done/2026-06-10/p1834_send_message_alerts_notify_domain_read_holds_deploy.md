---
status: all-done
type: bug
rank: 409
severity: high
workstream: infrastructure
date_reported: '2026-12-11'
created_date: '2026-12-11'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [deploy, edge-functions, secrets, email]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: scripts/test-p1834-notify-domain-reads.sh
  root_cause: "send-message-alerts/index.ts:26 tests the optional notify-domain secret with a bare Deno.env.get, which the P834 parser classes required"
  confidence: high
  surfaces_in_scope: [send-message-alerts]
  surfaces_deferred: []
  reproduced_at: 2026-12-11
date_resolved: '2026-12-11'
resolution: "presence test routed through domainForClass via alertDomainMissing; MESSAGE_ALERTS_TEST_RECIPIENTS added to TEST_ONLY_SECRETS (exact list pinned in --self-test); canary runs the real prod preflight and checks the 503 gate"
spec_review_hash: 33481a924dfeb67434390121be9267cc6d25c09058a65d7477a8c8d2c0a4aa47
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-11
---

# P1834: send-message-alerts reads the optional notify-domain secret in a form the deploy guard holds

## Summary

`send-message-alerts` (P1810) tests whether the notify-domain secret is set with a bare
`Deno.env.get('MAILGUN_DOMAIN_NOTIFY')`. The deploy guard classes that as a required secret, so it
would hold the function on prod. P1832's new commit-time pin fails on `main` for the same reason,
which blocks every commit that stages a `supabase/functions/*.ts` file or the guard script. P1832
fixed the same misreading in `_shared/email-stop-link.ts`; P1810 shipped while P1832 was in review,
after P1832 had branched.

Spec review found a second hold on the same function: it reads its TEST allowlist,
`MESSAGE_ALERTS_TEST_RECIPIENTS`, as `?? ''`, which the guard classes `required-empty`. Production
never reads that value, so the secret is unset there and the deploy would still be held.

## Root Cause

`scripts/check-edge-function-secrets.sh` classes a `Deno.env.get('NAME')` with nothing after it as
`required`, and `?? ''` as `required-empty` (P834). Either holds a function whose secret is missing
on the target project.

1. `supabase/functions/send-message-alerts/index.ts:26` read
   `if (isProd && !Deno.env.get('MAILGUN_DOMAIN_NOTIFY'))`, a presence test for a secret the
   function treats as optional by design. P1810 ("Alert mail domain") says that on production the
   sender skips the whole pass, answering 503 and logging, while the secret is unset, and its
   "Before turning alerts on" list keeps alerts off until the founder sets the domain.
2. `index.ts:33` reads `Deno.env.get('MESSAGE_ALERTS_TEST_RECIPIENTS') ?? ''`. The value is used only
   outside production (`_shared/message-alerts-run.ts`: the allowlist applies when `!isProd`), and
   P1810 lists it as "optional on TEST". It is a test-only secret, the class the guard already
   exempts by name (`TEST_ONLY_SECRETS`, decisions.md 2026-11-05, P1602).

**Reproduced 2026-12-11** on `main` at `8e8939fc8` with `scripts/test-p1834-notify-domain-reads.sh`:
`--pin-optional` exit 1 naming `required at …/send-message-alerts/index.ts:26`, and the secret on a
blocking line. That is the only parser-reported blocking read of this secret in that snapshot (the
pin only sees reads the parser recognises). The second hold was reproduced during spec review by
running the real prod preflight (`scripts/lib/prod-functions.sh`) on the real functions tree with a
stub inventory: `send-message-alerts: missing secret MAILGUN_DOMAIN_NOTIFY MESSAGE_ALERTS_TEST_RECIPIENTS`.

## Invariants

- The notify-domain secret is optional by design (P1815 Resolved Decision 9, P1810): no edge
  function may read it in a form the deploy guard classes `required` or `required-empty`.
  `--pin-optional` enforces this at commit time (P1832).
- On production, alerts never send from the shared mail domain: an unset or empty notify domain
  skips the pass (503, logged), unchanged. Outside production the allowlisted TEST path keeps using
  the shared domain when the notify domain is absent, unchanged.
- The test-only list holds only secrets production never reads; the alert sender's real secrets
  (`CRON_SECRET`, the notify domain) are never on it.

## Reproduction Steps

1. On `main` at `8e8939fc8`, run `bash scripts/check-edge-function-secrets.sh --pin-optional`.
2. Observe: `required at .../supabase/functions/send-message-alerts/index.ts:26`, `pin-optional: FAILED`, exit 1.
3. Run `--parse-only` and observe `MAILGUN_DOMAIN_NOTIFY` on the REQUIRED line as well as OPTIONAL.

**Reproduction rate:** 100%

## Expected Behavior

`--pin-optional` passes, `MAILGUN_DOMAIN_NOTIFY` is listed only as OPTIONAL, and the prod deploy
preflight lets `send-message-alerts` through when the only secrets prod lacks are the notify
domain and the TEST allowlist. Its runtime behaviour does not change.

## Actual Behavior

The pin fails, so pre-commit section 4.8 blocks any commit that stages a `supabase/functions/*.ts`
file or the guard script. On the next `/push` step 7 that selects `send-message-alerts`, it would
be held: `not deployed (missing secret MAILGUN_DOMAIN_NOTIFY MESSAGE_ALERTS_TEST_RECIPIENTS)`.

## Affected Files

- `supabase/functions/send-message-alerts/index.ts:26` — the bare presence test.
- `supabase/functions/send-message-alerts/alert-domain.ts` (new) — `alertDomainMissing(isProd)`,
  the gate decision, beside the existing `cron-auth.ts` helper.
- `supabase/functions/_shared/email-stop-link.ts` — `domainForClass`, the shared accessor that reads
  the secret with its default written out (P1832, two optional reads at `:29` and `:95`, unchanged).
  Already in this function's import graph through `_shared/message-alert-send.ts` and
  `_shared/email-helpers.ts`.
- `scripts/check-edge-function-secrets.sh` — `TEST_ONLY_SECRETS` gains `MESSAGE_ALERTS_TEST_RECIPIENTS`.

## Severity

**High.** Commits that stage an edge-function `.ts` file are blocked on `main` until this is fixed,
and one prod function would stay undeployed.

## Fix Approach

1. Route the presence test through `domainForClass('notification', '')` in a small helper,
   `alertDomainMissing(isProd)`. It returns the notify domain when set and non-empty, and `''`
   otherwise, so the helper is true exactly when production lacks the secret, as
   `!Deno.env.get(...)` was. A whitespace-only value counts as set in both forms, as before. No new
   env read is added. The `''` default passes the parser by indirection (an identifier, so
   `optional`) while meaning "absent" at runtime; that is legitimate only because the secret is
   optional by design and the function answers 503 without it, and the helper's comment says it
   must never be copied for a secret a function cannot work without.
2. Add `MESSAGE_ALERTS_TEST_RECIPIENTS` to `TEST_ONLY_SECRETS`, with its reason, and pin the list's
   membership in `--self-test` (holds it; does not hold `CRON_SECRET` or the notify domain).

## Acceptance Criteria

- [x] `bash scripts/check-edge-function-secrets.sh --pin-optional` exits 0 and prints `pin-optional: PASS` (its `FAILED` before the fix is in the reproduce record).
- [x] `--parse-only` lists `MAILGUN_DOMAIN_NOTIFY` on the OPTIONAL line only.
- [x] The real prod deploy preflight, run on the real functions tree with a stub inventory lacking only the notify domain, the TEST allowlist and `GHOST_ADMIN_API_KEY`, passes `send-message-alerts` and `email-stop`, and still holds `newsletter-subscription` (`scripts/test-p1834-notify-domain-reads.sh`).
- [x] The canary fails if `index.ts` stops answering 503 on `alertDomainMissing(isProd)` before it opens a client (checked by deleting the gate in a scratch copy).
- [x] A Deno test (`send-message-alerts/alert-domain.test.ts`) shows that on production the pass is skipped when the secret is unset or empty and goes ahead when it is set, and that outside production it never stops the pass.
- [x] `--self-test` passes, and fails when `MESSAGE_ALERTS_TEST_RECIPIENTS` is removed from the test-only list.
- [x] `deno check` passes for `send-message-alerts`, and the P1810 and P1832 Deno tests still pass; `scripts/test-p1732-prod-functions.sh` still passes.

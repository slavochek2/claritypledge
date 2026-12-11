---
status: in-progress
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
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: scripts/test-p1834-notify-domain-reads.sh
  root_cause: "send-message-alerts/index.ts:26 tests the optional notify-domain secret with a bare Deno.env.get, which the P834 parser classes required"
  confidence: high
  surfaces_in_scope: [send-message-alerts]
  surfaces_deferred: []
  reproduced_at: 2026-12-11
---

# P1834: send-message-alerts reads the optional notify-domain secret in a form the deploy guard holds

## Summary

`send-message-alerts` (P1810) tests whether the notify-domain secret is set with a bare
`Deno.env.get('MAILGUN_DOMAIN_NOTIFY')`. The deploy guard classes that as a required secret, so it
would hold the function on prod. P1832's new commit-time pin fails on `main` for the same reason,
which blocks every commit that stages a `supabase/functions` file. P1832 fixed the same misreading
in `_shared/email-stop-link.ts`; P1810 shipped while P1832 was in review, after P1832 had branched.

## Root Cause

`scripts/check-edge-function-secrets.sh` classes a `Deno.env.get('NAME')` with nothing after it as
`required` (P834). `supabase/functions/send-message-alerts/index.ts:26` reads
`if (isProd && !Deno.env.get('MAILGUN_DOMAIN_NOTIFY'))`. That is a presence test for a secret the
function treats as optional by design: P1810 ("Alert mail domain") says that on production the
sender skips the whole pass, answering 503 and logging, while the secret is unset, and its
"Before turning alerts on" list keeps alerts off until the founder sets the domain. So the
function is meant to be deployed without the secret. The guard reads that design as a missing
required secret.

**Reproduced 2026-12-11** with `scripts/test-p1834-notify-domain-reads.sh` on `main` at `8e8939fc8`:
`--pin-optional exit 1` naming `required at …/send-message-alerts/index.ts:26`, and the secret
listed on a blocking line (1 passed, 2 failed). The pin scans the whole functions tree, so this is
the only blocking read.

## Invariants

- The notify-domain secret is optional by design (P1815 Resolved Decision 9, P1810): no edge
  function may read it in a form the deploy guard classes `required` or `required-empty`.
  `--pin-optional` enforces this at commit time (P1832).
- Alerts never send from the shared mail domain. On production, an unset or empty notify domain
  skips the pass (503, logged), unchanged.

## Reproduction Steps

1. On `main` at `3ca43610a` or later, run `bash scripts/check-edge-function-secrets.sh --pin-optional`.
2. Observe: `required at .../supabase/functions/send-message-alerts/index.ts:26`, `pin-optional: FAILED`, exit 1.
3. Run `--parse-only` and observe `MAILGUN_DOMAIN_NOTIFY` on the REQUIRED line as well as OPTIONAL.

**Reproduction rate:** 100%

## Expected Behavior

`--pin-optional` passes on `main`, `MAILGUN_DOMAIN_NOTIFY` is listed only as OPTIONAL, and the prod
deploy does not hold `send-message-alerts` on that secret. Its runtime behaviour does not change.

## Actual Behavior

The pin fails, so pre-commit section 4.8 blocks any commit that stages a `supabase/functions/*.ts`
file or the guard script. `/push` step 7 would print `send-message-alerts: not deployed (missing
secret MAILGUN_DOMAIN_NOTIFY)`.

## Affected Files

- `supabase/functions/send-message-alerts/index.ts:26` — the bare presence test.
- `supabase/functions/_shared/email-stop-link.ts` — `domainForClass`, the shared accessor that reads
  the secret with its default written out (P1832). Already in this function's import graph
  through `_shared/message-alert-send.ts` and `_shared/email-helpers.ts`.

## Severity

**High.** Every commit that touches an edge function is blocked on `main` until this is fixed, and
one prod function would stay undeployed.

## Fix Approach

Route the presence test through `domainForClass('notification', '')`: it returns the notify
domain when set and non-empty, and `''` otherwise. So `!domainForClass('notification', '')` is true
exactly when the secret is unset or empty, as `!Deno.env.get(...)` is today. No new env read is
added, and the function keeps one read path for this secret. A test pins the skip-or-proceed
decision for unset, empty and set.

## Acceptance Criteria

- [ ] `bash scripts/check-edge-function-secrets.sh --pin-optional` prints `pin-optional: PASS` on the fix branch, and printed `FAILED` naming `send-message-alerts/index.ts:26` before the fix.
- [ ] `--parse-only` lists `MAILGUN_DOMAIN_NOTIFY` on the OPTIONAL line only.
- [ ] A Deno test shows that on production the pass is skipped when the secret is unset or empty and goes ahead when it is set.
- [ ] `deno check` passes for `send-message-alerts`, and the P1810 and P1832 Deno tests still pass.

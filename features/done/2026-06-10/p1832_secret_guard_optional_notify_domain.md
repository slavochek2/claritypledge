---
status: all-done
type: task
rank: 407
workstream: infrastructure
created_date: '2026-12-11'
tags: [deploy, edge-functions, secrets, email]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 4dc4a315854c2d85044dd75cecd7abc85f75ae61f6f59bae407dab8903b7dffa
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-11
---

# P1832: The secret guard blocks 12 prod functions over a secret that is optional by design

## Problem

**Situation:** `/push` step 7 (`scripts/deploy-prod-functions.sh`, P1732) asks `scripts/check-edge-function-secrets.sh` which secrets each function reads, then holds back any function whose secret is missing on prod. The guard sorts each `Deno.env.get('NAME')` call by what follows it. Nothing after it means `required`. `?? ''` or `?? ""` means `required-empty`, which is treated as required. `??` followed by anything else, a literal or an identifier, means `optional`.

**Complication:** P1815 added `MAILGUN_DOMAIN_NOTIFY` to `supabase/functions/_shared/email-stop-link.ts`. By design it is optional (P1815 Resolved Decision 9). The founder has not set up the notify subdomain, so the secret is unset on prod. The code does fall back at runtime to `defaultDomain`, but it is written in shapes the guard cannot see:
- line 27: `const notify = Deno.env.get(...); if (notify) return notify;`, classed `required`
- line 95: `Deno.env.get(...) ?? ''` inside `.filter(Boolean)`, classed `required-empty`

The deploy on 2026-12-11 therefore refused all 12 functions that import the module: create-and-open-letter, create-and-sign, demo-login, dispatch-event-emails, email-preferences, email-stop, event-email-link, meeting-invite, request-letter-response-signin, send-agreement-emails, send-event-emails and send-letter-emails. Each was reported as `not deployed (missing secret MAILGUN_DOMAIN_NOTIFY)`, and prod runs stale code on those email paths.

**Question:** How do we let this one optional read pass the guard without weakening the guard for any other secret?

> Founder framing, verbatim: *"Do not weaken the guard for any other secret. Add a test where the allowlisted secret is missing and the function still deploys, and an unrelated missing secret still blocks."* And, on the approach: *"add an explicit optional-by-design list in the guard, next to the existing TEST_ONLY_SECRETS, holding only MAILGUN_DOMAIN_NOTIFY. The alternative is a fake default in the code, which I like less. ... test and not just accept."*

## Appetite

Blast radius: normal. The change touches a module imported by 12 email functions, but runtime behaviour stays identical, and the guard's check logic is unchanged. Reversibility: a git revert. Decision density: zero. The founder asked for their lean to be tested rather than accepted, and the review found an approach that satisfies their constraint more literally (below).

## Solution

**Write the two reads in a form that states their real default, so the guard classes them `optional`.** No guard exception is needed.

- `domainForClass`: `return (Deno.env.get('MAILGUN_DOMAIN_NOTIFY') ?? defaultDomain) || defaultDomain;` inside the notification branch.
- `cancelDomainFor`: `[defaultDomain, Deno.env.get('MAILGUN_DOMAIN_NOTIFY') ?? defaultDomain].filter(Boolean)`.

Behaviour is unchanged. Verified by command on 2026-12-11: the parser classes `(get(X) ?? d) || d` as `optional`.
- `domainForClass`: node evaluates `(v ?? 'D') || 'D'` for unset, `''` and `'n.x'` to `D`, `D` and `n.x`, the same as `if (notify)`.
- `cancelDomainFor`: the list becomes `[D, D]`, `[D]` and `[D, n.x]`, where it was `[D]`, `[D]` and `[D, n.x]`. The function only tests membership, so its result is identical.

**What protects what.** The guard's check logic is unchanged. Before this change it already classed `?? <identifier>` as `optional`, so nothing new passes. The guard cannot see the `|| defaultDomain` half. That half is protected by Deno tests on both functions (unset, `''`, set) and by a one-line comment. The comment must not contain the literal `Deno.env.get('MAILGUN_DOMAIN_NOTIFY')`, because the parser does not skip comments.

**Pin it so a later edit cannot regress it silently.** Pre-commit section 4.8 runs whenever any `supabase/functions/**/*.ts` file or the guard is staged. It gains two checks:
- `--self-test` gains an identifier-default fixture (`?? someVar`) that must be classed `optional`, because this fix depends on that parser behaviour. `--self-test` stays hermetic (P834, 2026-04-22).
- A new `--pin-optional` mode scans the repo's real `supabase/functions` tree (or `--scan-dir`): no read of `MAILGUN_DOMAIN_NOTIFY` anywhere may be classed `required` or `required-empty`, and at least one `optional` read must exist. The scan does not depend on which file holds the reads. It fails if the reads are moved into a form the guard blocks or vanish from its view, and the failure names P1815 RD9. It was first written inside `--self-test`; review round 2 moved it out because that broke P834's hermetic canary.

## Alternatives Considered

- **A named exception in the guard, `OPTIONAL_BY_DESIGN_SECRETS` (the brief's lean).** Rejected after review. The skip would work by name for every function, so any future read of `MAILGUN_DOMAIN_NOTIFY` with no fallback would pass silently. Pinning the list's contents in the self-test does not cover that, because the hole lies in the reads, not in the list. Both reviewers rated this HIGH.
- **A fake default (`?? 'x'`) or `?? defaultDomain` alone.** `'x'` is a sentinel, the placeholder that P834 rejected as (d). `?? defaultDomain` alone would make a secret set to `''` the sending domain. The chosen form appends `|| defaultDomain` to close that case, and it uses the real default, not a fake one.
- **Teach the parser that `if (x)` means optional.** Rejected, because a truthiness check on a genuinely required secret would then pass.
- **Set the secret on prod to today's domain.** Rejected as a placeholder (P834 (d)), and it would pre-empt the founder's open decision about the subdomain.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A later edit reverts a read to `if (notify)` and the 12 deploys block again | MITIGATE | `--pin-optional` in pre-commit fails at commit time and names the reason |
| A parser change stops treating `?? identifier` as optional | MITIGATE | The identifier-default fixture in `--self-test` |
| The expression `(x ?? d) \|\| d` looks redundant and gets "simplified" to `x ?? d` | ACCEPT | The guard cannot see this, and no automation runs Deno tests (pre-commit runs only `deno check`; vitest excludes `supabase/functions`), so the Deno `''` case catches it only when run by hand. It matters only if prod's secret were set to an empty string. A code comment states why both halves are needed. The repo-wide gap is filed in the task inbox. |
| `newsletter-subscription` stays undeployed | ACCEPT | Its `GHOST_ADMIN_API_KEY` is genuinely required and is open with the founder |

**Non-Goals**
- Do NOT change the guard's classification or check logic, and add no exception lists.
- Do NOT change sending behaviour; domain selection must be identical.
- Do NOT deploy `newsletter-subscription`.

## Invariants

- An unrelated missing required secret still blocks its function's deploy (P834).

## Done-When

- [x] Deno tests show `domainForClass` and `cancelDomainFor` give identical results for the secret unset, set to `''`, and set to a domain. Evidence: `p1832-notify-domain.test.ts`, 7 cases, written and passed against the OLD code first (7 passed), then the new code (with the P1815 suites: 37 passed, 0 failed).
- [x] `--self-test` (hermetic) and `--pin-optional` pass on the real tree. Evidence: on the unmodified old code (the `if (notify)` form) it exited 1 and named both reads, `required-empty at …/email-stop-link.ts:95` and `required at …:27` (re-shown on `--pin-optional` against a copy of main's file after the move: exit 1, same two lines). After the change `--pin-optional` prints `pin-optional: PASS`, exit 0; `--self-test` passes with the script copied alone to an empty directory; and `--parse-only` lists the secret on the OPTIONAL line only. Its failure path is shown by temporarily mutating the real `email-stop-link.ts` back to the `if (notify)` form, with the non-zero exit and message pasted as evidence (epistemic gate 7).
- [x] `scripts/test-p1732-prod-functions.sh` gains a case: a function whose shared module reads the secret in the new form deploys with the secret missing, while a function missing an unrelated secret is still excluded and named. Runs against the suite's fake `supabase` CLI, with no real deploy. The whole suite passes. Evidence: section 16, which includes a control where a bare read is held and named; `P1732: 240 passed, 0 failed` (review round 3 added 5 assertions for `--pin-optional`'s three outcomes: all reads optional passes; one bare read fails and names file:line; no read fails).

## Deploy

No secret to provision. After ship, `/push` step 7 deploys the 12 functions and leaves `newsletter-subscription` held on `GHOST_ADMIN_API_KEY`.

## Related

- P834: the secret hygiene gate; its 2026-04-22 ruling prefers a real default over `?? ''`
- P1536: the `TEST_ONLY_SECRETS` precedent
- P1732: `/push` step 7 prod function deploy
- P1815: email stops, Resolved Decision 9

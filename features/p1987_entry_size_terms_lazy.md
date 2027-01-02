---
status: ready-for-qa
type: task
rank: 1
workstream: infra
driver: anomaly
intent: cold-start
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [performance, pwa, build]
disclosure: public
pipeline_ran: [create-spec, fix]
---

# P1987: The opening download is over its size limit, so production cannot build

## Problem

`/push` on 2026-12-30 was refused by the required `Vercel` check: Vercel's build failed the P1587 entry-size budget,
"the code every opening downloads is 480.1 KB compressed, over the 480.0 KB limit". The night's work had added about
4 KB (minified) to the opening chunk, most of it the email sign-in hook P1946 moved out of `EventLinkPage`, which is
eager on purpose (an inbox entry point must not wait on a lazy chunk, `App.tsx`).

## Solution

The terms notice banner and the terms dialog, with every terms change's text (`terms-changes.ts`, 7.9 KB minified),
were imported by `TermsAcceptanceGate` and so downloaded by every opening. They render only after `termsPrompt`,
itself loaded on demand (`load-on-demand.ts`), says this person is behind on the terms. They are now `React.lazy`
imports, rendered inside `Suspense` only when a notice or a block is due. The limit is not raised.

## Risks / Non-Goals

- The dialog or banner now appears after one more small download. A failed download leaves the prompt unshown,
  the same as a failed download of `termsPrompt` already does.
- `EventLinkPage` stays eager.

## Done-When

- [x] The opening download is under the limit with room: 474.9 KB locally after, 478.8 KB before, same tree and env.
- [x] `./scripts/typecheck-gate.sh` exit 0.
- [x] Every terms test passes: 11 files, 146 tests (p1177, p1300, p1768, p1893, p1926, p832, terms-notice-banner, p1587, and the 7 files `vitest related` finds).
- [x] `npx eslint` on the changed file is clean.

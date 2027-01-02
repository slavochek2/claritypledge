---
status: all-done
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
pipeline_ran: [create-spec, fix, ship]
completed_at: 2027-01-02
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
itself loaded on demand (`load-on-demand.ts`), says this person is behind on the terms. They now load through the app's
own `deferredPart` (P1917) when a notice or a block is due: a failed download draws nothing and is tried again by
itself. Both are in `FRAME_PART_MODULES`, so the installed app keeps them. The limit is not raised.

## Risks / Non-Goals

- The dialog or banner now appears after one more small download. While that fails, the person uses the app unasked and
  nothing is recorded; it is tried again after 2, 10 and 30 seconds, on reconnect and when the tab is shown. Safari
  keeps a failed download until the page is loaded again, so there the next opening asks.
- A question is shown only to the account it was asked of. The rest of P1931 (a save that outlives the switch) is
  unchanged here.
- `EventLinkPage` stays eager.

## Done-When

- [x] The opening download is under the limit with room: 475.7 KB on main of 2027-01-02, 479.3 KB before (local builds).
- [x] `./scripts/typecheck-gate.sh` exit 0.
- [x] Every terms test passes, with the installed app's file list: 10 files, 152 tests (2027-01-02), 15 of them new (`p1987-terms-popup-download`).
- [x] The built `sw.js` keeps both screens and their shared text (read in the build of 2027-01-02).
- [x] `npx eslint` on the changed file is clean.

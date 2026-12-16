---
status: all-done
type: task
rank: 422
workstream: infrastructure
created_date: '2026-12-16'
tags: [push, deploy, production]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
spec_review_hash: 5fb97b8f4d4b44e1c621696a041e108aa118b56f74adc62e8f67379cb480ab08
spec_review_vendors: [codex, openrouter]
completed_at: 2026-12-16
---

# P1859: After a push, say whether production really updated

Promoted from the task inbox, 2026-12-16.

## Problem

**Situation:** `/push` ends when the code is on `main`. Vercel then builds production by itself.
**Complication:** On 2026-12-15 two production builds failed (P1856), at 15:17 and 17:32 UTC. Nobody was told until the
founder asked the next morning. Previews and GitHub's checks were green, and the scheduled site checks passed because the
previous version was still up and healthy. Two finished features looked released and were not.
**Question:** How does a push tell the founder that production did not update?

> Founder, 2026-12-16, after the push that had not gone live: "just pushed.. check are we doner? anyhting to finialize test kdd ship comit or
> clenaup? can i close this seion?"
> Founder, 2026-12-16, on this fix: "ok then file the fix and i will execute"

`scripts/check-prod-deploy.sh` already answers this for one commit: exit 0 live, 1 failed, 2 not live yet or unknown.
`/push` runs it in step 6 only when a database change must wait for the new version, and in step 2.5 for an overdue one.
Checked on 2026-12-16 against real commits: one of the two failed builds gives 1, the current release gives 0, and an
older release that has been replaced also gives 0.

## Appetite

Blast radius: medium. Every push runs these steps, but the new one only reads, after the push has landed. Reversibility:
high, a git revert. Decision density: zero, the founder approved the fix on 2026-12-16.

## Solution

Change `.claude/commands/slava/build/push.md` (and its generated copy, `./scripts/sync-agent-skills.sh`):

1. **New step between 5 and 6, "Did production update?"** It runs when step 5's output says `Pushed to main.`, whatever
   its exit code. `nothing to push` in that output follows point 4 instead.
   `check-prod-deploy.sh --sha <PUSHED_SHA> --since <PUSH_T0> --wait 900; echo "rc=$?"`, always as a background command:
   the wait is longer than a foreground command may run. Do not start step 6 or 7 until it has ended, and take the result
   from its `rc=` line. `<PUSHED_SHA>` is the full form of the `snapshot <sha>` that `push-docs` printed, because it may
   land an earlier commit than local `HEAD`. Step 5 also prints `PUSH_T0`. Copy both literally, because shell variables do
   not survive between tool calls.
2. **Step 6 uses that result** for `<PUSHED_SHA>`. It does not wait again and no longer re-reads `origin/main`. Its rule
   stays: only exit 0 for the pushed commit allows the database change.
3. **Step 7 stays as it is.** Its own rules decide whether functions deploy; a failed site build does not change them.
4. **Nothing to push (step 1, or step 5 says so):** after the fetch, run the check once on the full `origin/main` sha, without `--since` or
   `--wait`, then step 7, then report. This catches a failure whose session was closed before it could report.
5. **The final report's first line says what happened:**
   - exit 0: "Live on claritypledge.com: <sha>."
   - exit 1: "**NOT live.** The code is on main, but its production build failed." Then the build's own error and a
     proposed fix. The address comes from GitHub: the newest `vercel[bot]` deployment from
     `gh api "repos/<owner>/<repo>/deployments?sha=<sha>&environment=Production"`, then `target_url` of its newest entry
     from `gh api repos/<owner>/<repo>/deployments/<id>/statuses`; the log from `vercel inspect <target_url> --logs`. This
     was run on the failed build on 2026-12-16 and returned its log. If the log cannot be read, say so and give the address.
   - exit 2: "Not confirmed live", with the time waited, if any. Never "failed" and never "live".
   - nothing landed: "Not pushed", with the reason step 5 gave. No check runs.

   After exit 1 or 2, `git fetch origin main`: if the tip has moved, check the new tip once, without `--since` or `--wait`,
   and add its own line: "A newer push took over: <new sha> is live / failed / not confirmed". That result never allows
   step 6.

A failed build never reverts, re-pushes or redeploys anything by itself.

## Alternatives Considered

- **A scheduled GitHub check that raises an alert.** Covers every route to `main`, also when no session is open, but adds
  a workflow and tells the founder later. Take it up if a failure slips past this step.
- **Comparing the live page with the commit.** The page's build mark ignores changes that users do not run, so it cannot
  tell "nothing to change" from "failed". The deployment record can.

## Invariants

- "Live" is said of a commit only on exit 0 for exactly that commit.
- A client-breaking database change is never applied unless that check returned 0 for the pushed commit (P1211).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The session is closed during the wait, so nobody hears until the next `/push` | ACCEPT | Solution 4 shortens the gap. A scheduled check would close it (Alternatives) |
| Each push takes longer to finish | ACCEPT | The wait ends as soon as the build has a result |
| Two pushes land close together and the first build never gets a record | MITIGATE | Solution 5, exit 2 |
| A push through `git-ops.sh ship-to-prod` is not checked | ACCEPT | The next `/push` checks the tip |

**Non-Goals**

- Do NOT change `scripts/check-prod-deploy.sh` or `scripts/git-ops.sh`.
- Do NOT change the push permission, the privacy check or the schema check.
- Do NOT add a scheduled job, an alert or a new secret.

## Done-When

- [x] `push.md` runs the check after every push that lands, whatever step 5's exit code, and once when there is nothing
      to push; step 6 uses its result.
- [x] The check without `--since`, run on `96ee3880c6dd82722e76653624e16e28551f5bce` (a real failed build), leads to the
      "NOT live" report with the size-limit error from its log; run on the live commit it leads to "Live". Both outputs are
      pasted.
- [x] Run on a commit that was never deployed, with a short wait, it leads to "Not confirmed live", not to "failed".
- [x] `scripts/test-check-prod-deploy.sh` and the skill-copy sync check pass.
- [x] One real `/push`, or one run with nothing to push, shows the new first line. `/push` itself still needs the
      founder's word.

**Evidence, 2026-12-16:**

```
check on 96ee3880c: "Production deployment FAILED", rc=1; the log lookup then printed
  P1587 entry size budget: the code every opening downloads is 466.0 KB compressed, over the 460.0 KB limit
check on 98114a12d (live then): "is live on Production.", rc=0
check on 4b133e2dd (never pushed), --wait 5: "not live (state: none), NOT a failure verdict", rc=2
step 5 block with a stub push-docs, zsh and bash: landed (rc 0, 3, 1), nothing to push, red check,
  changed wording (rc 3, rc 0), quoted wording: 16 of 16 as expected
test-check-prod-deploy 11 passed · sync-agent-skills --check: 114 in sync
real /push from another session, 2026-12-16 10:04 UTC: LANDED=yes, PUSHED_SHA=56532db84..., rc=0; background check;
  the report's first line: "Live on claritypledge.com: `56532db84`."
last 60 production deployments: 57 success, 3 failure, 0 inactive
```

## Known Limitations

Found in review, left as they are:

- If `push-docs` is killed, or its wording changes, the agent settles by hand whether the push landed. The text does not
  say to expand the short commit id for the check; the check refuses a short id and never calls it live.
- Step 5 still says to expect `0 0` commits apart, which is not so when commits were deferred to the next push. Older
  than this change.
- The request for `push-on` could get an extra "Not pushed" line above it. True, but not needed there.

## Rollback Strategy

Revert the commit. Nothing is stored and no service is involved.

## Related

P1856 (the failure) · P1211 (the check script, step 6) · P1732 (step 7) · P866 (the site checks in `/ship`)

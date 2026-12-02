---
status: all-done
type: task
rank: 370
workstream: infrastructure
created_date: '2026-12-02'
tags: [kanban, devbox, worktrees, security]
disclosure: public
related: [p1756]
pipeline_ran: [create-spec, dev]
drafted_by: sonnet
exec_model: sonnet
exec_effort: high
driver: heuristic
completed_at: 2026-12-02
---

# P1759: Unified kanban: show cloud-devbox worktrees read-only

Split out of P1756 (always-on cloud devbox), which is in progress and not shippable as a whole. This spec is only the Mac Kanban part of P1756 Phase 3. The `/day-cp` remote holds probe and everything else in P1756 stay there.

## Problem

**Situation:** Mac Kanban lists local git worktrees only. P1756 will run dev sessions on a cloud VM (`cp-devbox`), whose worktrees and specs are invisible to the board.
**Complication:** Showing them means the kanban server reads a remote machine, and the existing local `?worktree=` routes already accept an arbitrary path with only partial containment. Adding a remote source without hardening them would widen an existing filesystem boundary.
**Question:** How does one board show devbox worktrees read-only, without slowing the local board, without any write path to remote data, and without touching anything unless the founder opts in?

> Founder framing, verbatim (recorded in P1756): "Kanban is supposed to give me an overview of what's happening and so on. Like, if I have two links, that's weird."

## Appetite

Blast radius: one tool (`tools/kanban`) plus one new script. The local-route hardening applies to every board user, with or without remote hosts. Reversibility: git revert; the remote part is inert unless `KANBAN_REMOTE_HOSTS` is set. Decision density: zero (all calls made in P1756: single board, read-only, no second board on the VM).

## Solution

Recorded from the P1756 Phase 3 text, not re-decided here.

- Harden the local routes: every `?worktree=` on a GET or PATCH route for features, articles and opportunities is checked against the local `getWorktrees()` list, and resolved roots and files get realpath containment, with or without `?worktree=`. Symlinked spec files are not listed, served or written. `/api/open`'s allowlist is unchanged.
- `GET /api/worktrees` stays local and makes no SSH call.
- Separate opt-in endpoints, driven by `KANBAN_REMOTE_HOSTS`: `GET /api/remote-worktrees`, `GET /api/remote-features?worktree=devbox:w1`, `GET /api/remote-features/:id/content?worktree=devbox:w1`. They call one forced-command collector script (`scripts/devbox/kanban-collector.sh`, grammar `list` | `spec <slot> <pNNNN>`, rejected otherwise; `holds` is not part of this spec, because reading it ran a script out of the writable checkout, and stays with P1756's `/day-cp` probe) through `execFile` with `ConnectTimeout=5`, `--` before the target (which may not start with `-`), a 10s cap, at most 2 concurrent ssh calls per host, shared in-flight requests, a 30s cache for success and failure, a bounded spec cache, `refresh=true` rate-limited to once per 5s per host, and size caps.
- Scan roots and move targets are contained: a `features/` or `.private/features/` directory that resolves outside its checkout is not scanned, a content cache hit is served only after the containment check, and a status move whose destination (`done/`, `archive/`) is a symlink or resolves outside is refused before anything is written.
- Remote text is plain text: every `<`, `>` and backtick is removed server-side, and the dialog shows remote spec bodies in a `<pre>`, not Markdown. A selected remote worktree survives Refresh, a response for a superseded selection is dropped, Content and Pipeline stay on local checkouts, and a 503 on a remote spec reads as offline.
- Remote worktrees get opaque host-qualified IDs (`devbox:w1`, shown `[devbox] w1 · feature/pN`), are read-only in the UI, render as plain text or Markdown without raw HTML, and show an `offline` badge when the host is down.
- Collector trust model (round 3): the trusted worktrees directory is a required install-time constant (`DEVBOX_WORKTREES_DIR`, substituted into the root-owned script; unset or placeholder means exit 2). It is never defaulted under the writable checkout and never realpath-followed: every path component is `lstat`ed and any symlink rejects the call. Only direct `wN` children that are real directories (not symlinks) count as slots. Feature ids are the filename stem, as on the local board, and `spec <slot> <stem>` round-trips them. An oversized list is truncated per worktree with `truncated: true` instead of rejecting the whole response. Frontmatter is parsed only when its closing fence is within the first 200 lines. Dir fds are closed in `finally`.
- Selector and list behaviour (round 3): the worktree selector stays rendered while a remote slot is selected, even if its host is offline or has no slots, so the user can always switch back to local. Selecting a remote slot uses a board-local loading state, not the global one that unmounts selector and nav. Switching to local clears the remote error. The remote Retry button is a primary button. A busy host gate in `list` never marks the host offline: the last good list is served, or status `busy` with a 503 `busy:true` on the features route.
- Rounds 4 to 7 behaviour: remote cards and rows show no Open in VS Code; switching to a remote slot clears the previous cards until the new response lands; the collector and server pass a validated `completed_at`; a truncated remote worktree shows a visible note; a slot removed on an online host is 404 `missing`; `DEVBOX_REPO_DIR` gets the same lstat-every-component check as the trusted dir; the banner shows the server's reason (busy, offline, missing). A refresh refused by the concurrency gate does not start the 5s throttle. The collector's size cap is estimated incrementally and then re-measured for real, so it never exits 3 unless even an empty list is over the cap. Manual Refresh awaits the features refresh before the remote worktree list, and skips the local inbox on a remote board. The local inbox column is hidden on a remote board.
- Remote selection is a Board/Focus concept only: on any other page (Content, Pipeline, Day, Analytics) a remote selection is reset to the local current worktree without the global full-screen loading (and no-ops until worktrees are populated), the remote optgroup is not rendered, and the remote error, loading and truncated banners render only on Board/Focus.
- The browser polls remote worktrees only while the tab is visible (metered-services Rule 3). The polling rule lives in `src/lib/remotePolling.ts` so it is unit-tested without a browser.

## Invariants

- With `KANBAN_REMOTE_HOSTS` unset or holding no valid host, the feature is a no-op: no `ssh` process is ever spawned.
- `GET /api/worktrees` and `/api/open` behave identically with and without remote hosts configured.
- No local write route accepts a remote ID; no write route exists for remote data.
- Remote text is untrusted: sanitized on the server, rendered without raw HTML.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| `?worktree=` traversal, out-of-root writes, remote shell injection | MITIGATE | Allowlist plus realpath containment, fixed grammar plus `execFile`, security tests below |
| Remote host stopped or hanging stalls the board | MITIGATE | 5s connect, 10s cap, 30s failure cache, separate endpoint |
| Hostile remote frontmatter or branch names | MITIGATE | Server sanitization, tested |
| Local hardening changes behaviour for existing users (symlinked specs disappear from the board) | ACCEPT | A symlinked spec escaping the checkout is the case being closed |
| The kanban UI tests are source-structure regex checks in a node env (no DOM, no browser run), so real rendering and page-switch flows are unproven | ACCEPT | Known limit (review finding accepted); a browser or Playwright pass is a `[post-deploy]` check |
| No real devbox was used, and the installer substitution of `@@TRUSTED_WORKTREES_DIR@@` into the root-owned collector is unwritten | DEFER | Owned by P1756 provisioning; the collector fails closed (exit 2) while the placeholder is unsubstituted |
| The collector is tested only for grammar and `list` on a non-git root, not against a live devbox | DEFER | Unblocked by P1756 provisioning the host and its `authorized_keys` entry |

**Non-Goals**
- Do NOT touch the P1756 spec, its worktree, `scripts/devbox/` other than `kanban-collector.sh`, or `/day-cp`.
- Do NOT add any write, open or run action for remote worktrees.
- Do NOT run a second Kanban on the devbox.
- Do NOT provision the VM, the SSH key or the installed collector (P1756).

## Done-When

- [x] `GET /api/worktrees` stays local and fast and spawns no `ssh`, even with an unreachable host configured; `/api/open` answers identically with and without `KANBAN_REMOTE_HOSTS` (same status and body for an allowed path, `devbox:w1`, `remote://` and an outside path).
- [x] Local feature, article and opportunity routes enforce realpath containment with and without `?worktree=`: symlinked specs and symlinked directories are not listed or served, and a write through a symlink changes nothing; remote IDs (`devbox:w1`) get 403 on every GET and PATCH route and on `POST /api/open`.
- [x] The collector rejects every hostile `SSH_ORIGINAL_COMMAND` in the test list (metacharacters, newlines, path segments, bad slot or id, extra arguments, empty) with exit 2 and runs nothing.
- [x] Hostile remote payloads (HTML including unclosed and nested tags, tabs, newlines, `$(...)` in titles, tags, frontmatter, branch) come back with no `<` or `>` left.
- [x] A `KANBAN_REMOTE_HOSTS` target starting with `-` is rejected, and `--` precedes the target in the ssh argv.
- [x] Per host, never more than 2 ssh calls at once; repeated `refresh=true` and repeated failing spec fetches reach ssh at most once per window; the spec cache stays at or under 100 entries.
- [x] A symlinked scan root (main `features/`-style root, private archive, a worktree's `features/`) lists nothing; a swapped-in symlink is refused even when the content was cached (feature, private spec, article); a move into a symlinked `done/` is refused with nothing written; opportunities, articles and features each refuse symlinks on list, content and PATCH.
- [x] The collector refuses `holds` and runs neither git nor any script from the checkout (a planted `core.fsmonitor`, hook and a `git` on PATH never execute), reads worktrees from `.git/worktrees/*` files only and ignores any whose path is not a direct `wN` child of its fixed trusted directory, and reads every file through an `O_NOFOLLOW` fd with `fstat` (a FIFO or symlink named like a spec is skipped without blocking). Its scope is top level plus first-level `done/` and `archive/`; dated sprint folders are not listed (documented in the script header).
- [x] Remote cards cannot be dragged or moved (board card, focus row, drop handler); a remote board failure is an inline banner with a manual Retry, never the whole-app error page; the dialog resets on a card switch and drops stale responses; busy, missing and offline read differently; non-finite ranks fall back per feature; remote bodies and nested frontmatter are sanitized server-side; local reads, writes and moves go through the validated real path with `O_NOFOLLOW` and an identity re-check (ancestor-directory swaps are narrowed, not eliminated, because Node has no `openat`).
- [x] Selection and dialog behaviour (refresh keeps a remote selection, stale responses ignored, Content and Pipeline stay local, offline message, remote read-only note) is covered by unit tests on the extracted logic.
- [x] A hidden tab makes zero remote requests, and polling resumes on becoming visible and stops on cleanup.
- [x] With the real `ssh` path (fake `ssh` that hangs), `GET /api/remote-worktrees` reports `offline` within 10s while `GET /api/worktrees` stays fast. Online worktrees show read-only with a `[devbox]` label.
- [x] With `KANBAN_REMOTE_HOSTS` unset, `GET /api/remote-worktrees` returns `{hosts: []}` and no `ssh` is spawned.
- [x] The kanban Vitest suite passes. (2026-12-02: 1116 of 1117; the one failure, p645 in api.test.ts, fails identically on main because agent worktrees exist on this machine.)

## Post-deploy checks

Not part of Done-When: these need the real host that P1756 (feature/p1756-isolated-cloud-devbox) provisions.

- [ ] `[post-deploy]` Live check against the real `cp-devbox` once P1756 provisions it: remote worktrees list read-only with a `[devbox]` label, and a spec body opens.

## Cost Budget

No billed unit. Reads go over SSH to a VM P1756 already budgets, so this adds no spend. The load bound, from P1756's budget: `1 list route x 2 per min x 60 = 120 probes/h` while a tab is visible, `0` while hidden (Rule 3), plus on-demand spec opens. The 30s cache and shared in-flight request cap it.

## Related

- P1756 (feature/p1756-isolated-cloud-devbox) (predecessor; provisions the host, key and collector install)

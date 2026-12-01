---
status: all-done
type: task
rank: 373
workstream: keyring
created_date: '2026-12-01'
tags: [credentials, keyring, attribution, security]
disclosure: public
related: [p1239, p1330, p1261, p1444]
pipeline_ran: [create-spec, dev, ship]
drafted_by: gemini
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 9dd85e22b8b2bc1870e51c598bda57fae1b3472c45cd871ef8b3e00392806efd
spec_review_vendors: [codex, gemini]
completed_at: 2026-12-01
---

# P1754: Persistent OS context HUD and harness-agnostic attribution for Keychain prompts

## Problem

**Situation:** Under P1239, every read of a locked credential (and every P1444 gate-override approval) triggers a macOS Keychain authorization modal via `scripts/lib/keychain.py`. P1330 added attribution by parsing Claude Code's session JSONL (`CLAUDE_CODE_SESSION_ID`), ringing BEL (`\a`) on the first ancestor TTY so Ghostty marked the asking tab with 🔔, and firing a transient `osascript` notification banner.

**Complication:** Moving to Paseo with multiple harnesses and models (`omp`, Claude Code, Codex, raw scripts) broke P1330's attribution and exposed deeper defects:
1. **No TTY, no Ghostty bell:** Under Paseo, the process tree (`Python` → `bun omp --mode rpc-ui` → `Paseo Daemon` → `Paseo Supervisor`) has `tty=??` at every ancestor, so `_agent_tty()` (`scripts/lib/keychain.py:300-320`) returns `None`.
2. **Claude-Code-only session lookup:** `_request_context()` (`scripts/lib/keychain.py:232`) reads only `CLAUDE_CODE_SESSION_ID`, so every non-Claude-Code request writes `session=not-a-claude-session | title=` into `.private/logs/keyring-requests.log` and stderr even when `PASEO_AGENT_ID` (with `~/.paseo/agents/*/<id>.json` carrying `title`, `provider`, `config.model`) or `PI_SESSION_FILE` is present.
3. **Blind Keychain modal + vanishing banner:** `scripts/lib/keychain.py:133` passes a static `b"cp-keyring"` descriptor to `SecAccessCreate` (so the native dialog does not differentiate keys on its own), and the executable is always `Python`. Meanwhile `osascript display notification` banners vanish after seconds or are silenced under Focus/DND, leaving a detached modal with no session, harness, command, or reason — and concurrent cooperating requests collide ambiguously.
4. **Noisy caller bug:** `scripts/read-ops-email.mjs` reads `.env.local` at line 21 and calls `keyringGet(...)` at line 33 at module top-level before parsing `process.argv` (line 35) and without passing a reason — so `--help` either crashes on missing `.env.local` or triggers an unexplained Keychain modal (observed in `.private/logs/keyring-requests.log` on 2026-12-01).

**Question:** How do we make every Keychain prompt triggered by cooperating callers self-sufficient to approve or deny at a glance — showing key name, harness/model/session, repo/branch, sanitized caller operation, and claimed reason — in a way that is harness-agnostic, model-agnostic, and session-agnostic without weakening P1239's per-access OS Keychain gate?

> Founder framing, verbatim (2026-12-01): *"now when Keychain is triggered, I have no ability even to track why and which session triggered it and why and how it's needed... now we have multiple harnesses, multiple models, multiple reasons. But the prompt is always the same... So it is harness agnostic, model agnostic, session agnostic, and so I can easily see. And I can immediately decide, approve or not approve... when I see this keychain thing, I don't even know what they access, by the way."*

## Appetite

- **Blast radius:** high — touches `scripts/lib/keychain.py`, the P1239 per-access credential gate used by all prod writes, deploys, smoke tests, ops email, and P1444 gate overrides.
- **Reversibility:** high — pure local script/helper change (`git revert`); zero Keychain ACL changes, zero re-enrollment of existing items, zero database or remote infrastructure changes.
- **Decision density:** zero — founder selected Option 1 (persistent OS Context HUD + serialized cooperating lookups + harness-agnostic attribution) over Option 0, Option 2, and Option 3.

## Invariants

- **P1239 per-access empty-ACL gate is untouched.** Every locked item keeps its existing empty trusted-application ACL (`./scripts/keyring.sh verify` exits 0). No time window, no agent-writable flag file, no trusted helper binary holding standing Keychain access (preserves P1239 and P1261 rejection ruling, 2026-09-07).
- **No env-var auth-bypass hooks.** `scripts/lib/keychain.py` MUST NEVER accept an environment variable or CLI flag that skips or mocks `SecKeychainFindGenericPassword`. Automated tests inject lookup callables strictly via in-process Python imports.
- **Attribution failure MUST NEVER block or weaken a credential read or approval.** If the HUD binary is missing, stale, crashes, runs headless (no WindowServer / SSH), or the lock directory cannot be opened, `keychain.py` falls back immediately to stderr + `osascript` notification, proceeds to `SecKeychainFindGenericPassword`, and still fails closed on Deny/error.
- **Secrets NEVER enter the HUD, lockfile, notification, stderr, or request log.** Decrypted values stay strictly on `keychain.py` stdout/stdin per P1239. Caller command metadata is sanitized (executable basename + script filename + allowlisted flag tokens only — never raw arbitrary `argv` values or inline script bodies).
- **Honest trust boundary (P1330 ruling, 2026-09-17).** The HUD is **advisory request context for cooperating callers**, NOT an OS-authenticated link to `SecurityAgent`: any arbitrary code executing as `$USER` shares the same WindowServer session and could draw its own window or call Security.framework directly. Visually separate process/repo context collected by `keychain.py` from caller-supplied fields (`KEYRING_REASON`, session title), label the card **"Request context (advisory)"**, and do NOT infer a prod/test tier badge from key-name prefixes (P1330 ruling, 2026-09-17: some prod keys lack a `PROD_` prefix).
- **Single-click approval preserved.** The HUD is a non-activating accessory panel, never an extra confirmation click ahead of the macOS Keychain modal.
- **Public repo hygiene (`.claude/rules/credentials.md`).** Specs, docs, commit messages, and new tests/comments do not enumerate or name real locked credential identifiers from `.private/docs/keyring-critical.txt` (existing consumer scripts such as `scripts/read-ops-email.mjs` retain their existing call site).

## Solution

Replace transient, Ghostty/Claude-Code-only attribution with an **OS-level, harness-agnostic advisory Context HUD serialized across cooperating `keychain.py` lookups**, covering all entry points, harnesses, and surfaces:

- **Entry points covered:** both `cmd_get` (all `keyring.sh` / `keyring.mjs` / `keyring.py` consumers) and `cmd_approval_get` (P1444 gate overrides) in `scripts/lib/keychain.py`.
- **Harnesses / sessions covered:** Paseo-hosted agents (`omp`, Claude Code, Codex, or any future Paseo provider), standalone `omp`, standalone Claude Code, Codex CLI, Gemini CLI, Ghostty / terminal / tmux, raw shell scripts / scheduled jobs, and any unknown future harness (always falls back to OS process ancestry; never writes `"not-a-claude-session"` when a harness/host is identifiable).
- **Surfaces updated:** live floating OS Context HUD, stderr announcement, `.private/logs/keyring-requests.log`, and `./scripts/keyring.sh requests`.

### 1. Harness-agnostic, bounded, sanitized request context (`scripts/lib/keychain.py`)

Keep total attribution collection within a strict wall-clock budget (≤1.5s) and collect two clearly separated layers:

- **Process & repo context (derived by `keychain.py` from OS state):**
  - `key`: key name stripped from `service` (or `gate-override-approval` for P1444).
  - **Single-pass process ancestry:** run **one** `ps -axo pid=,ppid=,tty=,comm=,args=` call (instead of 12 sequential `ps` subprocesses) and walk up to 12 hops in Python memory to extract:
    - `ancestry`: compact executable chain (e.g., `node ← omp ← Paseo Daemon`, `bash ← claude ← Ghostty`).
    - `agent_tty`: first ancestor `ttys*` when present (preserving Ghostty/terminal `_ring_tab` as a bonus signal).
    - `caller`: **sanitized operation label** — executable basename + script filename + allowlisted non-value flag names (e.g., `node read-ops-email.mjs --unread`, `bash deploy-prod-functions.sh`), never raw inline script bodies or arbitrary flag values that might hold non-locked tokens.
  - `cwd` and `branch` (plus worktree slot `wN` when applicable).
- **Harness-enriched & caller-claimed context (read-only local file adapters, NO caller-controlled subprocess execution):**
  - **Paseo adapter (local file only — NEVER execute caller-supplied `PASEO_CLI`):** when `PASEO_AGENT_ID` matches `^[A-Za-z0-9._-]+$`, scan `~/.paseo/agents/*/<PASEO_AGENT_ID>.json` (verified `realpath` contained under `~/.paseo/agents/`, `S_ISREG`, `O_NOFOLLOW`, bounded read ≤64 KB) and extract `title`, `provider`, and `config.model` (schema verified live on this workstation).
  - **omp adapter (standalone):** when `PI_SESSION_FILE` is set and Paseo did not supply a title, verify `realpath` is contained under `~/.omp/agent/sessions/`, `S_ISREG`, `O_NOFOLLOW`, and read at most the first 4 KB to extract the `{"type":"title",...}` header.
  - **Claude Code adapter (standalone):** preserve `~/.claude/projects/*/<CLAUDE_CODE_SESSION_ID>.jsonl` title lookup with `realpath` containment under `~/.claude/projects/`, `S_ISREG`, and bounded read.
  - **Generic fallback:** when no adapter matches, derive a readable source label from process ancestry + branch/tty (e.g., `codex · main`, `shell · ttys004`) instead of `"not-a-claude-session"`.
  - **Claimed reason:** explicit `reason` argument or `KEYRING_REASON`; missing reason is recorded and visually flagged as `(no reason given)`.
  - All new log fields (`harness`, `model`, `ancestry`) pass through `clean()` (stripping control characters and `|`) and preserve backward compatibility with historical `.private/logs/keyring-requests.log` lines.

### 2. Pre-flight check & cooperating-caller serialization (`fcntl.flock`)

1. **Log & stderr first, pre-flight existence check before HUD/lock:**
   - Record the request to stderr and `.private/logs/keyring-requests.log` (preserving auditability and `scripts/keyring-selftest.sh` test `[11]`, which asserts missing-key calls still announce to stderr and the log).
   - Call `_find(service, want_password=False)` (never decrypts, never prompts). If `ERR_ITEM_NOT_FOUND`, return exit `1` immediately **without** acquiring the prompt lock, launching the HUD, or ringing BEL — preventing fake HUD flashes for unenrolled keys.
2. **One canonical per-user lockfile:**
   - Use `~/.cache/cp-keyring/prompt.lock` (never switching between `.private/` and `TMPDIR`, so all checkouts, worktrees, and non-git `cwd`s share one lock).
   - Ensure `~/.cache/cp-keyring` is created `0700`, verified `st_uid == os.getuid()`, not a symlink (`O_NOFOLLOW`), and keep the lockfile inode in place (never unlink while held).
   - Acquire via Python's built-in `fcntl.flock(2)` (note: `docs/decisions.md` records `flock(1)` shell CLI is absent on stock macOS; Python `fcntl.flock` calls BSD `flock(2)` directly).
   - Enforce `close_fds=True` on **every** subprocess spawned while the lock is held (including HUD helper and any `osascript` fallback) so no background child inherits the lock FD.
   - **Bounded wait & failure semantics:**
     - If the lock directory/file fails verification or cannot be opened → log a stderr warning and proceed directly to bare `SecKeychainFindGenericPassword` (fail-open on attribution).
     - Poll `LOCK_EX | LOCK_NB` up to a bounded wait (e.g. 120s). If still busy past timeout → write a stderr note (`lock_timeout`) and proceed directly to `SecKeychainFindGenericPassword` so a stalled caller cannot permanently block legitimate work.
   - **Scope of guarantee:** serializes cooperating `keychain.py` callers; does not intercept unrelated macOS Keychain prompts from outside `keychain.py`.

### 3. Pre-built, non-activating OS Context HUD (Swift/AppKit `NSPanel`)

Keep compilation **out of the hot read path** so a Keychain prompt never stalls on cold `swiftc` compilation or triggers an Xcode Command Line Tools dialog:

- **Explicit build step:** Add `./scripts/keyring.sh hud-build` (idempotent: checks SHA-256 of the Swift source against `~/.cache/cp-keyring/hud.sha256`, compiles with `/usr/bin/swiftc` to a temp binary in `~/.cache/cp-keyring/`, and atomically installs via `os.replace` with `0700` permissions).
- **Hot read path:** `keychain.py` executes `~/.cache/cp-keyring/hud` ONLY if the binary exists, is user-owned/non-writable by group/other, and matches the current Swift source hash. If missing, stale, or failing to launch/ready within 1s, `keychain.py` prints a one-line stderr hint (`run ./scripts/keyring.sh hud-build`) and falls back immediately to `osascript` notification + Keychain read.
- **AppKit behavior (measured live in Done-When):**
  - Calls `NSApp.setActivationPolicy(.accessory)` **before** window creation so it never bounces in the Dock, never activates the menu bar, and never steals keyboard focus from `SecurityAgent`.
  - Uses a non-activating `NSPanel` (`.nonactivatingPanel`, `.canJoinAllSpaces`, `.fullScreenAuxiliary`) at `.statusBar` or `.popUpMenu` window level (above `.floating`, which `SecurityAgent` can occlude), anchored near the top edge of `NSScreen.main?.visibleFrame` with bounded height and line clamping so it stays clear of center-screen dialogs on 13"/14" screens.
  - **Card layout (readable in <2 seconds):**
    - Banner label: **Request context (advisory)** + prominent **KEY NAME** (e.g. `EXAMPLE_LOCKED_KEY` or `GATE OVERRIDE APPROVAL`) + reminder: *"Allow (never Always Allow) in the macOS dialog only if you expect this request."*
    - **Process / repo (collected by keychain.py):** Ancestry chain · Repo/worktree & branch · Sanitized caller operation
    - **Claimed (session / caller):** Harness + model + session title (when resolved) · Claimed reason (amber/red highlight if `(no reason given)`)
  - **Readiness, reap, and orphan protection:**
    - Receives non-secret JSON on stdin (kept open as a liveness pipe) and prints `READY\n` on stdout once ordered front (`keychain.py` waits ≤1s for `READY` before calling `SecKeychainFindGenericPassword`).
    - On normal completion (Allow, Deny, or error), `keychain.py` closes stdin, sends `SIGTERM`, and **reaps the HUD process** (`wait(timeout=1)`, else `SIGKILL` + `wait()`) **before** releasing `fcntl.flock`.
    - For crash/`SIGKILL` of `keychain.py`, the HUD exits on **both** stdin pipe EOF (`DispatchSource.makeReadSource`) and a 250ms parent-PID check (`getppid() != initialPpid`).

### 4. Caller & log-viewer hygiene fixes

- **`scripts/read-ops-email.mjs`:** Parse `process.argv` (`--help` / `-h` and invalid flags) at the **very top of the file**, before `readFileSync('.env.local')` (line 21) AND before `keyringGet(...)` (line 33). Pass a descriptive default reason to `keyringGet` (`process.env.KEYRING_REASON || 'read ops mailbox via read-ops-email.mjs'`, verified supported by `scripts/lib/keyring.mjs:20`).
- **`scripts/lib/keyring-requests.py`:** Render resolved harness/session titles cleanly across both legacy and new `.private/logs/keyring-requests.log` rows, and collapse consecutive identical requests by **full identity** before truncating columns for display (fixing the existing prefix-collision grouping defect on lines 77–88).

## Alternatives Considered

### Option 0 — Patch `_request_context()` + `osascript` notification + `SecAccessCreate` descriptor only (Rejected)
- **What it was:** Add Paseo/omp adapters to `keychain.py`, keep `osascript display notification`, and re-enroll locked items with per-key `SecAccessCreate` descriptors.
- **Why rejected (user outcome + correctness):** macOS notification banners disappear after ~5 seconds and are suppressed by Focus/DND while the Keychain modal waits indefinitely. Returning from another window still leaves a blind modal with no session, harness, command, or reason. Concurrent requests collide ambiguously, and changing `SecAccessCreate` descriptors on existing items requires re-enrolling every locked key from the password manager.

### Option 2 — Two-step blocking dialog (native confirmation dialog → then Keychain modal) (Rejected)
- **What it was:** Show a blocking `osascript display dialog` (or `NSAlert`) with context and Deny/Proceed buttons before calling `SecKeychainFindGenericPassword`.
- **Why rejected (user outcome + security):** Doubles clicks on every legitimate read (Confirm → Keychain Allow), increasing approval fatigue and raising the chance of reflexively clicking "Always Allow." Adds no security boundary over Option 1 while strictly worsening UX.

### Option 3 — Local Touch ID Broker (`LAContext` + self-signed root-owned helper) (Deferred / Not chosen now)
- **What it was:** Build a root-owned signed macOS binary trusted as the sole application on Keychain items (or Data Protection Keychain biometric items), showing one unified Touch ID prompt whose `localizedReason` carries full context — eliminating both the `Python` label and the "Always Allow" button.
- **Why rejected for now (security + stability + runtime complexity):** Shifts the trust boundary from "no app trusted" (OS-enforced empty ACL) to "a custom helper binary is trusted by Keychain." This workstation currently has `0` code-signing identities (`security find-identity -v -p codesigning`), requiring a local self-signed code-signing certificate lifecycle, root-owned install path (`/usr/local/libexec/...`), ACL migration across all locked keys, and rewriting `keyring.sh verify`. Remains a separate future option if the Keychain password/"Always Allow" UX itself becomes unacceptable.

### Option 4 — Password-manager CLI (`op` / vault CLI) (Rejected)
- **Why rejected (security — prior ruling):** `docs/technical/credential-keyring.md` rejects unlocking a password-manager CLI session because an unlocked vault exposes all credentials to every process running as the founder, breaking per-key/per-access isolation.

### Option 5 — Paseo-only UI plugin / approval hook (Rejected)
- **Why rejected (user outcome — violates harness-agnostic goal):** Repeats P1330's Ghostty/Claude-Code coupling at a new host. Fails for standalone `omp`, Claude Code in terminal, Codex CLI, Gemini CLI, or direct script runs.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| HUD binary unbuilt, stale, or crashes in headless/SSH sessions | MITIGATE | Never compile in hot read path; catch all HUD errors/timeouts (≤1s ready), print `hud-build` hint to stderr, fall back to `osascript` notification, and proceed to Keychain read |
| HUD steals keyboard focus from `SecurityAgent` or gets occluded on small/multi/fullscreen displays | MITIGATE | `setActivationPolicy(.accessory)`, `.nonactivatingPanel`, `.statusBar`/`.popUpMenu` level, `.canJoinAllSpaces` + `.fullScreenAuxiliary`, top-of-`visibleFrame` bounded layout; verified live across displays, Spaces, and fullscreen on disposable items |
| Orphaned HUD window or leaked lock FD on crash/`SIGKILL` | MITIGATE | `close_fds=True` on all children inside lock, stdin pipe EOF + `getppid() != initialPpid` (250ms) exit watchdog, explicit reap before normal unlock, bounded lock wait (120s) |
| Malformed/huge/FIFO session file or hung adapter stalls prompt | MITIGATE | Strict root containment (`realpath` + `commonpath`), `S_ISREG` + `O_NOFOLLOW`, hard byte caps (≤64 KB Paseo, ≤4 KB omp), zero caller-env executable invocations, ≤1.5s total attribution budget |
| Same-UID arbitrary code spoofs HUD window or bypasses `keychain.py` | ACCEPT | Inherent to unprivileged same-UID macOS desktop; documented honestly by labeling HUD "Request context (advisory)" and keeping P1239 empty-ACL Keychain as the sole security gate |
| Apple's native Keychain modal still says `Python` and `cp-keyring` | ACCEPT | Changing `SecAccessCreate` descriptor is excluded from this spec to avoid unproven ACL drift on existing items; the paired HUD displays the key name prominently |

**Non-Goals**
- Do NOT change `_empty_access()` / `SecAccessCreate` descriptors or touch existing Keychain items' ACLs.
- Do NOT introduce a persistent background daemon, socket server, or secret-holding broker (P1261).
- Do NOT add dynamic `+N queued` live IPC updates to the HUD.
- Do NOT replace the macOS Keychain prompt with Touch ID or `LAContext` (Option 3).
- Do NOT add Paseo-specific plugins or execute paths from caller-controlled env vars (`PASEO_CLI`).
- Do NOT add any env-var auth-bypass hook to `keychain.py`.
- Do NOT weaken or bypass `./scripts/keyring.sh verify`, P1239 fail-closed behavior, or xtrace secret guards.

## Rollback Strategy

Pure local revert: `git revert` the feature commit and remove `~/.cache/cp-keyring/`. Existing Keychain items, ACLs, `.private/docs/keyring-critical.txt`, and `keyring.sh verify` are untouched and continue working identically on the prior `scripts/lib/keychain.py`.

## Done-When

- [x] **Live measured HUD proof (disposable items, Paseo + `omp`):** After `./scripts/keyring.sh hud-build`, reading a disposable locked Keychain item from a Paseo + `omp` session displays the advisory Context HUD alongside the macOS Keychain modal showing key name, process/repo context, Paseo title + provider/model, and claimed reason — verified for **both** Allow and Deny, keyboard focus remaining on `SecurityAgent`, top-of-screen visibility without occlusion across normal Space, fullscreen Space, and secondary display (if attached), and HUD disappearing within 1 second of Allow/Deny. Also record behavior when a nonexistent key is requested (no HUD flash, stderr + log still recorded, exit 1).
- [x] **Harness-agnostic & safe-adapter proof:** Automated Python tests verify `_request_context()` using fixtures shaped from real local files across: (1) Paseo (`~/.paseo/agents/*/<id>.json`), (2) standalone `omp` (`~/.omp/agent/sessions/`), (3) standalone Claude Code (`~/.claude/projects/`), (4) unknown/raw shell fallback (never `not-a-claude-session`), and (5) adversarial inputs (path traversal `../`, symlink outside root, FIFO/missing/malformed JSON, hung source) — all completing within the attribution budget without executing any env-specified binary.
- [x] **Cooperating-caller serialization & crash-reap proof:** Automated Python test (importing `keychain` in-process with an injected lookup callable — zero env-var bypass flags) runs two overlapping lookups via `multiprocessing` against a temp canonical lock path and verifies: (1) mutual exclusion + clean HUD reap before unlock on normal exit, (2) `close_fds=True` prevents child FD lock leakage, (3) `SIGKILL` of the lock holder releases the lock and triggers HUD exit via stdin EOF / `getppid() != initialPpid` so the second caller proceeds cleanly with no orphan HUD process, and (4) lock timeout / unreadable lock dir falls back without deadlocking.
- [x] **Cache-miss, compiler-failure & headless resilience proof:** Automated tests verify that missing HUD binary, stale source hash, broken/failing HUD executable, or non-windowed run prints the stderr hint, falls back to notification/stderr, and still reaches the Keychain lookup cleanly (with zero `swiftc` invocation inside `cmd_get`). Separate test verifies `./scripts/keyring.sh hud-build` is idempotent and fails cleanly when compiler fails without corrupting an existing cached binary.
- [x] **No-secret-leak & command-sanitization proof:** Automated test places distinct canary strings in (a) decrypted value, (b) parent inline-script/flag arguments, (c) `KEYRING_REASON`, and (d) session title, and verifies: decrypted canary never appears in HUD JSON, lockfile, stderr, or request log; raw parent inline-script/argument canary is stripped by command sanitization; and control chars / `|` in claimed fields cannot forge log lines or fields.
- [x] **P1444 behavioral proof:** Automated tests exercising `cmd_approval_get` (and existing `scripts/test-p1444-closure-gate.sh`) verify: Allow with non-empty value exits 0 with empty stdout; Deny / framework error exits non-zero with empty stdout; empty decrypted value is refused (exit 3); pre/post ACL checks remain intact; and `cmd_approval_get` uses the serialized HUD + attribution path.
- [x] **Caller hygiene proof (`scripts/read-ops-email.mjs`):** Automated tests with **no `.env.local`** and a failing keyring stub confirm `node scripts/read-ops-email.mjs --help`, `-h`, and invalid flags exit cleanly with zero Keychain calls and zero request-log writes; normal invocations preserve caller `KEYRING_REASON` or pass a non-empty default reason.
- [x] **Request log CLI & backward compatibility proof:** Automated tests verify `./scripts/keyring.sh requests` (`scripts/lib/keyring-requests.py`) renders mixed historical (pre-P1754) and new log lines cleanly and collapses consecutive duplicates by full identity before truncating display columns.
- [x] **Existing security suite intact:** `./scripts/keyring-selftest.sh` passes 100% (including test `[11]`) and `./scripts/keyring.sh verify` exits 0 on all enrolled keys.

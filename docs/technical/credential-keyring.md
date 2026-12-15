# The credential keyring — the locked half of `.env.local`

**Spec:** [P1239](../../features/p1239_encrypt_the_critical_credential_half_with_per_access_unlock.md)

`.env.local` holds every credential this repo uses in plaintext, readable by any
process running as the founder — including an agent with a shell. The keys whose
loss is not recoverable by rotation alone are additionally stored in the macOS
login keychain, in items that trust **no application at all**. macOS therefore
demands a human answer on every read.

There is no unlock command, no alias to remember and no window to display. The
dialog appears when a key is read and does not otherwise exist.

## The grant is per-key and per-access

Each critical key is its own keychain item with its own ACL. A script asking for
`OPS_EMAIL_PASSWORD` raises a dialog naming that key, gets that key, and cannot
read any other. Two reads of the *same* key raise two dialogs. Nothing is ever
unlocked "for a while" and nothing is unlocked as a set.

This is the deliberate difference from `push-on` / `~/.push-enabled`, which is a
time-windowed flag answering *"may the agent push at some point in the next N
minutes?"*. This answers *"may this program read this one key, right now?"*.
They do not chain and must not be merged — see P1239 § Integration.

## Using it

Bash:

```bash
source "$(git rev-parse --show-toplevel)/scripts/keyring.sh"
keyring_require PROD_EXAMPLE_KEY
# $PROD_EXAMPLE_KEY is exported — or we already exited non-zero
```

Node:

```js
import { keyringGet } from './lib/keyring.mjs';
const pass = keyringGet('OPS_EXAMPLE_PASSWORD');   // throws if declined
```

A credential that lives in a **different** env file is enrolled under its own name, so two copies
that share a variable name stay two items (`add` replaces an item of the same name):

```bash
./scripts/keyring.sh enroll-from .env.prod SOURCE_VAR LOCKED_NAME   # LOCKED_NAME must be registered
```

Both fail closed: a declined dialog or an unenrolled key stops the caller with a
non-zero exit and a message naming what to do. Neither falls back to the
plaintext copy, and neither proceeds with an empty value.

## Commands

| Command | What it does | Prompts? |
|---|---|---|
| `./scripts/keyring.sh status` | enrolled / not enrolled, per registered key | no |
| `./scripts/keyring.sh verify` | **is the gate still real?** — see below | no |
| `./scripts/keyring.sh enroll [KEY...]` | copy key(s) from `.env.local` into the keychain | no |
| `./scripts/keyring.sh withdraw KEY` | remove one key from the keychain | no |
| `./scripts/keyring.sh hud-build` | build/refresh the cached macOS advisory Context HUD (P1754) | no |
| `./scripts/keyring-selftest.sh` | 19 non-interactive checks | no |
| `./scripts/keyring-gate-proof.sh [KEY]` | interactive Allow/Allow/Deny proof | **yes, 3** |

The registered set lives in `.private/docs/keyring-critical.txt`, which is **gitignored on
purpose**: it names, in one place, exactly which credentials are worth stealing, and the plaintext
copies still exist. The public repo carries only
[`scripts/keyring-critical.txt.example`](../../scripts/keyring-critical.txt.example) — categories,
no names. Values appear in neither.

`keyring.sh` resolves the private path through git's common directory, so it is found identically
from the main checkout and from any worktree (worktrees do not get `.private/`). Override with
`KEYRING_REGISTRY=/some/path` if you need to.

## Knowing who is asking

The macOS dialog can only say *"Python wants to use your confidential information
stored in cp.keyring.X"*. It cannot name the session, the task, or the reason — and an
approval you cannot attribute is one you cannot answer correctly: you either wave it
through or block real work.

So every read announces itself **before** the dialog appears:

- a persistent, non-activating macOS advisory Context HUD (`~/.cache/cp-keyring/hud`, built via `./scripts/keyring.sh hud-build`), serialized across cooperating callers via `~/.cache/cp-keyring/prompt.lock`, falling back to a macOS notification if unbuilt/stale/headless;
- the same attribution on stderr, in whichever session asked (with harness, model, session title, repo/branch, sanitized caller, and ancestry);
- a durable record in `.private/logs/keyring-requests.log`.
```bash
./scripts/keyring.sh requests        # who asked for what, and why — newest last
./scripts/keyring.sh requests 50
```

Callers should say why: `KEYRING_REASON="weekly ops mailbox check"`, or pass it as the
second argument to `keyring_get` / `keyringGet` / `require`. A request with no reason is
logged as such, which is itself a signal.

Announcement never blocks the read. An attribution failure must not become an
availability failure, so a closed stderr, an unwritable log or a missing notifier are all
swallowed — the read proceeds and the dialog still appears.

### Getting asked over and over

One dialog per **read**, and every process is a fresh reader — macOS has no notion
of "this agent already had permission", and there is deliberately no window. So a
consumer that calls the helper five times gets five dialogs, and a session
iterating with throwaway one-liners gets one per attempt.

That is a consumer bug, not a gate bug. **Fetch once per process and reuse the
value for the rest of the run:**

```bash
keyring_require SOME_KEY          # once, at the top
# ... $SOME_KEY for the rest of the script
```

Repeated identical requests collapse in `requests` with an `[x5]` marker, so the
pattern is visible rather than buried.

### One read asks for the password twice

macOS checks two things per read: the item's access list, then the code identity that created it.
Homebrew's Python gets a new identity with every upgrade, so after one, every read raised a second
dialog (2026-12-12). `keychain.py` therefore runs itself under Apple's `/usr/bin/python3`, whose
identity does not change. `./scripts/keyring.sh verify` says if any item still asks twice; fix them
all with one login-password entry, in a terminal:

```bash
./scripts/keyring.sh repair-identity
```

It changes the identity tag only. No key is read, and every read still needs your approval.

## Never click "Always Allow"

The authorization dialog offers **Allow**, **Deny** and **Always Allow**.

**"Always Allow" permanently disables the gate for that key.** It adds the calling
binary to the item's trusted-application list, after which that key is read
silently forever. There is no error, no warning, and nothing visibly changes —
the protection simply stops existing. This is P1239's top risk.

It is detectable, and that is what `verify` is for:

```
$ ./scripts/keyring.sh verify
cp.keyring.PROD_SUPABASE_SERVICE_ROLE_KEY    OK gate-intact
cp.keyring.MAILGUN_API_KEY                   DEFEATED trusted_apps=['/usr/bin/security']
FAIL — at least one item has a trusted application: the gate is a NO-OP for it.
```

It judges by comparing each item's ACL structure against a throwaway item created
through the enrollment path itself, so it self-calibrates rather than hard-coding
what a locked item looks like. Two subtleties are worth knowing, because both
produced wrong verdicts before they were understood:

- An **empty** application list means *no* application is trusted, so every read
  needs a human. A **NULL** list means *every* application is trusted — the gate
  is absent. They are opposites, and the second one reports as
  `DEFEATED wide-open ACLs=N`.
- macOS does not return an item's ACLs in a stable order, so the comparison is on
  an order-independent multiset. A verdict that flickers between runs is a bug,
  not noise — `keyring-selftest.sh` asserts stability over 8 consecutive runs.

`verify` reads each item's ACL without decrypting it, so it never prompts and can
be run any time. Exit codes: `0` all intact · `1` something not enrolled ·
`2` at least one gate defeated.

**Repair:** `./scripts/keyring.sh enroll <KEY>` re-creates the item with an empty
ACL, which discards the recorded trust.

## Debugging a consumer

`keyring_get` and `keyring_require` suspend `xtrace` around the read and restore
it afterwards, because bash traces every expanded argument and would otherwise
print the decrypted value to stderr — measured at four copies per call before the
guard. So `bash -x ./scripts/some-consumer.sh` is safe.

What is still on you: do not `echo`, log, or interpolate a critical value into
output yourself. The guard covers the library, not what a caller does with the
value once it has it.

### If every key reports DEFEATED at once

Suspect ACL-layout drift before compromise, particularly just after a macOS
update. `verify` compares each item against a throwaway item created fresh
through the enrollment path, but an already-enrolled item keeps the shape it was
given when *it* was enrolled — an OS update does not rewrite stored keychain
structures. If Apple changes the layout a freshly created empty-ACL item gets,
every previously enrolled key would start comparing unequal simultaneously.

A genuine "Always Allow" affects **one** key — the one whose dialog was answered
that way. All keys failing together is the signature of drift. Distinguish them
by re-enrolling a single key and re-running `verify`: if that key goes green
while the others stay red, it is drift, and `./scripts/keyring.sh enroll`
re-enrolls the rest. This is a reasoned expectation, not something that has been
observed — no macOS layout change has been available to test against.

## Recovery

There are two recovery sources, and they stop existing in order.

**While the plaintext copies exist** (until
[P1318](../../features/p1318_remove_plaintext_copies_of_the_critical_credential_half.md)
removes them), a lost, corrupted or defeated item is re-enrolled from them:

```bash
./scripts/keyring.sh enroll          # re-enrolls everything from .env.local
./scripts/keyring.sh verify          # confirm every gate is intact again
```

Executed as a drill on 2026-09-07 (withdraw → confirm gone → enroll → confirm
restored → confirm gate intact) before any plaintext removal was contemplated.

**After removal, the recovery source is the founder's password manager**
([P1322](../../features/p1322_harden_the_locked_path_before_plaintext_removal.md), 2026-09-21): a
full copy of both `.env.local` and `.env.prod`, encrypted by the manager and synced off this Mac.
Both files are needed: two locked names come only from `.env.prod`, under different variable names.
Which manager is recorded in the private record, not here. To recover a lost item, the founder puts
the one line into a mode-600 temp file outside the repo, runs
`./scripts/keyring.sh enroll-from <tmpfile> <VAR> <NAME>`, deletes the file, and runs
`./scripts/keyring.sh verify`.

- **This copy was not drilled.** The founder declined the check, and an agent-run comparison was
  rejected, because an unlocked password-manager CLI exposes the whole vault to every process running
  as the founder. The residual risk is a stale or mistyped entry.
- **Keep it current: on any rotation of a locked key, update the password-manager copy the same day.**
  A copy from before the rotation restores a revoked value.
- **Never give an agent a password-manager session.** The per-access lock exists so that no agent
  holds standing access to these values, and an unlocked vault would undo that for all of them.

**Optional second copy: the offline escrow image**, an AES-256 encrypted disk image on removable
media whose passphrase is not stored on this Mac:

```bash
./scripts/keyring-escrow.sh export  /Volumes/ESCROW_MEDIA/cp-escrow-YYYY-MM-DD.dmg
./scripts/keyring-escrow.sh drill   /Volumes/ESCROW_MEDIA/cp-escrow-YYYY-MM-DD.dmg
./scripts/keyring-escrow.sh restore /Volumes/ESCROW_MEDIA/cp-escrow-YYYY-MM-DD.dmg [KEY...]
./scripts/keyring.sh verify
```

- **`export`** reads every registered key through the lock (one Allow each), then macOS asks for
  the image passphrase in its own dialog. Do not tick "Remember password": a saved passphrase ties
  the escrow to the keychain it replaces, and `export` fails if macOS saved one.
- **`drill`** proves the image restores (P1318 was gated on it until the founder accepted the
  password-manager copy instead). It runs in a sandbox that denies every read of the env
  files and confirms the denial from inside, restores into throwaway `cp.keyring.escrowdrill.*`
  items confirmed absent first, checks every gate, reads one item back, and deletes the drill items.
  A registered key missing from the escrow fails it.
- **`restore`** re-creates items under their real names and never replaces an existing one.
- The image is refused inside a git checkout and under `$HOME`, which the nightly backup copies in
  full. Removable media is the default; `KEYRING_ESCROW_ALLOW_ANY_PATH=1` is the conscious override.
- **An escrow goes stale.** Re-export after any rotation of a locked key or change to the registered
  set, or a restore brings back a revoked value.

`./scripts/test-keyring-escrow.sh` checks all of this hermetically without a dialog. It cannot cover
the passphrase dialog, the per-key Allow dialogs, or a read-back: those are the founder-run drill.

**Do not remove anything from `.env.local` until** the password-manager copy of both env files is
current (P1322), `/day-cp` and one deploy have both completed on the locked path, and the measured prompt
count over a full `/weekly` + `/day-cp` cycle is at or below roughly 10/week (P1318).

## Why not `security add-generic-password -w <value>`

That puts the secret in `argv`, where any process can read it from `ps` for the
lifetime of the call. `scripts/lib/keychain.py` talks to Security.framework
directly instead: values arrive on stdin and leave on stdout, never as arguments.
Creating the item and setting its empty ACL happen in one call — doing it in two
makes macOS treat it as *modifying* an item and prompt during enrollment
(measured: `OSStatus -128`).

## The gate-override approval item (P1444)

Not a credential: a dedicated keychain item whose only job is to raise the per-access dialog when
`./scripts/git-ops.sh ship pN --override --reason "..."` needs the founder's one-click approval for
a red closure gate. Enrol once with `./scripts/keyring.sh approve-enroll`; check it with
`./scripts/keyring.sh approve-verify`. Its access list is verified before and after every read, so
"Always Allow" is refused. It is friction plus a human-presence check, not proven unforgeable
against UI scripting (P1444 spec).

## What is NOT covered

- **The CI-side copy** of the direct-DB credential. It is read from the CI
  provider's own secret store, not from `.env.local`, so locking the local file
  does not break it — and does not protect it either. Different attack surface,
  tracked on P1214.
- **A second local config store** holding four live secrets outside `.env.local`
  (P1239 Open Question 5) — unresolved. It is the MCP server configuration; the exact
  paths and its read guard are in `.private/docs/security-log.md` (2026-10-08). Agents
  cannot read it by design — a task that needs one of these asks the founder.
- **Read-blocking the plaintext half** via `sandbox.filesystem.denyRead`
  (P1239 Open Question 4) — a founder call, deliberately not taken here. Note
  that `permissions.deny` must *not* be used for this: since Claude Code
  v2.1.257 the mere existence of a deny rule escalates most Bash commands to a
  human prompt.

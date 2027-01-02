#!/bin/bash
# Pre-push hook (TRACKED SOURCE — installed as a symlink by scripts/install-hooks.sh).
#
# Edit THIS file, not .git/hooks/pre-push. The live hook is a symlink to this file,
# so a fresh `bash scripts/install-hooks.sh` recreates it on any clone / worktree / CI.
#
# Four layers, in order — each strictly more bypassable than the one above it:
#   0. Ref-class refusal       — NON-bypassable by any file. Refuses to publish feature/* and
#                                fix/* refs to a PUBLIC remote. Escape is a per-ref env var.
#   1. PII content scan        — NON-bypassable. Not by push-enable, not by any agent file.
#   2. Privacy judgment gate   — requires a /maintain:privacy stamp. push-enable does NOT waive it.
#   3. Prod TTY confirm         — human-only. push-enable DOES waive this (and only this).
#
# Why Layer 0 exists (P1260): a required GitHub check is bound to a commit SHA, so the ref must
# EXIST on origin before CI can scan it. On a public repo a ref that has landed is published, and
# no later check can un-publish it. Layer 1 is measured BLIND on the class of leak that actually
# occurs here (0 of 6 real redactions, twice, with controls), and P1248 refused to build a detector
# that would cover them. So the only control available for a ref class that must stay private is to
# refuse to publish the class at all — independent of what any scanner recognises. This is what
# makes P1255's branch-born security specs an ENFORCED property rather than the observed habit it
# was (verified 2026-09-07: this repo has never published a feature/* or fix/* ref).
#
# Why the gate sits ABOVE push-enable (P917): authorizing a push (`push-enable`) is not the
# same as having done the privacy review. push-enable means "I, a human, accept this push" —
# it waives the interactive confirm, never the judgment layer.

remote="$1"

# Fail closed if audit script missing
AUDIT_SCRIPT="$(git rev-parse --show-toplevel)/scripts/audit-privacy.sh"
if [ ! -x "$AUDIT_SCRIPT" ]; then
  echo "  ❌ $AUDIT_SCRIPT missing — cannot verify privacy, blocking push"
  exit 1
fi

# Load the blessed UTC parser — REQUIRED by the push-on expiry check below.
# Fail closed: if it's missing, parse_utc_epoch stays undefined, every flag reads as
# unparseable, and the Layer 3 confirm always fires. Safe, but push-on stops working —
# so make the reason visible rather than silently degrading.
DATETIME_LIB="$(git rev-parse --show-toplevel)/scripts/lib-datetime.sh"
if [[ -f "$DATETIME_LIB" ]]; then
  # shellcheck source=scripts/lib-datetime.sh
  source "$DATETIME_LIB"
else
  echo "  ⚠️  $DATETIME_LIB missing — push-on expiry cannot be verified; the prod confirm will always prompt." >&2
fi

# Load the shared watched-path constant (P950)
WATCHED_PATHS_FILE="$(git rev-parse --show-toplevel)/scripts/privacy-watched-paths.sh"
WATCHED_PATHS="docs/ features/ .claude/commands/ CLAUDE.md README.md content/articles/ content/sifter/ supabase/migrations/"
# shellcheck disable=SC1090
if [[ -f "$WATCHED_PATHS_FILE" ]]; then
  # shellcheck source=scripts/privacy-watched-paths.sh
  source "$WATCHED_PATHS_FILE"
fi

# Read stdin into array (bash 3.2 compatible — no mapfile)
PUSH_REFS=()
while IFS= read -r line; do
  [ -n "$line" ] && PUSH_REFS+=("$line")
done

# ── Layer 0: ref-class publication refusal (P1260) ───────────────────────────
# Refuses to CREATE OR UPDATE a feature/* or fix/* ref on a public remote.
#
# Scope decisions, each deliberate:
#   * PUBLIC remotes only. "Public" = the remote URL points at github.com. A private mirror or a
#     local remote is not a publication boundary, so sending a work branch there is fine.
#   * Matches EITHER side of the refspec. Pushing `fix/p1-x:refs/heads/harmless` publishes the same
#     content under an innocent name, so the local ref name is checked too.
#   * DELETIONS ARE ALLOWED. Deleting a ref sends an all-zero LOCAL sha. Deletion is reclamation,
#     which P1260 is trying to encourage — never block it.
#
# The escape is an env var that must NAME THE EXACT REF, and it is logged. It is deliberately not a
# file: the touch-able `.allow-pii-next-push` one-shot was removed because an agent could create it
# silently. An env var has to appear on the command line, where a human approving that command sees
# it, and naming the ref means it can never be a blanket waiver.
ZERO_SHA="0000000000000000000000000000000000000000"

_remote_url="$(git remote get-url "$remote" 2>/dev/null || echo "$remote")"
case "$_remote_url" in
  *github.com*) _remote_is_public=1 ;;
  *)            _remote_is_public=0 ;;
esac

if [[ "$_remote_is_public" == "1" ]]; then
  for line in "${PUSH_REFS[@]}"; do
    read -r local_ref local_sha remote_ref remote_sha <<< "$line"

    # A deletion carries an all-zero LOCAL sha. Allow it.
    [[ "$local_sha" == "$ZERO_SHA" ]] && continue

    _blocked_ref=""
    for _candidate in "$local_ref" "$remote_ref"; do
      _short="${_candidate#refs/heads/}"
      case "$_short" in
        feature/*|fix/*) _blocked_ref="$_short"; break ;;
      esac
    done

    # TAGS ARE THE SAME PUBLICATION, UNDER A DIFFERENT NAME. Blocking branch names alone leaves
    # `git tag t fix/pN-x && git push origin t` publishing the identical commit, so the branch
    # rule would enforce P1255's embargo against everything except the one-word workaround.
    #
    # The test is reachability, not the tag's name: a tag whose commit is already on origin/main
    # publishes nothing new (that is what a release tag is), while a tag pointing anywhere else
    # carries content the remote does not have. Measured 2026-09-07 — this repo has pushed ZERO
    # tags, and SIX local tags point off origin/main, among them `backup/pre-name-scrub-20260613`,
    # `backup/pre-scrub-orig-d12e1dde` and `backup-before-effy-scrub-2026-07-09`. Those are
    # pre-redaction snapshots: a single `--tags` push would republish precisely the content this
    # repo redacted. So the refusal costs nothing today and the thing it prevents has already
    # been staged on disk.
    if [[ -z "$_blocked_ref" && "$remote_ref" == refs/tags/* ]]; then
      if git rev-parse --verify origin/main >/dev/null 2>&1; then
        if ! git merge-base --is-ancestor "${local_sha}^{commit}" origin/main 2>/dev/null; then
          _blocked_ref="${remote_ref#refs/}"
        fi
      else
        # No origin/main to compare against — fail closed.
        _blocked_ref="${remote_ref#refs/}"
      fi
    fi

    [[ -z "$_blocked_ref" ]] && continue

    if [[ "${CP_ALLOW_BRANCH_PUBLISH:-}" == "$_blocked_ref" ]]; then
      _reason="${CP_ALLOW_BRANCH_PUBLISH_REASON:-<none given>}"
      GIT_COMMON="$(git rev-parse --git-common-dir)"
      [[ "$GIT_COMMON" != /* ]] && GIT_COMMON="$(git rev-parse --show-toplevel)/$GIT_COMMON"
      printf '{"ts":"%s","ref":"%s","sha":"%s","remote":"%s","reason":"%s"}\n' \
        "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$_blocked_ref" "$local_sha" "$remote" "$_reason" \
        >> "$GIT_COMMON/.branch-publish-log"
      echo "  ⚠️  Layer 0 waived for $_blocked_ref — reason: $_reason (logged to .branch-publish-log)" >&2
      continue
    fi

    echo ""
    echo "  ❌ PUSH BLOCKED: refusing to publish '$_blocked_ref' to the public remote '$remote'."
    echo ""
    case "$_blocked_ref" in
      tags/*)
        echo "  This tag points at a commit that is NOT on origin/main, so pushing it publishes"
        echo "  content the remote does not have — the same publication a branch push would make."
        echo "  Several local tags here are pre-redaction snapshots; publishing one would undo a"
        echo "  redaction that has already happened. A release tag on a merged commit is allowed."
        ;;
      *)
        echo "  feature/* and fix/* refs are a private class here. A ref that lands on a public remote"
        echo "  is published — CI scans it AFTER it exists, and deleting it does not un-publish it."
        echo "  Security specs are filed branch-born (P1255) precisely so they are not public until"
        echo "  they ship; publishing the branch defeats that."
        ;;
    esac
    echo ""
    echo "  What you almost certainly want instead:"
    echo "    /ship pN                        — merges the branch into main, then pushes main"
    echo "    ./scripts/git-ops.sh push-docs  — the staging hop for docs"
    echo ""
    echo "  If this branch genuinely must be published, name it explicitly (this is logged):"
    echo "    CP_ALLOW_BRANCH_PUBLISH=$_blocked_ref CP_ALLOW_BRANCH_PUBLISH_REASON=\"why\" <your push command>"
    exit 1
  done
fi

# ── Layer 1: PII content scan ────────────────────────────────────────────────
# Runs for ALL branches. NOT bypassable by push-enable, and NOT bypassable by any
# agent-touchable file. Legit exceptions go through the committed + reviewed
# .privacy-allowlist, never an ad-hoc flag.
for line in "${PUSH_REFS[@]}"; do
  read -r local_ref local_sha remote_ref remote_sha <<< "$line"
  # A deletion publishes no commits, so there is nothing to scan (P1641). Scanning it would
  # ask for a range ending in the zero SHA, which the scanner rightly refuses as unreadable.
  [ "$local_sha" = "$ZERO_SHA" ] && continue
  if [ "$remote_sha" = "0000000000000000000000000000000000000000" ]; then
    if git rev-parse --verify origin/main >/dev/null 2>&1; then
      RANGE="origin/main..$local_sha"
    else
      RANGE="$local_sha"
    fi
  else
    RANGE="$remote_sha..$local_sha"
  fi

  AUDIT_RC=0
  "$AUDIT_SCRIPT" "$RANGE" > /tmp/cp-pii-push.log 2>&1 || AUDIT_RC=$?
  if [ "$AUDIT_RC" = "3" ]; then
    echo ""
    echo "  ❌ PUSH BLOCKED: the privacy scan could not read its input for range $RANGE (exit 3), so nothing was verified"
    head -15 /tmp/cp-pii-push.log
    exit 1
  fi
  if [ "$AUDIT_RC" != "0" ]; then
    echo ""
    echo "  ❌ PUSH BLOCKED: personal identifiers in range $RANGE"
    head -15 /tmp/cp-pii-push.log
    echo ""
    echo "  Fix options:"
    echo "    1. Amend / add new commits to remove the PII"
    echo "    2. Allowlist the path: add to .privacy-allowlist (committed + reviewed)"
    echo "  (The touch-able .allow-pii-next-push one-shot was removed — an agent could"
    echo "   create it, silently defeating this scan. Use the committed allowlist instead.)"
    exit 1
  fi

  # P1507: no `disclosure: embargo` content may leave this machine on any ref. CI's
  # disclosure-gate runs only AFTER a push has landed (the staging branch is public),
  # and commits reach main without the pre-commit hook (cherry-pick, merge, rebase,
  # a detached HEAD fast-forwarded). This is the pre-publication check. No flag
  # waives it; fails closed if the checker is missing.
  if [ ! -x "./scripts/check-disclosure.sh" ] && [ ! -f "./scripts/check-disclosure.sh" ]; then
    echo "  ❌ PUSH BLOCKED: scripts/check-disclosure.sh missing — cannot prove no embargoed spec is in $RANGE"
    exit 1
  fi
  if ! bash ./scripts/check-disclosure.sh --range "$RANGE" > /tmp/cp-disclosure-push.log 2>&1; then
    echo ""
    echo "  ❌ PUSH BLOCKED: sensitive spec content in range $RANGE (P1507)"
    head -15 /tmp/cp-disclosure-push.log
    echo ""
    echo "  A disclosure: embargo spec must never leave this machine. Remove it from"
    echo "  these commits (it belongs on its own branch, then in .private)."
    exit 1
  fi
done

# ── Layer 2: Privacy judgment gate ───────────────────────────────────────────
# Requires a /privacy stamp (reviewed commit SHA) covering all watched-path commits
# in the push range. Runs REGARDLESS of push-enable (push-enable only waives Layer 3).
# Stamp path uses --git-common-dir (shared across all worktrees). (P950)
for line in "${PUSH_REFS[@]}"; do
  read -r local_ref local_sha remote_ref remote_sha <<< "$line"
  if [[ "$remote_ref" != "refs/heads/main" ]]; then
    continue
  fi

  # ── Determine push range (fail-closed on edge cases) ─────────────────────
  RANGE=""
  if [[ "$remote_sha" == "0000000000000000000000000000000000000000" ]]; then
    # New branch being pushed
    if git rev-parse --verify origin/main >/dev/null 2>&1; then
      RANGE="origin/main..$local_sha"
    else
      # No origin/main at all — fail-closed; can't determine what's new
      echo ""
      echo "  ❌ PRIVACY GATE: no origin/main found; cannot determine push range."
      echo "  Run /maintain:privacy first, then push."
      exit 1
    fi
  elif ! git merge-base --is-ancestor "$remote_sha" "$local_sha" 2>/dev/null; then
    # Force-push: remote is not an ancestor of local — range would be degenerate
    echo ""
    echo "  ❌ PRIVACY GATE: force-push detected (remote SHA not an ancestor of local)."
    echo "  Run /maintain:privacy first, then push."
    exit 1
  else
    RANGE="$remote_sha..$local_sha"
  fi

  # ── Enumerate watched-path commits in range ───────────────────────────────
  # shellcheck disable=SC2086
  WATCHED_COMMITS="$(git rev-list "$RANGE" -- $WATCHED_PATHS 2>/dev/null)"

  if [[ -z "$WATCHED_COMMITS" ]]; then
    continue  # No watched-path commits — gate passes
  fi

  # ── Read the reviewed SHA stamp ───────────────────────────────────────────
  GIT_COMMON="$(git rev-parse --git-common-dir)"
  # git-common-dir may be relative (main worktree) or absolute (linked worktree)
  if [[ "$GIT_COMMON" != /* ]]; then
    GIT_COMMON="$(git rev-parse --show-toplevel)/$GIT_COMMON"
  fi
  STAMP_FILE="$GIT_COMMON/.privacy-reviewed"

  if [[ ! -f "$STAMP_FILE" ]]; then
    echo ""
    echo "  ❌ PRIVACY GATE: watched-path commits in push range but no /privacy review on record."
    echo "  Run /maintain:privacy first."
    echo ""
    echo "  Unreviewed commits:"
    echo "$WATCHED_COMMITS" | head -10 | while IFS= read -r c; do
      git log --oneline -1 "$c" 2>/dev/null | sed 's/^/     /'
    done
    exit 1
  fi

  REVIEWED_SHA="$(tr -d '[:space:]' < "$STAMP_FILE")"

  # Fail-closed on empty or non-SHA stamp
  if [[ -z "$REVIEWED_SHA" ]] || ! [[ "$REVIEWED_SHA" =~ ^[0-9a-f]{40}$ ]]; then
    echo ""
    echo "  ❌ PRIVACY GATE: stamp is empty or not a valid 40-char SHA."
    echo "  Re-run /maintain:privacy."
    exit 1
  fi

  # Fail-closed if REVIEWED_SHA doesn't exist in this repo
  if ! git cat-file -e "$REVIEWED_SHA" 2>/dev/null; then
    echo ""
    echo "  ❌ PRIVACY GATE: reviewed SHA $REVIEWED_SHA does not exist in this repo."
    echo "  Re-run /maintain:privacy."
    exit 1
  fi

  # ── Check each watched-path commit is an ancestor of REVIEWED_SHA ─────────
  UNCOVERED=""
  while IFS= read -r commit; do
    if [[ -z "$commit" ]]; then continue; fi
    if ! git merge-base --is-ancestor "$commit" "$REVIEWED_SHA" 2>/dev/null; then
      UNCOVERED="$UNCOVERED$commit "
    fi
  done <<< "$WATCHED_COMMITS"

  if [[ -n "$UNCOVERED" ]]; then
    echo ""
    echo "  ❌ PRIVACY GATE: these doc/content commits are not covered by the last /privacy review:"
    for c in $UNCOVERED; do
      git log --oneline -1 "$c" 2>/dev/null | sed 's/^/     /'
    done
    echo ""
    echo "  Run /maintain:privacy to review, then push again."
    exit 1
  fi
done

# ── Layer 2.5: Support guide review (P1879) ──────────────────────────────────
# A push towards production waits until every new product decision and member-visible change has been compared
# with what ClarityPledge Support tells members. Staging refs too, so it stops before the CI wait, not after it.
# push-enable does not waive it. The pushed commit's own copy of the check runs, whatever this checkout holds. Only a
# history that never had the ledger is let through: once it is on origin/main, deleting it stops the push (exit 2).
for line in "${PUSH_REFS[@]}"; do
  read -r local_ref local_sha remote_ref remote_sha <<< "$line"
  case "$remote_ref" in refs/heads/main|refs/heads/staging/*) ;; *) continue ;; esac
  [[ "$local_sha" == "0000000000000000000000000000000000000000" ]] && continue
  GUIDE_TIP=""
  for tip in "$local_sha" refs/remotes/origin/main; do
    git cat-file -e "$tip:docs/support-guide-review.json" 2>/dev/null && { GUIDE_TIP="$tip"; break; }
  done
  [[ -n "$GUIDE_TIP" ]] || continue
  GUIDE_DIR="$(mktemp -d)"
  GUIDE_RC=0
  { git show "$GUIDE_TIP:scripts/support-guide-review.mjs" > "$GUIDE_DIR/support-guide-review.mjs" \
    && node "$GUIDE_DIR/support-guide-review.mjs" --sha "$local_sha"; } || GUIDE_RC=$?
  rm -rf "$GUIDE_DIR"
  if [[ "$GUIDE_RC" -ne 0 ]]; then
    echo ""
    if [[ "$GUIDE_RC" -eq 1 ]]; then
      echo "  ❌ SUPPORT GUIDE: the push is stopped until the items above are answered (/push step 2.1)."
    else
      echo "  ❌ SUPPORT GUIDE: the check could not run (exit $GUIDE_RC, reason above), so the push is stopped."
    fi
    exit 1
  fi
done

# ── Layer 2.6: Translations (P1945) ──────────────────────────────────────────
# A push towards production waits until every language says everything the app says, once the languages are shown to people.
# The pushed commit's own copy of the check runs. A history from before the translations is let through.
for line in "${PUSH_REFS[@]}"; do
  read -r local_ref local_sha remote_ref remote_sha <<< "$line"
  case "$remote_ref" in refs/heads/main|refs/heads/staging/*) ;; *) continue ;; esac
  [[ "$local_sha" == "0000000000000000000000000000000000000000" ]] && continue
  WORDS_TIP=""
  for tip in "$local_sha" refs/remotes/origin/main; do
    git cat-file -e "$tip:scripts/i18n/push-gate.mjs" 2>/dev/null && { WORDS_TIP="$tip"; break; }
  done
  [[ -n "$WORDS_TIP" ]] || continue
  WORDS_DIR="$(mktemp -d)"
  WORDS_RC=0
  { git show "$WORDS_TIP:scripts/i18n/push-gate.mjs" > "$WORDS_DIR/push-gate.mjs" \
    && node "$WORDS_DIR/push-gate.mjs" "$local_sha"; } || WORDS_RC=$?
  rm -rf "$WORDS_DIR"
  if [[ "$WORDS_RC" -ne 0 ]]; then
    echo ""
    if [[ "$WORDS_RC" -eq 1 ]]; then
      echo "  ❌ TRANSLATIONS: the push is stopped until the words above are translated."
    else
      echo "  ❌ TRANSLATIONS: the check could not run (exit $WORDS_RC, reason above), so the push is stopped."
    fi
    exit 1
  fi
done

# ── push-on waiver: waives ONLY Layer 3 (the TTY confirm) below ──────────────
# Layers 1 and 2 already ran and passed above. `push-on` creates this flag with an
# expiry timestamp inside it; `push-off` removes it.
#
# The expiry is ENFORCED HERE (2026-08-05). Previously this tested `[[ -f ]]` alone,
# so a stale flag waived the confirm forever — `push-on`'s cleanup job is best-effort
# and dies with its terminal (observed live: a "30-minute" flag still granting pushes
# 3h23m later). A revocation that depends on a background job surviving is one that
# silently fails open, so the consumer must check.
#
# FAILS CLOSED on every ambiguity — missing, empty, legacy contentless, unparseable,
# or past expiry all fall through to the Layer 3 confirm. Worst case a human answers
# a prompt; the alternative is an unattended push on lapsed authorization.
PUSH_FLAG="$HOME/.push-enabled"
if [[ -f "$PUSH_FLAG" ]]; then
  _exp="$(head -1 "$PUSH_FLAG" 2>/dev/null)"
  _exp_s="$(parse_utc_epoch "$_exp" 2>/dev/null || true)"
  _now_s="$(date -u +%s)"
  # Ceiling mirrors block-prod-deploy.sh: a flag claiming >2h of remaining life is
  # bogus (typo'd `push-on 100000`, or hand-edited) and re-creates the permanent grant.
  if [[ -n "$_exp_s" ]] && (( _exp_s - _now_s <= 7200 )) && (( _now_s < _exp_s )); then
    echo "  ✅ Push allowed (push-on active until $_exp; PII scan + privacy gate enforced above)."
    exit 0
  fi
  echo "  ⚠️  ~/.push-enabled present but expired/unreadable (${_exp:-empty}) — falling through to the confirm." >&2
  echo "     Run 'push-on' to re-arm, or 'push-off' to tidy the stale flag." >&2
fi

# ── Layer 3: Prod TTY confirm ────────────────────────────────────────────────
for line in "${PUSH_REFS[@]}"; do
  read -r local_ref local_sha remote_ref remote_sha <<< "$line"
  if [[ "$remote_ref" != "refs/heads/main" ]]; then
    continue
  fi

  # Check for in-progress features (extra context for the prompt)
  IN_PROGRESS=$(grep -rl "status: in-progress" features/ 2>/dev/null | grep "features/p" | sort)

  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "  Pushing to main → Cloudflare will deploy to claritypledge.com"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

  if [[ -n "$IN_PROGRESS" ]]; then
    echo ""
    echo "  ⚠️  In-progress features (NOT on this push, just FYI):"
    while IFS= read -r file; do
      title=$(grep "^title:" "$file" 2>/dev/null | head -1 | sed 's/title: //')
      echo "     $(basename "$file" | sed 's/_.*//; s/p/P/') — $title"
    done <<< "$IN_PROGRESS"
  fi

  echo ""
  echo "  Ship to production? (y/N)"

  # Require TTY — agents can't provide this, so they're blocked.
  # P1654: say WHY when there is no terminal, instead of dying on "/dev/tty: Device not
  # configured". Still refuses — this changes only the message, never the decision.
  if ! { : < /dev/tty; } 2>/dev/null; then
    echo "  ❌ Push refused: no valid push window and no terminal to confirm in." >&2
    echo "     The push window was never opened, has lapsed, or was removed mid-push (see any warning above)." >&2
    echo "     Fix: the founder runs 'push-on 60' in a terminal, then re-run the same push command." >&2
    exit 1
  fi
  exec < /dev/tty
  read -r answer

  if [[ "$answer" != "y" && "$answer" != "Y" ]]; then
    echo "  Push cancelled."
    exit 1
  fi

  echo "  Pushing..."
done

exit 0

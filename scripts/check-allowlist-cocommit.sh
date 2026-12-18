#!/bin/bash
# scripts/check-allowlist-cocommit.sh <base-sha> <tip-sha>
#
# Local twin of privacy-scan.yml "Allowlist co-commit guard" (P1877). The server re-scans the
# push range with the allowlists as they exist at the BASE, so an allowlist entry added in the
# same push as the text it covers fails the required audit-privacy check. Before this script
# that failure surfaced only after a staging push and a ~15 min CI run (2026-12-18, P1521).
#
# Mirrors CI: scanner = audit-privacy.sh from <base> (the trusted copy), content = <tip>,
# allowlists = <base>'s copies (empty when absent at base). Runs in a throwaway repository that
# borrows this one's objects, not in a linked worktree: the scanner finds .private/ through the
# git common dir, and CI has no .private/, so a linked worktree refused ranges CI accepts. It
# also leaves nothing registered in the shared repo if interrupted.
# Exit: 0 clean or not triggered · 1 the server would refuse · 3 could not check.
set -uo pipefail
base="${1:?base sha}"; tip="${2:?tip sha}"
cannot() { echo "allowlist co-commit: could not check: $1" >&2; exit 3; }
ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)" || cannot "not inside a git repository"
base="$(git -C "$ROOT" rev-parse --verify --quiet "$base^{commit}")" || cannot "base commit not found"
tip="$(git -C "$ROOT" rev-parse --verify --quiet "$tip^{commit}")" || cannot "tip commit not found"
ALLOWLISTS=".privacy-allowlist .privacy-email-allowlist"
# shellcheck disable=SC2086
changed="$(git -C "$ROOT" diff --name-only "$base..$tip" -- $ALLOWLISTS)" || cannot "git diff failed"
if [ -z "$changed" ]; then echo "allowlist co-commit: no allowlist changed in range — not triggered."; exit 0; fi
echo "allowlist co-commit: changed in range: ${changed//$'\n'/ } — re-scanning with the base allowlists (as CI does)..."
TMP="$(mktemp -d "${TMPDIR:-/tmp}/cocommit.XXXXXX")" || cannot "no temporary directory"
trap 'rm -rf "$TMP"' EXIT
WT="$TMP/repo"
objects="$(git -C "$ROOT" rev-parse --path-format=absolute --git-path objects)" || cannot "object store not found"
{ git init -q "$WT" && mkdir -p "$WT/.git/objects/info" && echo "$objects" > "$WT/.git/objects/info/alternates" \
  && git -C "$WT" -c core.hooksPath=/dev/null checkout -q --detach "$tip"; } >/dev/null 2>&1 || cannot "scratch checkout failed"
git -C "$ROOT" show "$base:scripts/audit-privacy.sh" > "$TMP/trusted-audit.sh" 2>/dev/null || cannot "no scanner at base"
for f in $ALLOWLISTS; do
  git -C "$ROOT" show "$base:$f" > "$WT/$f" 2>/dev/null || : > "$WT/$f"
done
( cd "$WT" && bash "$TMP/trusted-audit.sh" "$base..$tip" ) > "$TMP/out.txt" 2>&1; rc=$?
if [ "$rc" -eq 0 ]; then echo "allowlist co-commit: clean."; exit 0; fi
cat "$TMP/out.txt"
# The scanner's only "found something" code is 1; any other means it did not finish.
[ "$rc" -eq 1 ] || cannot "the scanner stopped with exit $rc, nothing verified"
echo "❌ allowlist co-commit: this range does not pass with the allowlists as they are at the base." >&2
echo "   Usual cause: an allowlist entry pushed together with the text it covers. Get the entry onto" >&2
echo "   origin/main on its own first (a branch off origin/main holding only that entry)." >&2
echo "   Editing the text in a later commit does not help: every commit in the range is scanned." >&2
exit 1

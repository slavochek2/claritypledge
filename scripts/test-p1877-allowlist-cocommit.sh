#!/bin/bash
# P1877: the local allowlist co-commit guard gives CI's verdict. Cases run in parallel.
# Real history:
#   bad  = b0e059b15..b8105979d — CI audit-privacy runs 50205052416/50205152403 refused it
#   good = a2f70fc39 alone      — changed the email allowlist, CI green
#   none = a range that does not touch either allowlist — not triggered
# Synthetic repos: a crashed scanner, and a scan that must not see .private/ (CI has none).
# Mutant: without the base-allowlist swap the bad range must stop being refused.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
S="$PWD/scripts/check-allowlist-cocommit.sh"
for c in b0e059b15 b8105979d a2f70fc39; do git cat-file -e "$c^{commit}" 2>/dev/null || { echo "missing fixture commit $c"; exit 2; }; done
T="$(mktemp -d "${TMPDIR:-/tmp}/p1877.XXXXXX")" || exit 2
# The mutant must live in scripts/: the guard finds its repository from its own path.
MUTANT="$PWD/scripts/.p1877-mutant.$$.sh"
trap 'rm -rf "$T" "$MUTANT"' EXIT
: > "$T/results"
check() { # want got name
  if [ "$2" = "$1" ]; then echo "ok   $3 (rc=$2)"; else echo "FAIL $3: want $1 got $2"; fi >> "$T/results"; }
run() { bash "$1" "$3" "$4" >/dev/null 2>&1; check "$2" "$?" "$5"; }
# synth <name> <scanner body>: a base commit, then one commit changing the allowlist
synth() {
  local r="$T/$1"; mkdir -p "$r/scripts" "$r/.private"
  ( cd "$r" && git init -q && cp "$S" scripts/ && printf '%s\n' "$2" > scripts/audit-privacy.sh \
    && echo a > .privacy-allowlist && echo .private > .gitignore \
    && git add .gitignore .privacy-allowlist scripts/audit-privacy.sh scripts/check-allowlist-cocommit.sh \
    && git -c user.name=t -c user.email=t@example.com -c core.hooksPath=/dev/null commit -qm base \
    && echo b >> .privacy-allowlist && git add .privacy-allowlist \
    && git -c user.name=t -c user.email=t@example.com -c core.hooksPath=/dev/null commit -qm tip ) >/dev/null 2>&1 \
    || { echo "fixture $1 failed"; exit 2; }
}
synth crash 'exit 137'
# shellcheck disable=SC2016
synth priv '[ -d "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/.private" ] && exit 1; exit 0'
# shellcheck disable=SC2016
sed 's|git -C "$ROOT" show "$base:$f" > "$WT/$f" 2>/dev/null .*|:|' "$S" > "$MUTANT"
cmp -s "$S" "$MUTANT" && { echo "mutant identical to the guard"; exit 2; }

run "$S" 1 b0e059b15 b8105979d "co-committed entry + text is refused" &
run "$S" 0 a2f70fc39~1 a2f70fc39 "allowlist change with no newly-covered text passes" &
run "$S" 0 b8105979d~1 b8105979d "range without allowlist change is not triggered" &
run "$S" 3 deadbeefdeadbeefdeadbeefdeadbeefdeadbeef HEAD "unknown base is 'could not check', not a pass" &
run "$T/crash/scripts/check-allowlist-cocommit.sh" 3 HEAD~1 HEAD "crashed scanner is 'could not check', not a refusal" &
run "$T/priv/scripts/check-allowlist-cocommit.sh" 0 HEAD~1 HEAD "scan does not see .private/, as in CI" &
run "$MUTANT" 0 b0e059b15 b8105979d "mutant without the allowlist swap lets the bad range through" &
wait

# The caller in git-ops.sh: stops on 1 and 3 with different words, warns when it cannot run.
eval "$(sed -n '/^allowlist_cocommit_guard() {/,/^}/p' scripts/git-ops.sh)"
die() { echo "DIE $*" >&2; exit 1; }
mkdir -p "$T/caller/scripts"
caller() { # stub-exit want-rc want-text name
  local out rc; printf 'exit %s\n' "$1" > "$T/caller/scripts/check-allowlist-cocommit.sh"
  out="$(REPO_ROOT="$T/caller"; allowlist_cocommit_guard t b x 2>&1)"; rc=$?
  case "$out" in *"$3"*) ;; *) rc="$rc, text missing" ;; esac
  check "$2" "$rc" "$4"; }
caller 0 0 "[1a]" "caller goes on when clean"
caller 1 1 "server would refuse" "caller stops on a refusal"
caller 3 1 "could not check" "caller stops, without claiming a refusal, when unchecked"
out="$(REPO_ROOT="$T/none"; allowlist_cocommit_guard t b x 2>&1)"; rc=$?
case "$out" in *SKIPPED*) ;; *) rc="$rc, no warning" ;; esac
check 0 "$rc" "missing script warns"
for fn in cmd_push_docs:push-docs cmd_ship_to_prod:ship-to-prod; do
  body="$(sed -n "/^${fn%%:*}() {/,/^}/p" scripts/git-ops.sh)"
  g="$(grep -n "^  allowlist_cocommit_guard \"${fn##*:}\"" <<< "$body" | cut -d: -f1)"
  l="$(grep -n 'acquire_main_lock' <<< "$body" | head -1 | cut -d: -f1)"
  [ -n "$g" ] && [ -n "$l" ] && [ "$g" -lt "$l" ]; check 0 "$?" "${fn%%:*} calls the guard before main.lock"
done
cat "$T/results"
[ "$(wc -l < "$T/results")" -eq 13 ] || { echo "FAIL expected 13 results"; exit 1; }
! grep -q '^FAIL' "$T/results"

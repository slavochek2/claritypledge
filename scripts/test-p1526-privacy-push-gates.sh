#!/usr/bin/env bash
# test-p1526-privacy-push-gates.sh — controls for the P1526 gates.
#
# Covers, with a known-good AND a known-bad control for each:
#   1. the account-figure / token-shape matcher (scripts/lib/privacy-figure-scan.sh)
#   2. added-lines-only scoping and the features/ docs/ path scope (throwaway repo)
#   3. the push write preflight (scripts/lib/push-preflight.sh) via a stub git
#   4. preflight placement in git-ops.sh: before main.lock, not gated on PUSH_DOCS_ASSUME_YES
#   5. doc edits (push.md and its mirror, create-spec, decisions.md P970 note)
#
# All fixtures are SYNTHETIC and live in a temp dir outside features/ and docs/.
# The real network preflight (known-good / known-bad credential) is run by hand and recorded in
# the spec; this suite never touches a remote.
# A hook exports GIT_DIR; without this the scratch-repo writes below land in the parent repo.
. "$(dirname "${BASH_SOURCE[0]}")/lib/scrub-git-env.sh" || exit 1

set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 2
TMP="$(mktemp -d "${TMPDIR:-/tmp}/p1526.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  PASS: $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  FAIL: $1"; }
expect() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }

# shellcheck source=lib/privacy-figure-scan.sh
source scripts/lib/privacy-figure-scan.sh
# shellcheck source=lib/push-preflight.sh
source scripts/lib/push-preflight.sh

echo "== 1. matcher controls =="
scan() { printf 'fx.md:1:%s\n' "$1" | privacy_figure_scan; }
expect "bad: usage word + GB/% figure warns"       "$(scan 'egress 4.2 GB of 5 GB (84%)')" "fx.md:1"
expect "bad: spend with currency figure warns"     "$(scan 'monthly spend of $12 on the plan')" "fx.md:1"
expect "bad: token prefix with body warns"         "$(scan 'the key starts sbp_abcd1234')" "fx.md:1"
expect "bad: token prefix with length warns"       "$(scan 'a github_pat_ token, 40 chars long')" "fx.md:1"
expect "bad: 'length 44' after a prefix warns"      "$(scan 'an sbp_ token of length 44')" "fx.md:1"
expect "bad: 'length: 40' before a prefix warns"   "$(scan 'length: 40 for the ghs_ value')" "fx.md:1"
expect "bad: '40-char sbp_ token' warns"           "$(scan 'a 40-char sbp_ token')" "fx.md:1"
expect "bad: ghs_ body warns"                      "$(scan 'starts ghs_abcd1234')" "fx.md:1"
expect "bad: sb_secret_ body warns"                "$(scan 'starts sb_secret_abcd1234')" "fx.md:1"
expect "bad: log volume figure warns"              "$(scan 'log volume 8.5 GB this month')" "fx.md:1"
expect "bad: logs figure warns"                    "$(scan 'logs 3.9 GB')" "fx.md:1"
expect "bad: storage figure warns"                 "$(scan 'storage 1 GB')" "fx.md:1"
expect "bad: database size figure warns"           "$(scan 'database size 400 MB')" "fx.md:1"
# P1561 matcher C: synthetic sentences only (never a real founder figure)
expect "bad: P1561 paying N a month warns"         "$(scan 'paying 20 a month for it')" "fx.md:1"
expect "bad: P1561 costs N out of pocket warns"    "$(scan 'it costs 20 out of pocket')" "fx.md:1"
expect "bad: P1561 N/mo subscription warns"        "$(scan 'the 20/mo subscription')" "fx.md:1"
expect "bad: P1561 N monthly plan warns"           "$(scan 'the 49 monthly plan')" "fx.md:1"
expect "bad: P1561 cents a month warns"           "$(scan 'paying 19.99 a month for the plan')" "fx.md:1"
expect "bad: P1561 spent out of pocket warns"     "$(scan 'spent 20 out of pocket')" "fx.md:1"
expect "good: P1561 version number quiet"         "$(scan 'the plan ships v3.1 a month later')" ""
expect "good: P1561 count a month quiet"           "$(scan '3 sessions a month')" ""
expect "good: P1561 pay with a plain count quiet"  "$(scan 'pay 2 visits')" ""
expect "good: P1561 ISO date quiet"                "$(scan 'on 2026-10-24')" ""
expect "good: P1561 head count quiet"              "$(scan 'about 15 people')" ""
expect "good: P1561 P-number quiet"                "$(scan 'P1526 shipped')" ""
expect "bad: currency code before amount warns"    "$(scan 'before: measured EUR 37.04, billing export')" "fx.md:1"

# privacy_spend_scan (blocking). The bad cases are the real 2026-10-26 P1565 lines.
spend() { printf 'fx.md:1:%s\n' "$1" | privacy_spend_scan; }
expect "block: measured EUR amount"                "$(spend '(before: measured EUR 37.04 of non-prod image SKUs, billing export)')" "fx.md:1"
expect "block: amount then measured"               "$(spend '(before: EUR 37.04 measured in October)')" "fx.md:1"
expect "block: billing with euro sign"             "$(spend 'Billing for the shared key (October): €37 image generation')" "fx.md:1"
expect "block: we paid"                            "$(spend 'we paid €19.99 last month')" "fx.md:1"
expect "block: 37 EUR order"                       "$(spend 'the invoice came to 37 EUR')" "fx.md:1"
expect "pass: public plan price"                   "$(spend 'Supabase Pro from $25/month')" ""
expect "pass: public token price"                  "$(spend 'price $0.75 input per 1M tokens')" ""
expect "pass: zero out of pocket"                  "$(spend 'Out of pocket: €0 while credits last')" ""
expect "pass: zero spend, figure kept private"     "$(spend 'Gemini: \$0 (before: measured October spend, figure in .private/)')" ""
expect "good: P1561 spend word without cadence"    "$(scan 'retry 3 times before the subscription webhook fails')" ""
expect "good: length word without a prefix quiet"  "$(scan 'the string length 44 is fine')" ""
expect "good: latency in ms and test count quiet"  "$(scan 'p95 latency 120 ms, 14 tests pass')" ""
expect "good: 'capture' is not the word cap"       "$(scan 'capture of 30% of rows')" ""
expect "good: bare prefix mention quiet"           "$(scan 'tokens begin with a vendor prefix')" ""
out="$(scan 'egress 4.2 GB of 5 GB (84%)')"
case "$out" in *GB*|*egress*) bad "matcher output must not echo matched text";; *) ok "matcher prints file:line only";; esac

echo "== 2. added-lines-only + path scope (throwaway repo) =="
R="$TMP/repo"; mkdir -p "$R/features" "$R/docs" "$R/src"
(
  cd "$R" && git init -q && git config user.email t@example.invalid && git config user.name t
  printf 'old line: egress 1 GB of 2 GB\nkeep\n' > docs/old.md      # pre-existing figure line
  git add docs/old.md && git commit -q -m base
  printf 'old line: egress 1 GB of 2 GB\nkeep\nlatency 120 ms\n' > docs/old.md   # adds a GOOD line only
  printf 'x\nquota 3 GB used\n' > features/new.md                              # adds a BAD line (line 2)
  printf 'quota 3 GB used\n' > src/code.md                                     # out of scope
  git add docs/old.md features/new.md src/code.md
)
got="$(cd "$R" && privacy_figure_added_lines features/ docs/ | privacy_figure_scan)"
expect "bad: new figure line in features/ flagged with its line number" "$got" "features/new.md:2"
case "$got" in *old.md*) bad "existing figure line in docs/old.md must not be flagged";; *) ok "existing lines are never flagged";; esac
case "$got" in *src/*) bad "src/ is out of scope";; *) ok "paths outside features/ docs/ are ignored";; esac

echo "== 2b. non-ASCII filename (quoted diff header) =="
R2="$TMP/repo2"; mkdir -p "$R2/features"
(
  cd "$R2" && git init -q && git config user.email t@example.invalid && git config user.name t
  git commit -q --allow-empty -m base
  printf 'quota 3 GB used\n' > features/$'sp\xc3\xa9c.md'
  git add features
)
got2="$(cd "$R2" && git config core.quotePath true && privacy_figure_added_lines features/ | privacy_figure_scan)"
expect "bad: non-ASCII filename is parsed and flagged" "$got2" "$(printf 'features/sp\xc3\xa9c.md:1')"

echo "== 3. preflight controls (stub git, no network) =="
STUB="$TMP/stubgit"
cat > "$STUB" <<'STUBEOF'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$STUB_LOG"
AT=@   # assembled at run time so no email-shaped literal sits in the staged file
if [ "${STUB_MODE:-good}" = "bad" ]; then
  echo "remote: Permission to example/repo.git denied to someone." >&2
  echo "fatal: unable to access 'https://user:SECRETVALUE${AT}host.invalid/example/repo.git/': The requested URL returned error: 403" >&2
  exit 128
fi
exit 0
STUBEOF
chmod +x "$STUB"
export PUSH_PREFLIGHT_GIT="$STUB" STUB_LOG="$TMP/stub.log"
SHA="0123456789abcdef0123456789abcdef01234567"
STUB_MODE=good push_write_preflight "$ROOT" "$SHA" origin 2>"$TMP/good.err"; rc=$?
expect "good: preflight returns 0 when the dry run succeeds" "$rc" "0"
STUB_MODE=bad push_write_preflight "$ROOT" "$SHA" origin 2>"$TMP/bad.err"; rc=$?
expect "bad: preflight returns 1 when the dry run fails" "$rc" "1"
grep -q "cannot write" "$TMP/bad.err" && ok "bad: message names the likely cause" || bad "bad: message names the cause"
grep -q "accounts.md" "$TMP/bad.err" && ok "bad: message names the account registry" || bad "bad: names registry"
grep -q "403" "$TMP/bad.err" && ok "bad: raw git error is included" || bad "bad: raw error included"
if grep -q "SECRETVALUE" "$TMP/bad.err"; then bad "credential in URL must be masked"; else ok "credential in URL is masked"; fi
STUB_MODE=good push_write_preflight "$ROOT" "$SHA" origin 2>/dev/null
args="$(cat "$STUB_LOG")"
case "$args" in *--dry-run*) ok "invocation is a dry run";; *) bad "invocation must be a dry run";; esac
case "$args" in *"refs/heads/staging/preflight-"*) ok "targets a throwaway staging/preflight-* ref";; *) bad "throwaway ref";; esac
case "$args" in *http.lowSpeedLimit=*) ok "dry run bounds the network (lowSpeedLimit)";; *) bad "lowSpeedLimit flag missing";; esac
case "$args" in *http.lowSpeedTime=*) ok "dry run bounds the network (lowSpeedTime)";; *) bad "lowSpeedTime flag missing";; esac
unset PUSH_PREFLIGHT_GIT

echo "== 4. preflight placement in git-ops.sh =="
for cmd in push-docs ship-to-prod; do
  l1b="$(awk -v c="$cmd [1b]" 'index($0, c) {print NR; exit}' scripts/git-ops.sh)"
  lock="$(awk -v c="$cmd \\\\[2/6\\\\]: acquiring main.lock" '$0 ~ c {print NR; exit}' scripts/git-ops.sh)"
  stg="$(awk -v c="$cmd: staging push failed" 'index($0, c) {print NR; exit}' scripts/git-ops.sh)"
  if [ -n "$l1b" ] && [ -n "$lock" ] && [ "$l1b" -lt "$lock" ]; then ok "$cmd: preflight (line $l1b) precedes main.lock (line $lock)"; else bad "$cmd: preflight must precede main.lock ($l1b / $lock)"; fi
  if [ -n "$l1b" ] && [ -n "$stg" ] && [ "$l1b" -lt "$stg" ]; then ok "$cmd: preflight precedes the staging push"; else bad "$cmd: preflight must precede staging push"; fi
done
# The preflight block must not mention the ASSUME_YES flag (it is unconditional, so it runs under it).
blk="$(awk '/\[1b\]/ {f=1} f {print} /Push preflight passed/ {f=0}' scripts/git-ops.sh)"
case "$blk" in *PUSH_DOCS_ASSUME_YES*) bad "preflight must not be conditional on PUSH_DOCS_ASSUME_YES";; *) ok "preflight block is unconditional (runs under PUSH_DOCS_ASSUME_YES=1)";; esac

grep -q 'push-preflight)' scripts/git-ops.sh && ok "git-ops.sh dispatches push-preflight" || bad "push-preflight subcommand missing"
for f in .claude/commands/slava/build/push.md; do
  l_pf="$(awk '/git-ops.sh push-preflight/ {print NR; exit}' "$f")"
  l_on="$(awk '/Run \*\*`push-on 60`/ {print NR; exit}' "$f")"
  if [ -n "$l_pf" ] && [ -n "$l_on" ] && [ "$l_pf" -lt "$l_on" ]; then ok "push.md runs push-preflight before asking for push-on"; else bad "push.md preflight must precede the push-on ask ($l_pf / $l_on)"; fi
done

echo "== 5. doc edits =="
diff -q .claude/commands/slava/build/push.md .agents/skills/push/SKILL.md >/dev/null && ok "push.md and mirror identical" || bad "push.md and mirror differ"
grep -q "exactly one option" .claude/commands/slava/build/push.md && ok "push.md has the exact-option rule" || bad "push.md exact-option rule"
grep -q "never read as permission" .claude/commands/slava/build/push.md && ok "push.md says other replies re-ask" || bad "push.md re-ask rule"
grep -q "Account figures stay private" .claude/commands/slava/build/create-spec.md && ok "create-spec skeleton guidance line" || bad "create-spec guidance"
grep -q "No account figures or token shapes" .claude/commands/slava/build/create-spec.md && ok "create-spec self-review gate line" || bad "create-spec gate"
grep -q "Superseded (2026-10-21, P1526)" docs/decisions.md && ok "P970 carries superseded note" || bad "P970 note"
if grep -nE 'cp-agent-push([^-]|$)' .claude/commands/slava/build/push.md .agents/skills/push/SKILL.md >/dev/null; then bad "bare cp-agent-push (retired token name) still present"; else ok "no bare cp-agent-push token name"; fi
grep -q "option NUMBER" .claude/commands/slava/build/push.md && ok "push.md requires the option number" || bad "push.md option-number rule"
grep -q "non-pushing" .claude/commands/slava/build/push.md && ok "push.md requires a non-pushing option" || bad "push.md non-pushing option rule"
if grep -n 'fine-grained `cp-agent-push` PAT' .claude/commands/slava/build/push.md .agents/skills/push/SKILL.md >/dev/null; then bad "retired token still named"; else ok "push.md and mirror no longer name the retired token"; fi

echo ""
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]

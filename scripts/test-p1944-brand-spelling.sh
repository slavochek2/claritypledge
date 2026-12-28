#!/usr/bin/env bash
# test-p1944-brand-spelling.sh — the brand spelling warning (P1944): matcher, scope, and the hook step itself, run on files
# staged in a throwaway repo. The step's code is cut from pre-commit-checks.sh, so a changed or missing step fails here.
# A hook exports GIT_DIR; without this the scratch-repo writes below land in the parent repo.
. "$(dirname "${BASH_SOURCE[0]}")/lib/scrub-git-env.sh" || exit 1
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/p1944.XXXXXX")"; trap 'rm -rf "$TMP"' EXIT
PASS=0; FAIL=0
expect() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "  PASS: $1"; else FAIL=$((FAIL+1)); echo "  FAIL: $1 (got '$2', want '$3')"; fi; }
# shellcheck source=lib/brand-spelling-scan.sh
source "$ROOT/scripts/lib/brand-spelling-scan.sh"

echo "== 1. matcher =="
scan() { printf 'f.tsx:7:%s\n' "$1" | brand_spelling_scan; }
TWO="f.tsx:7: two-word"; ONE="f.tsx:7: one-word"
expect "warns: product, two words"          "$(scan 'How Clarity Pledge works')" "$TWO"
expect "warns: at the start of a line"      "$(scan 'Clarity Pledge')" "$TWO"
expect "warns: lower case"                  "$(scan 'open clarity pledge now')" "$TWO"
expect "warns: second use on the line"      "$(scan 'the Clarity Pledge, on Clarity Pledge')" "$TWO"
expect "warns: a word that only ends in the" "$(scan 'breathe Clarity Pledge')" "$TWO"
expect "warns: after a line break in a string" "$(scan 'See you!\nClarity Pledge')" "$TWO"
expect "warns: sign after a line break"     "$(scan 'Hi,\nsigned the ClarityPledge')" "$ONE"
expect "quiet: the pledge after a line break" "$(scan 'You signed the\nClarity Pledge')" ""
expect "warns: a colon in the path"         "$(printf 'a:b.ts:7:How Clarity Pledge works\n' | brand_spelling_scan)" "a:b.ts:7: two-word"
expect "warns: signed the ClarityPledge"    "$(scan 'signed the ClarityPledge')" "$ONE"
for w in sign signs signed signing take takes took taking taken Sign; do expect "warns: $w ClarityPledge" "$(scan "$w ClarityPledge")" "$ONE"; done
for q in 'signed the Clarity Pledge' 'The Clarity Pledge' 'your Clarity Pledge' 'their Clarity Pledge' 'our Clarity Pledge' 'his Clarity Pledge' \
         'her Clarity Pledge' 'a Clarity Pledge' 'this Clarity Pledge' 'ClarityPledge Support' 'Clarity Night' 'Clarity Pledgers' \
         'How ClarityPledge works' 'design ClarityPledge pages' 'mistake ClarityPledge' 'https://claritypledge.com' 'const x = 1;'; do
  expect "quiet: $q" "$(scan "$q")" ""
done

echo "== 2. scope and added lines, through the hook step =="
{ printf 'RED=; GREEN=; YELLOW=; NC=; WARNINGS=0; ERRORS=0; set -e\n'; sed -n '/^# 18e\. /,/^# 19\. /p' "$ROOT/scripts/pre-commit-checks.sh"; echo 'echo "warnings=$WARNINGS errors=$ERRORS"'; } > "$TMP/step.sh"
expect "the step is in pre-commit-checks.sh" "$(grep -c 'brand_spelling_added_lines | brand_spelling_scan' "$TMP/step.sh")" "1"
R="$TMP/repo"; mkdir -p "$R/scripts/lib"; cd "$R" || exit 2
git init -q .; git config user.name test; git config user.email test@example.invalid; git config core.hooksPath /dev/null
cp "$ROOT/scripts/lib/brand-spelling-scan.sh" scripts/lib/
put() { mkdir -p "$(dirname "$1")"; printf '%s\n' "$2" >> "$1"; git add -- "$1"; }
step() { bash "$TMP/step.sh" 2>&1; }
hits() { step | grep -E '^  .+: (two|one)-word$' | sed 's/^  //' | sort | tr '\n' ' '; }
put src/old.tsx 'Clarity Pledge was here before'; put supabase/migrations/1_old.sql "-- Clarity Pledge"; git commit -qm base
put src/old.tsx 'const added = 1;'
expect "quiet: a normal commit next to an old line" "$(step | tail -1)" "warnings=0 errors=0"
put supabase/migrations/1_old.sql '-- Clarity Pledge edited in an old migration'
expect "quiet: an existing migration" "$(hits)" ""
B='How Clarity Pledge works'
IN="src/a.tsx public/p.js index.html vite.config.ts supabase/functions/x/index.ts api/og.ts supabase/migrations/2_new.sql android/app/android/app/src/main/res/values/strings.xml android/app/android/app/src/main/java/com/A.java android/app/capacitor.config.json android/app/www/index.html docs/support-guide.md content/voice.md src/app/content/tos.md src/app/content/privacy.md"
OUT="src/tests/a.test.tsx src/b.test.ts src/c.spec.ts src/__tests__/d.ts supabase/functions/_shared/y.test.ts docs/decisions.md features/p1.md e2e/z.spec.ts scripts/q.sh README.md"
for f in $IN $OUT; do put "$f" "$B"; done
put "src/with space.tsx" "$B"
want="$(for f in $IN; do echo "$f:1: two-word"; done; echo 'src/with space.tsx:1: two-word')"
expect "warns in every folder of the scope, nowhere else" "$(hits)" "$(sort <<< "$want" | tr '\n' ' ')"
expect "it warns and never blocks" "$(step | tail -1)" "warnings=1 errors=0"
printf 'one\ntwo\nsigned the ClarityPledge\n' > src/a.tsx; git add src/a.tsx
expect "the line number is the file's" "$(hits | tr ' ' '\n' | grep -c '^src/a.tsx:3:$')" "1"
git reset -q; printf 'one\n\377\376\nHow Clarity Pledge works\n' > src/bytes.ts; git add src/bytes.ts
expect "a byte that is not text does not end the check" "$(hits)" "src/bytes.ts:3: two-word "
git config diff.noprefix true
expect "a git setting for the diff's look does not end the check" "$(hits)" "src/bytes.ts:3: two-word "
rm scripts/lib/brand-spelling-scan.sh
expect "a branch without the matcher skips it" "$(step | grep -c 'Skipped') $(step | tail -1)" "1 warnings=0 errors=0"

echo "$PASS passed, $FAIL failed"; [ "$FAIL" -eq 0 ]

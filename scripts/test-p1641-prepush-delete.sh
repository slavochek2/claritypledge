#!/usr/bin/env bash
# test-p1641-prepush-delete.sh: canary for P1641. A branch delete publishes no commits, so the
# pre-push privacy scan must pass it, while anything that does publish commits stays gated.
#
# Runs the real hook and the real scanner in a throwaway clone of this checkout, fed the same
# stdin shape git sends. HOME is a temp dir so a live push-on flag cannot change the outcome.
#   D1 delete of a staging branch passes
#   D2 unreadable range on a non-delete ref is refused as a scan failure
#   D3 delete plus unreadable range in one push is refused
#   D4 commit carrying a personal identifier on a non-delete ref is refused
#   D5 delete plus that commit in one push is refused
#   D6 delete of main is still refused
#   D7 clean commit on a staging branch passes (gate 7c: a legitimate publish)
#   D8 personal identifier on a NEW branch is refused (all-zero remote SHA)
#   D9 personal identifier pushed to main is refused
#   D10 embargoed spec on a non-delete ref is refused
#   D11 unreadable range listed BEFORE a delete is refused
#   D12 a member-visible change nobody compared with Support's guide is refused (P1879)
#   D13 a commit that deletes the guide's review ledger is refused (P1879)
#   D14 once the languages are shown, a commit with an untranslated message is refused (P1945)
#   D15 the same commit passes with a stated reason for sending the English first (P1945)
set -uo pipefail
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
W="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export HOME="$T/home"; mkdir -p "$HOME"
ZERO=0000000000000000000000000000000000000000
BAD=deadbeefdeadbeefdeadbeefdeadbeefdeadbeef
FAIL=0
git clone -q --no-checkout "$W" "$T/c" >/dev/null 2>&1 || { echo "FIXTURE: clone failed"; exit 2; }
cd "$T/c" || exit 2
git config user.email c@example.com; git config user.name c; git config commit.gpgsign false
git checkout -q -B main "$(git -C "$W" rev-parse HEAD)" >/dev/null 2>&1
# The gate under test is the working copy, so a change is exercised before it is committed.
# To see the unfixed behaviour, run this against a checkout holding the older hook.
cp "$W/scripts/pre-push-checks.sh" "$W/scripts/audit-privacy.sh" "$W/scripts/check-disclosure.sh" "$W/scripts/support-guide-review.mjs" scripts/
# The translation check and what it reads, for the same reason (the hook runs the pushed commit's own copy of it).
rm -rf scripts/i18n src/i18n; cp -R "$W/scripts/i18n" scripts/i18n; cp -R "$W/src/i18n" src/i18n
git add scripts/support-guide-review.mjs scripts/pre-push-checks.sh scripts/i18n src/i18n
git commit -qm "the working copy" --allow-empty
# The fixture's own guide ledger: what is still unanswered in the real repository must not decide these cases.
printf '{"reviewed_through": "%s", "reviewed": {}}\n' "$(git rev-parse HEAD)" > docs/support-guide-review.json
git add docs/support-guide-review.json
git commit -qm "fixture base"
git update-ref refs/remotes/origin/main HEAD
base="$(git rev-parse HEAD)"

# Answers every change since the base for Support's guide, so that only the translations decide a case.
answer_guide() {
node --input-type=module -e '
  import { itemsSince } from "./scripts/support-guide-review.mjs"; import { writeFileSync } from "node:fs";
  const base = process.argv[1], reviewed = {};
  for (const [id, { at }] of itemsSince(base, "HEAD")) reviewed[id] = { at, guide: "no change", why: "a sentence made up for this test" };
  writeFileSync("docs/support-guide-review.json", JSON.stringify({ reviewed_through: base, reviewed }));' "$base"
}
git checkout -q -b leak
mkdir -p docs
domain="inguro.com"
printf 'contact bob@%s\n' "$domain" > docs/p1641-fixture.md
git add docs/p1641-fixture.md; git commit -qm leak; leak="$(git rev-parse HEAD)"
git checkout -q main
git checkout -q -b clean
printf 'nothing private\n' > docs/p1641-clean.md
git add docs/p1641-clean.md; git commit -qm clean; clean="$(git rev-parse HEAD)"
git checkout -q main
git checkout -q -b embargo
printf -- '---\nstatus: backlog\ntype: bug\nrank: 1\ndisclosure: embargo\n---\n# P99999: x\n' > features/p99999_x.md
git add features/p99999_x.md; git commit -qm embargo; embargo="$(git rev-parse HEAD)"
git checkout -q main

git checkout -q -b unread
printf 'export const p1879Fixture = 1;\n' > src/p1879-fixture.ts
git add src/p1879-fixture.ts; git commit -qm "feat: a change members see"; unread="$(git rev-parse HEAD)"
git checkout -q main
git checkout -q -b noledger
git rm -q docs/support-guide-review.json; git commit -qm "drop the ledger"; noledger="$(git rev-parse HEAD)"
git checkout -q main
git checkout -q -b untranslated
sed 's/LANGUAGES_LIVE = false/LANGUAGES_LIVE = true/' src/i18n/language-store.ts > src/i18n/language-store.new && mv src/i18n/language-store.new src/i18n/language-store.ts
printf "import { t } from '@lingui/core/macro';\nexport const p1945Fixture = () => t\`A sentence no language has\`;\n" > src/p1945-fixture.ts
git add src/i18n/language-store.ts src/p1945-fixture.ts; git commit -qm "chore: a new sentence"
answer_guide
git add docs/support-guide-review.json; git commit -qm "guide read"; untranslated="$(git rev-parse HEAD)"
git checkout -q main
git checkout -q -b takenback
git rm -qr src/i18n src/locales scripts/i18n; git commit -qm "chore: take the languages back"
answer_guide
git add docs/support-guide-review.json; git commit -qm "guide read"; takenback="$(git rev-parse HEAD)"
git checkout -q main
ln -s "$W/node_modules" node_modules

DEL="(delete) $ZERO refs/heads/staging/doc-x $base"
hook() { printf '%b' "$1" | bash scripts/pre-push-checks.sh /tmp/p1641-mirror.git /tmp/p1641-mirror.git 2>&1; }
check() { # name, stdin, want_rc, required message ("" for none)
  local out rc
  out="$(hook "$2")"; rc=$?
  if [[ $rc -eq $3 && ( -z "$4" || "$out" == *"$4"* ) ]]; then echo "PASS: $1 (exit $rc)"
  else echo "FAIL: $1 (exit $rc, wanted $3)"; printf '%s\n' "$out" | tail -8 | sed 's/^/    /'; FAIL=$((FAIL+1)); fi
}
SCAN="could not read its input"
PII="personal identifiers in range"

check "D1 delete of a staging branch passes" "$DEL\n" 0 ""
check "D2 unreadable range on a non-delete ref is refused" "refs/heads/x $BAD refs/heads/staging/doc-x $base\n" 1 "$SCAN"
check "D3 delete plus unreadable range is refused" "$DEL\nrefs/heads/x $BAD refs/heads/staging/doc-y $base\n" 1 "$SCAN"
check "D4 personal identifier on a non-delete ref is refused" "refs/heads/leak $leak refs/heads/staging/doc-x $base\n" 1 "$PII"
check "D5 delete plus personal identifier is refused" "$DEL\nrefs/heads/leak $leak refs/heads/staging/doc-y $base\n" 1 "$PII"
check "D6 delete of main is still refused" "(delete) $ZERO refs/heads/main $base\n" 1 "PRIVACY GATE: force-push detected"
check "D7 clean commit on a staging branch passes" "refs/heads/clean $clean refs/heads/staging/doc-x $base\n" 0 ""
check "D8 personal identifier on a new branch is refused" "refs/heads/leak $leak refs/heads/staging/doc-new $ZERO\n" 1 "$PII"
check "D9 personal identifier pushed to main is refused" "refs/heads/leak $leak refs/heads/main $base\n" 1 "$PII"
check "D10 embargoed spec on a non-delete ref is refused" "refs/heads/embargo $embargo refs/heads/staging/doc-x $base\n" 1 "sensitive spec content"
check "D11 unreadable range before a delete is refused" "refs/heads/x $BAD refs/heads/staging/doc-y $base\n$DEL\n" 1 "$SCAN"
check "D12 a change nobody compared with the guide is refused" "refs/heads/unread $unread refs/heads/staging/doc-x $base\n" 1 "until the items above are answered"
check "D13 a deleted guide ledger is refused" "refs/heads/noledger $noledger refs/heads/staging/doc-x $base\n" 1 "support-guide-review.json"
export I18N_CHECK_SMALL=1 # HEAD may hold few messages: which ones are missing is what counts here
check "D14 an untranslated message is refused once the languages are shown" "refs/heads/untranslated $untranslated refs/heads/staging/doc-x $base\n" 1 "TRANSLATIONS: the push is stopped"
export I18N_ENGLISH_ONLY="the sign-in is broken"
check "D15 the same commit passes with a stated reason" "refs/heads/untranslated $untranslated refs/heads/staging/doc-x $base\n" 0 "go out in English (the sign-in is broken)"
unset I18N_ENGLISH_ONLY I18N_CHECK_SMALL
check "D16 a commit that takes the languages back is not held by them" "refs/heads/takenback $takenback refs/heads/staging/doc-x $base\n" 0 "this commit has no languages"

(( FAIL == 0 )) && echo "RESULT: all passed" || { echo "RESULT: $FAIL failure(s)"; exit 1; }

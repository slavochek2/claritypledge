#!/bin/bash
# P1738 Solution 11: the hand-back list and the banner exclusions, tested on the REAL rules file, with two failing
# controls that edit that file (epistemic gate 7d): removing /auth/callback from the hand-back list must fail both the
# app's test (LinkRulesTest.java) and the website's; removing /pricing from the banner exclusions must fail the website's.
# The file is restored on any exit. Exit 0 only when the real file passes and every control fails.
set -uo pipefail
ROOT="$(git rev-parse --show-toplevel)"
RULES="$ROOT/src/lib/app-link-rules.json"
BACKUP="$(mktemp)"
cp "$RULES" "$BACKUP"
trap 'cp "$BACKUP" "$RULES"; rm -f "$BACKUP"' EXIT
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21}" ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}"

app_test() {
  (cd "$ROOT/android/app/android" && ./gradlew -q --no-daemon :app:testStoreDebugUnitTest --tests com.claritypledge.app.LinkRulesTest) > /dev/null 2>&1
}
web_test() {
  (cd "$ROOT" && npx vitest run src/tests/p1738-link-rules.test.ts) > /dev/null 2>&1
}
drop() { # drop <section> <path>: remove one entry from the real file
  python3 - "$RULES" "$1" "$2" <<'EOF'
import json, sys
p, section, entry = sys.argv[1:]
d = json.load(open(p))
d[section]["paths"].remove(entry)
json.dump(d, open(p, "w"), indent=2)
EOF
}

fail=0
app_test; rc=$?; echo "real file, app test: exit=$rc (want 0)"; [ $rc -eq 0 ] || fail=1
web_test; rc=$?; echo "real file, web test: exit=$rc (want 0)"; [ $rc -eq 0 ] || fail=1

drop handBack /auth/callback
app_test; rc=$?; echo "control: /auth/callback removed from handBack, app test: exit=$rc (want non-zero)"; [ $rc -ne 0 ] || fail=1
web_test; rc=$?; echo "control: /auth/callback removed from handBack, web test: exit=$rc (want non-zero)"; [ $rc -ne 0 ] || fail=1
cp "$BACKUP" "$RULES"

drop bannerSkip /pricing
web_test; rc=$?; echo "control: /pricing removed from bannerSkip, web test: exit=$rc (want non-zero)"; [ $rc -ne 0 ] || fail=1
cp "$BACKUP" "$RULES"

# Gradle caches BuildConfig from the edited file: rebuild once from the restored file so nothing stale is left behind.
app_test || fail=1
cmp -s "$BACKUP" "$RULES" || { echo "rules file not restored" >&2; fail=1; }
echo "result: $([ $fail -eq 0 ] && echo PASS || echo FAIL)"
exit $fail

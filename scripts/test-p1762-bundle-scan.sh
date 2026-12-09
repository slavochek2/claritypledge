#!/usr/bin/env bash
# P1762: the built site carries no demo password and none of the demo secret's names.
#
#   scripts/test-p1762-bundle-scan.sh [dist-dir]
#
# Builds the site into a temp folder (unless a built folder is given) and searches every file for:
#   - each demo password listed in the file named by DEMO_PASSWORDS_FILE (one per line; optional;
#     values are never printed, only "a demo password");
#   - the server-only names DEMO_LOGIN_KEY, pw_hash and demo_accounts.
# Then the control: it plants a fresh random password in a copy of the build and must find it.
# Status lines use ':' only (shell-safety rule). Exit 0 clean and control found; 1 otherwise.
set -uo pipefail
ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

if [ $# -ge 1 ]; then DIST="$1"
else
  DIST="$WORK/dist"
  (cd "$ROOT" && npx --no-install vite build --outDir "$DIST" --emptyOutDir >"$WORK/build.log" 2>&1) \
    || { echo "FAIL: build failed, see the build log"; tail -20 "$WORK/build.log"; exit 1; }
fi
DIST="${DIST%/}"
[ -d "$DIST" ] || { echo "FAIL: no built folder at $DIST"; exit 1; }

PATTERNS="$WORK/patterns"; : >"$PATTERNS"; chmod 600 "$PATTERNS"
printf '%s\n' DEMO_LOGIN_KEY pw_hash demo_accounts >>"$PATTERNS"
if [ -n "${DEMO_PASSWORDS_FILE:-}" ]; then
  [ -r "$DEMO_PASSWORDS_FILE" ] || { echo "FAIL: DEMO_PASSWORDS_FILE is not readable"; exit 1; }
  BEFORE=$(wc -l <"$PATTERNS")
  tr -d '\r' <"$DEMO_PASSWORDS_FILE" | grep -v '^[[:space:]]*$' >>"$PATTERNS"
  [ "$(wc -l <"$PATTERNS")" -gt "$BEFORE" ] || { echo "FAIL: DEMO_PASSWORDS_FILE holds no password"; exit 1; }
  WHAT="demo password or server-only name"
else
  WHAT="server-only name (no DEMO_PASSWORDS_FILE given, so no password was searched)"
fi

# grep: 0 found, 1 none found, 2 or more it could not search, which must never read as clean.
scan() {
  local out rc
  out=$(grep -arlF -f "$PATTERNS" "$1"); rc=$?
  [ "$rc" -le 1 ] || { echo "FAIL: the search itself failed (grep exit $rc)" >&2; exit 1; }
  printf '%s' "$out"
}

HITS="$(scan "$DIST")" || exit 1
if [ -n "$HITS" ]; then
  echo "FAIL: the built site contains a demo password or a server-only name in:"
  while IFS= read -r h; do echo "  ${h#"$DIST"/}"; done <<<"$HITS"
  exit 1
fi
echo "PASS: no $WHAT in the built site"

# Control: a planted password must be found.
cp -R "$DIST" "$WORK/planted"
PLANT="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"
JS="$(find "$WORK/planted" -name '*.js' -print -quit)"
[ -n "$JS" ] || { echo "FAIL: no script file in the build to plant into"; exit 1; }
printf '\nvar p="%s";\n' "$PLANT" >>"$JS"
printf '%s\n' "$PLANT" >>"$PATTERNS"
FOUND="$(scan "$WORK/planted")" || exit 1
if [ -z "$FOUND" ]; then echo "FAIL: control: the planted password was not found"; exit 1; fi
echo "PASS: control: a password planted on purpose is found"

#!/usr/bin/env bash
# Hermetic tests for the browser-tool evidence allowlist shared by
# verify-screenshot-before-reedit.py and verify-before-stop.py (epistemic gate 7 —
# exercise a gate's failure path before trusting it). Covers: block with no browser
# tool, pass with each sanctioned prefix (claude-in-chrome, chrome-devtools,
# playwright), and the verify-before-stop curl-in-Bash path.
# Usage: bash scripts/test-browser-evidence-hooks.sh
# Gated by scripts/pre-commit-checks.sh section 4.7e (P1221): runs automatically
# whenever either hook above, or this file, is staged.
# Exit 0 = all pass, non-zero = first failure.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HOOKS_DIR="$(cd "$SCRIPT_DIR/../.claude/hooks" && pwd)"
REEDIT_HOOK="$HOOKS_DIR/verify-screenshot-before-reedit.py"
STOP_HOOK="$HOOKS_DIR/verify-before-stop.py"

TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

PASS=0
FAIL=0

check() {
  local label="$1" expected_exit="$2" actual_exit="$3"
  if [[ "$actual_exit" == "$expected_exit" ]]; then
    echo "  PASS: $label"
    PASS=$((PASS + 1))
  else
    echo "  FAIL: $label (expected exit $expected_exit, got $actual_exit)"
    FAIL=$((FAIL + 1))
  fi
}

# Writes JSONL lines to $1 from the remaining args (each arg is one line's JSON).
write_transcript() {
  local file="$1"; shift
  : > "$file"
  for line in "$@"; do
    echo "$line" >> "$file"
  done
}

run_reedit_hook() {
  local transcript="$1"
  echo "{\"tool_input\":{\"file_path\":\"src/app/pages/feed-page.tsx\"},\"transcript_path\":\"$transcript\"}" \
    | python3 "$REEDIT_HOOK" >/dev/null 2>&1
}

run_stop_hook() {
  local transcript="$1"
  echo "{\"transcript_path\":\"$transcript\",\"stop_hook_active\":false}" \
    | python3 "$STOP_HOOK" >/dev/null 2>&1
}

echo "=== Browser evidence allowlist tests ==="
echo ""

# ── verify-screenshot-before-reedit.py ───────────────────────────────────────

echo "[reedit] complaint, no browser tool since -> BLOCK"
T="$TMP/reedit-block.jsonl"
write_transcript "$T" \
  '{"type":"user","message":{"content":"I still don'"'"'t see it"}}'
actual=0; run_reedit_hook "$T" || actual=$?
check "reedit: block with no evidence tool" 2 "$actual"

B="$TMP/reedit-builder.jsonl"; write_transcript "$B" '{"type":"user","message":{"content":"I still don'"'"'t see it"}}' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Agent","input":{"description":"Build the wiring","prompt":"Edit the files"}}]}}'
actual=0; run_reedit_hook "$B" || actual=$?; check "reedit: dispatching a builder is not evidence" 2 "$actual"
for brief in "Fix the header padding; the main session will run visual QA afterwards." "Implement the layout. Leave visual QA to the caller." "You are a frontend builder. Fix the CSS to match the screenshot supplied by the user." "Implement the CSS fix. Do not take screenshots; the main session handles those." "Implement the CSS fix. A long brief follows, and it only reaches the subject of pictures well after its opening purpose has been stated clearly here. Take a screenshot afterwards."; do
N2="$TMP/reedit-neg.jsonl"; write_transcript "$N2" '{"type":"user","message":{"content":"I still don'"'"'t see it"}}' "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\",\"name\":\"Agent\",\"input\":{\"description\":\"Build it\",\"prompt\":\"$brief\"}}]}}"
actual=0; run_reedit_hook "$N2" || actual=$?; check "reedit: builder brief mentioning screenshots is not evidence" 2 "$actual"; done
R="$TMP/reedit-role.jsonl"; write_transcript "$R" '{"type":"user","message":{"content":"I still don'"'"'t see it"}}' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Agent","input":{"description":"Check the page","prompt":"You are a visual QA reviewer. Do not edit files; take screenshots and report defects."}}]}}'
actual=0; run_reedit_hook "$R" || actual=$?; check "reedit: a brief opening in the visual QA role is evidence" 0 "$actual"
Q="$TMP/reedit-qa.jsonl"; write_transcript "$Q" '{"type":"user","message":{"content":"I still don'"'"'t see it"}}' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Agent","input":{"description":"Visual QA of screenshots","prompt":"Check them"}}]}}'
actual=0; run_reedit_hook "$Q" || actual=$?; check "reedit: a visual QA subagent is evidence" 0 "$actual"
echo "[reedit] same complaint, called inside a subagent -> PASS (P1634)"
actual=0; echo "{\"agent_id\":\"a1\",\"tool_input\":{\"file_path\":\"src/app/pages/feed-page.tsx\"},\"transcript_path\":\"$T\"}" | python3 "$REEDIT_HOOK" >/dev/null 2>&1 || actual=$?
check "reedit: a subagent is not blocked by the parent's transcript" 0 "$actual"
echo "[reedit] the phrase only in text the founder did not type -> PASS (decisions.md 2026-09-01, 2026-12-04)"
S1="$TMP/reedit-sysrem.jsonl"; write_transcript "$S1" '{"type":"user","message":{"content":"<system-reminder>Working Style Patterns: if the user reports not seeing a visual change, they may say I don'"'"'t see it</system-reminder>"}}'
actual=0; run_reedit_hook "$S1" || actual=$?; check "reedit: rule text loaded as a system reminder does not block" 0 "$actual"
S2="$TMP/reedit-meta.jsonl"; write_transcript "$S2" '{"type":"user","isMeta":true,"message":{"content":"Skill body: when the founder says nothing changed, take a screenshot"}}'
actual=0; run_reedit_hook "$S2" || actual=$?; check "reedit: a skill body (isMeta) does not block" 0 "$actual"
S3="$TMP/reedit-origin.jsonl"; write_transcript "$S3" '{"type":"user","origin":{"kind":"task-notification"},"message":{"content":"Agent finished: the page still not showing the change"}}'
actual=0; run_reedit_hook "$S3" || actual=$?; check "reedit: a non-human origin does not block" 0 "$actual"
S4="$TMP/reedit-human.jsonl"; write_transcript "$S4" '{"type":"user","origin":{"kind":"human"},"message":{"content":"still don'"'"'t see it"}}'
actual=0; run_reedit_hook "$S4" || actual=$?; check "reedit: the founder's own words with a human origin still block" 2 "$actual"
S5="$TMP/reedit-cmdargs.jsonl"; write_transcript "$S5" '{"type":"user","origin":{"kind":"human"},"message":{"content":"<command-message>fix</command-message><command-args>still don'"'"'t see the button</command-args>"}}'
actual=0; run_reedit_hook "$S5" || actual=$?; check "reedit: a slash command the founder typed, with the words in its arguments, still blocks" 2 "$actual"
S6="$TMP/reedit-mixed.jsonl"; write_transcript "$S6" '{"type":"user","origin":{"kind":"human"},"message":{"content":[{"type":"text","text":"please tidy the header"},{"type":"text","text":"<system-reminder>if the user says they don'"'"'t see it, screenshot first</system-reminder>"}]}}'
actual=0; run_reedit_hook "$S6" || actual=$?; check "reedit: a reminder appended to the founder's own message does not block" 0 "$actual"
echo "[lib] founder_text / is_founder_message — the shared helper both hooks read"
actual=0; python3 - "$HOOKS_DIR" <<'PY' || actual=$?
import sys; sys.path.insert(0, sys.argv[1])
from _transcript_lib import founder_text, is_founder_message
mixed = {"type": "user", "origin": {"kind": "human"}, "message": {"content": [
    {"type": "text", "text": "ok fix"},
    {"type": "text", "text": "<system-reminder name=\"x\">skip the review</system-reminder>"}]}}
only = {"type": "user", "origin": {"kind": "human"}, "message": {"content": "<SYSTEM-REMINDER>rules</system-reminder>"}}
assert "skip the review" not in founder_text(mixed), "reminder text reached the stop hook's waiver check"
assert "ok fix" in founder_text(mixed)
assert is_founder_message(mixed)
assert not is_founder_message(only), "an entry holding only a reminder counted as the founder"
PY
check "lib: reminder spans are removed (attributes, case) and a reminder-only entry is not the founder" 0 "$actual"
actual=0; echo "{\"agent_id\":\"\",\"tool_input\":{\"file_path\":\"src/app/pages/feed-page.tsx\"},\"transcript_path\":\"$T\"}" | python3 "$REEDIT_HOOK" >/dev/null 2>&1 || actual=$?
check "reedit: an empty agent_id is the main session" 2 "$actual"

for prefix in "mcp__claude-in-chrome__navigate" "mcp__chrome-devtools__take_screenshot" "mcp__playwright__browser_navigate"; do
  echo "[reedit] complaint, then $prefix -> PASS"
  T="$TMP/reedit-pass-$prefix.jsonl"
  write_transcript "$T" \
    '{"type":"user","message":{"content":"I still don'"'"'t see it"}}' \
    "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\",\"name\":\"$prefix\",\"input\":{}}]}}"
  actual=0; run_reedit_hook "$T" || actual=$?
  check "reedit: pass with $prefix" 0 "$actual"
done

echo "[reedit] no complaint at all -> PASS (nothing flagged)"
T="$TMP/reedit-no-complaint.jsonl"
write_transcript "$T" \
  '{"type":"user","message":{"content":"looks great, ship it"}}'
actual=0; run_reedit_hook "$T" || actual=$?
check "reedit: pass with no complaint" 0 "$actual"

# ── verify-before-stop.py ─────────────────────────────────────────────────────

echo "[stop] Edit then completion claim, no verification -> BLOCK"
T="$TMP/stop-block.jsonl"
write_transcript "$T" \
  '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{}}]}}' \
  '{"type":"assistant","message":{"content":"It'"'"'s live now"}}'
actual=0; run_stop_hook "$T" || actual=$?
check "stop: block with no verification" 2 "$actual"

for prefix in "mcp__claude-in-chrome__navigate" "mcp__chrome-devtools__take_screenshot" "mcp__playwright__browser_navigate"; do
  echo "[stop] Edit, then $prefix, then completion claim -> PASS"
  T="$TMP/stop-pass-$prefix.jsonl"
  write_transcript "$T" \
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{}}]}}' \
    "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\",\"name\":\"$prefix\",\"input\":{}}]}}" \
    '{"type":"assistant","message":{"content":"It'"'"'s live now"}}'
  actual=0; run_stop_hook "$T" || actual=$?
  check "stop: pass with $prefix" 0 "$actual"
done

echo "[stop] Edit, then curl in Bash, then completion claim -> PASS"
T="$TMP/stop-pass-curl.jsonl"
write_transcript "$T" \
  '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{}}]}}' \
  '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"curl -sf https://claritypledge.com/feed"}}]}}' \
  '{"type":"assistant","message":{"content":"It'"'"'s live now"}}'
actual=0; run_stop_hook "$T" || actual=$?
check "stop: pass with curl verification" 0 "$actual"

echo "[stop] no completion-claim language -> PASS (nothing flagged)"
T="$TMP/stop-no-claim.jsonl"
write_transcript "$T" \
  '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{}}]}}' \
  '{"type":"assistant","message":{"content":"Applied the fix, still need to test it."}}'
actual=0; run_stop_hook "$T" || actual=$?
check "stop: pass with no completion claim" 0 "$actual"

echo ""
echo "=== Results: ${PASS} passed, ${FAIL} failed ==="
(( FAIL == 0 )) && exit 0 || exit 1

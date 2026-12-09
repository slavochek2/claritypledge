#!/usr/bin/env bash
# Hermetic test suite for P1753: review_receipt.py plan, tally --builder, and review_yield_report.py By builder.
# Usage: bash scripts/test-p1753-review-plan.sh   (exit 0 = all pass)
set -euo pipefail
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR
unset CLAUDE_CODE_SESSION_ID DSH_SESSION_ID DSH_PROFILE CODEX_THREAD_ID CODEX_SANDBOX
unset REVIEW_RECEIPT_NOW REVIEW_RECEIPT_PUBLIC_COMMON_DIR
unset REVIEW_PLAN_CODEX_BUDGET_BIN
# P1808: every plan here reads a fixed budget verdict, never the live run ledger.
export REVIEW_PLAN_CODEX_BUDGET=ok

SRC="$(cd "$(dirname "$0")/.." && pwd)"
RR="${RECEIPT_UNDER_TEST:-$SRC/scripts/review_receipt.py}"
YR="${YIELD_REPORT_UNDER_TEST:-$SRC/scripts/review_yield_report.py}"

TMP="$(mktemp -d)"
trap 'chmod -R u+rwx "$TMP" 2>/dev/null || true; rm -rf "$TMP"' EXIT

PASS=0
FAIL=0
OUT="$TMP/out.txt"
ERR="$TMP/err.txt"
RC=0

check() {
  local name="$1" exp="$2" got="$3"
  if [[ "$exp" == "$got" ]]; then
    echo "ok   $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL $name (expected '$exp', got '$got')"
    FAIL=$((FAIL + 1))
  fi
}

run_plan() {
  RC=0
  python3 "$RR" plan "$@" > "$OUT" 2> "$ERR" || RC=$?
}

jget() {
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"d": d}))' "$OUT" "$1"
}

newrepo() {
  local d="$TMP/$1"
  git init -q -b main "$d"
  git -C "$d" config user.email test@example.com
  git -C "$d" config user.name test
  mkdir -p "$d/src/app" "$d/src/tests/helpers" "$d/src/tests/fixtures" "$d/e2e/helpers" \
           "$d/docs" "$d/features" "$d/scripts" "$d/supabase/migrations" "$d/supabase/functions/fn" \
           "$d/.claude/hooks" "$d/.claude/commands/slava/build" "$d/.claude/rules" "$d/.agents/skills/dev" \
           "$d/.private"
  echo "body { color: red; }" > "$d/src/app/style.css"
  echo "# Doc" > "$d/docs/guide.md"
  printf -- '---\ndisclosure: public\n---\n\n# Normal Spec\n\n## Appetite\n\nBlast radius: normal.\n' > "$d/features/p100_normal.md"
  printf -- '---\ndisclosure: public\n---\n\n# Low Spec\n\n## Appetite\n\nBlast radius: low.\n' > "$d/features/p101_low.md"
  printf -- '---\ndisclosure: public\n---\n\n# High Spec\n\n## Appetite\n\nBlast radius: **high**.\n' > "$d/features/p102_high.md"
  printf -- '---\ndisclosure: public\n---\n\n# Target Spec\n\n## Appetite\n\nBlast radius: low.\n\n## Solution\n\nTouches `supabase/migrations/001.sql`.\n' > "$d/features/p103_target_t3.md"
  printf -- '---\ndisclosure: embargo\n---\n\n# Embargo Spec\n\n## Appetite\n\nBlast radius: normal.\n' > "$d/features/p104_embargo.md"
  printf -- '---\nstatus: week\n---\n\n# Unknown Spec\n' > "$d/features/p105_unknown.md"
  echo "export const ok = true;" > "$d/src/app/Page.tsx"
  echo "test('ok', () => {});" > "$d/src/tests/widget.test.ts"
  echo "test('ok', () => {});" > "$d/src/tests/widget.test.tsx"
  echo "export const h = 1;" > "$d/src/tests/helpers/h.ts"
  echo "test('h', () => {});" > "$d/src/tests/helpers/h.test.ts"
  echo "test('e2e', () => {});" > "$d/e2e/flow.spec.ts"
  echo "export const eh = 1;" > "$d/e2e/helpers/eh.ts"
  echo "export default {};" > "$d/playwright.config.ts"
  echo "export default {};" > "$d/vitest.config.ts"
  echo "#!/bin/sh" > "$d/scripts/helper.sh"
  echo "#!/bin/sh" > "$d/scripts/git-ops.sh"
  echo "#!/bin/sh" > "$d/scripts/ship-gates.sh"
  echo "#!/bin/sh" > "$d/scripts/pre-commit-checks.sh"
  echo "#!/bin/sh" > "$d/scripts/finish-skip-check.sh"
  echo "#!/bin/sh" > "$d/scripts/custom-gate.sh"
  echo "# py" > "$d/scripts/review_receipt.py"
  echo "# py" > "$d/scripts/spec_review_stamp.py"
  echo "-- sql" > "$d/supabase/migrations/20260101_init.sql"
  echo "export default {};" > "$d/supabase/functions/fn/index.ts"
  echo "export const a = 1;" > "$d/src/app/AuthGuard.tsx"
  echo "export const s = 1;" > "$d/src/app/useSession.ts"
  echo "export const r = 1;" > "$d/src/tests/rls-check.test.ts"
  echo "# hook" > "$d/.claude/hooks/verify-before-stop.py"
  echo "{}" > "$d/.claude/settings.json"
  echo "# skill" > "$d/.claude/commands/slava/build/dev.md"
  echo "# rule" > "$d/.claude/rules/git.md"
  echo "# mirror" > "$d/.agents/skills/dev/SKILL.md"
  echo "secret" > "$d/.private/note.md"
  git -C "$d" add -A
  git -C "$d" commit -q -m "seed"
}

newrepo r1
cd "$TMP/r1"

echo "=== 1. Tier classification (finish) ==="
for p in src/app/style.css docs/guide.md features/p100_normal.md src/tests/widget.test.ts src/tests/widget.test.tsx e2e/flow.spec.ts; do
  run_plan --kind finish --glm-state allowed --builder claude --json -- "$p"
  check "finish tier 1: $p" "0:1" "$RC:$(jget 'd["tier"]')"
done
# Combined Tier 1 allowlist files stay Tier 1
run_plan --kind finish --glm-state allowed --builder claude --json -- src/app/style.css docs/guide.md src/tests/widget.test.ts e2e/flow.spec.ts
check "finish tier 1 combined" "0:1" "$RC:$(jget 'd["tier"]')"

for p in src/app/Page.tsx scripts/helper.sh .claude/commands/slava/build/dev.md .claude/rules/git.md .agents/skills/dev/SKILL.md src/tests/helpers/h.ts src/tests/helpers/h.test.ts e2e/helpers/eh.ts playwright.config.ts vitest.config.ts; do
  run_plan --kind finish --glm-state allowed --builder claude --json -- "$p"
  check "finish tier 2: $p" "0:2" "$RC:$(jget 'd["tier"]')"
done
# Mixed Tier 1 + Tier 2 -> Tier 2
run_plan --kind finish --glm-state allowed --builder claude --json -- docs/guide.md src/app/Page.tsx
check "finish mixed T1+T2 -> T2" "0:2" "$RC:$(jget 'd["tier"]')"

for p in supabase/migrations/20260101_init.sql supabase/functions/fn/index.ts src/app/AuthGuard.tsx src/app/useSession.ts src/tests/rls-check.test.ts .claude/hooks/verify-before-stop.py .claude/settings.json scripts/git-ops.sh scripts/ship-gates.sh scripts/pre-commit-checks.sh scripts/review_receipt.py scripts/spec_review_stamp.py scripts/finish-skip-check.sh scripts/custom-gate.sh; do
  run_plan --kind finish --glm-state allowed --builder claude --json -- "$p"
  check "finish tier 3: $p" "0:3" "$RC:$(jget 'd["tier"]')"
done
# Mixed Tier 1 + Tier 3 -> Tier 3
run_plan --kind finish --glm-state allowed --builder claude --json -- docs/guide.md scripts/custom-gate.sh
check "finish mixed T1+T3 -> T3" "0:3" "$RC:$(jget 'd["tier"]')"

echo "=== 2. Tier classification (spec) ==="
run_plan --kind spec --appetite-blast low --glm-state allowed --builder claude --json -- features/p101_low.md
check "spec low blast -> skip" "0:skip:[]" "$RC:$(jget 'd["tier"]'):$(jget 'd["run"]')"
check "spec low blast skip_reason" "Spec review skipped (low blast radius)" "$(jget 'd["skip_reason"]')"
run_plan --kind spec --appetite-blast low --glm-state allowed --builder claude -- features/p101_low.md
check "spec low blast text output" "Spec review skipped (low blast radius)" "$(cat "$OUT")"

run_plan --kind spec --appetite-blast normal --glm-state allowed --builder claude --json -- features/p100_normal.md
check "spec normal blast -> tier 1" "0:1" "$RC:$(jget 'd["tier"]')"

run_plan --kind spec --appetite-blast high --glm-state allowed --builder claude --json -- features/p100_normal.md
check "spec high blast -> tier 3" "0:3" "$RC:$(jget 'd["tier"]')"

run_plan --kind spec --appetite-blast low --reverses-ruling --glm-state allowed --builder claude --json -- features/p101_low.md
check "spec --reverses-ruling overrides low -> tier 3" "0:3" "$RC:$(jget 'd["tier"]')"

run_plan --kind spec --appetite-blast low --privacy-seals --glm-state allowed --builder claude --json -- features/p101_low.md
check "spec --privacy-seals overrides low -> tier 3" "0:3" "$RC:$(jget 'd["tier"]')"

run_plan --kind spec --appetite-blast low --glm-state allowed --builder claude --json -- features/p103_target_t3.md
check "spec targeting Tier 3 path overrides low -> tier 3" "0:3" "$RC:$(jget 'd["tier"]')"

run_plan --kind spec --glm-state allowed --builder claude --json -- features/p102_high.md
check "spec omitted --appetite-blast reads **high** from Appetite -> tier 3" "0:3" "$RC:$(jget 'd["tier"]')"

echo "=== 3. Full Roster Matrix (Tier x Round x Builder x GLM-state) + OUTCOME_RE validation ==="
python3 - "$RR" "$TMP/r1" <<'PYEOF'
import importlib.util, json, os, subprocess, sys

rr_path, repo = sys.argv[1], sys.argv[2]
spec = importlib.util.spec_from_file_location("review_receipt", rr_path)
rr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rr)

tier_file = {1: "docs/guide.md", 2: "src/app/Page.tsx", 3: "scripts/review_receipt.py"}

# (tier, builder, glm_state, expected_run, expected_non_run)
round1_cases = [
    # Tier 1 default builders
    (1, "claude", "allowed", ["gemini", "glm"], {"codex": "not triggered", "opus": "not triggered"}),
    (1, "dsh-gemini", "allowed", ["gemini", "glm"], {"codex": "not triggered", "opus": "not triggered"}),
    (1, "unknown", "allowed", ["gemini", "glm"], {"codex": "not triggered", "opus": "not triggered"}),
    (1, "claude", "skipped-embargo", ["gemini", "codex"], {"glm": "skipped (embargo)", "opus": "not triggered"}),
    (1, "claude", "skipped-unknown", ["gemini", "codex"], {"glm": "skipped (unknown disclosure)", "opus": "not triggered"}),
    (1, "claude", "skipped-private", ["gemini"], {"glm": "skipped (private path)", "codex": "not triggered", "opus": "not triggered"}),
    # Tier 1 codex builder
    (1, "codex", "allowed", ["gemini", "glm"], {"codex": "not triggered", "opus": "not triggered"}),
    (1, "codex", "skipped-embargo", ["gemini", "codex"], {"glm": "skipped (embargo)", "opus": "not triggered"}),
    (1, "codex", "skipped-unknown", ["gemini", "codex"], {"glm": "skipped (unknown disclosure)", "opus": "not triggered"}),
    (1, "codex", "skipped-private", ["gemini"], {"glm": "skipped (private path)", "codex": "not triggered", "opus": "not triggered"}),
    # Tier 2 default builders
    (2, "claude", "allowed", ["gemini", "glm", "codex"], {"opus": "not triggered"}),
    (2, "dsh-gemini", "allowed", ["gemini", "glm", "codex"], {"opus": "not triggered"}),
    (2, "unknown", "allowed", ["gemini", "glm", "codex"], {"opus": "not triggered"}),
    (2, "claude", "skipped-embargo", ["gemini", "codex"], {"glm": "skipped (embargo)", "opus": "not triggered"}),
    (2, "claude", "skipped-unknown", ["gemini", "codex"], {"glm": "skipped (unknown disclosure)", "opus": "not triggered"}),
    (2, "claude", "skipped-private", ["gemini", "codex"], {"glm": "skipped (private path)", "opus": "not triggered"}),
    # Tier 2 codex builder
    (2, "codex", "allowed", ["gemini", "glm"], {"codex": "skipped (same-vendor builder)", "opus": "not triggered"}),
    (2, "codex", "skipped-embargo", ["gemini", "codex"], {"glm": "skipped (embargo)", "opus": "not triggered"}),
    (2, "codex", "skipped-unknown", ["gemini", "codex"], {"glm": "skipped (unknown disclosure)", "opus": "not triggered"}),
    (2, "codex", "skipped-private", ["gemini"], {"glm": "skipped (private path)", "codex": "skipped (same-vendor builder)", "opus": "not triggered"}),
    # Tier 3 default builders
    (3, "claude", "allowed", ["gemini", "glm", "codex", "opus"], {}),
    (3, "dsh-gemini", "allowed", ["gemini", "glm", "codex", "opus"], {}),
    (3, "unknown", "allowed", ["gemini", "glm", "codex", "opus"], {}),
    (3, "claude", "skipped-embargo", ["gemini", "codex", "opus"], {"glm": "skipped (embargo)"}),
    (3, "claude", "skipped-unknown", ["gemini", "codex", "opus"], {"glm": "skipped (unknown disclosure)"}),
    (3, "claude", "skipped-private", ["gemini", "codex", "opus"], {"glm": "skipped (private path)"}),
    # Tier 3 codex builder
    (3, "codex", "allowed", ["gemini", "glm", "opus"], {"codex": "skipped (same-vendor builder)"}),
    (3, "codex", "skipped-embargo", ["gemini", "codex", "opus"], {"glm": "skipped (embargo)"}),
    (3, "codex", "skipped-unknown", ["gemini", "codex", "opus"], {"glm": "skipped (unknown disclosure)"}),
    (3, "codex", "skipped-private", ["gemini", "opus"], {"glm": "skipped (private path)", "codex": "skipped (same-vendor builder)"}),
]

for tier, bldr, glm, exp_run, exp_non in round1_cases:
    p = subprocess.run(
        [sys.executable, rr_path, "plan", "--kind", "finish", "--round", "first",
         "--builder", bldr, "--glm-state", glm, "--json", "--", tier_file[tier]],
        cwd=repo, capture_output=True, text=True, check=True)
    d = json.loads(p.stdout)
    assert d["tier"] == tier, (tier, bldr, glm, d)
    assert d["run"] == exp_run, (tier, bldr, glm, d["run"], exp_run)
    assert d["non_run_outcomes"] == exp_non, (tier, bldr, glm, d["non_run_outcomes"], exp_non)
    assert d["code_criteria_subagent"] == "skip", d
    assert set(d["run"]) | set(d["non_run_outcomes"]) == set(rr.SLOTS), d
    assert not (set(d["run"]) & set(d["non_run_outcomes"])), d
    for v in d["non_run_outcomes"].values():
        assert rr.OUTCOME_RE.match(v), f"invalid outcome {v!r}"

# Freshness cases: (kind, file, builder, glm_state, high_finders, exp_run, exp_non)
fresh_cases = [
    ("finish", "docs/guide.md", "claude", "allowed", "", ["gemini"],
     {"glm": "skipped (freshness diet)", "codex": "not triggered", "opus": "not triggered"}),
    ("finish", "src/app/Page.tsx", "claude", "allowed", "", ["gemini"],
     {"glm": "skipped (freshness diet)", "codex": "skipped (freshness diet)", "opus": "not triggered"}),
    ("finish", "scripts/review_receipt.py", "claude", "allowed", "opus,criteria", ["gemini"],
     {"glm": "skipped (freshness diet)", "codex": "skipped (freshness diet)", "opus": "skipped (freshness diet)"}),
    ("finish", "scripts/review_receipt.py", "codex", "allowed", "codex,glm,opus,criteria", ["gemini", "glm", "codex"],
     {"opus": "skipped (freshness diet)"}),
    ("finish", "docs/guide.md", "claude", "allowed", "glm", ["gemini", "glm"],
     {"codex": "not triggered", "opus": "not triggered"}),
    ("finish", "src/app/Page.tsx", "claude", "skipped-embargo", "glm,codex", ["gemini", "codex"],
     {"glm": "skipped (embargo)", "opus": "not triggered"}),
    ("spec", "features/p100_normal.md", "claude", "allowed", "", ["gemini", "glm"],
     {"codex": "not triggered", "opus": "not triggered"}),
    ("spec", "features/p102_high.md", "claude", "allowed", "", ["gemini", "glm"],
     {"codex": "skipped (freshness diet)", "opus": "skipped (freshness diet)"}),
    ("spec", "features/p102_high.md", "claude", "skipped-embargo", "", ["gemini"],
     {"glm": "skipped (embargo)", "codex": "skipped (freshness diet)", "opus": "skipped (freshness diet)"}),
    ("spec", "features/p102_high.md", "claude", "allowed", "codex,opus", ["gemini", "codex"],
     {"glm": "skipped (freshness diet)", "opus": "skipped (freshness diet)"}),
]
for kind, fpath, bldr, glm, hf, exp_run, exp_non in fresh_cases:
    cmd = [sys.executable, rr_path, "plan", "--kind", kind, "--round", "freshness",
           "--builder", bldr, "--glm-state", glm, "--high-finders", hf, "--json", "--", fpath]
    p = subprocess.run(cmd, cwd=repo, capture_output=True, text=True, check=True)
    d = json.loads(p.stdout)
    assert d["run"] == exp_run, (kind, fpath, hf, glm, d["run"], exp_run)
    assert d["non_run_outcomes"] == exp_non, (kind, fpath, hf, glm, d["non_run_outcomes"], exp_non)
    for v in d["non_run_outcomes"].values():
        assert rr.OUTCOME_RE.match(v), f"invalid outcome {v!r}"

print(f"matrix ok: {len(round1_cases)} round-1 + {len(fresh_cases)} freshness cells")
PYEOF
check "full roster matrix + OUTCOME_RE" "0" "$?"

echo "=== 4. Builder auto-detection (precedence & DSH YAML parsing) ==="
FAKEHOME="$TMP/fakehome"
mkdir -p "$FAKEHOME/.dsh/profiles/headless" "$FAKEHOME/.dsh/profiles/inline" "$FAKEHOME/.dsh/profiles/empty"
cat > "$FAKEHOME/.dsh/profiles/headless/cordis.patch.yml" <<'EOF'
- id: agent-default-model
  config:
    provider: google
    model: gemini-4-neon
EOF
cat > "$FAKEHOME/.dsh/profiles/inline/cordis.patch.yml" <<'EOF'
agent-default-model: deepseek/deepseek-r1
EOF
echo "# no model here" > "$FAKEHOME/.dsh/profiles/empty/cordis.patch.yml"

HOME="$FAKEHOME" run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: empty env -> unknown" "unknown" "$(jget 'd["builder"]')"

HOME="$FAKEHOME" CLAUDE_CODE_SESSION_ID=c1 run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: CLAUDE_CODE_SESSION_ID -> claude" "claude" "$(jget 'd["builder"]')"

HOME="$FAKEHOME" DSH_SESSION_ID=d1 DSH_PROFILE=headless CLAUDE_CODE_SESSION_ID=c1 run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: nested DSH + CLAUDE -> dsh-gemini (block YAML)" "dsh-gemini" "$(jget 'd["builder"]')"

HOME="$FAKEHOME" DSH_PROFILE=inline run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: DSH inline YAML -> dsh-deepseek" "dsh-deepseek" "$(jget 'd["builder"]')"

HOME="$FAKEHOME" DSH_SESSION_ID=d1 DSH_PROFILE=missing run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: DSH missing profile -> dsh" "dsh" "$(jget 'd["builder"]')"

HOME="$FAKEHOME" DSH_SESSION_ID=d1 DSH_PROFILE=empty run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: DSH empty profile -> dsh" "dsh" "$(jget 'd["builder"]')"

HOME="$FAKEHOME" CODEX_THREAD_ID=t1 DSH_SESSION_ID=d1 DSH_PROFILE=headless CLAUDE_CODE_SESSION_ID=c1 run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: nested CODEX_THREAD_ID + DSH + CLAUDE -> codex" "codex" "$(jget 'd["builder"]')"

HOME="$FAKEHOME" CODEX_SANDBOX=seatbelt CLAUDE_CODE_SESSION_ID=c1 run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: CODEX_SANDBOX -> codex" "codex" "$(jget 'd["builder"]')"
HOME="$FAKEHOME" DSH_SESSION_ID=d1 DSH_PROFILE="../evil" run_plan --kind finish --glm-state allowed --json -- docs/guide.md
check "builder: DSH_PROFILE traversal rejected -> dsh" "dsh" "$(jget 'd["builder"]')"

echo "=== 4b. Tier false-positive guards & spec target scoping ==="
mkdir -p "$TMP/r1/src/lib" "$TMP/r1/docs/technical"
echo "export const u = 1;" > "$TMP/r1/src/lib/urls.ts"
echo "export const ab = 1;" > "$TMP/r1/src/app/AuthorBio.tsx"
echo "# Auth docs" > "$TMP/r1/docs/technical/auth.md"
echo "# Session notes" > "$TMP/r1/docs/session-notes.md"
printf -- '---\ndisclosure: public\n---\n\n# Related-only cite\n\n## Appetite\n\nBlast radius: low.\n\n## Solution\n\nUpdate copy in docs/guide.md.\n\n## Related\n\n- Sees `scripts/review_receipt.py` and `supabase/migrations/001.sql`.\n' > "$TMP/r1/features/p106_related_only.md"
printf -- '---\ndisclosure: public\n---\n\n# Bare basename target\n\n## Appetite\n\nBlast radius: normal.\n\n## Solution\n\nUpdate `review_receipt.py` directly.\n' > "$TMP/r1/features/p107_bare_target.md"
git -C "$TMP/r1" add -A && git -C "$TMP/r1" commit -q -m "add tier boundary fixtures"

run_plan --kind finish --glm-state allowed --builder claude --json -- src/lib/urls.ts
check "finish: urls.ts is Tier 2 (not Tier 3 rls false-positive)" "0:2" "$RC:$(jget 'd["tier"]')"
run_plan --kind finish --glm-state allowed --builder claude --json -- src/app/AuthorBio.tsx
check "finish: AuthorBio.tsx is Tier 2 (not Tier 3 auth false-positive)" "0:2" "$RC:$(jget 'd["tier"]')"
run_plan --kind finish --glm-state allowed --builder claude --json -- docs/technical/auth.md docs/session-notes.md
check "finish: docs/ auth & session prose stay Tier 1" "0:1" "$RC:$(jget 'd["tier"]')"
run_plan --kind spec --glm-state allowed --builder claude --json -- features/p106_related_only.md
check "spec: Tier 3 path cited only in ## Related does not escalate low blast" "0:skip" "$RC:$(jget 'd["tier"]')"
run_plan --kind spec --glm-state allowed --builder claude --json -- features/p107_bare_target.md
check "spec: bare review_receipt.py basename in ## Solution escalates to Tier 3" "0:3" "$RC:$(jget 'd["tier"]')"
printf -- '---\ndisclosure: public\n---\n\n# Prefixed migration target\n\n## Appetite\n\nBlast radius: low.\n\n## Implementation\n\nAdds `./supabase/migrations/001.sql`.\n' > "$TMP/r1/features/p109_prefixed_custom.md"
git -C "$TMP/r1" add -A && git -C "$TMP/r1" commit -q -m "add prefixed migration custom heading fixture"
run_plan --kind spec --glm-state allowed --builder claude --json -- features/p109_prefixed_custom.md
check "spec: ./supabase/migrations/ in custom ## Implementation escalates to Tier 3" "0:3" "$RC:$(jget 'd["tier"]')"
run_plan --kind finish --glm-state allowed --builder codex-cli --json -- src/app/Page.tsx
check "builder codex-cli skips codex as same-vendor on Tier 2" "skipped (same-vendor builder)" "$(jget 'd["non_run_outcomes"]["codex"]')"
run_plan --kind finish --glm-state allowed --builder dsh-codex --json -- src/app/Page.tsx
check "builder dsh-codex skips codex as same-vendor on Tier 2" "skipped (same-vendor builder)" "$(jget 'd["non_run_outcomes"]["codex"]')"

echo "=== 5. Auto GLM disclosure resolution (spec & finish, including .private precedence) ==="
export REVIEW_RECEIPT_PUBLIC_COMMON_DIR="$TMP/r1/.git"
run_plan --kind spec --builder claude --json -- features/p100_normal.md
check "auto glm (spec public on main)" "allowed" "$(jget 'd["glm_state"]')"

run_plan --kind spec --builder claude --json -- features/p104_embargo.md
check "auto glm (spec embargo)" "skipped-embargo" "$(jget 'd["glm_state"]')"
check "auto glm (spec embargo promotes codex)" "['gemini', 'codex']" "$(jget 'd["run"]')"

run_plan --kind spec --builder claude --json -- features/p105_unknown.md
check "auto glm (spec unknown disclosure)" "skipped-unknown" "$(jget 'd["glm_state"]')"

# Uncommitted public spec on main: allowed for --kind spec, skipped-unknown for --kind finish (P1630)
printf -- '---\ndisclosure: public\n---\n\n# Uncommitted\n' > "$TMP/r1/features/p108_uncommitted.md"
run_plan --kind spec --builder claude --json -- features/p108_uncommitted.md
check "auto glm (uncommitted public spec on main: spec -> allowed)" "allowed" "$(jget 'd["glm_state"]')"
run_plan --kind finish --builder claude --json -- features/p108_uncommitted.md
check "auto glm (uncommitted public spec on main: finish -> skipped-unknown)" "skipped-unknown" "$(jget 'd["glm_state"]')"
rm -f "$TMP/r1/features/p108_uncommitted.md"

run_plan --kind finish --builder claude --json -- src/app/Page.tsx
check "auto glm (finish on main)" "allowed" "$(jget 'd["glm_state"]')"

run_plan --kind finish --builder claude --json -- .private/note.md
check "auto glm (finish .private/)" "skipped-private" "$(jget 'd["glm_state"]')"
# Public symlink resolving into .private/ must fail closed to skipped-private
ln -s ../.private/note.md "$TMP/r1/docs/leak-link.md"
run_plan --kind finish --builder codex --json -- docs/leak-link.md
check "auto glm (public symlink to .private/ -> skipped-private)" "skipped-private" "$(jget 'd["glm_state"]')"
rm -f "$TMP/r1/docs/leak-link.md"

# Committed non-UTF-8 spec with valid UTF-8 working copy -> skipped-unknown (no UnicodeDecodeError crash)
python3 -c 'import sys; open(sys.argv[1],"wb").write(b"---\ndisclosure: public\n---\n\xff\xfe\n")' "$TMP/r1/features/p110_badbytes.md"
git -C "$TMP/r1" add features/p110_badbytes.md && git -C "$TMP/r1" commit -q -m "badbytes"
printf -- '---\ndisclosure: public\n---\n\n# Clean working copy\n' > "$TMP/r1/features/p110_badbytes.md"
run_plan --kind spec --builder claude --json -- features/p110_badbytes.md
check "auto glm (non-UTF-8 committed spec -> skipped-unknown, exit 0)" "0:skipped-unknown" "$RC:$(jget 'd["glm_state"]')"
git -C "$TMP/r1" checkout -q -- features/p110_badbytes.md

# HEAD embargo vs working-copy public mismatch -> skipped-embargo (fail closed)
cp "$TMP/r1/features/p104_embargo.md" "$TMP/p104.bak"
sed 's/disclosure: embargo/disclosure: public/' "$TMP/p104.bak" > "$TMP/r1/features/p104_embargo.md"
run_plan --kind finish --builder claude --json -- features/p104_embargo.md
check "auto glm (HEAD embargo vs working public -> skipped-embargo)" "skipped-embargo" "$(jget 'd["glm_state"]')"
mv "$TMP/p104.bak" "$TMP/r1/features/p104_embargo.md"

# Feature branch with public spec -> allowed
git checkout -q -b feature/p100-public
run_plan --kind finish --builder claude --json -- src/app/Page.tsx
check "auto glm (finish public branch)" "allowed" "$(jget 'd["glm_state"]')"

# Detached HEAD -> skipped-unknown
git checkout -q --detach HEAD
run_plan --kind finish --builder claude --json -- docs/guide.md
check "auto glm (finish detached HEAD -> skipped-unknown)" "skipped-unknown" "$(jget 'd["glm_state"]')"

# Feature branch with embargo spec -> skipped-embargo
git checkout -q -b feature/p104-secret main
run_plan --kind finish --builder claude --json -- docs/guide.md
check "auto glm (finish embargo branch)" "skipped-embargo" "$(jget 'd["glm_state"]')"
check "auto glm (finish embargo branch promotes codex on Tier 1)" "['gemini', 'codex']" "$(jget 'd["run"]')"

# Unknown-disclosure branch -> skipped-unknown
git checkout -q -b feature/no-pnum main
run_plan --kind finish --builder claude --json -- docs/guide.md
check "auto glm (finish unknown branch)" "skipped-unknown" "$(jget 'd["glm_state"]')"
check "auto glm (finish unknown branch promotes codex on Tier 1)" "['gemini', 'codex']" "$(jget 'd["run"]')"

# .private/ precedence over unknown disclosure (must NOT promote codex on Tier 1!)
run_plan --kind finish --builder claude --json -- docs/guide.md .private/note.md
check "auto glm (.private beats unknown disclosure)" "skipped-private" "$(jget 'd["glm_state"]')"
check "auto glm (.private does not promote codex)" "['gemini', 'codex']" "$(jget 'd["run"]')"
# Note: .private/note.md is Tier 2 so claude runs codex on Tier 2; test codex builder to prove no promotion!
run_plan --kind finish --builder codex --json -- docs/guide.md .private/note.md
check "auto glm (.private + codex builder does NOT promote codex)" "['gemini']" "$(jget 'd["run"]')"
git checkout -q main

# Missing main ref (git log main..HEAD fails) -> fail closed to skipped-unknown even if branch has public P-number
newrepo r_nomain
cd "$TMP/r_nomain"
git checkout -q -b feature/p100-public
git branch -D main >/dev/null 2>&1
REVIEW_RECEIPT_PUBLIC_COMMON_DIR="$TMP/r_nomain/.git" run_plan --kind finish --builder claude --json -- docs/guide.md
check "auto glm (failed git log/diff discovery -> skipped-unknown)" "skipped-unknown" "$(jget 'd["glm_state"]')"

# Outside-repo / second repo (no origin, no /private/) -> fails closed to skipped-private even when cwd is inside it!
newrepo r_other
cd "$TMP/r1"
run_plan --kind finish --builder codex --json -- "$TMP/r_other/docs/guide.md"
check "auto glm (other repo from r1 cwd -> skipped-private)" "skipped-private" "$(jget 'd["glm_state"]')"
check "auto glm (other repo does not promote codex)" "['gemini']" "$(jget 'd["run"]')"
cd "$TMP/r_other"
unset REVIEW_RECEIPT_PUBLIC_COMMON_DIR
run_plan --kind finish --builder codex --json -- docs/guide.md
check "auto glm (unrelated local repo without origin from own cwd -> skipped-private)" "skipped-private" "$(jget 'd["glm_state"]')"
cd "$TMP/r1"
echo "=== 6. --after max-tier preservation and validation ==="
cd "$TMP/r1"
SNAP_T3="$(CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" snapshot -- scripts/review_receipt.py 2>/dev/null)"
sleep 1
EV_G="$TMP/ev_g.txt"
printf 'ASK-MODEL: vendor=gemini requested=carbon served=carbon verified=served exit=0\nok\n' > "$EV_G"
PROMPT="$TMP/prompt.txt"
echo "prompt" > "$PROMPT"
# Untallied --after must exit 2
run_plan --kind finish --round freshness --after "$SNAP_T3" --glm-state allowed --builder claude --json -- src/tests/widget.test.ts
check "--after untallied snapshot exits 2" "2" "$RC"

# Tally SNAP_T3 as reviewed
CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" tally \
  --snapshot "$SNAP_T3" --kind finish --prompt-file "$PROMPT" \
  --reviewer gemini=ok --reviewer "glm=skipped (test)" --reviewer "codex=not triggered" --reviewer "opus=not triggered" \
  --evidence "$EV_G" --no-defects >/dev/null

# Fix round touches ONLY a Tier 1 test file -> max(1, 3) = 3!
run_plan --kind finish --round freshness --after "$SNAP_T3" --glm-state allowed --builder claude --json -- src/tests/widget.test.ts
check "--after preserves Tier 3 on Tier 1 fix file" "0:3" "$RC:$(jget 'd["tier"]')"
check "--after freshness opus outcome is freshness diet (not not triggered)" "skipped (freshness diet)" "$(jget 'd["non_run_outcomes"]["opus"]')"
# --after with --round first must exit 2
run_plan --kind finish --round first --after "$SNAP_T3" --glm-state allowed --builder claude --json -- src/tests/widget.test.ts
check "--after with --round first exits 2" "2" "$RC"

# Spec freshness --after preserves Tier 3 recorded by tally --tier 3 (even on a low-blast spec without repeating flags)
SNAP_SPEC_T3="$(CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" snapshot -- features/p101_low.md 2>/dev/null)"
sleep 1
printf 'ASK-MODEL: vendor=gemini requested=carbon served=carbon verified=served exit=0\nok\n' > "$EV_G"
CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" tally \
  --snapshot "$SNAP_SPEC_T3" --kind spec --tier 3 --prompt-file "$PROMPT" \
  --reviewer gemini=ok --reviewer "glm=skipped (test)" --reviewer "codex=not triggered" --reviewer "opus=not triggered" \
  --evidence "$EV_G" --no-defects >/dev/null
run_plan --kind spec --round freshness --after "$SNAP_SPEC_T3" --glm-state allowed --builder claude --json -- features/p101_low.md
check "--after spec freshness preserves Tier 3 without repeating --privacy-seals" "0:3" "$RC:$(jget 'd["tier"]')"
# Spec freshness --after tallied WITHOUT --tier on a Tier 3 spec still preserves Tier 3 from prev_body
SNAP_SPEC_NOTIER="$(CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" snapshot -- features/p102_high.md 2>/dev/null)"
sleep 1
printf 'ASK-MODEL: vendor=gemini requested=carbon served=carbon verified=served exit=0\nok\n' > "$EV_G"
CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" tally \
  --snapshot "$SNAP_SPEC_NOTIER" --kind spec --prompt-file "$PROMPT" \
  --reviewer gemini=ok --reviewer "glm=skipped (test)" --reviewer "codex=not triggered" --reviewer "opus=not triggered" \
  --evidence "$EV_G" --no-defects >/dev/null
run_plan --kind spec --round freshness --after "$SNAP_SPEC_NOTIER" --glm-state allowed --builder claude --json -- features/p101_low.md
check "--after spec freshness without --tier still preserves Tier 3 from prev spec" "0:3" "$RC:$(jget 'd["tier"]')"

# Wrong kind --after exits 2
run_plan --kind spec --round freshness --after "$SNAP_T3" --glm-state allowed --builder claude --json -- features/p100_normal.md
check "--after mismatched kind exits 2" "2" "$RC"

# Abandoned --after exits 2
SNAP_AB="$(CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" snapshot -- docs/guide.md 2>/dev/null)"
CLAUDE_CODE_SESSION_ID=sess-after python3 "$RR" tally --abandoned "$SNAP_AB" --reason "mistake" >/dev/null
run_plan --kind finish --round freshness --after "$SNAP_AB" --glm-state allowed --builder claude --json -- docs/guide.md
check "--after abandoned snapshot exits 2" "2" "$RC"

# Non-existent --after exits 2
run_plan --kind finish --round freshness --after "$TMP/nope.json" --glm-state allowed --builder claude --json -- docs/guide.md
check "--after missing snapshot exits 2" "2" "$RC"

echo "=== 7. Negative exit-code checks (exit 1 vs exit 2) ==="
run_plan --kind finish -- docs/does-not-exist.md
check "missing file -> exit 1" "1" "$RC"

touch "$TMP/outside.txt"
run_plan --kind finish -- "$TMP/outside.txt"
check "non-repo file -> exit 1" "1" "$RC"

cp docs/guide.md docs/unreadable.md
chmod 000 docs/unreadable.md
if [[ -r docs/unreadable.md ]]; then
  echo "skip unreadable plan test (root?)"
else
  run_plan --kind finish -- docs/unreadable.md
  check "unreadable file -> exit 1" "1" "$RC"
fi
chmod 644 docs/unreadable.md; rm -f docs/unreadable.md

run_plan --kind bogus -- docs/guide.md
check "invalid --kind -> exit 2" "2" "$RC"
run_plan --kind finish --round bogus -- docs/guide.md
check "invalid --round -> exit 2" "2" "$RC"
run_plan --kind spec --appetite-blast mega -- features/p100_normal.md
check "invalid --appetite-blast -> exit 2" "2" "$RC"
run_plan --kind finish --glm-state nope -- docs/guide.md
check "invalid --glm-state -> exit 2" "2" "$RC"
run_plan --kind finish --round freshness --high-finders bogus -- docs/guide.md
check "unknown --high-finders -> exit 2" "2" "$RC"
run_plan --kind finish --builder "Bad Builder!" -- docs/guide.md
check "invalid --builder -> exit 2" "2" "$RC"
run_plan --kind finish --unknown-flag -- docs/guide.md
check "unknown flag -> exit 2" "2" "$RC"
run_plan --kind finish
check "no files -> exit 2" "2" "$RC"

echo "=== 8. Slice 3: tally --builder, amend preservation/refusal, and yield report By builder ==="
newrepo r_tally
cd "$TMP/r_tally"
EV1="$TMP/ev1.txt"
EV2="$TMP/ev2.txt"
EV3="$TMP/ev3.txt"

# Invalid --builder exits 2
S_BAD="$(CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" snapshot -- src/app/Page.tsx 2>/dev/null)"
sleep 1
printf 'ASK-MODEL: vendor=gemini requested=carbon served=carbon verified=served exit=0\nok\n' > "$EV1"
RC=0
CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" tally --snapshot "$S_BAD" --kind finish --prompt-file "$PROMPT" \
  --builder "INVALID!" --reviewer gemini=ok --reviewer "glm=not triggered" --reviewer "codex=not triggered" \
  --reviewer "opus=not triggered" --evidence "$EV1" --no-defects >/dev/null 2>&1 || RC=$?
check "tally invalid --builder exits 2" "2" "$RC"

# Auto-detected builder (codex via CODEX_THREAD_ID) recorded on tally
RC=0
CLAUDE_CODE_SESSION_ID=s-b CODEX_THREAD_ID=ct-1 python3 "$RR" tally --snapshot "$S_BAD" --kind finish --prompt-file "$PROMPT" \
  --reviewer gemini=ok --reviewer "glm=missing (quota)" --reviewer "codex=not triggered" \
  --reviewer "opus=not triggered" --evidence "$EV1" --no-defects >/dev/null 2>&1 || RC=$?
check "tally auto-detected codex builder exits 0" "0" "$RC"
got_b="$(python3 -c 'import json,sys; recs=[json.loads(l) for l in open(sys.argv[1]) if l.strip()]; print(recs[-1].get("builder"))' "$TMP/r_tally/.git/.review-tallies")"
check "tally recorded builder=codex" "codex" "$got_b"

# Amend from a different shell (claude, --builder omitted) preserves builder=codex!
sleep 1
printf 'ASK-MODEL: vendor=openrouter requested=glm served=glm verified=served exit=0\nok\n' > "$EV2"
RC=0
CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" tally --snapshot "$S_BAD" --kind finish --prompt-file "$PROMPT" \
  --reviewer gemini=ok --reviewer glm=ok --reviewer "codex=not triggered" \
  --reviewer "opus=not triggered" --evidence "$EV1" --evidence "$EV2" --no-defects >/dev/null 2>&1 || RC=$?
check "amend without --builder from claude shell exits 0" "0" "$RC"
got_b="$(python3 -c 'import json,sys; recs=[json.loads(l) for l in open(sys.argv[1]) if l.strip()]; print(recs[-1].get("builder"))' "$TMP/r_tally/.git/.review-tallies")"
check "amend preserved original builder=codex" "codex" "$got_b"

# Amend with conflicting explicit --builder refuses (exit 1)
sleep 1
printf 'ASK-MODEL: vendor=codex requested=cx served=cx verified=served exit=0\nok\n' > "$EV3"
RC=0
CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" tally --snapshot "$S_BAD" --kind finish --prompt-file "$PROMPT" \
  --builder claude --reviewer gemini=ok --reviewer glm=ok --reviewer codex=ok \
  --reviewer "opus=not triggered" --evidence "$EV1" --evidence "$EV2" --evidence "$EV3" --no-defects >"$OUT" 2>"$ERR" || RC=$?
check "amend with conflicting --builder refuses exit 1" "1" "$RC"
check "amend refusal names builder mismatch" "1" "$(grep -c 'disagrees with recorded builder' "$ERR")"

# Amend with matching explicit --builder succeeds
RC=0
CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" tally --snapshot "$S_BAD" --kind finish --prompt-file "$PROMPT" \
  --builder codex --reviewer gemini=ok --reviewer glm=ok --reviewer codex=ok \
  --reviewer "opus=not triggered" --evidence "$EV1" --evidence "$EV2" --evidence "$EV3" --no-defects >/dev/null 2>&1 || RC=$?
check "amend with matching --builder codex exits 0" "0" "$RC"
# Amend with conflicting --tier refuses (exit 1)
S_TIER="$(CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" snapshot -- docs/guide.md 2>/dev/null)"
sleep 1
printf 'ASK-MODEL: vendor=gemini requested=carbon served=carbon verified=served exit=0\nok\n' > "$EV1"
CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" tally --snapshot "$S_TIER" --kind finish --tier 2 --prompt-file "$PROMPT" \
  --reviewer gemini=ok --reviewer "glm=missing (quota)" --reviewer "codex=not triggered" \
  --reviewer "opus=not triggered" --evidence "$EV1" --no-defects >/dev/null
sleep 1
printf 'ASK-MODEL: vendor=openrouter requested=glm served=glm verified=served exit=0\nok\n' > "$EV2"
RC=0
CLAUDE_CODE_SESSION_ID=s-b python3 "$RR" tally --snapshot "$S_TIER" --kind finish --tier 1 --prompt-file "$PROMPT" \
  --reviewer gemini=ok --reviewer glm=ok --reviewer "codex=not triggered" \
  --reviewer "opus=not triggered" --evidence "$EV1" --evidence "$EV2" --no-defects >"$OUT" 2>"$ERR" || RC=$?
check "amend with conflicting --tier refuses exit 1" "1" "$RC"
check "amend refusal names tier mismatch" "1" "$(grep -c 'disagrees with recorded tier' "$ERR")"

# Yield report By builder split (claude, codex, dsh-gemini, pre-P1753 unknown)
TALLY_FIX="$TMP/by_builder.jsonl"
python3 - "$TALLY_FIX" <<'PYEOF'
import json, sys
SL = ["gemini", "glm", "codex", "opus"]
def mk(snap, bldr, outs, defects):
    full = {s: outs.get(s, "not triggered") for s in SL}
    r = {"v": 1, "ts": "2026-11-30T10:00:00Z", "snapshot": snap, "session": "s", "head": "h",
         "worktree": "/w", "kind": "finish", "round": "first", "after": None,
         "prompt": {"path": "p", "bytes": 10000}, "status": "reviewed", "reason": None,
         "reviewers": full, "attempts": [], "defects": defects}
    if bldr is not None:
        r["builder"] = bldr
    return r
def df(summary, raised):
    return {"summary": summary, "file": "a.py", "line": 1, "state": "verified", "severity": "HIGH",
            "raised_by": raised, "content": None}

rows = [
    mk("c1.json", "claude", {"gemini": "ok", "codex": "ok"}, [df("c-d1", {"codex": "HIGH"})]),
    mk("c2.json", "claude", {"gemini": "ok"}, []),  # solo freshness round
    mk("x1.json", "codex", {"gemini": "ok", "glm": "ok"}, [df("x-d1", {"gemini": "HIGH"})]),
    mk("d1.json", "dsh-gemini", {"gemini": "ok", "glm": "ok", "codex": "ok"}, [df("d-d1", {"glm": "HIGH"})]),
    mk("u1.json", None, {"gemini": "ok", "codex": "ok"}, [df("u-d1", {"gemini": "HIGH"})]),  # pre-P1753
]
with open(sys.argv[1], "w") as f:
    for r in rows:
        f.write(json.dumps(r) + "\n")
PYEOF

YR_TXT="$(python3 "$YR" --tallies "$TALLY_FIX" --since 2026-11-01 --until 2026-12-01)"
YR_JSON="$(python3 "$YR" --tallies "$TALLY_FIX" --since 2026-11-01 --until 2026-12-01 --json)"
check "yield text has By builder header" "1" "$(grep -c '^By builder (runs / verified-unique)$' <<<"$YR_TXT")"
check "yield text has claude row" "1" "$(grep -c '^  claude: gemini 1/0; glm 0/0; codex 1/1; opus 0/0$' <<<"$YR_TXT")"
check "yield text has codex row" "1" "$(grep -c '^  codex: gemini 1/1; glm 1/0; codex 0/0; opus 0/0$' <<<"$YR_TXT")"
check "yield text has dsh-gemini row" "1" "$(grep -c '^  dsh-gemini: gemini 1/0; glm 1/1; codex 1/0; opus 0/0$' <<<"$YR_TXT")"
check "yield text has pre-P1753 unknown row" "1" "$(grep -c '^  unknown: gemini 1/1; glm 0/0; codex 1/0; opus 0/0$' <<<"$YR_TXT")"

check "yield json by_builder keys" "claude,codex,dsh-gemini,unknown" "$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(",".join(d["splits"]["by_builder"].keys()))' "$YR_JSON")"
check "yield json claude codex unique=1" "1" "$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(d["splits"]["by_builder"]["claude"]["codex"]["unique"])' "$YR_JSON")"
check "yield json pre-P1753 unknown gemini unique=1" "1" "$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(d["splits"]["by_builder"]["unknown"]["gemini"]["unique"])' "$YR_JSON")"
check "yield json claude gemini ok_rounds includes solo freshness (2)" "2" "$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(d["splits"]["by_builder"]["claude"]["gemini"]["ok_rounds"])' "$YR_JSON")"
check "yield json claude gemini runs excludes solo (1)" "1" "$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(d["splits"]["by_builder"]["claude"]["gemini"]["runs"])' "$YR_JSON")"

echo "=== P1808. Codex run budget ==="
cd "$TMP/r1"
T1=src/app/style.css; T2=src/app/Page.tsx; T3=scripts/custom-gate.sh
# plan_b <verdict> <file> <extra args...>: prints "run|codex outcome"
plan_b() {
  local v="$1" f="$2"; shift 2
  run_plan --kind finish --builder claude --codex-budget "$v" --json "$@" -- "$f"
  echo "$(jget '",".join(d["run"])')|$(jget 'd["non_run_outcomes"].get("codex", "-")')"
}
check "T2 GLM running, ok -> Codex runs" "gemini,glm,codex|-" "$(plan_b ok $T2 --glm-state allowed)"
check "T2 GLM running, day-full -> Codex removed" "gemini,glm|skipped (codex daily budget)" "$(plan_b day-full $T2 --glm-state allowed)"
check "T2 GLM running, week-full -> Codex removed" "gemini,glm|skipped (codex weekly budget)" "$(plan_b week-full $T2 --glm-state allowed)"
check "T3 day-full -> Codex kept" "gemini,glm,codex,opus|-" "$(plan_b day-full $T3 --glm-state allowed)"
check "T3 week-full -> Codex removed" "gemini,glm,opus|skipped (codex weekly budget)" "$(plan_b week-full $T3 --glm-state allowed)"
check "T1 GLM skipped (embargo), day-full -> Codex kept (no Gemini-alone round)" "gemini,codex|-" "$(plan_b day-full $T1 --glm-state skipped-embargo)"
check "T1 GLM skipped (unknown), week-full -> Codex removed" "gemini|skipped (codex weekly budget)" "$(plan_b week-full $T1 --glm-state skipped-unknown)"
check "T2 GLM skipped (private), day-full -> Codex kept" "gemini,codex|-" "$(plan_b day-full $T2 --glm-state skipped-private)"
check "T1 not triggered stays, week-full" "gemini,glm|not triggered" "$(plan_b week-full $T1 --glm-state allowed)"
run_plan --kind finish --builder codex --glm-state allowed --codex-budget week-full --json -- $T2
check "same-vendor builder outcome stays, week-full" "skipped (same-vendor builder)" "$(jget 'd["non_run_outcomes"]["codex"]')"
run_plan --kind finish --round freshness --builder claude --glm-state allowed --high-finders codex,glm --codex-budget day-full --json -- $T2
check "freshness, Codex re-checks its own HIGH, day-full -> kept" "gemini,glm,codex" "$(jget '",".join(d["run"])')"
run_plan --kind finish --round freshness --builder claude --glm-state allowed --high-finders codex,glm --codex-budget week-full --json -- $T2
check "freshness, Codex high finder, week-full -> removed" "gemini,glm|skipped (codex weekly budget)" "$(jget '",".join(d["run"])')|$(jget 'd["non_run_outcomes"]["codex"]')"
run_plan --kind spec --appetite-blast normal --builder claude --glm-state skipped-embargo --codex-budget day-full --json -- features/p100_normal.md
check "spec T1 embargo, day-full -> Codex kept" "gemini,codex" "$(jget '",".join(d["run"])')"
# Invariant: Gemini runs on every round, whatever the verdict.
NOGEM=0; NOGEM_AT=""; DAYDROPS=0
for v in ok day-full week-full; do for f in $T1 $T2 $T3; do for g in allowed skipped-embargo skipped-unknown skipped-private; do
  for rk in first freshness; do for hf in "" codex; do
    run_plan --kind finish --round "$rk" --builder claude --glm-state "$g" --high-finders "$hf" --codex-budget "$v" --json -- "$f"
    if [[ "$RC" == 0 && "$(jget '"gemini" in d["run"]')" == True ]]; then :; else NOGEM=$((NOGEM + 1)); NOGEM_AT="$NOGEM_AT $v/$f/$g/$rk/$hf"; fi
    [[ "$v" == day-full && "$(jget 'd["non_run_outcomes"].get("codex", "")')" == "skipped (codex daily budget)" ]] && DAYDROPS=$((DAYDROPS + 1))
  done; done; done; done; done
check "Gemini in every run list across 144 verdict/tier/GLM/round/high-finder cells${NOGEM_AT}" "0" "$NOGEM"
check "the sweep exercises day-full removals" "True" "$([[ $DAYDROPS -gt 0 ]] && echo True || echo False)"
run_plan --kind finish --builder claude --glm-state allowed --high-finders codex --codex-budget day-full --json -- $T2
check "high finders do not exempt a first round from day-full" "gemini,glm|skipped (codex daily budget)" "$(jget '",".join(d["run"])')|$(jget 'd["non_run_outcomes"]["codex"]')"
run_plan --kind finish --builder claude --glm-state allowed --json -- $T2
check "override from the environment is named" "ok|override (REVIEW_PLAN_CODEX_BUDGET)" "$(jget 'd["codex_budget"]["verdict"]')|$(jget 'd["codex_budget"]["reason"]')"
run_plan --kind finish --builder claude --glm-state allowed --codex-budget day-full --json -- $T2
check "--codex-budget wins over the environment" "override (--codex-budget)" "$(jget 'd["codex_budget"]["reason"]')"
run_plan --kind finish --builder claude --glm-state allowed --codex-budget full --json -- $T2
check "invalid --codex-budget -> exit 2" "2" "$RC"
printf '#!/bin/sh\necho %s\n' "'{\"verdict\": \"week-full\", \"reason\": \"fixture\"}'" > "$TMP/wf-helper"; chmod +x "$TMP/wf-helper"
RC=0; REVIEW_PLAN_CODEX_BUDGET=nope REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/wf-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "invalid REVIEW_PLAN_CODEX_BUDGET is ignored, named, and the helper decides" "0|week-full|True|1" "$RC|$(jget 'd["codex_budget"]["verdict"]')|$(jget '"ignored invalid REVIEW_PLAN_CODEX_BUDGET" in d["codex_budget"]["reason"]')|$(grep -c 'ignoring REVIEW_PLAN_CODEX_BUDGET' "$ERR")"
RC=0; REVIEW_PLAN_CODEX_BUDGET="  " REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/wf-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "blank REVIEW_PLAN_CODEX_BUDGET counts as unset" "0|week-full|fixture [helper from REVIEW_PLAN_CODEX_BUDGET_BIN]" "$RC|$(jget 'd["codex_budget"]["verdict"]')|$(jget 'd["codex_budget"]["reason"]')"
printf '#!/bin/sh\necho %s\n' "'{\"verdict\": \"day-full\"}'" > "$TMP/noreason-helper"; chmod +x "$TMP/noreason-helper"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/noreason-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "helper verdict without a reason: text plan still prints" "0|1" "$RC|$(grep -c '^codex_budget: day-full (helper gave no reason \[helper from REVIEW_PLAN_CODEX_BUDGET_BIN\])$' "$OUT")"
printf '#!/bin/sh\nprintf "\\377\\376{}"\n' > "$TMP/bytes-helper"; chmod +x "$TMP/bytes-helper"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/bytes-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "non-UTF-8 helper output fails open" "0|ok|True" "$RC|$(jget 'd["codex_budget"]["verdict"]')|$(jget '"codex" in d["run"]')"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/no-such-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "missing helper -> ok, reason named, Codex runs" "0|ok|True|True" "$RC|$(jget 'd["codex_budget"]["verdict"]')|$(jget '"unavailable" in d["codex_budget"]["reason"]')|$(jget '"codex" in d["run"]')"
printf '#!/bin/sh\necho not-json\n' > "$TMP/bad-helper"; chmod +x "$TMP/bad-helper"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/bad-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "unreadable helper output -> ok with reason" "0|ok|True" "$RC|$(jget 'd["codex_budget"]["verdict"]')|$(jget '"no verdict" in d["codex_budget"]["reason"]')"
printf '#!/bin/sh\necho %s\n' "'{\"verdict\": \"day-full\", \"reason\": \"r\", \"week_used\": \"many\", \"day_used\": true, \"week_cap\": 7}'" > "$TMP/types-helper"; chmod +x "$TMP/types-helper"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN=" $TMP/types-helper " python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "only integer counts reach the plan; a padded helper path still runs" "0|day-full|week_cap,reason" "$RC|$(jget 'd["codex_budget"]["verdict"]')|$(jget '",".join(k for k in d["codex_budget"] if k != "verdict")')"
printf '#!/bin/sh\necho %s\n' "'{\"verdict\": \"week-full\", \"reason\": \"fixture\", \"week_used\": 9, \"day_used\": 1, \"week_cap\": 5, \"day_cap\": 2}'" > "$TMP/full-helper"; chmod +x "$TMP/full-helper"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/full-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "helper verdict and counts reach the plan" "0|week-full|9|gemini,glm" "$RC|$(jget 'd["codex_budget"]["verdict"]')|$(jget 'd["codex_budget"]["week_used"]')|$(jget '",".join(d["run"])')"
printf '#!/bin/sh\necho %s\n' "'{\"verdict\": \"day-full\", \"reason\": \"r\", \"source\": \"codex-record\"}'" > "$TMP/src-helper"; chmod +x "$TMP/src-helper"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/src-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "P1818: helper source reaches the plan" "0|codex-record" "$RC|$(jget 'd["codex_budget"].get("source")')"
printf '#!/bin/sh\necho %s\n' "'{\"verdict\": \"ok\", \"reason\": \"r\", \"source\": \"used 87%%\"}'" > "$TMP/src-helper"
RC=0; env -u REVIEW_PLAN_CODEX_BUDGET REVIEW_PLAN_CODEX_BUDGET_BIN="$TMP/src-helper" python3 "$RR" plan --kind finish --builder claude --glm-state allowed --json -- $T2 > "$OUT" 2> "$ERR" || RC=$?
check "P1818: an unknown source value is dropped" "0|None" "$RC|$(jget 'd["codex_budget"].get("source")')"
run_plan --kind finish --builder claude --glm-state allowed --codex-budget day-full -- $T2
check "text output names the budget" "1" "$(grep -c '^codex_budget: day-full (override (--codex-budget))$' "$OUT")"

echo "=== Results: ${PASS} passed, ${FAIL} failed ==="
[[ "$FAIL" -eq 0 ]]

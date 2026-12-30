#!/usr/bin/env bash
# scripts/sync-agent-skills.test.sh — exercise scripts/sync-agent-skills.sh
# (P1151), especially its FAILURE path (epistemic.md gate 7: a gate you have
# not watched fail is unproven).
#
# Runs entirely against a synthetic fixture tree via --src-dir/--out-dir — it
# never touches the real .claude/commands/slava or .agents/skills, so it is
# safe to run repeatedly and does not depend on this repo's current skill
# count. All fixture names/content are synthetic (FIXTURE_*), per
# .claude/rules/pii.md conventions used by other *.test.sh harnesses here.
#
# Output contract: no '>', '<', or '|' at word boundaries (shell-safety.md
# P783) — applies to both the script under test and this harness's own lines.

# A hook exports GIT_DIR; without this the scratch-repo writes below land in the parent repo.
. "$(dirname "${BASH_SOURCE[0]}")/lib/scrub-git-env.sh" || exit 1

set -u

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT="${REPO_ROOT}/scripts/sync-agent-skills.sh"

if [[ ! -f "$SCRIPT" ]]; then
  echo "FATAL: ${SCRIPT} not found." >&2
  exit 2
fi
if [[ ! -x "$SCRIPT" ]]; then
  echo "FATAL: ${SCRIPT} exists but is not executable — chmod +x it." >&2
  exit 2
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/sync-agent-skills-test.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

pass_count=0
fail_count=0
LAST_OUT=""

# run_sync NAME EXPECTED_EXIT -- ARGS...
run_sync() {
  local name="$1" want="$2"; shift 2
  local got=0 out=""
  out="$(cd "$WORK" && "$SCRIPT" "$@" 2>&1)" || got=$?
  LAST_OUT="$out"
  if [[ "$got" == "$want" ]]; then
    echo "PASS  ${name}: exit ${got}"
    pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${name}: expected exit ${want}, got ${got}"
    echo "$out" | sed 's/^/        /'
    fail_count=$((fail_count + 1))
  fi
}

assert_out() {
  if printf '%s\n' "$LAST_OUT" | grep -Fq -- "$2"; then
    echo "PASS  ${1}"
    pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${1}: output did not contain: $2"
    printf '%s\n' "$LAST_OUT" | sed 's/^/        /'
    fail_count=$((fail_count + 1))
  fi
}

echo "=== sync-agent-skills.sh finding-class suite ==="

# ══════════════════════════════════════════════════════════════════════════
# Fixture tree — mirrors this repo's real shape at small scale: a flat
# skill, a SKILL.md-in-directory skill (D3 exception), a payload file with
# no description (D2), and a file under archive/ (D5).
# ══════════════════════════════════════════════════════════════════════════
SRC="fixture-src"
OUT="fixture-out"
mkdir -p "${WORK}/${SRC}/nested/skillbox" "${WORK}/${SRC}/archive"

cat > "${WORK}/${SRC}/flat-skill.md" <<'EOF'
---
name: flat-skill
description: A synthetic flat-file skill fixture for sync-agent-skills.test.sh.
---
fixture body
EOF

cat > "${WORK}/${SRC}/nested/skillbox/SKILL.md" <<'EOF'
---
name: skillbox
description: A synthetic SKILL.md-in-directory fixture (D3 exception — name is the parent dir).
---
fixture body
EOF

cat > "${WORK}/${SRC}/payload-no-description.md" <<'EOF'
---
name: payload-no-description
---
fixture body — deliberately no description: field (D2 exclusion)
EOF

cat > "${WORK}/${SRC}/archive/archived-skill.md" <<'EOF'
---
name: archived-skill
description: A synthetic archived skill — must be excluded by D5 regardless of its description.
---
fixture body
EOF

echo "--- case 0: clean generate + check round-trip (2 qualifying skills expected) ---"
run_sync "generate against clean fixture" 0 --src-dir "$SRC" --out-dir "$OUT"
assert_out "generate reports 2 skills" "generated 2 skills"

run_sync "check immediately after generate is clean" 0 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "check reports 0 drift" "0 drift"

RESOLVED_N=$(find "${WORK}/${OUT}" -name SKILL.md -type f | wc -l | tr -d ' ')
if [[ "$RESOLVED_N" == "2" ]]; then
  echo "PASS  independent oracle: exactly 2 regular SKILL.md files exist (D2/D5 applied correctly)"
  pass_count=$((pass_count + 1))
else
  echo "FAIL  independent oracle: found ${RESOLVED_N} regular SKILL.md files, expected 2"
  fail_count=$((fail_count + 1))
fi

if [[ ! -L "${WORK}/${OUT}/flat-skill/SKILL.md" ]] &&
   cmp -s "${WORK}/${SRC}/flat-skill.md" "${WORK}/${OUT}/flat-skill/SKILL.md"; then
  echo "PASS  projection artifact is a byte-identical regular file"
  pass_count=$((pass_count + 1))
else
  echo "FAIL  projection artifact must be a byte-identical regular file, not a symlink"
  fail_count=$((fail_count + 1))
fi

# ══════════════════════════════════════════════════════════════════════════
# CASE A — deleted link: --check must fail non-zero and name the missing skill.
# ══════════════════════════════════════════════════════════════════════════
echo "--- case A: deleted link ---"
rm -rf "${WORK}/${OUT}/flat-skill"
run_sync "check after deleting a generated link" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case A: names the missing skill" "DRIFT_MISSING_DIR:flat-skill"
# restore
run_sync "regenerate to restore case A" 0 --src-dir "$SRC" --out-dir "$OUT"

# ══════════════════════════════════════════════════════════════════════════
# CASE B — new source, no link yet: --check must fail non-zero.
# ══════════════════════════════════════════════════════════════════════════
echo "--- case B: new source with no link ---"
cat > "${WORK}/${SRC}/new-skill.md" <<'EOF'
---
name: new-skill
description: A synthetic new skill added after the last generate (D2 qualifying).
---
fixture body
EOF
run_sync "check after adding an unlinked source" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case B: names the missing skill" "DRIFT_MISSING_DIR:new-skill"
# restore
run_sync "regenerate to restore case B" 0 --src-dir "$SRC" --out-dir "$OUT"
rm -f "${WORK}/${SRC}/new-skill.md"
run_sync "regenerate to prune case B's skill" 0 --src-dir "$SRC" --out-dir "$OUT"

# ══════════════════════════════════════════════════════════════════════════
# CASE C — name/dir mismatch (D8): hard fail, in BOTH --check and generate mode.
# ══════════════════════════════════════════════════════════════════════════
echo "--- case C: frontmatter name != projected directory name (D8) ---"
cat > "${WORK}/${SRC}/mismatched-skill.md" <<'EOF'
---
name: totally-different-name
description: A synthetic D8 violation fixture — name field deliberately wrong.
---
fixture body
EOF
run_sync "check with a D8 name/dir mismatch present" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case C (check mode): names the mismatch" "NAME_MISMATCH:mismatched-skill:name_field=totally-different-name"

run_sync "generate with a D8 name/dir mismatch present" 1 --src-dir "$SRC" --out-dir "$OUT"
assert_out "case C (generate mode): also hard-fails, not just --check" "NAME_MISMATCH:mismatched-skill:name_field=totally-different-name"
rm -f "${WORK}/${SRC}/mismatched-skill.md"
run_sync "regenerate to restore after case C" 0 --src-dir "$SRC" --out-dir "$OUT"

# CASE C2 — the name is compared byte by byte, in a UTF-8 locale too. macOS awk gives non-Latin
# letters, invisible characters and emoji no weight there, so each of these read as `good`.
echo "--- case C2: a wrong name that looks right, and bytes that are not text ---"
odd_source() { # odd_source DIR BYTES (a printf format): one skill called good, whose whole source is BYTES
  mkdir -p "${WORK}/$1/src"
  # shellcheck disable=SC2059  # the format is the fixture: it carries the escapes
  printf -- "$2" > "${WORK}/$1/src/good.md"
}
odd_source c2-cyrillic '---\nname: good\320\272\320\276\320\264\ndescription: d\n---\n'
odd_source c2-invisible '---\nname: good\342\200\213\ndescription: d\n---\n'
odd_source c2-nul '---\nname: good\000junk\ndescription: d\n---\n'
for d in c2-cyrillic c2-invisible c2-nul; do
  LC_ALL=en_US.UTF-8 run_sync "generate refuses ${d}" 1 --src-dir "$d/src" --out-dir "$d/out"
  assert_out "${d}: names the mismatch" "NAME_MISMATCH:good:"
done
odd_source c2-latin1 '---\nname: good\ndescription: d\n---\n'
printf '# notes, not a skill\ncaf\351\n' > "${WORK}/c2-latin1/src/notes.md"
LC_ALL=en_US.UTF-8 run_sync "a byte that is not UTF-8 in a file that is no skill stops nothing" 0 --src-dir c2-latin1/src --out-dir c2-latin1/out

# ══════════════════════════════════════════════════════════════════════════
# CASE D — D4 collision: two sources deriving the same name hard-fails
# unless exactly one is a declared alias, in which case the alias is
# skipped and the canonical source is linked (mirrors the real
# slava/note.md vs slava/util/note.md pair).
# ══════════════════════════════════════════════════════════════════════════
echo "--- case D: D4 collision (unresolvable) ---"
cat > "${WORK}/${SRC}/dup-a.md" <<'EOF'
---
name: dup-a
description: First half of a synthetic unresolvable D4 collision fixture.
---
fixture body
EOF
mkdir -p "${WORK}/${SRC}/dupdir"
cat > "${WORK}/${SRC}/dupdir/dup-a.md" <<'EOF'
---
name: dup-a
description: Second half of a synthetic unresolvable D4 collision fixture (not an alias).
---
fixture body
EOF
run_sync "check with two non-alias sources sharing a derived name" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case D: reports the collision pair" "COLLISION:dup-a:"
rm -f "${WORK}/${SRC}/dup-a.md" "${WORK}/${SRC}/dupdir/dup-a.md"

echo "--- case D2: D4 collision resolved via alias-skip ---"
# Mirrors the real slava/note.md vs slava/util/note.md pair: two flat files
# whose basenames both derive to the same name (D3), one of them a
# declared alias (description reads "...alias for /..."). D4's resolution:
# skip the alias, link the canonical (non-alias) source.
cat > "${WORK}/${SRC}/canonical-note.md" <<'EOF'
---
name: canonical-note
description: Canonical half of a synthetic alias-resolved D4 collision fixture.
---
fixture body
EOF
cat > "${WORK}/${SRC}/nested/canonical-note.md" <<'EOF'
---
name: canonical-note
description: Shortcut alias for /canonical-note — this file must be skipped, not linked.
---
fixture body
EOF

run_sync "generate with an alias-resolvable D4 collision" 0 --src-dir "$SRC" --out-dir "$OUT"
assert_out "case D2: alias resolved cleanly, no collision reported" "0 collisions"

run_sync "check after alias-resolved generate is clean" 0 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case D2: check confirms 0 drift post-resolution" "0 drift"

if cmp -s "${WORK}/${SRC}/canonical-note.md" "${WORK}/${OUT}/canonical-note/SKILL.md"; then
  echo "PASS  case D2: canonical (non-alias) source was projected, not the alias"
  pass_count=$((pass_count + 1))
else
  echo "FAIL  case D2: generated file did not match canonical-note.md"
  fail_count=$((fail_count + 1))
fi
rm -f "${WORK}/${SRC}/canonical-note.md" "${WORK}/${SRC}/nested/canonical-note.md"
rm -rf "${WORK}/${SRC}/canonicalbox"
run_sync "regenerate to restore after case D2" 0 --src-dir "$SRC" --out-dir "$OUT"

echo "--- case D3: unsafe traversal-like derived name hard-fails before projection ---"
cat > "${WORK}/${SRC}/...md" <<'EOF'
---
name: ..
description: unsafe fixture
---
EOF
run_sync "generate with traversal-like name" 1 --src-dir "$SRC" --out-dir "$OUT"
assert_out "case D3: rejects unsafe name" "UNSAFE_NAME:.."
rm -f "${WORK}/${SRC}/...md"
run_sync "regenerate to restore after case D3" 0 --src-dir "$SRC" --out-dir "$OUT"

# ══════════════════════════════════════════════════════════════════════════
# CASE E — closed-world manifest rejects every unexpected top-level type and
# every unexpected entry inside an expected skill directory.
# ══════════════════════════════════════════════════════════════════════════
echo "--- case E1: unexpected top-level regular file ---"
printf 'fixture\n' > "${WORK}/${OUT}/unexpected-file"
run_sync "check with an unexpected top-level file" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case E1: names unexpected top-level file" "DRIFT_UNEXPECTED_TOPLEVEL:unexpected-file:type=file"
rm -f "${WORK}/${OUT}/unexpected-file"

echo "--- case E2: unexpected top-level symlink ---"
ln -s flat-skill "${WORK}/${OUT}/unexpected-link"
run_sync "check with an unexpected top-level symlink" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case E2: names unexpected top-level symlink" "DRIFT_UNEXPECTED_TOPLEVEL:unexpected-link:type=symlink"
rm -f "${WORK}/${OUT}/unexpected-link"

echo "--- case E3: unexpected top-level directory ---"
mkdir -p "${WORK}/${OUT}/unexpected-dir"
run_sync "check with an unexpected top-level directory" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case E3: names unexpected top-level directory" "DRIFT_ORPHAN:unexpected-dir"
rm -rf "${WORK}/${OUT}/unexpected-dir"

echo "--- case E4: unexpected nested file ---"
printf 'fixture\n' > "${WORK}/${OUT}/flat-skill/extra.txt"
run_sync "check with an unexpected nested file" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case E4: names unexpected nested file" "DRIFT_UNEXPECTED_ENTRY:flat-skill/extra.txt:type=file"
rm -f "${WORK}/${OUT}/flat-skill/extra.txt"

echo "--- case E6: orphan whose name is a SUFFIX of a real skill ---"
# The manifest lookup was `grep -F "<name><TAB>"` against a name<TAB>path file.
# grep matches anywhere on the line, so `skill` matched inside `flat-skill<TAB>`
# and the orphan was treated as a known skill: invisible to --check, never
# pruned, yet fully discoverable as an injected skill in every harness. The
# E1-E5 canaries could not catch it -- none of their names is a suffix of a
# real skill, so the fixtures structurally could not emit the failing input.
mkdir -p "${WORK}/${OUT}/skill"
printf 'fixture\n' > "${WORK}/${OUT}/skill/SKILL.md"
run_sync "check with a suffix-named orphan directory" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case E6: names the suffix-named orphan" "DRIFT_ORPHAN:skill"
rm -rf "${WORK}/${OUT}/skill"

echo "--- case E7: suffix-named orphan is actually pruned on regeneration ---"
mkdir -p "${WORK}/${OUT}/skill"
printf 'fixture\n' > "${WORK}/${OUT}/skill/SKILL.md"
run_sync "regenerate over a suffix-named orphan" 0 --src-dir "$SRC" --out-dir "$OUT"
if [[ -e "${WORK}/${OUT}/skill" ]]; then
  echo "FAIL  case E7: suffix-named orphan survived regeneration"
  fail_count=$((fail_count + 1))
else
  echo "PASS  case E7: suffix-named orphan pruned"
  pass_count=$((pass_count + 1))
fi
rm -rf "${WORK}/${OUT}/skill"

echo "--- case E5: unexpected nested symlink ---"
ln -s SKILL.md "${WORK}/${OUT}/flat-skill/extra-link"
run_sync "check with an unexpected nested symlink" 1 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case E5: names unexpected nested symlink" "DRIFT_UNEXPECTED_ENTRY:flat-skill/extra-link:type=symlink"
rm -f "${WORK}/${OUT}/flat-skill/extra-link"

run_sync "check after closed-world canaries is clean" 0 --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case E: final check confirms 0 drift" "0 drift"

# ══════════════════════════════════════════════════════════════════════════
# case F — --staged-only (P1284)
#
# The defect it closes: --check cmp's the whole working tree, so a co-tenant's
# unstaged edit anywhere under the source tree fails EVERY other session's
# unrelated commit (docs/process-learnings.md, three occurrences).
#
# These cases need a REAL git repo, because the flag's whole job is to read
# `git diff --cached`. The rest of this suite runs outside one on purpose, so
# the fixture is built in its own subdirectory.
#
# Both directions are covered, which is what gate 7c asks for: the flag must
# still CATCH drift the commit contains (F2, F4), not merely stop refusing.
# ══════════════════════════════════════════════════════════════════════════
echo "--- case F: --staged-only scopes drift to the commit ---"
GITFIX="${WORK}/gitfix"
mkdir -p "${GITFIX}/${SRC}" "${GITFIX}/${OUT}"
cp "${WORK}/${SRC}/flat-skill.md" "${GITFIX}/${SRC}/flat-skill.md"
cat > "${GITFIX}/${SRC}/other-skill.md" <<'EOF'
---
name: other-skill
description: A synthetic second skill standing in for a CO-TENANT's file.
---
fixture body
EOF
(
  cd "$GITFIX"
  git init -q -b main
  git config user.email t@t.t
  git config user.name t
)
run_sync_in() {   # run_sync_in DIR NAME WANT -- ARGS...
  local dir="$1" name="$2" want="$3"; shift 3
  local got=0 out=""
  out="$(cd "$dir" && "$SCRIPT" "$@" 2>&1)" || got=$?
  LAST_OUT="$out"
  if [[ "$got" == "$want" ]]; then
    echo "PASS  ${name}: exit ${got}"; pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${name}: expected exit ${want}, got ${got}"
    echo "$out" | sed 's/^/        /'; fail_count=$((fail_count + 1))
  fi
}

run_sync_in "$GITFIX" "gitfix: generate a clean projection" 0 --src-dir "$SRC" --out-dir "$OUT"
(cd "$GITFIX" && git add "$SRC" "$OUT" >/dev/null 2>&1 && git commit -qm "fixture baseline")

# F1 — the incident, reproduced: a co-tenant edits a file this commit never
# touches. Plain --check refuses; --staged-only lets the commit through.
printf 'a co-tenant is still typing\n' >> "${GITFIX}/${SRC}/other-skill.md"
(cd "$GITFIX" && git add "${SRC}/flat-skill.md" >/dev/null 2>&1)
run_sync_in "$GITFIX" "case F1a: plain --check refuses on a co-tenant's unstaged edit" 1 \
  --check --src-dir "$SRC" --out-dir "$OUT"
assert_out "case F1a: names the co-tenant's skill" "DRIFT_CONTENT_MISMATCH:other-skill"
run_sync_in "$GITFIX" "case F1b: --staged-only ignores it" 0 \
  --check --staged-only --src-dir "$SRC" --out-dir "$OUT"

# F2 — the control that makes F1 meaningful: drift in a file the commit DOES
# contain must still be caught. Without this, F1 only proves the flag is inert.
printf 'my own unsynced edit\n' >> "${GITFIX}/${SRC}/flat-skill.md"
(cd "$GITFIX" && git add "${SRC}/flat-skill.md" >/dev/null 2>&1)
run_sync_in "$GITFIX" "case F2: --staged-only still catches STAGED drift" 1 \
  --check --staged-only --src-dir "$SRC" --out-dir "$OUT"
assert_out "case F2: names the staged skill" "DRIFT_CONTENT_MISMATCH:flat-skill"

# F3 — a staged PROJECTION edit is in scope too, even when the source is not
# staged: hand-editing .agents/skills/ is the other way the two diverge.
run_sync_in "$GITFIX" "gitfix: regenerate to a clean state" 0 --src-dir "$SRC" --out-dir "$OUT"
(cd "$GITFIX" && git add -- "$SRC" "$OUT" >/dev/null 2>&1 && git commit -qm "resync" >/dev/null 2>&1)
printf 'hand-edited projection\n' >> "${GITFIX}/${OUT}/flat-skill/SKILL.md"
(cd "$GITFIX" && git add -- "${OUT}/flat-skill/SKILL.md" >/dev/null 2>&1)
run_sync_in "$GITFIX" "case F3: a staged projection edit is in scope" 1 \
  --check --staged-only --src-dir "$SRC" --out-dir "$OUT"
assert_out "case F3: names the skill whose projection was staged" "DRIFT_CONTENT_MISMATCH:flat-skill"
run_sync_in "$GITFIX" "gitfix: regenerate after F3" 0 --src-dir "$SRC" --out-dir "$OUT"
(cd "$GITFIX" && git add -- "$OUT" >/dev/null 2>&1 && git commit -qm "resync F3" >/dev/null 2>&1)

# F5 — P1284 code review (codex, 2026-09-09). `git diff --cached --name-only`
# C-quotes any path with a non-ASCII byte under the default core.quotePath, so
# the string arriving here was `"fixture-src/caf\303\251/nested-skill.md"` —
# quotes included — which matched neither the source nor the projection prefix.
# The skill fell out of scope and a commit carrying real drift passed. The
# directory carries the non-ASCII, not the projected NAME: a non-ASCII name is
# already a D9 hard fail, so this is the only shape that reaches the scan.
mkdir -p "${GITFIX}/${SRC}/café"
cat > "${GITFIX}/${SRC}/café/nested-skill.md" <<'EOF'
---
name: nested-skill
description: A synthetic skill under a non-ASCII directory (quotePath escaping).
---
fixture body
EOF
run_sync_in "$GITFIX" "gitfix: regenerate with the non-ASCII path" 0 --src-dir "$SRC" --out-dir "$OUT"
(cd "$GITFIX" && git add -- "$SRC" "$OUT" >/dev/null 2>&1 && git commit -qm "add non-ascii skill" >/dev/null 2>&1)
printf 'drift under a non-ASCII directory\n' >> "${GITFIX}/${SRC}/café/nested-skill.md"
(cd "$GITFIX" && git add -- "${SRC}/café/nested-skill.md" >/dev/null 2>&1)
run_sync_in "$GITFIX" "case F5: a staged non-ASCII source path is still in scope" 1 \
  --check --staged-only --src-dir "$SRC" --out-dir "$OUT"
assert_out "case F5: names the skill behind the quoted path" "DRIFT_CONTENT_MISMATCH:nested-skill"
run_sync_in "$GITFIX" "gitfix: regenerate after F5" 0 --src-dir "$SRC" --out-dir "$OUT"
(cd "$GITFIX" && git add -- "$SRC" "$OUT" >/dev/null 2>&1 && git commit -qm "resync F5" >/dev/null 2>&1)

# F4 — outside a git work tree the flag must DEGRADE TO A FULL CHECK, never to
# a silent pass. A gate that quietly does nothing where git is absent is worse
# than no gate: it reports OK.
printf 'drift with no git repo in sight\n' >> "${WORK}/${SRC}/flat-skill.md"
run_sync "case F4: --staged-only outside a git repo still checks everything" 1 \
  --check --staged-only --src-dir "$SRC" --out-dir "$OUT"
assert_out "case F4: says the flag was ignored" "--staged-only ignored"
run_sync "regenerate to restore after case F4" 0 --src-dir "$SRC" --out-dir "$OUT"
run_sync "check after case F4 is clean" 0 --check --src-dir "$SRC" --out-dir "$OUT"

# ══════════════════════════════════════════════════════════════════════════
# case G — the checker fails CLOSED on its own internal failure (P1472)
#
# Before P1472 a failed `mktemp -d` left WORK empty, every scratch write went
# to /candidates.tsv and friends and failed, and the script still printed
# "OK —  skills in sync" (empty count) with exit 0: indistinguishable from a
# clean run by exit code. Internal failure is now exit 3 — asserted exactly,
# so a crash (127, 126) cannot score as the intended refusal.
# ══════════════════════════════════════════════════════════════════════════
echo "--- case G: internal failure is never reported as OK ---"
refute_out() {   # refute_out NAME STRING
  if grep -Fq -- "$2" <<< "$LAST_OUT"; then
    echo "FAIL  ${1}: output still contains: $2"; fail_count=$((fail_count + 1))
  else
    echo "PASS  ${1}"; pass_count=$((pass_count + 1))
  fi
}
assert_no_ok() {   # assert_no_ok NAME — the OK line must not appear in LAST_OUT
  if grep -Fq -- "--check: OK" <<< "$LAST_OUT"; then
    echo "FAIL  ${1}: printed the OK line after an internal failure"
    fail_count=$((fail_count + 1))
  else
    echo "PASS  ${1}"
    pass_count=$((pass_count + 1))
  fi
}
run_sync_env() {   # run_sync_env NAME WANT ENV-ASSIGNMENT -- ARGS...
  local name="$1" want="$2" envset="$3"; shift 3
  local got=0 out=""
  out="$(cd "$WORK" && env "$envset" "$SCRIPT" "$@" 2>&1)" || got=$?
  LAST_OUT="$out"
  if [[ "$got" == "$want" ]]; then
    echo "PASS  ${name}: exit ${got}"; pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${name}: expected exit ${want}, got ${got}"
    echo "$out" | tail -5 | sed 's/^/        /'; fail_count=$((fail_count + 1))
  fi
}
run_sync_env "case G1: nonexistent TMPDIR refuses" 3 "TMPDIR=${WORK}/no-such-tmpdir" \
  --check --src-dir "$SRC" --out-dir "$OUT"
assert_no_ok "case G1: no OK line"
assert_out "case G1: names the failure" "INTERNAL ERROR"

# chmod 555 does not stop root (and some CI containers), so probe the
# premise first and skip, loudly, when the dir is writable anyway. G1 still
# covers the failure path there.
mkdir -p "${WORK}/readonly-tmp" && chmod 555 "${WORK}/readonly-tmp"
if [[ "$(id -u)" -eq 0 ]] || touch "${WORK}/readonly-tmp/.probe" 2>/dev/null; then
  echo "SKIP  case G2: chmod 555 does not make TMPDIR unwritable here (uid $(id -u)); G1 covers the failure path"
  rm -f "${WORK}/readonly-tmp/.probe"
else
  run_sync_env "case G2: unwritable TMPDIR refuses" 3 "TMPDIR=${WORK}/readonly-tmp" \
    --check --src-dir "$SRC" --out-dir "$OUT"
  assert_no_ok "case G2: no OK line"
fi
chmod 755 "${WORK}/readonly-tmp"

# G3 — --staged-only must not turn a FAILED `git diff --cached` into an empty
# scope (empty scope = every skill out of scope = OK). A git shim that fails
# only that subcommand, in the gitfix repo, with real drift staged.
mkdir -p "${WORK}/gitshim"
REAL_GIT="$(command -v git)"
cat > "${WORK}/gitshim/git" <<EOF
#!/usr/bin/env bash
[[ "\${1:-}" == "diff" ]] && { echo "shim: git diff refused" >&2; exit 128; }
exec "${REAL_GIT}" "\$@"
EOF
chmod +x "${WORK}/gitshim/git"
printf 'staged drift behind a failing git diff\n' >> "${GITFIX}/${SRC}/flat-skill.md"
(cd "$GITFIX" && git add -- "${SRC}/flat-skill.md" >/dev/null 2>&1)
got=0; LAST_OUT="$(cd "$GITFIX" && PATH="${WORK}/gitshim:${PATH}" "$SCRIPT" --check --staged-only --src-dir "$SRC" --out-dir "$OUT" 2>&1)" || got=$?
if [[ "$got" == "3" ]]; then
  echo "PASS  case G3: a failed git diff --cached refuses: exit 3"; pass_count=$((pass_count + 1))
else
  echo "FAIL  case G3: expected exit 3 on a failed git diff --cached, got ${got}"
  printf '%s\n' "$LAST_OUT" | tail -5 | sed 's/^/        /'; fail_count=$((fail_count + 1))
fi
assert_no_ok "case G3: no OK line"
run_sync_in "$GITFIX" "gitfix: regenerate after G3" 0 --src-dir "$SRC" --out-dir "$OUT"
(cd "$GITFIX" && git add -- "$SRC" "$OUT" >/dev/null 2>&1 && git commit -qm "resync G3" >/dev/null 2>&1)

# G5 — an UNREADABLE source is an internal failure, not "no description"
# (Codex review, P1472). has_description's awk failed to open the file, the
# `|| continue` read that as "not a skill", and a staged new skill with no
# mirror passed `--check --staged-only` as "OK — 1 skills in sync". Staged
# first, then chmod 000 (git cannot add an unreadable file).
cannot_deny() {   # cannot_deny DIR-OR-FILE — true when permissions will not deny us (root, some CI)
  [[ "$(id -u)" -eq 0 ]]
}
cat > "${GITFIX}/${SRC}/beta.md" <<'EOF'
---
name: beta
description: A synthetic new skill, staged, unreadable, with no mirror.
---
fixture body
EOF
(cd "$GITFIX" && git add -- "${SRC}/beta.md" >/dev/null 2>&1)
chmod 000 "${GITFIX}/${SRC}/beta.md"
if cannot_deny || cat "${GITFIX}/${SRC}/beta.md" >/dev/null 2>&1; then
  echo "SKIP  case G5: chmod 000 does not deny reads here (uid $(id -u))"
else
  run_sync_in "$GITFIX" "case G5a: unreadable staged source refuses under --staged-only" 3 \
    --check --staged-only --src-dir "$SRC" --out-dir "$OUT"
  assert_no_ok "case G5a: no OK line"
  assert_out "case G5a: names the unreadable source" "beta.md"
  run_sync_in "$GITFIX" "case G5b: unreadable source refuses under plain --check" 3 \
    --check --src-dir "$SRC" --out-dir "$OUT"
  run_sync_in "$GITFIX" "case G5c: unreadable source refuses in generate mode" 3 \
    --src-dir "$SRC" --out-dir "$OUT"
fi
chmod 644 "${GITFIX}/${SRC}/beta.md"
(cd "$GITFIX" && git rm -q --cached -- "${SRC}/beta.md" >/dev/null 2>&1)
rm -f "${GITFIX}/${SRC}/beta.md"
run_sync_in "$GITFIX" "gitfix: regenerate after G5" 0 --src-dir "$SRC" --out-dir "$OUT"

# G6 — a cleanup the OS refuses is a failed generation, not a success (Codex
# review, P1472). An unexpected entry inside a skill dir, and an orphan dir,
# each holding a file in a chmod 555 directory: rm cannot remove them, and
# generate used to print the permission errors, keep the files, and report
# "generated ... 0 orphan(s) pruned" with exit 0.
mkdir -p "${WORK}/${OUT}/flat-skill/extra"
printf 'fixture\n' > "${WORK}/${OUT}/flat-skill/extra/SKILL.md"
chmod 555 "${WORK}/${OUT}/flat-skill/extra"
if cannot_deny || touch "${WORK}/${OUT}/flat-skill/extra/.probe" 2>/dev/null; then
  echo "SKIP  case G6: chmod 555 does not deny deletes here (uid $(id -u))"
  rm -f "${WORK}/${OUT}/flat-skill/extra/.probe"
else
  run_sync "case G6a: denied cleanup inside a skill dir refuses" 3 --src-dir "$SRC" --out-dir "$OUT"
  refute_out "case G6a: does not report a generation" "sync-agent-skills: generated"
fi
chmod 755 "${WORK}/${OUT}/flat-skill/extra"
rm -rf "${WORK}/${OUT}/flat-skill/extra"
mkdir -p "${WORK}/${OUT}/orphan-x/inner"
printf 'fixture\n' > "${WORK}/${OUT}/orphan-x/inner/file"
chmod 555 "${WORK}/${OUT}/orphan-x/inner"
if cannot_deny || touch "${WORK}/${OUT}/orphan-x/inner/.probe" 2>/dev/null; then
  echo "SKIP  case G6b: chmod 555 does not deny deletes here (uid $(id -u))"
  rm -f "${WORK}/${OUT}/orphan-x/inner/.probe"
else
  run_sync "case G6b: denied orphan prune refuses" 3 --src-dir "$SRC" --out-dir "$OUT"
  refute_out "case G6b: does not count a prune that failed" "1 orphan(s) pruned"
fi
chmod 755 "${WORK}/${OUT}/orphan-x/inner"
rm -rf "${WORK}/${OUT}/orphan-x"
run_sync "regenerate after G6" 0 --src-dir "$SRC" --out-dir "$OUT"
run_sync "check after G6 is clean" 0 --check --src-dir "$SRC" --out-dir "$OUT"

# G7/G8 — the script's reads of its OWN scratch files fail closed (Codex review,
# P1472 final round). A loop fed by `done < FILE` whose redirect fails runs zero
# times, so an unreadable sources.txt printed "OK — 0 skills in sync", exit 0;
# and name_in_commit read awk's "cannot open" (2) as "not in this commit", so an
# unreadable staged-names.txt put every skill out of scope and passed a commit
# with staged drift. Provoked the way Codex did: a `sort` shim that sorts, then
# revokes read permission on the file it just wrote. No seam in the script.
mkdir -p "${WORK}/sortshim"
REAL_SORT="$(command -v sort)"
cat > "${WORK}/sortshim/sort" <<EOF
#!/usr/bin/env bash
"${REAL_SORT}" "\$@" || exit \$?
out=""; prev=""
for a in "\$@"; do [[ "\$prev" == "-o" ]] && out="\$a"; prev="\$a"; done
if [[ -n "\$out" && "\$(basename "\$out")" == "\${SHIM_REVOKE:-}" ]]; then chmod 000 "\$out"; fi
exit 0
EOF
chmod +x "${WORK}/sortshim/sort"
run_shim() {   # run_shim DIR NAME WANT REVOKE-BASENAME -- ARGS...
  local dir="$1" name="$2" want="$3" revoke="$4"; shift 4
  local got=0
  LAST_OUT="$(cd "$dir" && PATH="${WORK}/sortshim:${PATH}" SHIM_REVOKE="$revoke" "$SCRIPT" "$@" 2>&1)" || got=$?
  if [[ "$got" == "$want" ]]; then
    echo "PASS  ${name}: exit ${got}"; pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${name}: expected exit ${want}, got ${got}"
    printf '%s\n' "$LAST_OUT" | tail -5 | sed 's/^/        /'; fail_count=$((fail_count + 1))
  fi
}
if cannot_deny; then
  echo "SKIP  case G7/G8: chmod 000 does not deny reads here (uid $(id -u))"
else
  run_shim "$WORK" "case G7: unreadable sources.txt refuses" 3 sources.txt \
    --check --src-dir "$SRC" --out-dir "$OUT"
  assert_no_ok "case G7: no OK line"
  assert_out "case G7: names the scratch file" "sources.txt"
  run_shim "$WORK" "case G7b: unreadable sources.txt refuses in generate mode" 3 sources.txt \
    --src-dir "$SRC" --out-dir "$OUT"
  printf 'staged drift behind an unreadable scope file\n' >> "${GITFIX}/${SRC}/flat-skill.md"
  (cd "$GITFIX" && git add -- "${SRC}/flat-skill.md" >/dev/null 2>&1)
  run_shim "$GITFIX" "case G8: unreadable staged-names.txt refuses" 3 staged-names.txt \
    --check --staged-only --src-dir "$SRC" --out-dir "$OUT"
  assert_no_ok "case G8: no OK line"
  assert_out "case G8: names the scratch file" "staged-names.txt"
  run_sync_in "$GITFIX" "gitfix: regenerate after G8" 0 --src-dir "$SRC" --out-dir "$OUT"
  (cd "$GITFIX" && git add -- "$SRC" "$OUT" >/dev/null 2>&1 && git commit -qm "resync G8" >/dev/null 2>&1)
fi
run_sync "check after G7/G8 is clean" 0 --check --src-dir "$SRC" --out-dir "$OUT"

# G4 — must-pass on the REAL tree (gate 7c): the shipped mirror is in sync, and
# the OK line's count equals an oracle the script does not compute — the number
# of regular SKILL.md files on disk. A run that "passes" with an empty or wrong
# count fails here. Read-only: --check changes nothing on disk.
echo "--- case G4: the real repo tree is in sync, with a real count ---"
got=0; LAST_OUT="$(cd "$REPO_ROOT" && "$SCRIPT" --check 2>&1)" || got=$?
REAL_N="$(find "${REPO_ROOT}/.agents/skills" -mindepth 2 -maxdepth 2 -name SKILL.md -type f | wc -l | tr -d ' ')"
if [[ "$got" == "0" ]] && grep -Fq "OK — ${REAL_N} skills in sync" <<< "$LAST_OUT" && [[ "$REAL_N" -gt 0 ]]; then
  echo "PASS  case G4: real tree OK with ${REAL_N} skills (oracle: SKILL.md files on disk)"; pass_count=$((pass_count + 1))
else
  echo "FAIL  case G4: real tree expected exit 0 and 'OK — ${REAL_N} skills', got exit ${got}"
  printf '%s\n' "$LAST_OUT" | tail -5 | sed 's/^/        /'; fail_count=$((fail_count + 1))
fi

# ══════════════════════════════════════════════════════════════════════════
# case H — pre-commit-checks.sh check 22, the CALLER (P1472)
#
# The hook cannot be run by name from an agent session, and it would run every
# other check too. So check 22 is extracted verbatim — from its header comment
# to the next check's header — and sourced into a fixture repo with the real
# run_quiet lib. Nothing is substituted. If the anchors move, extraction yields
# nothing and this case fails loudly rather than passing on an empty snippet.
# ══════════════════════════════════════════════════════════════════════════
echo "--- case H: check 22 fails closed and its hint names exact paths ---"
PCC="${REPO_ROOT}/scripts/pre-commit-checks.sh"
GATE_SNIPPET="${WORK}/gate22.sh"
awk '/^# 22\. Agent-skills sync gate/ { on = 1 } /^# Codex lifecycle-hook gate/ { on = 0 } on' "$PCC" > "$GATE_SNIPPET"
if grep -Fq 'run_quiet "Agent skills sync (P1151)"' "$GATE_SNIPPET" && bash -n "$GATE_SNIPPET" 2>/dev/null; then
  echo "PASS  case H: check 22 extracted and parses ($(wc -l < "$GATE_SNIPPET" | tr -d ' ') lines)"; pass_count=$((pass_count + 1))
else
  echo "FAIL  case H: could not extract check 22 from scripts/pre-commit-checks.sh — anchors moved?"
  fail_count=$((fail_count + 1))
fi

# The hook's own top-level `set` lines (today `set -e`), applied before the
# snippet runs. Without them a statement that would kill the real hook — the
# Codex-found `x="$(... | grep -v ...)"` that returns 1 on empty output —
# passes here while the real commit dies before printing the hint.
HOOK_SET_OPTS="$(grep -E '^set -[a-z]+' "$PCC" | sed 's/[[:space:]]*#.*$//')"
if [[ "$HOOK_SET_OPTS" == *"set -"*e* ]]; then
  echo "PASS  case H: gate runs under the hook's shell options (${HOOK_SET_OPTS//$'\n'/; })"; pass_count=$((pass_count + 1))
else
  echo "FAIL  case H: could not read the hook's set -e line from pre-commit-checks.sh (got '${HOOK_SET_OPTS}')"
  fail_count=$((fail_count + 1))
fi
GATE_ERRORS=""
run_gate() {   # run_gate DIR — source check 22 with cwd DIR; sets LAST_OUT and GATE_ERRORS
  LAST_OUT="$(cd "$1" && env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE -u GIT_COMMON_DIR \
    bash -c 'eval "$3"
             RED=""; GREEN=""; YELLOW=""; NC=""; ERRORS=0; WARNINGS=0
             . "$1" || exit 90
             . "$2"
             echo "GATE_ERRORS=${ERRORS}"' _ "${REPO_ROOT}/scripts/lib/run-quiet.sh" "$GATE_SNIPPET" "$HOOK_SET_OPTS" 2>&1)"
  GATE_ERRORS="$(printf '%s\n' "$LAST_OUT" | sed -n 's/^GATE_ERRORS=//p' | tail -1)"
}
assert_gate() {   # assert_gate NAME WANT-ERRORS
  if [[ "$GATE_ERRORS" == "$2" ]]; then
    echo "PASS  ${1}: ERRORS=${GATE_ERRORS}"; pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${1}: expected ERRORS=${2}, got '${GATE_ERRORS}'"
    printf '%s\n' "$LAST_OUT" | tail -12 | sed 's/^/        /'; fail_count=$((fail_count + 1))
  fi
}

# A fixture laid out exactly like the repo: the gate calls the script by its
# real relative path with its default --src-dir/--out-dir.
GATEFIX="${WORK}/gatefix"
mkdir -p "${GATEFIX}/scripts" "${GATEFIX}/.claude/commands/slava"
cp "$SCRIPT" "${GATEFIX}/scripts/sync-agent-skills.sh"
cp "${WORK}/${SRC}/flat-skill.md" "${GATEFIX}/.claude/commands/slava/flat-skill.md"
# 7d: the must-fail control below mutates a COPY of a real, shipped mirror file,
# not only synthetic fixture text. Pick the first real skill whose name: field
# matches its directory, so the copy is a valid source in the fixture.
REAL_SKILL=""
for d in "${REPO_ROOT}"/.agents/skills/*/; do
  n="$(basename "$d")"
  nf="$( [[ -f "${d}SKILL.md" ]] && grep -m1 '^name:' "${d}SKILL.md" )"
  if [[ "$nf" =~ ^name:[[:space:]]*[\'\"]?([a-z0-9._-]+)[\'\"]?[[:space:]]*$ ]] && [[ "${BASH_REMATCH[1]}" == "$n" ]]; then
    REAL_SKILL="$n"; break
  fi
done
cp "${REPO_ROOT}/.agents/skills/${REAL_SKILL}/SKILL.md" "${GATEFIX}/.claude/commands/slava/${REAL_SKILL}.md"
(
  cd "$GATEFIX"
  git init -q -b main
  git config user.email t@t.t
  git config user.name t
  ./scripts/sync-agent-skills.sh >/dev/null 2>&1
  git add -- scripts .claude .agents >/dev/null 2>&1
  git commit -qm "gate fixture baseline" >/dev/null 2>&1
)

# H0 — the normal commit path (gate 7c): a source edit regenerated and staged
# with its mirror passes.
printf 'an edit, properly regenerated\n' >> "${GATEFIX}/.claude/commands/slava/flat-skill.md"
(cd "$GATEFIX" && ./scripts/sync-agent-skills.sh >/dev/null 2>&1 &&
  git add -- .claude/commands/slava/flat-skill.md .agents/skills/flat-skill/SKILL.md >/dev/null 2>&1)
run_gate "$GATEFIX"
assert_gate "case H0: in-sync staged skill passes check 22" 0

# H1 — missing callee: blocking, and it names the path.
mv "${GATEFIX}/scripts/sync-agent-skills.sh" "${WORK}/sas-aside.sh"
run_gate "$GATEFIX"
assert_gate "case H1: missing script blocks the commit" 1
assert_out "case H1: names the script that could not run" "scripts/sync-agent-skills.sh"
refute_out "case H1: no longer reports a skip" "skipping agent-skills sync gate"

# H2 — dangling symlink in its place: blocking.
ln -s "${WORK}/no-such-target.sh" "${GATEFIX}/scripts/sync-agent-skills.sh"
run_gate "$GATEFIX"
assert_gate "case H2: dangling symlink blocks the commit" 1
rm -f "${GATEFIX}/scripts/sync-agent-skills.sh"
mv "${WORK}/sas-aside.sh" "${GATEFIX}/scripts/sync-agent-skills.sh"
run_gate "$GATEFIX"
assert_gate "case H1/H2: restored script passes again" 0

# H3 — stale mirror: the hint names the exact mirror path and --files, and
# never the bare-directory re-stage.
printf 'an edit nobody regenerated\n' >> "${GATEFIX}/.claude/commands/slava/flat-skill.md"
(cd "$GATEFIX" && git add -- .claude/commands/slava/flat-skill.md >/dev/null 2>&1)
run_gate "$GATEFIX"
assert_gate "case H3: stale mirror blocks the commit" 1
assert_out "case H3: hint names the exact mirror path" "git add -- .agents/skills/flat-skill/SKILL.md"
assert_out "case H3: hint names commit-to-main --files" "commit-to-main --files"
refute_out "case H3: no bare-directory re-stage" "re-stage .agents/skills/"
(cd "$GATEFIX" && ./scripts/sync-agent-skills.sh >/dev/null 2>&1 &&
  git add -- .agents/skills/flat-skill/SKILL.md >/dev/null 2>&1 && git commit -qm "resync H3" >/dev/null 2>&1)

# H4 — 7d control: a COPY of a real shipped mirror file, hand-edited and staged.
if [[ -n "$REAL_SKILL" ]]; then
  printf 'hand edit to a real mirror copy\n' >> "${GATEFIX}/.agents/skills/${REAL_SKILL}/SKILL.md"
  (cd "$GATEFIX" && git add -- ".agents/skills/${REAL_SKILL}/SKILL.md" >/dev/null 2>&1)
  run_gate "$GATEFIX"
  assert_gate "case H4: hand-edited real mirror copy (${REAL_SKILL}) blocks" 1
  assert_out "case H4: hint names that real mirror path" "git add -- .agents/skills/${REAL_SKILL}/SKILL.md"
  (cd "$GATEFIX" && ./scripts/sync-agent-skills.sh >/dev/null 2>&1 &&
    git add -- ".agents/skills/${REAL_SKILL}/SKILL.md" >/dev/null 2>&1 && git commit -qm "resync H4" >/dev/null 2>&1)
else
  echo "FAIL  case H4: no real skill with a matching name: field found under .agents/skills"
  fail_count=$((fail_count + 1))
fi

# H5 — a drift kind the hint does not know is printed raw, never dropped; and a
# failure with no drift lines says regenerating will not fix it.
cp "${GATEFIX}/scripts/sync-agent-skills.sh" "${WORK}/sas-aside.sh"
printf '#!/usr/bin/env bash\necho "DRIFT_FUTURE_KIND:fixture-thing" 1>&2\nexit 1\n' > "${GATEFIX}/scripts/sync-agent-skills.sh"
run_gate "$GATEFIX"
assert_gate "case H5a: unknown drift kind still blocks" 1
# The raw line also appears in run_quiet's echo of the output, so the assertion
# is on the HINT's own header — the first draft asserted the raw line and passed
# against the unfixed gate.
assert_out "case H5a: hint flags drift it cannot map to a path" "Drift this hint cannot map to a path"
printf '#!/usr/bin/env bash\necho "NAME_MISMATCH:fixture" 1>&2\nexit 1\n' > "${GATEFIX}/scripts/sync-agent-skills.sh"
run_gate "$GATEFIX"
assert_gate "case H5b: a non-drift failure blocks" 1
assert_out "case H5b: says regenerating will not fix it" "regenerating will not fix it"
mv "${WORK}/sas-aside.sh" "${GATEFIX}/scripts/sync-agent-skills.sh"

# H7/H8 — the hint is something a person PASTES, so the test pastes it: regenerate,
# then run the printed `git add` line exactly as printed. It must exit 0 and leave
# a commit check 22 accepts (Codex review, P1472 final round).
paste_hint() {   # paste_hint NAME — regenerate GATEFIX, eval the hint's git add line, re-run the gate
  local name="$1" hint got=0 esc=$'\033'
  # run-quiet.sh sets the hook's real colours, so strip ANSI codes as a terminal would.
  hint="$(printf '%s\n' "$LAST_OUT" | sed "s/${esc}\[[0-9;]*m//g" | sed -n 's/^[[:space:]]*\(git add .*\)$/\1/p' | head -1)"
  if [[ -z "$hint" ]]; then
    echo "FAIL  ${name}: no git add line in the hint"; fail_count=$((fail_count + 1)); return
  fi
  (cd "$GATEFIX" && ./scripts/sync-agent-skills.sh >/dev/null 2>&1 && eval "$hint") >/dev/null 2>&1 || got=$?
  if [[ "$got" == "0" ]]; then
    echo "PASS  ${name}: pasted hint exits 0"; pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${name}: pasted hint exited ${got}: ${hint}"; fail_count=$((fail_count + 1))
  fi
  # Oracle independent of check 22 (which reads the working tree, so it passes
  # once regeneration deletes the file even if the index still adds it): after
  # the paste, the index must hold exactly what regeneration left on disk.
  local leftover
  leftover="$(cd "$GATEFIX" && git status --porcelain -- .agents/skills 2>&1)"
  if [[ -z "$leftover" ]]; then
    echo "PASS  ${name}: index matches the regenerated mirror"; pass_count=$((pass_count + 1))
  else
    echo "FAIL  ${name}: index still differs from the regenerated mirror: ${leftover}"; fail_count=$((fail_count + 1))
  fi
}

# H7 — a path with a space. Unquoted, `git add .agents/.../extra notes.md` is two
# pathspecs and git exits 128.
printf 'fixture\n' > "${GATEFIX}/.agents/skills/flat-skill/extra notes.md"
(cd "$GATEFIX" && git add -- ".agents/skills/flat-skill/extra notes.md" >/dev/null 2>&1)
run_gate "$GATEFIX"
assert_gate "case H7: a staged stray file with a space blocks" 1
assert_out "case H7: the path is printed as one quoted word" "'.agents/skills/flat-skill/extra notes.md'"
paste_hint "case H7"

# H8 — an orphan whose only tracked file is a README. The hint used to invent
# `<orphan>/SKILL.md`, a path git has never seen (exit 128 when pasted).
mkdir -p "${GATEFIX}/.agents/skills/orphan-fixture"
printf 'fixture\n' > "${GATEFIX}/.agents/skills/orphan-fixture/README.md"
(cd "$GATEFIX" && git add -- .agents/skills/orphan-fixture/README.md >/dev/null 2>&1)
run_gate "$GATEFIX"
assert_gate "case H8: a staged orphan dir blocks" 1
assert_out "case H8: hint names the orphan's real tracked file" ".agents/skills/orphan-fixture/README.md"
refute_out "case H8: hint does not invent a SKILL.md" "orphan-fixture/SKILL.md"
paste_hint "case H8"
(cd "$GATEFIX" && git commit -qm "after H7/H8" >/dev/null 2>&1)

# H6 — gate 7c on the REAL skill tree, in a throwaway repo: copies of the
# shipped .claude/commands/slava and .agents/skills, committed, then a real
# skill edited, regenerated and staged with its mirror. Must pass. Not run on
# the live index: on a shared checkout a co-tenant's staged drift would fail
# this suite while the gate is behaving correctly.
REALFIX="${WORK}/realfix"
mkdir -p "${REALFIX}/scripts" "${REALFIX}/.claude/commands" "${REALFIX}/.agents"
cp "$SCRIPT" "${REALFIX}/scripts/sync-agent-skills.sh"
cp -R "${REPO_ROOT}/.claude/commands/slava" "${REALFIX}/.claude/commands/"
cp -R "${REPO_ROOT}/.agents/skills" "${REALFIX}/.agents/"
REAL_SRC="$(cd "$REALFIX" && find .claude/commands/slava -name "${REAL_SKILL}.md" -not -path '*/archive/*' | head -1)"
(
  cd "$REALFIX"
  git init -q -b main
  git config user.email t@t.t
  git config user.name t
  git add -- scripts .claude .agents >/dev/null 2>&1
  git commit -qm "real-tree baseline" >/dev/null 2>&1
  printf '\nan in-sync edit to a real skill\n' >> "$REAL_SRC"
  ./scripts/sync-agent-skills.sh >/dev/null 2>&1
  git add -- "$REAL_SRC" ".agents/skills/${REAL_SKILL}/SKILL.md" >/dev/null 2>&1
)
if [[ -n "$REAL_SRC" ]]; then
  run_gate "$REALFIX"
  assert_gate "case H6: real skill tree, in-sync edit staged, passes check 22" 0
else
  echo "FAIL  case H6: could not find the source for real skill '${REAL_SKILL}'"
  fail_count=$((fail_count + 1))
fi

# Informational only, never scored: the same check against this checkout's
# live index, whose contents belong to whoever is staging right now.
run_gate "$REPO_ROOT"
echo "INFO  check 22 against the live index of this checkout: ERRORS=${GATE_ERRORS:-unknown} (not scored)"


echo ""
echo "=== ${pass_count} passed, ${fail_count} failed ==="
[[ "$fail_count" -eq 0 ]] || exit 1
exit 0

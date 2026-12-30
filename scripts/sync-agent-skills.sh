#!/usr/bin/env bash
# scripts/sync-agent-skills.sh — project .claude/commands/slava/**/*.md into a
# directory-per-skill tree at .agents/skills/, so non-Claude harnesses (DeepSeek
# Harness, Codex, ...) that only understand the Agent Skills convention
# (<name>/SKILL.md) can discover this repo's skills. (P1151)
#
# .claude/commands/slava/ remains the single source of truth. .agents/skills/
# is fully generated and is committed (see .gitignore comment) so a fresh
# clone, a cloud agent VM, or a worktree has the projection without running
# this script. NEVER hand-edit anything under .agents/skills/ — regenerate.
#
# Rules applied (see features/p1151_universal_multi_harness_architecture.md §2):
#   D2 — a source is projected iff its frontmatter has a `description:` field.
#        This is what excludes payload files (criteria/*.md, agent.md,
#        synthesizer.md) that are read BY a skill, not invocable themselves.
#   D3 — projected name = <basename> minus '.md', EXCEPT a source literally
#        named SKILL.md, which takes its PARENT directory's name instead
#        (avoids 25 different sources all wanting the name "SKILL").
#   D4 — two sources deriving the same name is a HARD FAIL that lists the
#        pair, UNLESS exactly one of them is a declared alias (its
#        description reads "...alias for /...") — the alias is skipped and
#        the canonical source is linked.
#   D5 — anything under an `archive/` path segment is excluded.
#   D7 — projection unit is a DIRECTORY: .agents/skills/<name>/SKILL.md is a
#        generated regular file, byte-identical to its canonical source.
#        Codex's live catalog did not expose the earlier SKILL.md symlinks;
#        regular files also survive consumers that do not preserve symlinks.
#   D8 — a qualifying source's frontmatter `name:` field must equal the
#        projected directory name. Mismatch is a HARD FAIL (source-of-truth
#        defect, not drift) — fix the source's `name:` field, don't patch
#        around it here.
#   D9 — a derived name must be a safe single path component. `.` / `..` and
#        names outside the lowercase Agent Skills subset hard-fail before any
#        projection deletion can run.
#
# Usage:
#   scripts/sync-agent-skills.sh                     regenerate .agents/skills/ in place
#   scripts/sync-agent-skills.sh --check              verify only; exit non-zero + print
#                                                      drift; changes NOTHING on disk
#   scripts/sync-agent-skills.sh --check --staged-only
#                                                      as --check, but report only drift
#                                                      the CURRENT COMMIT contains (P1284)
#   scripts/sync-agent-skills.sh --src-dir D --out-dir D2 [--check]
#                                                      override scan/output roots
#                                                      (testability — see
#                                                      scripts/sync-agent-skills.test.sh)
#
# Exit codes: 0 in sync / generated · 1 drift or a D4/D8/D9 hard fail ·
#             2 usage or setup error · 3 INTERNAL failure (P1472)
#
# Fail closed (P1472): any step this script cannot complete — the scratch dir,
# a scratch write, a listing, `git diff --cached` — exits 3 BEFORE a verdict can
# print. A failed `mktemp -d` used to leave WORK empty, send every scratch write
# to /candidates.tsv and friends, and still print "OK —  skills in sync" (empty
# count) with exit 0. Explicit checks, not `set -euo pipefail`, for two
# reasons: `set -e` cannot see the failures that mattered (a redirect that fails
# inside `$(wc -l < F | tr ...)`, a command inside `< <(...)`), and `pipefail`
# would make name_field's `grep | sed` non-zero for a source with no `name:`
# field, so `set -e` would exit silently where D8 now reports NAME_MISMATCH.
#
# Output contract (shell-safety.md, P783): no '>', '<', or '|' at word
# boundaries in any printed line — this script's output must stay eval-safe.
set -u

# die_internal MSG — a step failed; no verdict may print after this.
die_internal() {
  echo "sync-agent-skills: INTERNAL ERROR — $* — nothing was verified; refusing to report a result" >&2
  exit 3
}

# count_lines FILE — its line count as a bare integer, or exit 3. Call as
# N="$(count_lines F)" || exit 3 — die_internal inside $(...) only ends the
# subshell, so the caller must propagate.
count_lines() {
  local n
  n="$(wc -l < "$1")" || die_internal "cannot read $1"
  n="${n//[[:space:]]/}"
  [[ "$n" =~ ^[0-9]+$ ]] || die_internal "no line count for $1"
  printf '%s\n' "$n"
}

# open_input FD FILE — open FILE on fd 3 or 4 as a loop's input, or exit 3.
# Every scratch-file loop reads `<&3`/`<&4` from here, never `done < FILE`: a
# loop whose redirect fails runs ZERO times and the script carries on, so an
# unreadable sources.txt printed "OK — 0 skills in sync" with exit 0, and in
# generate mode pruned every projection as an orphan (P1472, Codex final round).
open_input() {
  case "$1" in
    3) exec 3< "$2" ;;
    4) exec 4< "$2" ;;
    *) die_internal "open_input: unsupported fd $1" ;;
  esac || die_internal "cannot read $2"
}

# load_names FILE — the first tab-separated field of every line, as one string
# with a newline before and after each name, in REPLY; or exit 3. Read once and
# searched in memory by has_name: an awk per lookup was two processes per skill.
# An unreadable list must stop the run. Reading "cannot open" as "absent" once
# put every skill out of --staged-only's scope and passed a commit with drift.
load_names() {
  REPLY="$(cut -f1 "$1")" || die_internal "cannot read $1"
  REPLY=$'\n'"$REPLY"$'\n'
}

# has_name LIST NAME — 0 if NAME is one whole entry of a load_names list, else 1.
has_name() {
  [[ -n "$2" ]] || return 1
  case "$1" in *$'\n'"$2"$'\n'*) return 0 ;; esac
  return 1
}

SRC_DIR=".claude/commands/slava"
OUT_DIR=".agents/skills"
CHECK_MODE=0
STAGED_ONLY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check) CHECK_MODE=1; shift ;;
    --staged-only) STAGED_ONLY=1; shift ;;
    --src-dir) SRC_DIR="$2"; shift 2 ;;
    --out-dir) OUT_DIR="$2"; shift 2 ;;
    *) echo "sync-agent-skills: unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ ! -d "$SRC_DIR" ]]; then
  echo "sync-agent-skills: source dir not found: $SRC_DIR" >&2
  exit 2
fi

case "${OUT_DIR%/}" in
  ""|/|.|..|"$HOME"|"$PWD")
    echo "sync-agent-skills: refusing unsafe output root: $OUT_DIR" >&2
    exit 2
    ;;
esac

WORK="$(mktemp -d "${TMPDIR:-/tmp}/sync-agent-skills.XXXXXX")" ||
  die_internal "cannot create a scratch directory under ${TMPDIR:-/tmp}"
[[ -n "$WORK" && -d "$WORK" && -w "$WORK" ]] ||
  die_internal "scratch directory '${WORK}' is not a writable directory"
trap 'rm -rf "$WORK"' EXIT

# ─── helpers ────────────────────────────────────────────────────────────────

# is_alias FILE — heuristic for D4's alias-skip: description text names
# itself an alias for another skill (the known instance: slava/note.md
# vs slava/util/note.md). grep's own codes: 0 alias, 1 not, 2 unreadable.
is_alias() {
  grep -qE '^description:.*[Aa]lias for /' "$1"
}

# derive_name PATH — the projected directory name for a source path (D3).
derive_name() {
  local path="$1" base
  base="$(basename "$path")"
  if [[ "$base" == "SKILL.md" ]]; then
    basename "$(dirname "$path")"
  else
    echo "${base%.md}"
  fi
}

path_type() {
  if [[ -L "$1" ]]; then
    echo "symlink"
  elif [[ -f "$1" ]]; then
    echo "file"
  elif [[ -d "$1" ]]; then
    echo "directory"
  else
    echo "other"
  fi
}

# ─── step 1: scan sources, apply D2 (description) + D5 (exclude archive/) ──

CANDIDATES="$WORK/candidates.tsv"   # name<TAB>path
: > "$CANDIDATES" || die_internal "cannot write $CANDIDATES"

SOURCES="$WORK/sources.txt"
find "$SRC_DIR" -name '*.md' -not -path '*/archive/*' > "$SOURCES" ||
  die_internal "cannot list sources under $SRC_DIR"
sort -u -o "$SOURCES" "$SOURCES" || die_internal "cannot sort $SOURCES"

# Byte by byte, whatever the caller's locale. In a UTF-8 locale macOS awk compares strings by
# collation, which gives Cyrillic, CJK, emoji and invisible characters no weight, so a wrong
# name: field equals the right one; and it stops at the first byte that is not UTF-8.
cawk() { LC_ALL=C awk "$@"; }

# One awk reads every source once, not several processes per source: the commit
# hook runs --check on every commit and this scan was most of its time.
# One line per source: STATUS US NAME_FIELD US PATH (US = byte 037, which `read`
# does not collapse the way it collapses tabs around an empty field).
#   STATUS  0 frontmatter has description:, 1 it does not, 2 could not be read
#   NAME_FIELD  the first `name:` line's value, quotes stripped (D8)
META="$WORK/meta.txt"
# Asked first, so an unreadable source is named; awk stops at a directory without one.
open_input 3 "$SOURCES"
while IFS= read -r f <&3; do
  [[ -z "$f" ]] && continue
  [[ -r "$f" && ! -d "$f" ]] || die_internal "cannot read source ${f}"
done
exec 3<&-
open_input 3 "$SOURCES"
cawk '
  $0 == "" { next }
  {
    f = $0; c = 0; found = 0; name = ""; have = 0
    while ((r = (getline line < f)) > 0) {
      if (line == "---") c++
      else if (c == 1 && line ~ /^description:/) found = 1
      if (!have && line ~ /^name:/) { have = 1; name = line }
      if (c >= 2 && have) break
    }
    close(f)
    sub(/^name:[ \t\r\f\v]*/, "", name)
    if (name ~ /^".*"$/ && length(name) > 1) name = substr(name, 2, length(name) - 2)
    if (name ~ /^\047.*\047$/ && length(name) > 1) name = substr(name, 2, length(name) - 2)
    printf "%d\037%s\037%s\n", (r < 0 ? 2 : (found ? 0 : 1)), name, f
  }' <&3 > "$META" || die_internal "cannot scan sources under $SRC_DIR"
exec 3<&-

NAME_FIELDS="$WORK/name-fields.txt"  # NAME_FIELD US PATH, for the D8 check
: > "$NAME_FIELDS" || die_internal "cannot write $NAME_FIELDS"
SEEN_N=0
open_input 3 "$META"
while IFS=$'\037' read -r status field f <&3; do
  SEEN_N=$((SEEN_N + 1))
  [[ "$status" != 2 ]] || die_internal "cannot read source ${f}"
  [[ "$status" == 0 ]] || continue
  # D3, without a subshell per source (derive_name does the same for one path).
  derived="${f##*/}"
  if [[ "$derived" == "SKILL.md" ]]; then
    derived="${f%/*}"; derived="${derived##*/}"
  else
    derived="${derived%.md}"
  fi
  printf '%s\t%s\n' "$derived" "$f" >> "$CANDIDATES" || die_internal "cannot write $CANDIDATES"
  printf '%s\037%s\n' "$field" "$f" >> "$NAME_FIELDS" || die_internal "cannot write $NAME_FIELDS"
done
exec 3<&-
# Every listed source must have been answered for: a scan cut short is not "no more skills".
SOURCES_N="$(count_lines "$SOURCES")" || exit 3
[[ "$SEEN_N" -eq "$SOURCES_N" ]] ||
  die_internal "scanned ${SEEN_N} of ${SOURCES_N} sources"

UNSAFE_NAMES="$WORK/unsafe-names.txt"
: > "$UNSAFE_NAMES" || die_internal "cannot write $UNSAFE_NAMES"
open_input 3 "$CANDIDATES"
while IFS=$'\t' read -r name path <&3; do
  [[ "$name" =~ ^[a-z0-9][a-z0-9._-]*$ ]] && [[ "$name" != "." ]] && [[ "$name" != ".." ]] && continue
  echo "UNSAFE_NAME:${name}:file=${path}" >> "$UNSAFE_NAMES" || die_internal "cannot write $UNSAFE_NAMES"
done
exec 3<&-
if [[ -s "$UNSAFE_NAMES" ]]; then
  echo "sync-agent-skills: unsafe projected name (D9) — hard fail:" >&2
  cat "$UNSAFE_NAMES" >&2
  exit 1
fi

# ─── step 2: resolve D4 collisions ─────────────────────────────────────────

RESOLVED="$WORK/resolved.tsv"       # name<TAB>path — final canonical mapping

# Exact first-field match against the manifest. NOT `grep -F "$name<TAB>"`:
# grep matches anywhere on the line, so an orphan named `skill` matched the
# substring `skill<TAB>` inside `create-skill<TAB>...` and was reported as a
# known skill -- invisible to --check and never pruned, while remaining a fully
# discoverable injected skill in every harness. Every name that is a SUFFIX of a
# real skill name was affected (skill, flow, spec, blog, email, select, ...).
# The `source-command-*` canaries could not catch this: no such name is a suffix
# of a real skill, so the fixtures structurally could not emit the failing input.
# Exact whole-name match, so has_name keeps a newline on both sides. MANIFEST is
# loaded once $RESOLVED is final; load_names exits 3 if it cannot be read.
MANIFEST=""
manifest_has() {   # 0 known, 1 not
  has_name "$MANIFEST" "$1"
}
COLLISIONS="$WORK/collisions.txt"
: > "$RESOLVED" || die_internal "cannot write $RESOLVED"
: > "$COLLISIONS" || die_internal "cannot write $COLLISIONS"

# A name only one source wants needs no resolving; one awk copies them all. The
# loop below then sees only the names two or more sources want.
cawk -F'\t' 'NR == FNR { n[$1]++; next } n[$1] == 1' "$CANDIDATES" "$CANDIDATES" > "$RESOLVED" ||
  die_internal "cannot write $RESOLVED"
cawk -F'\t' '{ n[$1]++ } END { for (k in n) if (n[k] > 1) print k }' "$CANDIDATES" > "$WORK/shared_names.txt" ||
  die_internal "cannot read $CANDIDATES"
sort -o "$WORK/shared_names.txt" "$WORK/shared_names.txt" || die_internal "cannot sort skill names"
open_input 3 "$WORK/shared_names.txt"
while IFS= read -r name <&3; do
  [[ -z "$name" ]] && continue
  MATCHES="$WORK/matches.tsv"
  awk -F'\t' -v n="$name" '$1 == n' "$CANDIDATES" > "$MATCHES" || die_internal "cannot write $MATCHES"
  # more than one source wants this name — try alias resolution (D4)
  NON_ALIAS="$WORK/non_alias.tsv"
  : > "$NON_ALIAS" || die_internal "cannot write $NON_ALIAS"
  open_input 4 "$MATCHES"
  while IFS=$'\t' read -r _ path <&4; do
    [[ -z "$path" ]] && continue
    is_alias "$path"
    case $? in
      0) continue ;;
      1) ;;
      *) die_internal "cannot read source ${path}" ;;
    esac
    printf '%s\t%s\n' "$name" "$path" >> "$NON_ALIAS" || die_internal "cannot write $NON_ALIAS"
  done
  exec 4<&-
  NA_COUNT="$(count_lines "$NON_ALIAS")" || exit 3
  if [[ "$NA_COUNT" -eq 1 ]]; then
    cat "$NON_ALIAS" >> "$RESOLVED" || die_internal "cannot write $RESOLVED"
  else
    PAIR="$(cut -f2 "$MATCHES" | tr '\n' ' ')"
    echo "COLLISION:${name}:${PAIR}" >> "$COLLISIONS" || die_internal "cannot write $COLLISIONS"
  fi
done
exec 3<&-

if [[ -s "$COLLISIONS" ]]; then
  echo "sync-agent-skills: unresolved name collisions (D4) — hard fail:" >&2
  cat "$COLLISIONS" >&2
  exit 1
fi

# ─── step 3: D8 — name field must equal projected directory name ──────────

MISMATCHES="$WORK/mismatches.txt"
: > "$MISMATCHES" || die_internal "cannot write $MISMATCHES"
sort -o "$RESOLVED" "$RESOLVED" || die_internal "cannot sort $RESOLVED"
# Joined by path in one awk. A resolved source the scan has no line for is an
# error, never a pass.
cawk -F'\037' '
  FILENAME == ARGV[1] { field[$2] = $1; have[$2] = 1; next }
  {
    t = index($0, "\t"); name = substr($0, 1, t - 1); path = substr($0, t + 1)
    if (name == "") next
    if (!(path in have)) { bad = 1; exit }
    if (field[path] != name) printf "NAME_MISMATCH:%s:name_field=%s:file=%s\n", name, field[path], path
  }
  END { if (bad) exit 1 }' "$NAME_FIELDS" "$RESOLVED" > "$MISMATCHES" ||
  die_internal "cannot compare name: fields with projected names"

# awk ends a line at a NUL byte, so `name: x<NUL>junk` reads as `x`. No skill holds one: count them
# in all sources at once, and only when there are some, look for the file.
tr '\n' '\000' < "$SOURCES" > "$WORK/sources.nul" || die_internal "cannot read $SOURCES"
xargs -0 cat < "$WORK/sources.nul" > "$WORK/all-sources" || die_internal "cannot read the sources under $SRC_DIR"
NULS="$(LC_ALL=C tr -cd '\000' < "$WORK/all-sources" | wc -c)"
[[ "$NULS" =~ ^[[:space:]]*[0-9]+$ ]] || die_internal "cannot count NUL bytes in the sources"
if [[ "$NULS" -ne 0 ]]; then
  open_input 3 "$RESOLVED"
  while IFS=$'\t' read -r name path <&3; do
    NULS="$(LC_ALL=C tr -cd '\000' < "$path" | wc -c)" || die_internal "cannot read source ${path}"
    [[ "$NULS" -eq 0 ]] || echo "NAME_MISMATCH:${name}:name_field=unreadable, the file holds a NUL byte:file=${path}" >> "$MISMATCHES" ||
      die_internal "cannot write $MISMATCHES"
  done
  exec 3<&-
fi

if [[ -s "$MISMATCHES" ]]; then
  echo "sync-agent-skills: frontmatter name != projected directory name (D8) — hard fail:" >&2
  cat "$MISMATCHES" >&2
  echo "sync-agent-skills: fix the source file's name: field to match its directory name." >&2
  exit 1
fi

TOTAL="$(count_lines "$RESOLVED")" || exit 3
CANDIDATES_N="$(count_lines "$CANDIDATES")" || exit 3
# Consistency, not a policy: every candidate name resolves to exactly one
# source or hard-fails above, so qualifying sources with nothing resolved can
# only mean a step lost data.
if [[ "$TOTAL" -eq 0 && "$CANDIDATES_N" -gt 0 ]]; then
  die_internal "${CANDIDATES_N} qualifying source(s) but 0 resolved skills"
fi

load_names "$RESOLVED"; MANIFEST="$REPLY"

# ─── step 4: --check mode — verify only, change nothing ───────────────────

if [[ "$CHECK_MODE" -eq 1 ]]; then
  DRIFT="$WORK/drift.txt"
  : > "$DRIFT" || die_internal "cannot write $DRIFT"

  # ── --staged-only: judge the COMMIT, not the working tree (P1284) ─────────
  #
  # Without this flag the drift scan `cmp`s every source in the tree. On a
  # shared checkout with concurrent sessions that means any co-tenant's
  # in-progress, unstaged edit anywhere under the source tree fails EVERY other
  # session's unrelated commit — recorded three times in docs/process-learnings.md
  # (2026-08-27, twice on 2026-08-28), each time resolved by polling `git status`
  # until a stranger stopped typing. `git-ops.sh commit-to-main`'s lock cannot
  # help: it serializes committers, not editors, and an Edit-tool write takes no
  # git lock at all.
  #
  # So the pre-commit caller passes --staged-only and a drift line survives only
  # if the commit actually contains the file it is about: the source, or the
  # projection. Same class as P1273 — a gate must judge the tree it is gating.
  #
  # Deliberately scoped to the DRIFT scan. The hard fails above (D4 collisions,
  # D8 name mismatch, D9 unsafe name) stay global: they are properties of the
  # source of truth, they cannot be introduced by an unstaged edit without also
  # being real, and a repo that cannot project its skills at all is worth
  # stopping every commit for.
  #
  # Degrades to a full check, with a printed note, when there is no git repo to
  # ask (the hermetic fixtures in sync-agent-skills.test.sh run outside one).
  # abs_of PATH — absolute, SYMLINK-RESOLVED form of a path.
  #
  # `pwd -P`, not $PWD, and this is load-bearing on macOS: a fixture (or any
  # repo) under /var/folders/... is reached through a symlink, so `git
  # rev-parse --show-toplevel` returns the /private/var/... form while $PWD
  # keeps the /var/... form. Comparing the two spellings matched nothing, every
  # skill fell out of scope, and --staged-only reported a clean tree for a
  # commit that genuinely contained drift — a gate that silently passes
  # everything. Caught by case F2 in sync-agent-skills.test.sh, which exists
  # precisely because F1 alone cannot distinguish "correctly scoped" from
  # "inert".
  abs_of() {
    local p="$1" d b
    case "$p" in /*) ;; *) p="${PWD}/${p#./}" ;; esac
    if [[ -d "$p" ]]; then
      ( cd "$p" && pwd -P )
      return
    fi
    d="$(dirname "$p")"; b="$(basename "$p")"
    if [[ -d "$d" ]]; then
      printf '%s/%s\n' "$( cd "$d" && pwd -P )" "$b"
    else
      printf '%s\n' "$p"
    fi
  }

  # The scope is a set of skill NAMES, not of paths: a commit that deletes a
  # source and a commit that edits its projection are both about the same skill,
  # and the orphan scan below only ever knows the name.
  STAGED_NAMES="$WORK/staged-names.txt"
  SCOPED=0
  if [[ "$STAGED_ONLY" -eq 1 ]]; then
    if GIT_TOP="$(git rev-parse --show-toplevel 2>/dev/null)" && [[ -n "$GIT_TOP" ]]; then
      GIT_TOP="$( cd "$GIT_TOP" && pwd -P )"
      : > "$STAGED_NAMES" || die_internal "cannot write $STAGED_NAMES"
      ABS_SRC="$(abs_of "${SRC_DIR%/}")"
      ABS_OUT="$(abs_of "${OUT_DIR%/}")"
      # -z, not the plain listing: under the default core.quotePath git C-quotes
      # any path holding a non-ASCII byte, so a source under (say) a directory
      # with an accented name arrived here as the literal string
      # "src/caf\303\251/skill.md" — quotes included — matched neither prefix,
      # fell out of scope, and a commit carrying real drift passed the gate
      # (code review 2026-09-09; canary F5). -z emits raw bytes with no quoting
      # and also survives a path containing a newline.
      #
      # Read into a file, not a process substitution, so a FAILED `git diff`
      # is seen (P1472): an empty listing means an empty scope, which puts
      # every skill out of scope and prints OK for a commit nobody inspected.
      STAGED_RAW="$WORK/staged.z"
      git diff --cached --name-only -z > "$STAGED_RAW" ||
        die_internal "git diff --cached failed — cannot tell which skills this commit touches"
      open_input 3 "$STAGED_RAW"
      while IFS= read -r -d '' rel <&3; do
        [[ -z "$rel" ]] && continue
        abs="${GIT_TOP}/${rel}"
        case "$abs" in
          "$ABS_SRC"/*) derive_name "$abs" >> "$STAGED_NAMES" || die_internal "cannot write $STAGED_NAMES" ;;
          "$ABS_OUT"/*) rest="${abs#"$ABS_OUT"/}"
                        printf '%s\n' "${rest%%/*}" >> "$STAGED_NAMES" || die_internal "cannot write $STAGED_NAMES" ;;
        esac
      done
      exec 3<&-
      sort -u -o "$STAGED_NAMES" "$STAGED_NAMES" || die_internal "cannot sort $STAGED_NAMES"
      SCOPED=1
    else
      echo "sync-agent-skills --check: --staged-only ignored (not inside a git work tree) — checking the whole tree" >&2
    fi
  fi

  # name_in_commit NAME — 0 when scoping is off or the commit touches this
  # skill's source or its projection, 1 when it does not. The scope list is read
  # once here, and load_names exits 3 if it cannot be.
  SCOPE=""
  if [[ "$SCOPED" -eq 1 ]]; then load_names "$STAGED_NAMES"; SCOPE="$REPLY"; fi
  name_in_commit() {
    [[ "$SCOPED" -eq 1 ]] || return 0
    has_name "$SCOPE" "$1"
  }

  open_input 3 "$RESOLVED"
  while IFS=$'\t' read -r name path <&3; do
    [[ -z "$name" ]] && continue
    skill_file="${OUT_DIR}/${name}/SKILL.md"
    # Neither this skill's source nor its projection is in the commit: whatever
    # its state, this commit did not cause it and cannot be asked to fix it.
    name_in_commit "$name" || continue
    if [[ ! -d "${OUT_DIR}/${name}" || -L "${OUT_DIR}/${name}" ]]; then
      echo "DRIFT_MISSING_DIR:${name}" >> "$DRIFT" || die_internal "cannot write $DRIFT"
    elif [[ ! -f "$skill_file" || -L "$skill_file" ]]; then
      echo "DRIFT_MISSING_FILE:${name}" >> "$DRIFT" || die_internal "cannot write $DRIFT"
    else
      # cmp exits 2 on an unreadable file, which `! cmp -s` would have scored
      # as drift at best and, read the other way round, as a match.
      cmp -s "$path" "$skill_file"
      case $? in
        0) ;;
        1) echo "DRIFT_CONTENT_MISMATCH:${name}" >> "$DRIFT" || die_internal "cannot write $DRIFT"
           continue ;;
        *) die_internal "cannot read ${path} or ${skill_file}" ;;
      esac
      NESTED="$WORK/nested.txt"
      find "${OUT_DIR}/${name}" -mindepth 1 -print > "$NESTED" ||
        die_internal "cannot list ${OUT_DIR}/${name}"
      sort -o "$NESTED" "$NESTED" || die_internal "cannot sort $NESTED"
      open_input 4 "$NESTED"
      while IFS= read -r nested <&4; do
        [[ "$nested" == "$skill_file" ]] && continue
        relative="${nested#${OUT_DIR}/}"
        echo "DRIFT_UNEXPECTED_ENTRY:${relative}:type=$(path_type "$nested")" >> "$DRIFT" ||
          die_internal "cannot write $DRIFT"
      done
      exec 4<&-
    fi
  done
  exec 3<&-

  if [[ -d "$OUT_DIR" ]]; then
    TOPLEVEL="$WORK/toplevel.txt"
    find "$OUT_DIR" -mindepth 1 -maxdepth 1 -print > "$TOPLEVEL" || die_internal "cannot list $OUT_DIR"
    sort -o "$TOPLEVEL" "$TOPLEVEL" || die_internal "cannot sort $TOPLEVEL"
    open_input 3 "$TOPLEVEL"
    while IFS= read -r existing_path <&3; do
      [[ -z "$existing_path" ]] && continue
      existing_name="${existing_path##*/}"
      manifest_has "$existing_name" && continue
      name_in_commit "$existing_name" || continue
      existing_type="$(path_type "$existing_path")"
      if [[ "$existing_type" == "directory" ]]; then
        echo "DRIFT_ORPHAN:${existing_name}" >> "$DRIFT" || die_internal "cannot write $DRIFT"
      else
        echo "DRIFT_UNEXPECTED_TOPLEVEL:${existing_name}:type=${existing_type}" >> "$DRIFT" ||
          die_internal "cannot write $DRIFT"
      fi
    done
    exec 3<&-
  fi

  DRIFT_N="$(count_lines "$DRIFT")" || exit 3
  if [[ "$DRIFT_N" -gt 0 ]]; then
    echo "sync-agent-skills --check: DRIFT DETECTED (${DRIFT_N} issue(s)):" >&2
    cat "$DRIFT" >&2
    echo "sync-agent-skills --check: run 'scripts/sync-agent-skills.sh' (no flag) to regenerate." >&2
    exit 1
  fi

  echo "sync-agent-skills --check: OK — ${TOTAL} skills in sync, 0 collisions, 0 drift"
  exit 0
fi

# ─── step 5: regenerate — create/update the tree, then prune orphans ──────

mkdir -p "$OUT_DIR" || die_internal "cannot create $OUT_DIR"

open_input 3 "$RESOLVED"
while IFS=$'\t' read -r name path <&3; do
  [[ -z "$name" ]] && continue
  target_dir="${OUT_DIR}/${name}"
  # Every removal is checked (P1472, Codex): a refused rm used to print a
  # permission error, leave the entry in place, and still report success.
  if [[ -e "$target_dir" || -L "$target_dir" ]]; then
    [[ -d "$target_dir" && ! -L "$target_dir" ]] || rm -rf "$target_dir" ||
      die_internal "cannot remove ${target_dir}"
  fi
  mkdir -p "$target_dir" || die_internal "cannot create $target_dir"
  find "$target_dir" -mindepth 1 -maxdepth 1 ! -name SKILL.md -exec rm -rf {} + ||
    die_internal "cannot remove unexpected entries under ${target_dir}"
  rm -f "${target_dir}/SKILL.md" || die_internal "cannot replace ${target_dir}/SKILL.md"
  cp "$path" "${target_dir}/SKILL.md" || die_internal "cannot write ${target_dir}/SKILL.md"
done
exec 3<&-

PRUNED=0
if [[ -d "$OUT_DIR" ]]; then
  TOPLEVEL="$WORK/toplevel.txt"
  find "$OUT_DIR" -mindepth 1 -maxdepth 1 -print > "$TOPLEVEL" || die_internal "cannot list $OUT_DIR"
  sort -o "$TOPLEVEL" "$TOPLEVEL" || die_internal "cannot sort $TOPLEVEL"
  open_input 3 "$TOPLEVEL"
  while IFS= read -r existing_path <&3; do
    [[ -z "$existing_path" ]] && continue
    existing_name="${existing_path##*/}"
    # A manifest that could not be read has already stopped the run (load_names),
    # so it can never mark every projection an orphan and delete it.
    manifest_has "$existing_name" && continue
    echo "sync-agent-skills: removing unexpected projection entry: ${existing_name}"
    rm -rf "$existing_path" || die_internal "cannot remove ${existing_path}"
    # rm -rf can report success on an entry that is still there; trust the disk.
    if [[ -e "$existing_path" || -L "$existing_path" ]]; then
      die_internal "${existing_path} still exists after removal"
    fi
    PRUNED=$((PRUNED + 1))
  done
  exec 3<&-
fi

echo "sync-agent-skills: generated ${TOTAL} skills in ${OUT_DIR}/, 0 collisions, ${PRUNED} orphan(s) pruned"
exit 0

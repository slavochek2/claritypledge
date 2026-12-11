#!/bin/bash
# scripts/check-edge-function-secrets.sh — P834 deploy-time guard.
#
# Output contract (shell-safety): every status line uses ':' as separator.
# Never emit '>', '<', or '|' as separators — those tokens get re-parsed
# as redirects if a caller pipes us into eval. See .claude/rules/shell-safety.md.
#
# Usage:
#   ./scripts/check-edge-function-secrets.sh --parse-only [--scan-dir DIR]
#       Static scan only. No network. Exits 0 always; lists vars by class.
#       Wired into pre-commit to catch parse regressions early.
#
#   ./scripts/check-edge-function-secrets.sh --env test|prod
#   ./scripts/check-edge-function-secrets.sh --project-ref REF
#       Static scan + diffs required vars against `supabase secrets list`.
#       Exits non-zero if any required var is missing on the target project.
#       Run before `supabase functions deploy`.
#
#   ./scripts/check-edge-function-secrets.sh --self-test
#       Hermetic regression check. Builds a fixture with a fake required var,
#       runs --parse-only, asserts the fake var is in the REQUIRED bucket.
#
#   ./scripts/check-edge-function-secrets.sh --pin-optional [--scan-dir DIR]
#       P1832: fails unless every read of MAILGUN_DOMAIN_NOTIFY under DIR (default:
#       the repo's supabase/functions) is classed optional, and at least one exists.
#       Wired into pre-commit next to --self-test.

set -e

# Shell-safety enforcement (P783): route every status line through this helper.
# Aborts with exit 3 if any output contains '>', '<', or '|' anywhere — those
# tokens re-lex as redirects if a caller routes our stdout through eval.
# See .claude/rules/shell-safety.md.
_safe_echo() {
  local line="$1"
  if [[ "$line" == *'>'* || "$line" == *'<'* || "$line" == *'|'* ]]; then
    echo "FATAL: check-edge-function-secrets.sh attempted unsafe output: $line" >&2
    exit 3
  fi
  echo "$line"
}

SCAN_DIR=""
MODE="check"   # check | parse-only | self-test | pin-optional
ENV_NAME=""
PROJECT_REF=""

while [ $# -gt 0 ]; do
  case "$1" in
    --parse-only) MODE="parse-only"; shift ;;
    --self-test)  MODE="self-test"; shift ;;
    --pin-optional) MODE="pin-optional"; shift ;;
    --scan-dir)   SCAN_DIR="$2"; shift 2 ;;
    --scan-dir=*) SCAN_DIR="${1#--scan-dir=}"; shift ;;
    --env)        ENV_NAME="$2"; shift 2 ;;
    --env=*)      ENV_NAME="${1#--env=}"; shift ;;
    --project-ref) PROJECT_REF="$2"; shift 2 ;;
    --project-ref=*) PROJECT_REF="${1#--project-ref=}"; shift ;;
    -h|--help)
      sed -n '1,30p' "$0" | grep -E '^#( |!)' | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      _safe_echo "ERROR: unknown arg: $1" >&2
      exit 2
      ;;
  esac
done

# Supabase auto-provisions these for every edge function — they always
# exist at runtime regardless of `supabase secrets list` output, so we
# exclude them from the required-on-target check.
SUPABASE_BUILTINS="SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY SUPABASE_DB_URL"

# Test-only secrets: read by function code, deliberately unset on prod, where empty means "off".
# CANVAS_DRAFT_STUB_TOKEN (P1536): the stub is refused on prod even when set (_shared/canvas-model.ts).
# MESSAGE_ALERTS_TEST_RECIPIENTS (P1810, P1834): the TEST allowlist. send-message-alerts reads it,
# but production never uses it (_shared/message-alerts-run.ts applies it only when not production).
# scripts/test-p1834-notify-domain-reads.sh fails if any other function starts reading it.
# Adding a name here exempts every function from it: --self-test pins the exact list.
TEST_ONLY_SECRETS="CANVAS_DRAFT_STUB_TOKEN MESSAGE_ALERTS_TEST_RECIPIENTS"

is_test_only() {
  case " $TEST_ONLY_SECRETS " in
    *" $1 "*) return 0 ;;
    *) return 1 ;;
  esac
}

is_builtin() {
  local name="$1"
  case " $SUPABASE_BUILTINS " in
    *" $name "*) return 0 ;;
    *) return 1 ;;
  esac
}

# parse_functions <dir>
# Emits one line per Deno.env.get call:
#   <classification>:<var_name>:<file>:<line>
# Where classification is one of:
#   required       — no `?? ...` fallback (hard-fail on undefined)
#   required-empty — `?? ''` or `?? ""` (degraded — empty string is unusable)
#   optional       — `?? '<real-default>'` or `?? someVariable` (safe fallback)
parse_functions() {
  local dir="$1"
  # Pure POSIX-awk parser. Reads each .ts file as a single buffer (multiline)
  # so that `?? '...'` on a continuation line is still classified correctly.
  # Classification by what follows the closing paren of Deno.env.get(NAME):
  #   nothing significant      → required
  #   ?? '' or ?? ""           → required-empty
  #   ?? '<non-empty default>' or ?? <variable> → optional (P1832 relies on the variable form)
  local files
  # *.test.ts is never deployed (no function imports a test file), and tests legitimately read
  # local-only variables (P1425: a live Deno test reading VITE_SUPABASE_ANON_KEY blocked every
  # prod function deploy as a "missing secret").
  files=$(find "$dir" -type f -name '*.ts' ! -name '*.test.ts' 2>/dev/null)
  [ -z "$files" ] && return 0

  for f in $files; do
    awk -v fname="$f" '
      # Slurp the whole file into one string with literal "\n" between lines.
      { buf = (NR == 1 ? $0 : buf "\n" $0) }
      END {
        content = buf;
        # Track absolute character offset to recover line number.
        # We rebuild line index lazily.
        while ((idx = index(content, "Deno.env.get(")) > 0) {
          # Compute line number for the start of this match in the ORIGINAL buf.
          consumed_total = length(buf) - length(content) + idx - 1;
          # Walk consumed_total newlines from beginning of buf.
          prefix = substr(buf, 1, consumed_total);
          n = 1;
          for (i = 1; i <= length(prefix); i++) {
            if (substr(prefix, i, 1) == "\n") n++;
          }

          rest = substr(content, idx + length("Deno.env.get("));
          quote = substr(rest, 1, 1);
          if (quote != "\x27" && quote != "\x22") {
            content = substr(content, idx + 1);
            continue;
          }
          after_quote = substr(rest, 2);
          close_idx = index(after_quote, quote);
          if (close_idx == 0) {
            content = substr(content, idx + 1);
            continue;
          }
          name = substr(after_quote, 1, close_idx - 1);
          tail = substr(after_quote, close_idx + 1);
          if (substr(tail, 1, 1) != ")") {
            content = substr(content, idx + 1);
            continue;
          }
          tail = substr(tail, 2);
          # Collapse leading whitespace AND newlines so `?? ...` on next line counts.
          sub(/^[ \t\n]+/, "", tail);
          cls = "required";
          if (substr(tail, 1, 2) == "??") {
            after_qq = substr(tail, 3);
            sub(/^[ \t\n]+/, "", after_qq);
            if (substr(after_qq, 1, 2) == "\x27\x27" || substr(after_qq, 1, 2) == "\x22\x22") {
              cls = "required-empty";
            } else {
              cls = "optional";
            }
          }
          if (name ~ /^[A-Z_][A-Z0-9_]*$/) {
            print cls ":" name ":" fname ":" n;
          }
          content = substr(content, idx + length("Deno.env.get("));
        }
      }
    ' "$f"
  done | sort -u
}

emit_summary() {
  local parsed="$1"
  local required required_empty optional
  required=$(echo "$parsed" | awk -F: '$1=="required" {print $2}' | sort -u)
  required_empty=$(echo "$parsed" | awk -F: '$1=="required-empty" {print $2}' | sort -u)
  optional=$(echo "$parsed" | awk -F: '$1=="optional" {print $2}' | sort -u)

  _safe_echo "REQUIRED (no fallback): $(echo "$required" | grep -v '^$' | tr '\n' ' ' | sed 's/ $//')"
  _safe_echo "REQUIRED-EMPTY (?? empty-string): $(echo "$required_empty" | grep -v '^$' | tr '\n' ' ' | sed 's/ $//')"
  _safe_echo "OPTIONAL (?? default): $(echo "$optional" | grep -v '^$' | tr '\n' ' ' | sed 's/ $//')"
}

# --- self-test mode ---
if [ "$MODE" = "self-test" ]; then
  _safe_echo "self-test: building fixture in temp dir"
  TMPDIR_FIXTURE=$(mktemp -d)
  trap 'rm -rf "$TMPDIR_FIXTURE"' EXIT
  mkdir -p "$TMPDIR_FIXTURE/fake-fn"
  cat > "$TMPDIR_FIXTURE/fake-fn/index.ts" <<'TS_EOF'
// Fixture for check-edge-function-secrets.sh --self-test
const required = Deno.env.get('FAKE_REQUIRED_P834');
const requiredEmpty = Deno.env.get('FAKE_REQUIRED_EMPTY_P834') ?? '';
const optional = Deno.env.get('FAKE_OPTIONAL_P834') ?? 'default-value';
const optionalIdent = (Deno.env.get('FAKE_OPTIONAL_IDENT_P1832') ?? fallback) || fallback;
TS_EOF
  cat > "$TMPDIR_FIXTURE/fake-fn/index.test.ts" <<'TS_EOF'
// A test file: never deployed, its env reads must not count as required secrets (P1425)
const testOnly = Deno.env.get('FAKE_TEST_ONLY_P1425');
TS_EOF

  parsed=$(parse_functions "$TMPDIR_FIXTURE")
  _safe_echo "self-test: parser output:"
  # $parsed is single-script-emitted content (file:line tuples from our parser);
  # route through _safe_echo line-by-line so any regression containing a
  # redirect token aborts immediately rather than slipping through.
  while IFS= read -r line; do
    _safe_echo "$line"
  done <<< "$parsed"

  fail=0
  if ! echo "$parsed" | grep -q '^required:FAKE_REQUIRED_P834:'; then
    _safe_echo "FAIL: FAKE_REQUIRED_P834 not classified as required"
    fail=1
  fi
  if ! echo "$parsed" | grep -q '^required-empty:FAKE_REQUIRED_EMPTY_P834:'; then
    _safe_echo "FAIL: FAKE_REQUIRED_EMPTY_P834 not classified as required-empty"
    fail=1
  fi
  if ! echo "$parsed" | grep -q '^optional:FAKE_OPTIONAL_P834:'; then
    _safe_echo "FAIL: FAKE_OPTIONAL_P834 not classified as optional"
    fail=1
  fi

  if ! is_test_only CANVAS_DRAFT_STUB_TOKEN || is_test_only CANVAS_DRAFT_GEMINI_API_KEY; then
    _safe_echo "FAIL: the test-only list must hold the stub token and not the real key"
    fail=1
  fi
  # P1834: the list is exactly these names. A new entry exempts every function from that secret, so it
  # must be a deliberate edit here too, never a one-line addition to the list alone.
  if [ "$TEST_ONLY_SECRETS" != "CANVAS_DRAFT_STUB_TOKEN MESSAGE_ALERTS_TEST_RECIPIENTS" ] \
     || is_test_only CRON_SECRET || is_test_only MAILGUN_DOMAIN_NOTIFY; then
    _safe_echo "FAIL: the test-only list must be exactly CANVAS_DRAFT_STUB_TOKEN MESSAGE_ALERTS_TEST_RECIPIENTS"
    fail=1
  fi
  if echo "$parsed" | grep -q 'FAKE_TEST_ONLY_P1425'; then
    _safe_echo "FAIL: FAKE_TEST_ONLY_P1425 from a *.test.ts file was parsed (tests are never deployed)"
    fail=1
  fi
  # P1832: `?? someVariable` is classed optional (pre-existing behaviour, pinned here because the
  # notify-domain reads below depend on it). It is only safe when the variable is always defined,
  # as a function parameter is; the parser cannot check that, so this is no endorsement of
  # `?? possiblyUndefined`.
  if ! echo "$parsed" | grep -q '^optional:FAKE_OPTIONAL_IDENT_P1832:'; then
    _safe_echo "FAIL: FAKE_OPTIONAL_IDENT_P1832 (?? a variable default) not classified as optional"
    fail=1
  fi

  if [ "$fail" -ne 0 ]; then
    _safe_echo "self-test: FAILED"
    exit 1
  fi
  _safe_echo "self-test: PASS"
  exit 0
fi

# --- pin-optional mode (P1832) ---
# MAILGUN_DOMAIN_NOTIFY is optional by design (P1815 Resolved Decision 9: unset means today's
# sending domain). Every read of it in the functions tree must state that default, so the guard
# classes it optional and never holds a deploy for it. Scanned tree-wide, not in one file, so
# moving the reads cannot silently skip this. No read at all also fails: the pin would then
# protect nothing. Kept out of --self-test, which stays a hermetic parser canary (P834).
if [ "$MODE" = "pin-optional" ]; then
  pin_dir="${SCAN_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/supabase/functions}"
  if [ ! -d "$pin_dir" ]; then
    _safe_echo "FAIL: functions tree not found at $pin_dir (the MAILGUN_DOMAIN_NOTIFY pin cannot run)"
    exit 1
  fi
  fail=0
  pin_parsed=$(parse_functions "$pin_dir")
  # Fields are cls:name:path:line; the path may itself hold a colon, so keep everything after name.
  blocking=$(echo "$pin_parsed" | awk -F: '$2=="MAILGUN_DOMAIN_NOTIFY" && $1!="optional" {loc=$3; for (i=4; i<=NF; i++) loc=loc ":" $i; print $1 " at " loc}')
  if [ -n "$blocking" ]; then
    _safe_echo "FAIL: MAILGUN_DOMAIN_NOTIFY is optional by design (P1815 RD9) but a read is classed blocking:"
    while IFS= read -r line; do _safe_echo "  $line"; done <<< "$blocking"
    _safe_echo "  Write each read with its real default, as domainForClass and cancelDomainFor in _shared/email-stop-link.ts do."
    _safe_echo "  If --self-test fails on FAKE_OPTIONAL_IDENT_P1832, the parser regressed instead; fix the parser, not the reads."
    fail=1
  fi
  if ! echo "$pin_parsed" | grep -q '^optional:MAILGUN_DOMAIN_NOTIFY:'; then
    _safe_echo "FAIL: no optional read of MAILGUN_DOMAIN_NOTIFY found under $pin_dir (P1815 RD9 pin)"
    fail=1
  fi
  if [ "$fail" -ne 0 ]; then
    _safe_echo "pin-optional: FAILED"
    exit 1
  fi
  _safe_echo "pin-optional: PASS"
  exit 0
fi

# --- default scan dir ---
if [ -z "$SCAN_DIR" ]; then
  ROOT=$(git -C "$(pwd)" rev-parse --show-toplevel 2>/dev/null || pwd)
  SCAN_DIR="$ROOT/supabase/functions"
fi

if [ ! -d "$SCAN_DIR" ]; then
  _safe_echo "ERROR: scan dir not found: $SCAN_DIR" >&2
  exit 2
fi

PARSED=$(parse_functions "$SCAN_DIR")

if [ -z "$PARSED" ]; then
  _safe_echo "WARN: no Deno.env.get calls found under $SCAN_DIR"
  exit 0
fi

emit_summary "$PARSED"

# --- parse-only mode: stop here ---
if [ "$MODE" = "parse-only" ]; then
  exit 0
fi

# --- check mode: query supabase secrets list and diff ---
# Resolve project ref + access token.
if [ -n "$ENV_NAME" ] && [ -z "$PROJECT_REF" ]; then
  ROOT=$(git -C "$(pwd)" rev-parse --show-toplevel 2>/dev/null || pwd)
  if [ "$ENV_NAME" = "prod" ]; then
    ENV_FILE="$ROOT/.env.prod"
    [ ! -f "$ENV_FILE" ] && ENV_FILE="$(dirname "$ROOT")/.env.prod"
    [ ! -f "$ENV_FILE" ] && ENV_FILE="$(git rev-parse --git-common-dir 2>/dev/null)/../.env.prod"
  else
    ENV_FILE="$ROOT/.env.local"
  fi
  if [ ! -f "$ENV_FILE" ]; then
    _safe_echo "ERROR: env file not found for --env $ENV_NAME (looked for $ENV_FILE)" >&2
    exit 2
  fi
  SUPABASE_URL_VAL=$(grep "^VITE_SUPABASE_URL=" "$ENV_FILE" | cut -d= -f2-)
  PROJECT_REF=$(echo "$SUPABASE_URL_VAL" | sed 's|https://||' | cut -d. -f1)
  # Token resolution (P1214 / P1239):
  #   1. deploy-functions.sh already unlocked a token FOR THIS REF — reuse it, so one deploy
  #      raises one dialog. An ambient SUPABASE_ACCESS_TOKEN without the matching marker is
  #      NOT reused: nobody resolved it for this project.
  #   2. prod — the locked keyring item only.
  #   3. test — .env.local's SUPABASE_TEST_FUNCTIONS_TOKEN (test-project scoped, P1318).
  # The Supabase CLI's saved login is no longer consulted: it reads with no prompt.
  if [ -n "${SUPABASE_ACCESS_TOKEN:-}" ] && [ "${CP_SUPABASE_TOKEN_REF:-}" = "$PROJECT_REF" ]; then
    :
  elif [ "$ENV_NAME" = "prod" ]; then
    # shellcheck source=keyring.sh
    source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/keyring.sh"
    if ! KEYRING_REASON="${KEYRING_REASON:-check-edge-function-secrets.sh --env prod}" \
         keyring_require PROD_SUPABASE_ACCESS_TOKEN; then
      _safe_echo "ERROR: the prod management token was not unlocked — secrets were NOT checked." >&2
      exit 2
    fi
    export SUPABASE_ACCESS_TOKEN="$PROD_SUPABASE_ACCESS_TOKEN"
  else
    export SUPABASE_ACCESS_TOKEN="$(grep "^SUPABASE_TEST_FUNCTIONS_TOKEN=" "$ENV_FILE" | cut -d= -f2- || true)"
    if [ -z "$SUPABASE_ACCESS_TOKEN" ]; then
      _safe_echo "ERROR: SUPABASE_TEST_FUNCTIONS_TOKEN is empty in $ENV_FILE — secrets were NOT checked." >&2
      exit 2
    fi
  fi
fi

if [ -z "$PROJECT_REF" ]; then
  _safe_echo "ERROR: need --env test or --env prod or --project-ref REF for check mode" >&2
  exit 2
fi

if ! command -v supabase >/dev/null 2>&1; then
  _safe_echo "ERROR: supabase CLI not found in PATH" >&2
  exit 2
fi

_safe_echo "Querying secrets on project: $PROJECT_REF"
# supabase secrets list emits a table with the NAME column. Extract names.
SECRETS_RAW=$(supabase secrets list --project-ref "$PROJECT_REF" 2>&1) || {
  _safe_echo "ERROR: supabase secrets list failed:" >&2
  # Foreign output may contain anything; print raw to stderr without _safe_echo
  # so we still surface diagnostics even if the response is malformed.
  printf '%s\n' "$SECRETS_RAW" >&2
  exit 2
}

# Parse secret names — supports both JSON ({"secrets":[{"name":"X",...}]}) and
# legacy table output (NAME column header + rows). JSON is the current CLI format.
if echo "$SECRETS_RAW" | grep -q '"secrets"'; then
  # JSON format: extract "name":"VALUE" entries
  SECRETS_PRESENT=$(echo "$SECRETS_RAW" | grep -o '"name":"[^"]*"' | cut -d'"' -f4)
else
  # Legacy table format: skip header and separator rows
  SECRETS_PRESENT=$(echo "$SECRETS_RAW" | awk '
    /^[[:space:]]*NAME[[:space:]]/ { in_table=1; next }
    /^[[:space:]]*[-=][-=]/ { next }
    in_table && /^[[:space:]]*[A-Z_]+/ {
      name=$1; sub(/[[:space:]].*/, "", name);
      if (length(name) > 0) print name;
    }
  ')
fi

# P1732: how many names were read. An unparseable answer reads as zero, which a caller that must
# fail closed (the prod deploy preflight) can then tell apart from a real inventory.
_safe_echo "SECRETS_FOUND: $(printf '%s\n' "$SECRETS_PRESENT" | grep -c .)"

# Build the required-on-target list = REQUIRED (no fallback) ∪ REQUIRED-EMPTY,
# minus Supabase built-ins.
TO_VERIFY=$(echo "$PARSED" | awk -F: '$1=="required" || $1=="required-empty" {print $2}' | sort -u)

MISSING=""
for var in $TO_VERIFY; do
  if is_builtin "$var" || is_test_only "$var"; then
    continue
  fi
  if ! echo "$SECRETS_PRESENT" | grep -qx "$var"; then
    MISSING="$MISSING $var"
  fi
done

MISSING=$(echo "$MISSING" | sed 's/^ //')

if [ -n "$MISSING" ]; then
  _safe_echo ""
  _safe_echo "FAIL: required edge function secrets missing on project $PROJECT_REF:"
  for var in $MISSING; do
    # Show one referencing site per var.
    site=$(echo "$PARSED" | awk -F: -v v="$var" '$2==v {print $3":"$4; exit}')
    _safe_echo "  - $var (referenced at $site)"
  done
  _safe_echo ""
  _safe_echo "Set test secrets with: SUPABASE_ACCESS_TOKEN=\$SUPABASE_TEST_SECRETS_TOKEN npx supabase secrets set --env-file (a mode-600 file) --project-ref $PROJECT_REF"
  _safe_echo "Prod: token comes from the keyring (keyring_require). Never supabase login (account-wide, reaches prod, P1318)."
  _safe_echo "Never put secret values on a command line (ps-visible). Use SUPABASE_TEST_SECRETS_TOKEN (test-only, secrets write); never a broader token."
  exit 1
fi

_safe_echo ""
_safe_echo "OK: all required edge function secrets present on $PROJECT_REF"
exit 0

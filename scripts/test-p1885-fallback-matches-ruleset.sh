#!/usr/bin/env bash
# P1885: REQUIRED_CHECKS_FALLBACK (used when main's ruleset cannot be read) must name the same
# checks as the live ruleset. It listed 3 of 9 for months; a stale fallback waits on too little.
# Live: calls the real GitHub API (read-only). Exit 0 match · 1 differ · 2 could not read.
# ALLOW_VERCEL_LEAD=1 lets the fallback lead by `Vercel` alone (only while P1885's ruleset step is pending).
set -uo pipefail
set -f   # context names are data, never globs
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_ROOT/scripts/lib-required-checks.sh"

live="$(cd "$REPO_ROOT" && gh api repos/:owner/:repo/rules/branches/main \
  --jq '.[] | select(.type=="required_status_checks") | .parameters.required_status_checks[].context' 2>/dev/null)" \
  || { echo "fallback check: could not read the live ruleset"; exit 2; }
[[ -n "$live" ]] || { echo "fallback check: live ruleset returned no required checks"; exit 2; }

L="$(printf '%s\n' "$live" | sort -u)"
F="$(printf '%s\n' "$REQUIRED_CHECKS_FALLBACK" | sort -u)"
only_live="$(comm -23 <(printf '%s\n' "$L") <(printf '%s\n' "$F"))"
only_fb="$(comm -13 <(printf '%s\n' "$L") <(printf '%s\n' "$F"))"

if [[ -z "$only_live" && -z "$only_fb" ]]; then
  echo "fallback check: matches the live ruleset ($(echo "$L" | wc -l | tr -d ' ') checks)"; exit 0
fi
if [[ "${ALLOW_VERCEL_LEAD:-}" == 1 && -z "$only_live" && "$only_fb" == "Vercel" ]]; then
  echo "fallback check: matches, leading by Vercel (ruleset step of P1885 not applied yet)"; exit 0
fi
echo "fallback check: DIFFERS from the live ruleset"
[[ -n "$only_live" ]] && printf '  in the ruleset only: %s\n' "$(printf '%s ' $only_live)"
[[ -n "$only_fb" ]] && printf '  in the fallback only: %s\n' "$(printf '%s ' $only_fb)"
exit 1

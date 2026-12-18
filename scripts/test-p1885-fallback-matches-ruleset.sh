#!/usr/bin/env bash
# P1885: REQUIRED_CHECKS_FALLBACK (used when main's ruleset cannot be read) must name the same
# checks as the live ruleset. It listed 3 of 9 for months; a stale fallback waits on too little.
# Live: calls the real GitHub API (read-only). Exit 0 match · 1 differ · 2 could not read.
# The fallback may lead the ruleset by `Vercel` alone while P1885's ruleset step is pending.
set -uo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_ROOT/scripts/lib-required-checks.sh"

live="$(cd "$REPO_ROOT" && gh api repos/:owner/:repo/rules/branches/main \
  --jq '.[] | select(.type=="required_status_checks") | .parameters.required_status_checks[].context' 2>/dev/null)" \
  || { echo "fallback check: could not read the live ruleset"; exit 2; }
[[ -n "$live" ]] || { echo "fallback check: live ruleset returned no required checks"; exit 2; }

L="$(printf '%s\n' "$live" | sort -u)"
F="$(printf '%s\n' "$REQUIRED_CHECKS_FALLBACK" | sort -u)"
only_live="$(comm -23 <(echo "$L") <(echo "$F"))"
only_fb="$(comm -13 <(echo "$L") <(echo "$F"))"

if [[ -z "$only_live" && -z "$only_fb" ]]; then
  echo "fallback check: matches the live ruleset ($(echo "$L" | wc -l | tr -d ' ') checks)"; exit 0
fi
if [[ -z "$only_live" && "$only_fb" == "Vercel" ]]; then
  echo "fallback check: matches, leading by Vercel (ruleset step of P1885 not applied yet)"; exit 0
fi
echo "fallback check: DIFFERS from the live ruleset"
[[ -n "$only_live" ]] && echo "  in the ruleset only: $(echo $only_live)"
[[ -n "$only_fb" ]] && echo "  in the fallback only: $(echo $only_fb)"
exit 1

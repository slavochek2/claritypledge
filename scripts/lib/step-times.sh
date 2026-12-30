#!/bin/bash
# step-times.sh: where the seconds of a commit go (INBOX-712). Sourced by pre-commit-checks.sh and
# git-ops.sh; run-quiet.sh calls it when it is loaded. Read the record with scripts/step-times.py.
#
# One tab-separated line per step of a second or more, appended to cp-step-times.log in the git
# common dir, so every worktree writes to one file and nothing is ever committed:
#   UTC time, kind (commit-check | main-lock), run id, load average, checkout, seconds, label
# The run id is the process id and the second it started, because process ids come round again.
# A finished run ends with a line labelled TOTAL. Steps without one belong to a run that was stopped.
#
# It only watches. Every function returns 0, prints nothing and starts no process for a step under a
# second, so a full disk or an unwritable log can never fail or slow a commit.

STEP_TIMES_FILE=""
STEP_TIMES_KIND=""
STEP_TIMES_RUN=""
STEP_TIMES_LOAD="-"
STEP_TIMES_FROM=0
STEP_TIMES_LAP=0

# step_times_start KIND: call once per run, before the first step.
step_times_start() {
    local dir
    STEP_TIMES_KIND="$1"
    STEP_TIMES_FROM=$SECONDS
    STEP_TIMES_LAP=$SECONDS
    STEP_TIMES_FILE=""
    dir="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 0
    [ -n "$dir" ] && [ -d "$dir" ] || return 0
    # Only ever a plain file: opening a named pipe with no reader would hang the commit.
    if [ -e "$dir/cp-step-times.log" ] && [ ! -f "$dir/cp-step-times.log" ]; then return 0; fi
    STEP_TIMES_FILE="$dir/cp-step-times.log"
    STEP_TIMES_RUN="$$-$(date +%s)" || true
    STEP_TIMES_LOAD="$( { LC_ALL=C sysctl -n vm.loadavg || cat /proc/loadavg; } 2>/dev/null | tr -d '{}' | awk 'NR == 1 { print $1 }' )" || true
    [ -n "$STEP_TIMES_LOAD" ] || STEP_TIMES_LOAD="-"
    return 0
}

# step_times_write SECONDS LABEL: one line, whatever the seconds.
step_times_write() {
    [ -n "$STEP_TIMES_FILE" ] || return 0
    { printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$STEP_TIMES_KIND" "$STEP_TIMES_RUN" \
        "$STEP_TIMES_LOAD" "${PWD##*/}" "$1" "$2" >> "$STEP_TIMES_FILE"; } 2>/dev/null || true
    return 0
}

# step_times_lap LABEL: the time since the last lap belongs to LABEL.
step_times_lap() {
    local took=$((SECONDS - STEP_TIMES_LAP))
    STEP_TIMES_LAP=$SECONDS
    if [ "$took" -ge 1 ]; then step_times_write "$took" "$1"; fi
    return 0
}

# step_times_total: the run finished. Keeps the log under about 5 MB, plus one older copy.
step_times_total() {
    step_times_lap "after the last step"
    step_times_write "$((SECONDS - STEP_TIMES_FROM))" TOTAL
    if [ -n "$STEP_TIMES_FILE" ] && [ -n "$(find "$STEP_TIMES_FILE" -size +10000 2>/dev/null)" ]; then
        mv -f "$STEP_TIMES_FILE" "$STEP_TIMES_FILE.old" 2>/dev/null || true
    fi
    return 0
}

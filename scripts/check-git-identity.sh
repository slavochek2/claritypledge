#!/usr/bin/env bash
# Refuse a commit whose effective author or committer email is a placeholder.
# Also installed as the prepare-commit-msg hook (install-hooks.sh): clean merges, cherry-picks,
# reverts and rebases run no pre-commit hook. Run that way it judges the committer only, because a
# replayed commit keeps its old author.
#   0 = both look real   1 = placeholder   2 = git could not say (also refuses)
set -uo pipefail

is_placeholder() {
    local e d tld
    e="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
    case "$e" in *@*) ;; *) return 0 ;; esac
    d="${e##*@}"
    case "$d" in
        *.invalid|*.example|*.test|*.localhost|*.local|*.localdomain|*.internal) return 0 ;;   # names reserved for non-real hosts
        example.com|example.org|example.net|*.example.com|*.example.org|*.example.net|test.com) return 0 ;;
        *.*) ;;
        *) return 0 ;;                                                # c@t, t@x
    esac
    tld="${d##*.}"
    [ "${#tld}" -lt 2 ]                                               # t@t.t
}

check() { # AUTHOR|COMMITTER
    local ident email
    ident="$(git var "GIT_$1_IDENT" 2>/dev/null)" || { echo "check-git-identity: git has no usable $1 identity" >&2; return 2; }
    email="${ident##*<}"; email="${email%%>*}"
    is_placeholder "$email" || return 0
    echo "check-git-identity: $1 email is a placeholder: $email" >&2
    return 1
}

# A replayed commit (cherry-pick, rebase, revert) keeps its old author, and history is not rewritten,
# so there only the committer (always the current setting) is judged.
replay=0
for r in CHERRY_PICK_HEAD REVERT_HEAD REBASE_HEAD rebase-merge rebase-apply sequencer/todo; do
    [ -e "$(git rev-parse --git-path "$r" 2>/dev/null)" ] && replay=1
done

rc=0
check COMMITTER || rc=$?
# As that hook, only a merge makes a new author; other sources may be a replay.
[ "${0##*/}" = prepare-commit-msg ] && [ "${2:-}" != merge ] && replay=1
if [ "$replay" = 0 ]; then check AUTHOR || { r=$?; [ "$r" -gt "$rc" ] && rc=$r; }; fi
if [ "$rc" != 0 ]; then
    echo "  Where it is set:  git config --show-origin --get-all user.email   (env: GIT_AUTHOR_EMAIL, GIT_COMMITTER_EMAIL)" >&2
    echo "  Usual repair:     git config --local --unset-all user.email; git config --local --unset-all user.name" >&2
    echo "  If no email is set anywhere: git config --global user.email <your GitHub noreply address>" >&2
    echo "  Amending an old commit that has a fake author: add --reset-author" >&2
fi
exit "$rc"

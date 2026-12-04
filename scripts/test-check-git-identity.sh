#!/usr/bin/env bash
# Canary for check-git-identity.sh, scrub-git-env.sh and the hook wiring. Decoy repos only.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/lib/scrub-git-env.sh" || exit 1
T="$(mktemp -d)"; export SCR="$T"; trap 'rm -rf "$T"' EXIT
export HOME="$T" GIT_CONFIG_NOSYSTEM=1
P=0; F=0
is() { if [ "$2" = "$3" ]; then P=$((P+1)); echo "  PASS  $1"; else F=$((F+1)); echo "  FAIL  $1 (want $2, got $3)"; fi; }
git init -q -b main "$T/r"; cd "$T/r" || exit 1
git config user.name N; git config user.email real@users.noreply.github.com; git commit -q --allow-empty -m base
run() { bash "$HERE/check-git-identity.sh" >/dev/null 2>&1; echo $?; }

for e in t@example.invalid test@test.com t@t.t c@t t@x t@example.com canary@Example.Invalid "a@b".test nobody; do
    git config user.email "$e"; is "refuses $e" 1 "$(run)"
done
for e in 1+someone@users.noreply.github.com real@users.noreply.github.com "a@mail".co.uk cloud-agent@claritypledge.com; do
    git config user.email "$e"; is "allows $e" 0 "$(run)"
done
is "refuses a fake author from the environment" 1 "$(GIT_AUTHOR_EMAIL=c@t run)"
is "refuses a fake committer from the environment" 1 "$(GIT_COMMITTER_EMAIL=c@t run)"
git rev-parse HEAD > .git/CHERRY_PICK_HEAD
is "allows replaying a commit that has an old fake author" 0 "$(GIT_AUTHOR_EMAIL=c@t run)"
is "still refuses a fake committer while replaying" 1 "$(GIT_COMMITTER_EMAIL=c@t run)"
rm .git/CHERRY_PICK_HEAD
git config --unset user.email; git config user.useConfigOnly true
is "refuses when there is no identity" 2 "$(run)"
git config --unset user.useConfigOnly

# End to end: a real `git commit` with the check as its hook.
git config user.email real@users.noreply.github.com
printf '#!/bin/bash\nexec bash "%s"\n' "$HERE/check-git-identity.sh" > .git/hooks/pre-commit; chmod +x .git/hooks/pre-commit
git commit -q --allow-empty -m good 2>/dev/null; is "a real commit passes the hook" 0 $?
git config user.email t@example.invalid
git commit -q --allow-empty -m bad 2>/dev/null; is "a placeholder commit is stopped by the hook" 1 $?
git config user.email real@users.noreply.github.com

# Commits that run no pre-commit hook: the same file, installed as prepare-commit-msg.
git checkout -q -b side; echo b > b; git add b; git commit -q -m side; git checkout -q main
echo d > d; git add d; git commit -q -m d
git commit -q --allow-empty --no-verify --author='Old <c@t>' -m keep
git checkout -q -b old; echo o > o; git add o; git commit -q --no-verify --author='Old <c@t>' -m old; git checkout -q main
ln -s "$HERE/check-git-identity.sh" .git/hooks/prepare-commit-msg
for k in p v m k g; do cp -R "$T/r" "$T/$k"; done
for k in p v m k; do git -C "$T/$k" config user.email t@t.t; done
no() { if "$@" >/dev/null 2>&1; then echo allowed; else echo refused; fi; }
is "refuses a clean cherry-pick" refused "$(no git -C "$T/p" cherry-pick side)"
is "refuses a clean revert" refused "$(no git -C "$T/v" revert --no-edit HEAD~1)"
is "refuses a clean merge" refused "$(no git -C "$T/m" merge --no-ff --no-edit side)"
is "refuses a rebase" refused "$(no git -C "$T/k" rebase side)"
is "control: a real committer may cherry-pick an old fake author" allowed "$(no git -C "$T/g" cherry-pick old)"
cp -R "$T/r" "$T/a"
is "refuses a merge with a fake author from the environment" refused "$(GIT_AUTHOR_EMAIL=c@t no git -C "$T/a" merge --no-ff --no-edit side)"
is "control: a real committer may merge" allowed "$(no git -C "$T/g" merge --no-ff --no-edit side)"
rm .git/hooks/prepare-commit-msg
mkdir .git/sequencer; is "a leftover sequencer folder does not switch the author check off" 1 "$(GIT_AUTHOR_EMAIL=c@t run)"; rmdir .git/sequencer

# scrub-git-env: with the hook's GIT_DIR exported, the scratch repo takes the write; without it, the decoy does.
git worktree add -q "$T/wt" -b wt
leak() { GIT_DIR="$T/r/.git/worktrees/wt" bash -c "$1"' d=$(mktemp -d "$SCR/d.XXXX"); git init -q "$d"; git -C "$d" config user.email leak@example.invalid'
         git config -f "$T/r/.git/config" user.email; }
is "scrub keeps the parent repo's email" real@users.noreply.github.com "$(leak ". '$HERE/lib/scrub-git-env.sh';")"
is "control: without scrub the parent repo is overwritten" leak@example.invalid "$(leak "")"

# Every shell test that sets an identity must drop the hook's git variables. Members are derived.
# The hook sets IDENTITY_SCAN_DIR and lists the staged tests as arguments: only those are judged, so a
# branch older than this rule is not blocked over tests it never touched. By hand: every test here.
missing=""; n=0
if [ -n "${IDENTITY_SCAN_DIR:-}" ]; then
    list=(); for f in "$@"; do list+=("$IDENTITY_SCAN_DIR/$f"); done
else
    list=("$HERE"/test-*.sh "$HERE"/*.test.sh)
fi
for f in ${list[@]+"${list[@]}"}; do
    [ -f "$f" ] || continue
    case "${f##*/}" in test-*.sh|*.test.sh) ;; *) continue ;; esac   # the hook also lists the check and its libs
    grep -qE 'config (--?[a-z]+ )*user\.(email|name)' "$f" || continue
    n=$((n+1))
    grep -qE '^[^#]*(scrub-git-env\.sh|unset .*GIT_DIR|--local-env-vars)|^ +GIT_DIR GIT_WORK_TREE' "$f" || missing="$missing ${f##*/}"
done
is "every identity-setting test drops git's hook variables" "" "$missing"
[ -n "${IDENTITY_SCAN_DIR:-}" ] || is "that scan found its known members (p1211 and more)" yes "$([ "$n" -ge 40 ] && echo yes || echo "no: $n")"
is "pre-commit-checks.sh runs the check" 1 "$(grep -cE '^[^#]*/check-git-identity\.sh' "$HERE/pre-commit-checks.sh")"
is "install-hooks.sh installs the second hook" 1 "$(grep -c '^ *ln -sf.*check-git-identity.sh.*prepare-commit-msg' "$HERE/install-hooks.sh")"
echo "  $P passed, $F failed"; [ "$F" = 0 ]

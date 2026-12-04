#!/usr/bin/env bash
# Source this FIRST in any test that creates a scratch git repo.
#
# Git hands its hooks GIT_DIR and friends, and those override both `cd` and `git -C`. A test that
# inherits them runs `git config user.email ...` on the repo being committed to, not on its scratch
# repo. That put fake authors on over 6,000 commits on main (four identities, 2026-08 to 2026-12).
# run_quiet (P1346) covers tests the pre-commit hook starts; this covers every other way in.
for _sge_v in $(git rev-parse --local-env-vars 2>/dev/null) \
    GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_PREFIX \
    GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT \
    GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_AUTHOR_DATE \
    GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL GIT_COMMITTER_DATE; do
    unset "$_sge_v"
done
unset _sge_v

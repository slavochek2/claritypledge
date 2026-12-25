#!/usr/bin/env bash
# scripts/android-release.sh: Google Play releases of the Android app cannot be forgotten (P1925).
#
#   --check                read-only, used by /push and /day. Compares the app code of the version that
#                          Google calls live with the live origin/main.
#                          Exit 0 nothing owed · 1 "Android release owed" · 2 unproven, never "ok".
#   --changes              the commits and files behind an owed release (after --check).
#   --prepare [--again]    raises versionCode, and versionName with it, when app code changed since the newest
#                          upload, as one commit on local main. --again: also for unchanged code, after Google
#                          refused a build. First, a waiting forced update takes effect if Google has published it.
#   --force-update <code>  the founder's decision that versions older than this one must update (P1928). Recorded
#                          only; --prepare raises the site's minimum later. none: takes back what is not live yet.
#                          off: lifts a live one, with the next push.
#   --upload --sha <sha>   builds, signs and checks a bundle from a clean checkout of a pushed commit and
#                          puts it in internal testing. The signing key raises a password dialog.
#                          Exit 0 done · 1 refused, nothing released · 2 unproven, read the line.
#
# There is no production command on purpose: Google itself refuses this access a production release
# (founder, 2026-12-25). After the founder's yes, a release is promoted in Play Console.
# Access: the gcloud login borrows a service account; no key file. Its name is PLAY_RELEASE_SERVICE_ACCOUNT
# in .env.local. What it may do and how to remove it: .private/docs/accounts.md.
set -u
exec python3 "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/android_release.py" "$@"

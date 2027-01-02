#!/usr/bin/env bash
# P1990: the build command on Cloudflare (Workers Builds), also used for a build published by hand.
# Dashboard settings it needs: build command `bash scripts/cloudflare/build.sh`, deploy command
# `npx --no-install wrangler deploy -c scripts/cloudflare/wrangler.jsonc`, SKIP_DEPENDENCY_INSTALL=1, NODE_VERSION.
#
# Why a script and not `npm run build`:
#  - dependencies install with --ignore-scripts, the same supply-chain rule as vercel.json's installCommand;
#  - the release name is the commit, which the "is it live" check reads back from the page (check-prod-deploy.sh);
#  - the Sentry token is set on production builds only. Branch builds drop it here too, in case it is ever shared, and
#    inject only (P1917): same size as production, nothing sent to Sentry.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

if [[ "${WORKERS_CI:-}" == 1 ]]; then
  : "${WORKERS_CI_COMMIT_SHA:?Cloudflare did not say which commit this is}"
  : "${WORKERS_CI_BRANCH:?Cloudflare did not say which branch this is}"
  export SENTRY_RELEASE="$WORKERS_CI_COMMIT_SHA"
  if [[ "$WORKERS_CI_BRANCH" != main ]]; then
    unset SENTRY_AUTH_TOKEN
    export SENTRY_INJECT_ONLY=1
  fi
  npm ci --ignore-scripts --include=optional
else
  # By hand: the page will name HEAD as its release, and /push trusts that name before it changes the database.
  # New files count too (vite copies public/ whole); .lock and node_modules are what a worktree always has. A git error stops here.
  CHANGED="$(git status --porcelain --untracked-files=all -- . ':(exclude).lock' ':(exclude)node_modules')"
  [[ -z "$CHANGED" ]] || { printf 'build.sh: commit or remove these first; this build would be published under the name of HEAD:\n%s\n' "$CHANGED" >&2; exit 1; }
  SENTRY_RELEASE="$(git rev-parse HEAD)"; export SENTRY_RELEASE
fi

npx --no-install vite build
npx --no-install tsx scripts/cloudflare/prepare-assets.ts

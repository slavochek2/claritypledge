#!/usr/bin/env bash
# P1990: the build command on Cloudflare (Workers Builds), and only there.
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

# A build made elsewhere reads that machine's .env.local (the test database) and would still carry a commit's name, which
# /push trusts before it changes the production database. To see a build locally: .claude/commands/slava/build/push.md.
if [[ "${WORKERS_CI:-}" != 1 ]]; then
  echo "build.sh: this runs on Cloudflare only" >&2
  exit 1
fi
: "${WORKERS_CI_COMMIT_SHA:?Cloudflare did not say which commit this is}"
: "${WORKERS_CI_BRANCH:?Cloudflare did not say which branch this is}"
export SENTRY_RELEASE="$WORKERS_CI_COMMIT_SHA"
if [[ "$WORKERS_CI_BRANCH" != main ]]; then
  unset SENTRY_AUTH_TOKEN
  export SENTRY_INJECT_ONLY=1
fi
npm ci --ignore-scripts --include=optional

# Node stops at about 2 GB by itself and the build needs about 3 (measured 2027-01-02, when a staging build ran out of
# memory). Cloudflare's build machine has 8 GB.
export NODE_OPTIONS="--max-old-space-size=4096"
npx --no-install vite build
npx --no-install tsx scripts/cloudflare/prepare-assets.ts

import { mailgunHost } from '../_shared/mailgun-host.ts';
import { handleMailCounts } from './handler.ts';

// P1850: numbers only, for .github/workflows/mail-health.yml. It takes nothing from the caller but the
// secret: the domains are the ones this environment sends from. The gateway's JWT check stays on and is
// satisfied with the public anon key.
//
// Secrets:
//   MAIL_COUNTS_SECRET      sent by the check as x-mail-counts-secret. Its own name on purpose: CRON_SECRET
//                           opens other functions' sweeps, so it must not be placed in GitHub.
//   MAILGUN_API_KEY, MAILGUN_DOMAIN, MAILGUN_DOMAIN_NOTIFY (optional), MAILGUN_REGION  shared with the sender.

// Read literally, one per line, so scripts/check-edge-function-secrets.sh sees each name and its default.
const MAIL_COUNTS_SECRET = Deno.env.get('MAIL_COUNTS_SECRET') ?? '';
const MAILGUN_API_KEY = Deno.env.get('MAILGUN_API_KEY') ?? '';
const MAILGUN_DOMAIN = Deno.env.get('MAILGUN_DOMAIN') ?? '';
const MAILGUN_DOMAIN_NOTIFY = Deno.env.get('MAILGUN_DOMAIN_NOTIFY') ?? MAILGUN_DOMAIN;

Deno.serve((req: Request) =>
  handleMailCounts(req, {
    secret: MAIL_COUNTS_SECRET.trim(),
    apiKey: MAILGUN_API_KEY,
    apiHost: mailgunHost(),
    domains: [...new Set([MAILGUN_DOMAIN, MAILGUN_DOMAIN_NOTIFY].filter(Boolean))],
    fetch,
    now: () => Date.now(),
  })
);

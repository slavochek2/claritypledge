/**
 * P1810: scheduled sender for message alert emails.
 *
 * Auth: CRON_SECRET via x-cron-secret or Bearer (same as dispatch-event-emails; deployed WITH
 * gateway JWT verification, so the cron also sends the anon key in Authorization).
 */
import { createClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { cronUnauthorized, jsonResponse } from './cron-auth.ts';
import { alertDomainMissing } from './alert-domain.ts';
import { linkBaseFor } from '../_shared/link-base.ts';
import { isProdProject } from '../_shared/nonprod-image-guard.ts';
import { sendCallRequestAlert, sendMessageAlert, sendMissedCallAlert } from '../_shared/message-alert-send.ts';
import { type Rpc, runMessageAlerts } from '../_shared/message-alerts-run.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';

serve(async (req: Request) => {
  const denied = cronUnauthorized(req, CRON_SECRET);
  if (denied) return denied;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return jsonResponse({ error: 'Service temporarily unavailable' }, 500);

  const isProd = isProdProject(Deno.env.get('SUPABASE_URL'));
  // The spec rejects sending alerts from the shared mail domain: no dedicated domain, no pass.
  if (alertDomainMissing(isProd)) {
    console.log('send-message-alerts: message alerts: MAILGUN_DOMAIN_NOTIFY unset, pass skipped');
    return jsonResponse({ error: 'Alert mail domain not configured' }, 503);
  }

  // A call request wakes this job: a few seconds for somebody who has the chat open to read it there.
  const wait = (await req.json().catch(() => null) as { wait?: unknown } | null)?.wait;
  if (typeof wait === 'number' && wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 20) * 1000));

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const testRecipients = (Deno.env.get('MESSAGE_ALERTS_TEST_RECIPIENTS') ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  try {
    const counts = await runMessageAlerts({
      rpc: ((fn: string, args?: Record<string, unknown>) => supabase.rpc(fn, args ?? {})) as unknown as Rpc,
      send: (i) => sendMessageAlert({ supabase, ...i }),
      sendMissedCall: (i) => sendMissedCallAlert({ supabase, ...i }),
      sendCallRequest: (i) => sendCallRequestAlert({ supabase, ...i }),
      isProd,
      testRecipients,
      now: new Date(),
      linkBase: linkBaseFor(req),
      log: (msg, extra) => console.log(`send-message-alerts: ${msg}`, extra ?? ''),
    });
    return jsonResponse({ ok: true, ...counts });
  } catch (err) {
    console.error('send-message-alerts fatal error:', err instanceof Error ? err.message : 'unknown');
    return jsonResponse({ error: 'Send failed' }, 500);
  }
});

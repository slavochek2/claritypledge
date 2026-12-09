/**
 * P1810: scheduled sender for message alert emails.
 *
 * Auth: CRON_SECRET via x-cron-secret or Bearer (same as dispatch-event-emails; deployed WITH
 * gateway JWT verification, so the cron also sends the anon key in Authorization).
 */
import { createClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { linkBaseFor } from '../_shared/link-base.ts';
import { isProdProject } from '../_shared/nonprod-image-guard.ts';
import { sendMessageAlert } from '../_shared/message-alert-send.ts';
import { type Rpc, runMessageAlerts } from '../_shared/message-alerts-run.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';

serve(async (req: Request) => {
  const authHeader = req.headers.get('Authorization');
  const cronHeader = req.headers.get('x-cron-secret');
  const authorized = !!CRON_SECRET &&
    (authHeader === `Bearer ${CRON_SECRET}` || cronHeader === CRON_SECRET);
  if (!authorized) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(JSON.stringify({ error: 'Service temporarily unavailable' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const isProd = isProdProject(Deno.env.get('SUPABASE_URL'));
  // The spec rejects sending alerts from the shared mail domain: no dedicated domain, no pass.
  if (isProd && !Deno.env.get('MAILGUN_DOMAIN_NOTIFY')) {
    console.log('send-message-alerts: message alerts: MAILGUN_DOMAIN_NOTIFY unset, pass skipped');
    return new Response(JSON.stringify({ error: 'Alert mail domain not configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const testRecipients = (Deno.env.get('MESSAGE_ALERTS_TEST_RECIPIENTS') ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  try {
    const counts = await runMessageAlerts({
      rpc: ((fn: string, args?: Record<string, unknown>) => supabase.rpc(fn, args ?? {})) as unknown as Rpc,
      send: (i) => sendMessageAlert({ supabase, ...i }),
      isProd,
      testRecipients,
      now: new Date(),
      linkBase: linkBaseFor(req),
      log: (msg, extra) => console.log(`send-message-alerts: ${msg}`, extra ?? ''),
    });
    return new Response(JSON.stringify({ ok: true, ...counts }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('send-message-alerts fatal error:', err instanceof Error ? err.message : 'unknown');
    return new Response(JSON.stringify({ error: 'Send failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});

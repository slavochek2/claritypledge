/**
 * P1815: the signed-in person turns one notification preference off or on (Settings → Emails).
 * POST { action: 'set', preference, enabled }. JWT required (not in no-verify-jwt-functions.txt); the
 * caller is identified by auth.getUser() on the bearer token, never by anything in the body.
 *
 *   enabled=false → applyStops: stop row, mute nothing, withdraw the person's queued mail of that kind.
 *   enabled=true  → clearStops: delete the stop row and clear STOPPED markers of events not yet started.
 *
 * Only NOTIFICATION_PREFERENCES are accepted: service mail has no switch.
 */
import { createClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { guestNotAllowed, isHeldAccount } from '../_shared/guest.ts';
import { gateRequest } from '../_shared/user-call-gates.ts';
import { applyStops, clearStops } from '../_shared/email-stop-apply.ts';
import { isNotificationPreference } from '../_shared/email-stops.ts';
import type { SupabaseClient } from '../_shared/email-helpers.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
    });

  const stop = gateRequest(req, { cors, envReady: Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) });
  if (stop) return stop;

  const header = req.headers.get('Authorization');
  if (!header?.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401);
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) as SupabaseClient;
  const { data: auth, error: authError } = await db.auth.getUser(header.slice('Bearer '.length));
  const userId = auth?.user?.id;
  if (authError || !userId) return json({ error: 'Unauthorized' }, 401);
  if (isHeldAccount(auth.user)) return guestNotAllowed(cors); // P1809

  let body: { action?: unknown; preference?: unknown; enabled?: unknown } = {};
  try {
    body = await req.json();
  } catch { /* not JSON */ }
  if (body.action !== 'set' || typeof body.enabled !== 'boolean' || !isNotificationPreference(body.preference)) {
    return json({ error: 'invalid request' }, 400);
  }

  try {
    if (body.enabled) await clearStops(db, userId, body.preference);
    else await applyStops(db, userId, [body.preference], []);
    return json({ ok: true, preference: body.preference, enabled: body.enabled });
  } catch (err) {
    console.error('email-preferences error:', err);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});

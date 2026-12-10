/**
 * P1815: the signed-in person reads or changes their OWN Ghost newsletter subscription (Settings → Newsletter).
 * POST { action: 'get' } or { action: 'set', subscribed: boolean }. JWT required; the email comes from
 * auth.getUser() on the bearer token, never from the body, and only once that email is confirmed, so nobody can change someone else's subscription.
 * Not a Ghost member, or the Ghost key not set → { member: false } and Settings hides the switch.
 * Never creates a Ghost member.
 */
import { createClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { getNewsletterStatus, setNewsletterSubscribed } from '../_shared/ghost-newsletter.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GHOST_ADMIN_API_KEY = Deno.env.get('GHOST_ADMIN_API_KEY') ?? '';
const GHOST_ADMIN_URL = (Deno.env.get('GHOST_ADMIN_URL') ?? 'https://blog.claritypledge.com').replace(/\/+$/, '');

type Parsed = { action: 'get' } | { action: 'set'; subscribed: boolean } | null;

async function parseBody(req: Request): Promise<Parsed> {
  let body: { action?: unknown; subscribed?: unknown } = {};
  try {
    body = await req.json();
  } catch { /* not JSON */ }
  if (body.action === 'get') return { action: 'get' };
  if (body.action === 'set' && typeof body.subscribed === 'boolean') return { action: 'set', subscribed: body.subscribed };
  return null;
}

/** The caller's verified account email, or null when the token is not a signed-in user. */
async function callerEmail(req: Request): Promise<{ email: string | undefined } | null> {
  const header = req.headers.get('Authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.auth.getUser(header.slice('Bearer '.length));
  if (error || !data?.user?.id) return null;
  // Sign-up does not require a confirmed email, so an unconfirmed account's address is unproven: anyone could
  // register a stranger's address. Such a caller is treated as having no email (Opus review 2026-12-10).
  const proven = Boolean(data.user.email_confirmed_at) && data.user.is_anonymous !== true;
  return { email: proven ? data.user.email : undefined };
}

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
    });

  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return json({ error: 'not configured' }, 500);

  const caller = await callerEmail(req);
  if (!caller) return json({ error: 'Unauthorized' }, 401);
  const email = caller.email;
  const parsed = await parseBody(req);
  if (!parsed) return json({ error: 'invalid request' }, 400);

  // No key yet (founder adds it per environment): behave as "not a member" so the switch stays hidden.
  if (!GHOST_ADMIN_API_KEY || !email) return json({ member: false });

  const cfg = { adminUrl: GHOST_ADMIN_URL, adminKey: GHOST_ADMIN_API_KEY };
  try {
    const status = parsed.action === 'get' ? await getNewsletterStatus(cfg, email) : await setNewsletterSubscribed(cfg, email, parsed.subscribed);
    return json(status);
  } catch (err) {
    console.error('newsletter-subscription error:', err instanceof Error ? err.message : err);
    return json({ error: 'Something went wrong. Please try again.' }, 502);
  }
});

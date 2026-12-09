/**
 * @file demo-login/index.ts
 * @description P1762: the demo login for Google's reviewers. Wiring only; the logic is in handler.ts.
 *
 * Deployed WITH gateway JWT verification: the page calls it with the public anon key. That gate keeps out
 * nobody (the key ships in the bundle); the per-IP limit and the password are the real bound.
 */
import { createClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { FUNCTION_NAME, corsFor, createHandler, originAllowed } from './handler.ts';
import { requestOrigin } from '../_shared/cors.ts';
import { resetUnconfirmedAccount } from '../_shared/unconfirmed-account.ts';
import { escapeHtml, sendEmail } from '../_shared/email-helpers.ts';

const url = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const ipHashSecret = Deno.env.get('IP_HASH_SECRET');
// Missing means every sign-in is refused, after the same work (fails closed).
const demoKey = Deno.env.get('DEMO_LOGIN_KEY') || undefined;
// Where the demo sign-in alert goes (founder, 2026-12-05).
const alertTo = Deno.env.get('DEMO_ALERT_EMAIL') || 'ops@claritypledge.com';

const handler = url && serviceKey && anonKey && ipHashSecret
  ? (() => {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    return createHandler({
      db: admin,
      ipHashSecret,
      demoKey,
      currentEmail: async (id) => {
        // Only a confirmed account signs in (P1487). An unconfirmed one is reset and refused.
        if (await resetUnconfirmedAccount(admin, id, {}) !== 'confirmed') return null;
        return (await admin.auth.admin.getUserById(id)).data.user?.email ?? null;
      },
      makeToken: async (email) => {
        const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
        return error ? null : data?.properties?.hashed_token ?? null;
      },
      redeem: async (tokenHash) => {
        // A fresh client each time, so no session is kept in this function between requests.
        const c = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
        const { data, error } = await c.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });
        return error || !data.session ? null : { ...data.session, user: { id: data.session.user.id } };
      },
      notify: async (id) => {
        const when = new Date().toISOString();
        const sent = await sendEmail({
          to: alertTo,
          kind: 'demo_login',
          subject: 'Demo login used',
          text: `A reviewer demo account signed in at ${when} (account ${id}).`,
          html: `<p>A reviewer demo account signed in at ${escapeHtml(when)} (account ${escapeHtml(id)}).</p>`,
        });
        if (!sent) throw new Error('send failed');
      },
      signOut: async (accessToken) => {
        // A failed sign-out must not pass as done: throwing makes the handler answer 503, never the session.
        const { error } = await admin.auth.admin.signOut(accessToken, 'global');
        if (error) throw new Error(`sign-out failed: ${error.message}`);
      },
    });
  })()
  : null;

serve((req: Request) => {
  if (handler) return handler(req);
  // Still answer allowed origins with CORS headers, so the page shows "Try again later", not a network error.
  const origin = requestOrigin(req);
  if (!originAllowed(origin)) return new Response(null, { status: 403 });
  const cors = corsFor(origin);
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  console.error(`[${FUNCTION_NAME}] Missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY or IP_HASH_SECRET`);
  return new Response(JSON.stringify({ error: 'Try again later.' }), { status: 503, headers: { ...cors, 'Content-Type': 'application/json' } });
});

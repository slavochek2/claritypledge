/**
 * P1946: what the button of a "call me back" email asks. POST { t: <ticket>, peek? }.
 *
 * The email opens the app page /auth/call-link?ticket=…, which peeks: who the button is for, spending nothing. Only the press
 * on one of its buttons comes without `peek`: it uses the ticket up, makes a sign-in link at that moment and answers with
 * /auth/verify?token_hash=…, which signs the person in and opens the page with the Call button. The same shape, and the same
 * reasons, as event-email-link (P1380): mail systems open links by themselves, and nothing here rings anybody.
 *
 * Deployed without the gateway's JWT check (supabase/no-verify-jwt-functions.txt): the reader has no session yet. The ticket is
 * the only credential: 32 random bytes, stored as a hash, used once, 7 days at most, dead when the request is withdrawn. Every
 * rule about it is in the database (chat_call_request_link_read / _spend); a failed read signs nobody in.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { hashTicket } from '../_shared/event-links.ts';
import { isBrandLikeName, shownName } from '../_shared/message-alert-email.ts';
import { resetUnconfirmedAccount } from '../_shared/unconfirmed-account.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const TICKET_RE = /^[A-Za-z0-9_-]{40,64}$/;

interface Link {
  state: 'ok' | 'used' | 'expired' | 'gone' | 'restricted';
  conversation_id: string;
  profile_id: string;
  name: string | null;
  avatar_url: string | null;
  avatar_color: string | null;
  has_pledged: boolean;
  asker_name: string | null;
  asker_avatar_url: string | null;
  asker_avatar_color: string | null;
}

const readBody = async (req: Request): Promise<{ ticket: string; peek: boolean }> => {
  const body = await req.json().catch(() => null) as { t?: unknown; peek?: unknown } | null;
  return { ticket: typeof body?.t === 'string' ? body.t : '', peek: body?.peek === true };
};

serve(async (req: Request) => {
  const cors = buildCorsHeaders(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const { ticket, peek } = await readBody(req);
  if (!TICKET_RE.test(ticket)) return json({ error: 'invalid ticket' }, 400);
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return json({ error: 'unavailable' }, 503);
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  try {
    const hash = await hashTicket(ticket);
    const { data, error } = await supabase.rpc('chat_call_request_link_read', { p_token_hash: hash });
    if (error) throw new Error(`read: ${error.message}`);
    const link = (data as Link[] | null)?.[0];
    if (!link) return json({ mode: 'login', to: '/login?redirect=%2Fchats', reason: 'unknown' });

    const page = `/chats/c/${encodeURIComponent(link.conversation_id)}/call`;
    const login = (reason: string) => json({ mode: 'login', to: `/login?redirect=${encodeURIComponent(page)}`, page, profileId: link.profile_id, reason });
    if (link.state !== 'ok') return login(link.state);
    if (peek) {
      const posing = isBrandLikeName(link.asker_name); // shown as "A member", as in the email; then no photo either
      return json({
        mode: 'continue', page, profileId: link.profile_id,
        name: link.name, avatarUrl: link.avatar_url, avatarColor: link.avatar_color, hasPledged: link.has_pledged, askerName: shownName(link.asker_name),
        askerAvatarUrl: posing ? null : link.asker_avatar_url, askerAvatarColor: posing ? null : link.asker_avatar_color,
      });
    }

    // Used up BEFORE the sign-in link is made: of two presses at once only one gets a session.
    const spent = await supabase.rpc('chat_call_request_link_spend', { p_token_hash: hash });
    if (spent.error) throw new Error(`spend: ${spent.error.message}`);
    if (!spent.data) return login('used');
    const hashed = await signInToken(supabase, String(spent.data));
    if (!hashed) return login('unknown');
    return json({ mode: 'continue', to: `/auth/verify?${new URLSearchParams({ token_hash: hashed, type: 'magiclink', redirect: page })}` });
  } catch (err) {
    console.error('call-request-link:', err instanceof Error ? err.message : 'failed');
    return json({ error: 'unavailable' }, 503);
  }
});

/** A sign-in token for this account, or null. An account that never confirmed its address is reset first (P1487). */
async function signInToken(supabase: SupabaseClient, profileId: string): Promise<string | null> {
  const { data: user, error } = await supabase.auth.admin.getUserById(profileId);
  const email = user?.user?.email;
  if (error || !email) return null;
  if (!await resetUnconfirmedAccount(supabase, profileId, {})) return null;
  const { data, error: linkError } = await supabase.auth.admin.generateLink({ type: 'magiclink', email });
  if (linkError) console.error('call-request-link: generateLink failed:', linkError.message);
  return data?.properties?.hashed_token ?? null;
}

/**
 * P1380: redeem an event-email button. POST { t: <ticket> } → { to: <app path> }.
 *
 * The email button opens the APP page /auth/event-link?ticket=… ("Continue"). Only the tap on that
 * page calls this function — so a mail scanner or link preview, which fetches the URL but never
 * presses a button, mints nothing, spends nothing and records nothing (security review
 * 2026-10-01; founder chose this over one-click, 2026-10-02). This is the standard answer to
 * email link scanners: the link shows a page, a human press does the sign-in.
 *
 *   unused, valid ticket → it is spent (single use), a magic link is minted NOW for the RSVP's
 *                          owner, and the reply is /auth/verify?token_hash=… (P1257) which
 *                          signs them in and opens the page fixed by the ticket's purpose.
 *   used / expired / host / admin / anything else → /login?redirect=<that page> (or /events).
 *                          A spent button still lands the person where they were going, one
 *                          normal sign-in away.
 *
 * Deployed with --no-verify-jwt (scripts/deploy-functions.sh): the caller has no session yet.
 * The ticket is the only credential:
 *   - only sha256(ticket) is stored, and only service_role can read the table;
 *   - the destination comes from the ticket's purpose, never from the request;
 *   - single use: the first press stamps last_used_at atomically; every later press is refused;
 *   - it dies with the event (expires_at, re-checked against the event's CURRENT time), with the
 *     RSVP (ON DELETE CASCADE) and when the event is cancelled;
 *   - the event's host and admin accounts are never signed in this way.
 * Accepted (founder, 2026-10-02): the session it creates is a normal, whole-account session —
 * the point is to land them signed in, in the room. A forwarded email works once, for whoever
 * presses first.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { hashTicket, isLinkPurpose, purposePath, ticketExpiry } from '../_shared/event-links.ts';
import { resetUnconfirmedAccount } from '../_shared/unconfirmed-account.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const TICKET_RE = /^[A-Za-z0-9_-]{40,64}$/;

type Row = {
  token_hash: string;
  purpose: string;
  expires_at: string;
  event_rsvps: {
    id: string;
    profile_id: string | null;
    events: { slug: string | null; title: string; status: string; datetime: string; duration_minutes: number | null; host_id: string | null } | null;
  } | null;
};

interface SignInProfile {
  name: string | null;
  avatar_url: string | null;
  avatar_color: string | null;
  has_pledged: boolean | null;
}

/**
 * The ticket owner's profile, or the reason nobody is signed in on it.
 * 'unknown': the profile could not be read (a failed read, or no row). Unknown is never "may sign in this way";
 * it is not answered as 'restricted', so an attendee is not told their account is restricted, and the ticket is
 * still unspent and works on the next press. 'restricted': an admin account, which signs in the usual way.
 */
async function signInProfile(
  supabase: SupabaseClient,
  profileId: string,
): Promise<SignInProfile | 'unknown' | 'restricted'> {
  const { data, error } = await supabase
    .from('profiles')
    .select('is_admin, name, avatar_url, avatar_color, has_pledged')
    .eq('id', profileId)
    .maybeSingle();
  if (error) console.error('event-email-link: profile read failed:', error.message);
  if (error || !data) return 'unknown';
  const row = data as unknown as SignInProfile & { is_admin: boolean | null };
  return row.is_admin ? 'restricted' : row;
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

  let ticket = '';
  let peek = false;
  try {
    const body = await req.json() as { t?: unknown; peek?: unknown };
    if (typeof body.t === 'string') ticket = body.t;
    peek = body.peek === true;
  } catch { /* not JSON */ }
  if (!TICKET_RE.test(ticket)) return json({ error: 'invalid ticket' }, 400);
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return json({ to: '/events' });

  // `reason` lets the Continue page say WHY it is sending someone to normal sign-in.
  const toLogin = (target: string | null, reason: 'used' | 'expired' | 'restricted' | 'unknown' = 'unknown') =>
    json({ to: target ? `/login?redirect=${encodeURIComponent(target)}` : '/events', mode: 'login', reason });
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  try {
    const tokenHash = await hashTicket(ticket);
    const { data } = await supabase
      .from('event_email_links')
      .select(`
        token_hash, purpose, expires_at,
        event_rsvps!inner(id, profile_id, events!inner(slug, title, status, datetime, duration_minutes, host_id))
      `)
      .eq('token_hash', tokenHash)
      .maybeSingle();
    const row = data as unknown as Row | null;
    const rsvp = row?.event_rsvps;
    const event = rsvp?.events;
    if (!row || !isLinkPurpose(row.purpose) || !event?.slug) return toLogin(null, 'unknown');

    const target = purposePath(row.purpose, event.slug);
    if (event.status === 'cancelled') return json({ to: `/events/${encodeURIComponent(event.slug)}` });
    const expiresAt = Math.min(new Date(row.expires_at).getTime(), ticketExpiry(event).getTime());
    if (expiresAt <= Date.now() || !rsvp?.profile_id) return toLogin(target, 'expired');
    if (rsvp.profile_id === event.host_id) return toLogin(target, 'restricted');
    const prof = await signInProfile(supabase, rsvp.profile_id);
    if (typeof prof === 'string') return toLogin(target, prof);

    // Peek: who this button is for, so the page can say "Continue as Anna" with her photo —
    // the way Google's account chooser does. Spends nothing; the holder of the email already
    // knows whose email it is. A used button answers like any used button.
    if (peek) {
      const { data: used } = await supabase.from('event_email_links').select('last_used_at').eq('token_hash', tokenHash).single();
      if (used?.last_used_at) return toLogin(target, 'used');
      return json({
        mode: 'continue',
        name: prof.name ?? null,
        avatarUrl: prof.avatar_url ?? null,
        avatarColor: prof.avatar_color ?? null,
        hasPledged: !!prof.has_pledged,
        eventTitle: event.title,
      });
    }

    // Spend the ticket BEFORE minting: two presses racing cannot both get a session.
    const { data: spent } = await supabase
      .from('event_email_links')
      .update({ last_used_at: new Date().toISOString() })
      .eq('token_hash', tokenHash)
      .is('last_used_at', null)
      .select('token_hash')
      .maybeSingle();
    if (!spent) return toLogin(target, 'used');

    const { data: user, error: userErr } = await supabase.auth.admin.getUserById(rsvp.profile_id);
    const email = user?.user?.email;
    if (userErr || !email) return toLogin(target);

    // P1487: a link confirms the account; an unconfirmed one is reset first (no-op once confirmed).
    if (!await resetUnconfirmedAccount(supabase, rsvp.profile_id, {})) return toLogin(target);

    const { data: gen, error: genErr } = await supabase.auth.admin.generateLink({ type: 'magiclink', email });
    const hashed = gen?.properties?.hashed_token;
    if (genErr || !hashed) {
      console.error('event-email-link: generateLink failed:', genErr?.message ?? 'no hashed_token');
      return toLogin(target);
    }

    const params = new URLSearchParams({ token_hash: hashed, type: 'magiclink', redirect: target });
    return json({ to: `/auth/verify?${params.toString()}`, mode: 'continue' });
  } catch (err) {
    console.error('event-email-link error:', err);
    return toLogin(null);
  }
});

/**
 * P1815: the page behind "Unsubscribe or choose emails". POST only.
 *
 *   { t, action: 'describe' }                        → what the ticket can stop; changes NOTHING.
 *   { t, action: 'stop', preferences: [], chats: [] } → spend the ticket and stop what was checked.
 *
 * Deployed with --no-verify-jwt (supabase/no-verify-jwt-functions.txt): the person opens the link from an
 * inbox with no session. The ticket is the only credential, same pattern as event-email-link (P1380):
 *   - an opaque ticket, only sha256(ticket) stored, service_role-only table;
 *   - it can only STOP. It never turns anything on, never creates a session, never signs anyone in;
 *   - preferences outside NOTIFICATION_PREFERENCES are refused, so service mail can never be stopped;
 *   - chats outside the ticket's own chat_ids are refused;
 *   - single use (the first successful stop spends it) and 90 days (expires_at);
 *   - opening the page ('describe') changes nothing, so a link scanner cannot unsubscribe anyone;
 *   - a used, expired, unknown or malformed ticket all answer the same: { ok: false, reason: 'expired' }.
 * A forwarded email lets its reader stop the owner's notification emails (accepted: it can only stop).
 */
import { createClient } from '@supabase/supabase-js';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { applyStops } from '../_shared/email-stop-apply.ts';
import { NOTIFICATION_PREFERENCES } from '../_shared/email-kinds.ts';
import { hashTicket } from '../_shared/event-links.ts';
import type { SupabaseClient } from '../_shared/email-helpers.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const TICKET_RE = /^[A-Za-z0-9_-]{40,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TicketRow {
  token_hash: string;
  profile_id: string;
  chat_ids: string[] | null;
  expires_at: string;
  used_at: string | null;
}

/** The ticket if it exists, is unused and unexpired; otherwise null (all four cases look alike). */
async function liveTicket(db: SupabaseClient, tokenHash: string): Promise<TicketRow | null> {
  const { data, error } = await db
    .from('email_stop_tickets')
    .select('token_hash, profile_id, chat_ids, expires_at, used_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();
  // A failed read is a server error, never "expired": the link may be live (the handler answers 500).
  if (error) throw new Error(`email-stop: ticket read failed: ${error.message}`);
  const row = data as TicketRow | null;
  if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return row;
}

/**
 * Titles of the ticket's chats the person can still see. A failed read of the chats throws (the handler answers 500
 * and the page offers Try again): a silently shorter list would hide "Only mute this chat". A chat whose access check
 * fails is left out, so the list never shows a chat the person may not see.
 */
async function chatsFor(db: SupabaseClient, row: TicketRow): Promise<Array<{ id: string; title: string }>> {
  const ids = row.chat_ids ?? [];
  if (ids.length === 0) return [];
  const { data, error } = await db.from('chat_conversations').select('id, title, kind, event_id').in('id', ids);
  if (error) throw new Error(`email-stop: chat read failed: ${error.message}`);
  const convs = (data ?? []) as Array<{ id: string; title: string | null; kind: string; event_id: string | null }>;
  const eventIds = convs.flatMap((c) => (c.title || !c.event_id ? [] : [c.event_id]));
  const eventTitles = new Map<string, string>();
  if (eventIds.length > 0) {
    const { data: evs, error: evError } = await db.from('events').select('id, title').in('id', eventIds);
    if (evError) throw new Error(`email-stop: event title read failed: ${evError.message}`);
    for (const e of (evs ?? []) as Array<{ id: string; title: string }>) eventTitles.set(e.id, e.title);
  }
  const out: Array<{ id: string; title: string }> = [];
  for (const c of convs) {
    const { data: since, error } = await db.rpc('chat_access_since', { p_conversation: c.id, p_uid: row.profile_id });
    if (error || !since) continue; // not a member any more (or unreadable): do not offer it
    out.push({ id: c.id, title: c.title ?? (c.event_id ? eventTitles.get(c.event_id) : undefined) ?? 'This chat' });
  }
  return out;
}

type Json = (body: unknown, status?: number) => Response;
type StopBody = { t?: unknown; action?: unknown; preferences?: unknown; chats?: unknown };

const EXPIRED = { ok: false, reason: 'expired' };

/** The describe branch: what the ticket can stop; changes NOTHING. */
async function describeTicket(db: SupabaseClient, row: TicketRow) {
  const { data: stops, error } = await db.from('email_kind_stops').select('preference').eq('profile_id', row.profile_id);
  if (error) throw new Error(`email-stop: stop read failed: ${error.message}`);
  const stoppedNow = new Set(((stops ?? []) as Array<{ preference: string }>).map((s) => s.preference));
  return {
    ok: true,
    preferences: NOTIFICATION_PREFERENCES.map((key) => ({ key, stopped: stoppedNow.has(key) })),
    chats: await chatsFor(db, row),
  };
}

/** Validate everything BEFORE the ticket is spent, so a bad request spends nothing. */
function parseStopRequest(
  body: StopBody,
  row: TicketRow,
): { preferences: string[]; chats: string[] } | { error: string } {
  const preferences = Array.isArray(body.preferences) ? body.preferences : [];
  const chats = Array.isArray(body.chats) ? body.chats : [];
  const allowed = NOTIFICATION_PREFERENCES as readonly string[];
  if (!preferences.every((p) => typeof p === 'string' && allowed.includes(p))) return { error: 'invalid preference' };
  const ticketChats = (row.chat_ids ?? []).map((c) => c.toLowerCase());
  if (!chats.every((c) => typeof c === 'string' && UUID_RE.test(c) && ticketChats.includes(c.toLowerCase()))) {
    return { error: 'invalid chat' };
  }
  if (preferences.length === 0 && chats.length === 0) return { error: 'nothing selected' };
  return { preferences: preferences as string[], chats: chats as string[] };
}

/** The stop branch: validate, spend the ticket atomically, apply the stops. */
async function stopWithTicket(db: SupabaseClient, row: TicketRow, tokenHash: string, body: StopBody, json: Json): Promise<Response> {
  const parsed = parseStopRequest(body, row);
  if ('error' in parsed) return json({ error: parsed.error }, 400);

  // Spend atomically: two presses racing cannot both stop.
  const { data: spent, error: spendError } = await db
    .from('email_stop_tickets')
    .update({ used_at: new Date().toISOString() })
    .eq('token_hash', tokenHash)
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .select('token_hash')
    .maybeSingle();
  // A failed spend wrote nothing, so the ticket is still live: a server error, not "expired".
  if (spendError) throw new Error(`email-stop: ticket spend failed: ${spendError.message}`);
  if (!spent) return json(EXPIRED);

  try {
    const result = await applyStops(db, row.profile_id, parsed.preferences, parsed.chats);
    return json({ ok: true, stopped: result.stopped, muted: result.muted });
  } catch (err) {
    // The stop did not fully land: give the ticket back so the person can press again.
    console.error('email-stop: applyStops failed:', err);
    await db.from('email_stop_tickets').update({ used_at: null }).eq('token_hash', tokenHash);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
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

  let body: StopBody = {};
  try {
    body = await req.json();
  } catch { /* not JSON */ }
  const ticket = typeof body.t === 'string' ? body.t : '';
  const expired = EXPIRED;
  // The action is checked before the ticket: it says nothing about any ticket, and a request with no action
  // (the deploy smoke sends {}) is refused with a 400 rather than answered as an expired link.
  if (body.action !== 'describe' && body.action !== 'stop') return json({ error: 'invalid action' }, 400);
  if (!TICKET_RE.test(ticket)) return json(expired);
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return json({ error: 'not configured' }, 500);

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) as SupabaseClient;

  try {
    const tokenHash = await hashTicket(ticket);
    const row = await liveTicket(db, tokenHash);
    if (!row) return json(expired);

    if (body.action === 'describe') return json(await describeTicket(db, row));
    return await stopWithTicket(db, row, tokenHash, body, json);
  } catch (err) {
    console.error('email-stop error:', err);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});

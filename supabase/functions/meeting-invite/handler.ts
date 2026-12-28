/**
 * P1748: email invites to a meeting chat. POST, three actions:
 *
 *   send   (host, signed in: Authorization bearer)  { conversation_id, email } → { ok: true }
 *          circle_invite_prepare checks host, restriction, agent, closed/full and the limits (20 a day per
 *          inviter, 3 an hour per address) under the chat's row lock and stores only sha256(ticket); then the
 *          email goes out, saying "happening now" when the meeting's call is running (P1852). An address that is already a member, or whose account has a block either way with
 *          the host, is answered exactly like a sent one and mailed nothing (the host must not learn of a block).
 *   peek   { t } → what /auth/meeting-invite shows. Spends nothing, so a mail scanner fetching the page
 *          changes nothing (P1380).
 *   redeem { t, name?, termsVersion } → { to } — the human press. In order: refuse an admin's address (normal
 *          sign-in, P1380); find the account by address or create it unconfirmed (P684), resetting an
 *          unconfirmed one (P1487); then ONE database transaction spends the ticket and adds the member, or
 *          records why not (circle_invite_redeem); then a sign-in link is minted for that address, carrying
 *          the terms nonce for an account this press activates (P1487). The ticket is spent and the person
 *          signed in whatever the outcome: a member lands in the chat, anyone else on /m/{code}. A brand-new
 *          account has no profile until that sign-in completes, so its seat is kept on the invite (outcome
 *          'pending') and taken by circle_peek when /m/{code} first loads.
 *
 * Deployed without gateway JWT verification (supabase/no-verify-jwt-functions.txt): peek and redeem come from
 * a browser with no session; the ticket is their credential. send verifies the caller's JWT itself.
 * Accepted (spec Risks): a forwarded invite works once, for whoever presses first, and for an address with
 * no account that press creates the account — same trade as P1380, extended to creation.
 */
export const TICKET_RE = /^[A-Za-z0-9_-]{40,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };

export interface InviteDeps {
  corsHeaders: Record<string, string>;
  appUrl: string;
  getUserId(token: string): Promise<string | null>;
  rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult>;
  hashTicket(ticket: string): Promise<string>;
  newTicket(): string;
  isCurrentTermsVersion(v: unknown): boolean;
  /** The auth account at this address (lower-cased), if any. */
  findAccount(email: string): Promise<{ id: string } | null>;
  createAccount(email: string, name: string): Promise<{ id: string } | null>;
  /** P1487 resetUnconfirmedAccount: 'confirmed' | 'reset' | false. */
  resetUnconfirmed(userId: string, name: string): Promise<'confirmed' | 'reset' | false>;
  setPendingTerms(userId: string, version: string): Promise<string | null>;
  /** hashed_token of a fresh magic link for this address, or null. */
  mintSignIn(email: string): Promise<string | null>;
  /** P1852: is a call running in this meeting right now? Throws when it cannot be read. */
  isCallLive(conversationId: string): Promise<boolean>;
  /** meetingName: P1947, the name the host typed, else null. */
  sendInvite(opts: { to: string; hostName: string; meetingName: string | null; url: string; live: boolean }): Promise<boolean>;
  forgetInvite(tokenHash: string): Promise<void>;
}

type InvitePeek = {
  state: 'ok' | 'used' | 'expired' | 'gone' | 'restricted';
  code?: string | null;
  email?: string;
  has_account?: boolean;
  host_name?: string | null;
  host_avatar_url?: string | null;
  host_avatar_color?: string | null;
  host_has_pledged?: boolean;
};

/** Where a person goes when the press does not end in the meeting: one normal sign-in away from its page. */
export function loginTo(code: string | null | undefined): string {
  const target = code ? `/m/${encodeURIComponent(code)}` : '/chat';
  return `/login?redirect=${encodeURIComponent(target)}`;
}

export function nameFromEmail(email: string): string {
  return email.split('@')[0].replace(/[._+-]+/g, ' ').trim().slice(0, 100) || 'Guest';
}

function sendRefusal(error: { code?: string; message?: string }): { status: number; code: string } {
  switch (error.code) {
    case '42501':
      return { status: 403, code: 'not_allowed' };
    case '55000':
      return { status: 409, code: 'full' };
    case '54000':
      return { status: 429, code: 'too_many' };
    case '22023':
      return { status: 400, code: 'bad_email' };
    default:
      return { status: 500, code: 'internal' };
  }
}

export function createHandler(deps: InviteDeps): (req: Request) => Promise<Response> {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...deps.corsHeaders },
    });

  async function send(req: Request, body: Record<string, unknown>): Promise<Response> {
    const auth = req.headers.get('Authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const uid = token ? await deps.getUserId(token) : null;
    if (!uid) return json({ error: 'not_signed_in' }, 401);
    const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!UUID_RE.test(conversationId)) return json({ error: 'bad_request' }, 400);
    if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: 'bad_email' }, 400);

    const ticket = deps.newTicket();
    const tokenHash = await deps.hashTicket(ticket);
    const { data, error } = await deps.rpc('circle_invite_prepare', {
      p_uid: uid, p_conversation: conversationId, p_email: email, p_token_hash: tokenHash,
    });
    if (error) {
      const r = sendRefusal(error);
      if (r.code === 'internal') console.error('meeting-invite: prepare failed:', error.message);
      return json({ error: r.code }, r.status);
    }
    const prepared = data as { outcome?: string; host_name?: string | null; title?: string | null } | null;
    if (prepared?.outcome !== 'send') return json({ ok: true });

    const url = `${deps.appUrl}/auth/meeting-invite?ticket=${encodeURIComponent(ticket)}`;
    // Read as late as possible, and here rather than from the browser: "happening now" is a fact about the send.
    const live = await deps.isCallLive(conversationId).catch((e) => {
      console.error('meeting-invite: call state unreadable, sending the neutral email:', e instanceof Error ? e.message : e);
      return false;
    });
    const sent = await deps.sendInvite({
      to: email, hostName: prepared.host_name?.trim() || 'Someone', meetingName: prepared.title?.trim() || null, url, live,
    });
    if (!sent) {
      // Not mailed: drop the row so it neither works nor counts against the host's limits.
      await deps.forgetInvite(tokenHash);
      return json({ error: 'send_failed' }, 502);
    }
    return json({ ok: true });
  }

  async function peek(ticket: string): Promise<Response> {
    const { data, error } = await deps.rpc('circle_invite_peek', { p_token_hash: await deps.hashTicket(ticket) });
    if (error) {
      console.error('meeting-invite: peek failed:', error.message);
      return json({ state: 'gone', to: loginTo(null) });
    }
    const p = data as InvitePeek;
    if (p.state !== 'ok') return json({ state: p.state, to: loginTo(p.code) });
    return json({
      state: 'ok',
      email: p.email,
      hasAccount: !!p.has_account,
      hostName: p.host_name ?? null,
      hostAvatarUrl: p.host_avatar_url ?? null,
      hostAvatarColor: p.host_avatar_color ?? null,
      hostHasPledged: !!p.host_has_pledged,
    });
  }

  async function redeem(ticket: string, body: Record<string, unknown>): Promise<Response> {
    if (!deps.isCurrentTermsVersion(body.termsVersion)) return json({ error: 'invalid_terms_version' }, 400);
    const tokenHash = await deps.hashTicket(ticket);
    const { data: peeked, error: peekErr } = await deps.rpc('circle_invite_peek', { p_token_hash: tokenHash });
    if (peekErr) {
      console.error('meeting-invite: peek failed:', peekErr.message);
      return json({ to: loginTo(null), outcome: 'error' });
    }
    const p = peeked as InvitePeek;
    // An admin's address, a used, expired or unknown ticket: normal sign-in, nothing spent, nothing created.
    if (p.state !== 'ok' || !p.email) return json({ to: loginTo(p.code), outcome: p.state });
    const email = p.email;
    const givenName = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    const name = givenName || nameFromEmail(email);

    const resolved = await resolveAccount(email, name);
    if (!resolved) return json({ to: loginTo(p.code), outcome: 'error' });
    const { account, activated } = resolved;

    const { data: redeemed, error: redeemErr } = await deps.rpc('circle_invite_redeem', { p_token_hash: tokenHash, p_uid: account.id });
    if (redeemErr) {
      console.error('meeting-invite: redeem failed:', redeemErr.message);
      return json({ to: loginTo(p.code), outcome: 'error' });
    }
    const r = redeemed as { outcome: string; code?: string | null };
    // Not spent by this press (another press won, it expired meanwhile, or it no longer matches): normal sign-in.
    // pending: a new account has no profile until this sign-in completes; /m/{code} takes the seat on arrival.
    if (!['member', 'ask', 'full', 'gone', 'pending'].includes(r.outcome)) return json({ to: loginTo(p.code), outcome: r.outcome });

    const code = r.code ?? p.code ?? null;
    const to = await signInLink(account.id, email, activated, String(body.termsVersion), code);
    return json({ to: to ?? loginTo(code), outcome: to ? r.outcome : 'error' });
  }

  /** Finds the account for the invited address, or creates an unconfirmed one (P1487). Null = stop, nothing to do. */
  async function resolveAccount(email: string, name: string): Promise<{ account: { id: string }; activated: boolean } | null> {
    const found = await deps.findAccount(email);
    if (found) {
      const outcome = await deps.resetUnconfirmed(found.id, name);
      return outcome ? { account: found, activated: outcome === 'reset' } : null;
    }
    const created = await deps.createAccount(email, name);
    if (created) return { account: created, activated: true };
    // Two presses racing: the other one created it. Use it, as an unconfirmed account.
    const raced = await deps.findAccount(email);
    if (!raced) return null;
    const racedOutcome = await deps.resetUnconfirmed(raced.id, name);
    // Same rule as the found path: only an unconfirmed account is a sign-up (P1748 review round 10).
    return racedOutcome ? { account: raced, activated: racedOutcome === 'reset' } : null;
  }

  /** The /auth/verify link that signs the person in and lands them on the meeting. Null on any failure. */
  async function signInLink(uid: string, email: string, activated: boolean, termsVersion: string, code: string | null): Promise<string | null> {
    let termsNonce: string | null = null;
    if (activated) {
      termsNonce = await deps.setPendingTerms(uid, termsVersion);
      if (!termsNonce) return null;
    }
    const hashed = await deps.mintSignIn(email);
    if (!hashed) return null;
    const params = new URLSearchParams({ token_hash: hashed, type: 'magiclink', redirect: code ? `/m/${code}` : '/chat' });
    if (activated) params.set('source', 'signup');
    if (termsNonce) params.set('terms_nonce', termsNonce);
    return `/auth/verify?${params.toString()}`;
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: deps.corsHeaders });
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    let body: Record<string, unknown> = {};
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch { /* not JSON */ }

    try {
      if (body.action === 'send') return await send(req, body);
      const ticket = typeof body.t === 'string' ? body.t : '';
      if (!TICKET_RE.test(ticket)) return json({ error: 'invalid_ticket' }, 400);
      if (body.action === 'peek') return await peek(ticket);
      if (body.action === 'redeem') return await redeem(ticket, body);
      return json({ error: 'bad_request' }, 400);
    } catch (err) {
      console.error('meeting-invite error:', err);
      return json({ error: 'internal' }, 500);
    }
  };
}

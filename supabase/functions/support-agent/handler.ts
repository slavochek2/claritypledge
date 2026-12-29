/**
 * P1555: request handler for support-agent, separated from the Deno.serve wiring so each gate can be
 * exercised with fakes (handler.test.ts). index.ts owns env, clients, the Gemini call and the email.
 *
 *   POST { ask: { client_id, text }, in_app? }   one question, one answer; in_app: asked in the Android store app (P1897)
 *   POST { send: { client_id, text } }  "Ask the team": one email. Reads neither the AI switch nor the accepted terms.
 *
 * Who may use it, the limits and idempotency are decided in the database (_support_begin, _support_send_begin).
 * Logging rule (as P1453): status codes and fixed codes only, never a message, an answer, an address or a key.
 */
import { TERMS_NOT_ACCEPTED_BODY, TERMS_NOT_ACCEPTED_STATUS } from '../_shared/terms-gate.ts';
import { authUserOrResponse, gateRequest, readJsonBody } from '../_shared/user-call-gates.ts';
import {
  buildSupportRequest, buildTeamEmail, MAX_QUESTION_CHARS, parseSupportAnswer,
  type SupportRequest, type SupportRun, type TeamEmail,
} from '../_shared/support-agent.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Cors = Record<string, string>;

export interface SupportDeps {
  cors: Cors;
  envReady: boolean;
  /** The support key is set on this project. The switch members see is in the database. */
  aiReady: boolean;
  appUrl: string;
  authUser(token: string): Promise<string | null>;
  hasTerms(userId: string): Promise<boolean>;
  rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { code?: string } | null }>;
  account(userId: string): Promise<{ email: string; name: string | null } | null>;
  /** One Gemini call: status 0 on a network error, `body` only when ok. */
  callModel(request: SupportRequest): Promise<{ status: number; body: unknown | null }>;
  /** P1945: the language this member uses the app in, for the names of buttons; absent or null: English. */
  languageOf?(userId: string): Promise<string | null>;
  /** True only when the provider took the email. */
  emailTeam(email: TeamEmail): Promise<boolean>;
}

/** What SUPPORT_EMAIL_TO reads as when it is not set. */
export const NOT_CONFIGURED = 'not-configured';

/** Sends to the one configured address. No address, or nothing taken by the provider (null), is a failed send. */
export function teamSender(to: string, send: (to: string, email: TeamEmail) => Promise<string | null>): SupportDeps['emailTeam'] {
  return async (email) => (to === NOT_CONFIGURED || to === '' ? false : (await send(to, email)) !== null);
}

function json(body: unknown, status: number, cors: Cors): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors } });
}

const unavailable = (cors: Cors) => json({ error: 'Service temporarily unavailable' }, 503, cors);

interface Entry { client_id?: unknown; text?: unknown }
/** The id and the trimmed text, or null when either is missing. */
function entryOf(v: unknown): { clientId: string; text: string } | null {
  const e = (v ?? {}) as Entry;
  if (typeof e.client_id !== 'string' || !UUID_RE.test(e.client_id) || typeof e.text !== 'string') return null;
  const text = e.text.trim();
  return text ? { clientId: e.client_id, text } : null;
}

interface Begun extends SupportRun { status: string; message_id: string; attempt: number }

/** What _support_begin said instead of "run": nothing to call the model for. */
function notRun(status: string, cors: SupportDeps['cors']): Response {
  if (status === 'hidden') return json({ error: 'Not available', code: 'NOT_AVAILABLE' }, 404, cors);
  if (status === 'disabled') return json({ state: 'disabled' }, 503, cors);
  if (status === 'capped') return json({ state: 'capped' }, 429, cors);
  if (status === 'running') return json({ state: 'running' }, 202, cors);
  return json({ state: status }, 200, cors);
}

const languageFor = async (d: SupportDeps, userId: string): Promise<string | null> => (await d.languageOf?.(userId)) ?? null;

async function ask(d: SupportDeps, userId: string, entry: { clientId: string; text: string }, inApp: boolean): Promise<Response> {
  if ([...entry.text].length > MAX_QUESTION_CHARS) return json({ error: 'Too long', code: 'TOO_LONG' }, 400, d.cors);
  if (!d.aiReady) return json({ state: 'disabled' }, 503, d.cors);
  if (!(await d.hasTerms(userId))) return json(TERMS_NOT_ACCEPTED_BODY, TERMS_NOT_ACCEPTED_STATUS, d.cors);

  const { data, error } = await d.rpc('_support_begin', { p_owner: userId, p_client_id: entry.clientId, p_body: entry.text });
  if (error || !data) {
    console.error('support-agent: begin failed', { code: error?.code });
    return unavailable(d.cors);
  }
  const run: Begun = { ...(data as Begun), inApp };
  if (run.status !== 'run') return notRun(run.status, d.cors);

  // cost 0 releases the reservation; null keeps it, because what the call used is unknown
  const fail = async (code: string, cost: number | null, httpStatus: number, state = 'failed') => {
    console.error('support-agent: no answer', { code });
    await d.rpc('_support_fail', { p_message: run.message_id, p_attempt: run.attempt, p_code: code, p_cost: cost });
    return json({ state }, httpStatus, d.cors);
  };

  let request: SupportRequest;
  try {
    request = buildSupportRequest({ ...run, language: await languageFor(d, userId) });
  } catch {
    return await fail('too_large', 0, 422);
  }
  const { status, body } = await d.callModel(request);
  if (!body) {
    const refusedUpfront = status >= 400 && status < 500;
    const capped = status === 429 || status === 403; // the provider's quota, or the key's own spend cap
    return await fail(status ? `http_${status}` : 'network', refusedUpfront ? 0 : null, capped ? 429 : 502, capped ? 'capped' : 'failed');
  }
  const outcome = parseSupportAnswer(body, run);
  if (!outcome.ok) return await fail(outcome.code, outcome.costUsd, 502);

  const done = await d.rpc('_support_finish', {
    p_message: run.message_id, p_attempt: run.attempt, p_text: outcome.text, p_links: outcome.links,
    p_offer_team: outcome.offerTeam, p_cost: outcome.costUsd,
  });
  if (done.error) {
    console.error('support-agent: finish failed', { code: done.error.code });
    return unavailable(d.cors);
  }
  // false: a newer attempt owns the question now
  return json({ state: done.data === true ? 'done' : 'running' }, done.data === true ? 200 : 202, d.cors);
}

async function send(d: SupportDeps, userId: string, entry: { clientId: string; text: string }): Promise<Response> {
  const { data: status, error } = await d.rpc('_support_send_begin', { p_owner: userId, p_client_id: entry.clientId });
  if (error || typeof status !== 'string') {
    console.error('support-agent: send begin failed', { code: error?.code });
    return unavailable(d.cors);
  }
  if (status === 'hidden') return json({ error: 'Not available', code: 'NOT_AVAILABLE' }, 404, d.cors);
  if (status === 'already') return json({ state: 'sent' }, 200, d.cors);
  if (status === 'sending') return json({ state: 'sending' }, 202, d.cors);
  if (status === 'capped') return json({ state: 'capped' }, 429, d.cors);

  let ok = false;
  try {
    const account = await d.account(userId);
    ok = account ? await d.emailTeam(buildTeamEmail({ ownerId: userId, ...account, text: entry.text, appUrl: d.appUrl })) : false;
  } catch (e) {
    console.error('support-agent: send failed', { error: (e as Error).name });
  }
  const finished = await d.rpc('_support_send_finish', { p_owner: userId, p_client_id: entry.clientId, p_ok: ok });
  if (finished.error) console.error('support-agent: send finish failed', { code: finished.error.code });
  return ok ? json({ state: 'sent' }, 200, d.cors) : json({ state: 'failed' }, 502, d.cors);
}

export async function handleSupport(req: Request, d: SupportDeps): Promise<Response> {
  const gate = gateRequest(req, d);
  if (gate) return gate;
  const auth = await authUserOrResponse(req, d);
  if (auth instanceof Response) return auth;
  const body = await readJsonBody<{ ask?: unknown; send?: unknown; in_app?: unknown } | null>(req, d.cors);
  if (body instanceof Response) return body;
  const asking = entryOf(body?.ask);
  const sending = entryOf(body?.send);
  if (asking && !sending) return await ask(d, auth.userId, asking, body?.in_app === true);
  if (sending && !asking) return await send(d, auth.userId, sending);
  return json({ error: 'Nothing to do' }, 400, d.cors);
}

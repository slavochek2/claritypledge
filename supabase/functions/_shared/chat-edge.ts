/**
 * Plumbing shared by the chat edge functions (chat-voice, chat-media): the JSON responder, the request-body
 * parse, and the service-role Supabase client with its RPC helper. One copy, so a fix lands in both.
 */
import { createClient } from '@supabase/supabase-js';
import { bearerUserId } from './bearer.ts';
import { secretMatches } from './secret-matches.ts';

export type JsonResponder = (status: number, body: unknown) => Response;

/** A JSON response carrying the request's CORS headers. */
export function makeJson(corsHeaders: Record<string, string>): JsonResponder {
  return (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
}

/** The request body as a plain JSON object, or null when it is missing, garbled, null, a scalar or an array. */
export async function readJsonObject(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await req.json();
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export type RpcError = { code?: string; message?: string } | null;

/**
 * The service-role client plus `rpc(name, args, tolerate)`: a Postgres error code listed in `tolerate`
 * comes back as `{ data: null, code }`; any other error throws with the function name and code.
 */
export function createServiceRpc(url: string, serviceRoleKey: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = createClient<any>(url, serviceRoleKey, { auth: { persistSession: false } });

  async function rpc<T>(name: string, args: Record<string, unknown>, tolerate: string[] = []): Promise<{ data: T | null; code: string | null }> {
    const { data, error } = (await service.rpc(name, args)) as { data: T | null; error: RpcError };
    if (error) {
      if (error.code && tolerate.includes(error.code)) return { data: null, code: error.code };
      throw new Error(`${name} failed: ${error.code ?? ''} ${error.message ?? ''}`.trim());
    }
    return { data, code: null };
  }

  return { service, rpc };
}

export interface EdgeGate {
  corsHeaders: Record<string, string>;
  envReady: boolean;
}

/**
 * The first gates every chat function shares: CORS preflight, env present (500), body parses as an object (400).
 * Returns the response to send, or the JSON responder and the parsed body to carry on with.
 */
export async function openRequest(
  req: Request,
  gate: EdgeGate,
  errors: { internal: string; invalidBody: string },
): Promise<{ response: Response } | { json: JsonResponder; body: Record<string, unknown> }> {
  const json = makeJson(gate.corsHeaders);
  if (req.method === 'OPTIONS') return { response: new Response('ok', { headers: gate.corsHeaders }) };
  if (!gate.envReady) return { response: json(500, { error: errors.internal }) };
  const body = await readJsonObject(req);
  if (!body) return { response: json(400, { error: errors.invalidBody }) };
  return { json, body };
}

/** Mode `sweep`: the x-cron-secret, never a user JWT (401), then the sweep itself; a failure logs its message only (500). */
export async function runSweepMode(
  req: Request,
  json: JsonResponder,
  fn: string,
  cronSecret: string,
  errors: { unauthorized: string; internal: string },
  run: () => Promise<Record<string, unknown>>,
): Promise<Response> {
  if (!secretMatches(req.headers.get('x-cron-secret'), cronSecret)) return json(401, { error: errors.unauthorized });
  try {
    return json(200, { ok: true, ...(await run()) });
  } catch (err) {
    console.error(`${fn} sweep failed`, err instanceof Error ? err.message : 'unknown');
    return json(500, { error: errors.internal });
  }
}

/**
 * Every non-sweep mode is a signed-in user: the Bearer JWT must resolve (401), then the mode's handler runs.
 * A throw logs the message only, never the request or its payload (500); an unknown mode is 400.
 */
export async function runUserMode(
  req: Request,
  json: JsonResponder,
  fn: string,
  mode: unknown,
  getUserId: (token: string) => Promise<string | null>,
  errors: { unauthorized: string; internal: string; invalidMode: string },
  handlers: Record<string, (userId: string) => Promise<Response>>,
): Promise<Response> {
  const userId = await bearerUserId(req, getUserId);
  if (!userId) return json(401, { error: errors.unauthorized });
  try {
    const handler = typeof mode === 'string' && Object.hasOwn(handlers, mode) ? handlers[mode] : null;
    if (handler) return await handler(userId);
  } catch (err) {
    console.error(`${fn} failed`, mode, err instanceof Error ? err.message : 'unknown');
    return json(500, { error: errors.internal });
  }
  return json(400, { error: errors.invalidMode });
}

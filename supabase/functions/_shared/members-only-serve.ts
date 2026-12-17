/**
 * P1809: `serve` for a server function that is not for a meeting's guest (a held account). It refuses a guest's token before the
 * function runs, so the function itself needs no check. Use it in place of the std `serve` or `Deno.serve`.
 * `buildCorsHeaders` is passed through because every such function needs it too.
 */
import { serve as listenStd } from 'https://deno.land/std@0.168.0/http/server.ts';
import { buildCorsHeaders } from './cors.ts';
import { claimsHeldAccount, guestNotAllowed } from './guest.ts';

export { buildCorsHeaders };

type Handler = (req: Request) => Response | Promise<Response>;

const membersOnly = (handler: Handler): Handler => (req) =>
  claimsHeldAccount(req) ? guestNotAllowed(buildCorsHeaders(req)) : handler(req);

/** In place of `Deno.serve`. */
export function serve(handler: Handler): void {
  Deno.serve(membersOnly(handler));
}

/** In place of the std `serve` (import it `as serve`), for the functions and their tests that run on that server. */
export function stdServe(handler: Handler): void {
  void listenStd(membersOnly(handler));
}

/** The answer to a browser's CORS preflight, or null when the request is not one. */
export function preflight(req: Request, corsHeaders: Record<string, string>): Response | null {
  return req.method === 'OPTIONS' ? new Response('ok', { headers: corsHeaders }) : null;
}

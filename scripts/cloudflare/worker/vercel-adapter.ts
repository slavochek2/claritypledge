/**
 * P1990: runs the api/ handlers, written for Vercel's (req, res), on Cloudflare. The handlers stay unchanged, so
 * the same code still deploys to Vercel. Only what the handlers use exists here; anything else throws on call.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';

export type VercelHandler = (req: VercelRequest, res: VercelResponse) => unknown;

/** A repeated key becomes an array, as on Vercel (api/og.ts guards against it). */
function queryOf(search: URLSearchParams): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(search.keys())) {
    const all = search.getAll(key);
    out[key] = all.length > 1 ? all : (all[0] ?? '');
  }
  return out;
}

const MAX_BODY_BYTES = 64 * 1024; // the only body a handler reads is a CSP report, which it caps at 8 KB itself

/** The body as text, or null when it is over the cap. Counts while reading: a request need not declare its length. */
async function readBody(request: Request): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function runVercelHandler(handler: VercelHandler, request: Request, search: URLSearchParams): Promise<Response> {
  const bodyText = request.method === 'GET' || request.method === 'HEAD' ? undefined : await readBody(request);
  if (bodyText === null) return new Response('Payload Too Large', { status: 413 });

  const headers = new Headers();
  let status = 200;
  let body: string | null = null;

  const res = {
    setHeader(name: string, value: string) { headers.set(name, value); return res; },
    status(code: number) { status = code; return res; },
    send(content: string) { body = content; return res; },
    end(content?: string) { if (content !== undefined) body = content; return res; },
    redirect(code: number, location: string) { status = code; headers.set('Location', location); return res; },
  };
  const req = {
    method: request.method,
    headers: Object.fromEntries(request.headers),
    query: queryOf(search),
    body: bodyText,
  };

  await handler(req as unknown as VercelRequest, res as unknown as VercelResponse);
  const empty = request.method === 'HEAD' || status === 204 || status === 304;
  return new Response(empty ? null : body, { status, headers });
}

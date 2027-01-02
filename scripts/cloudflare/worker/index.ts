/**
 * P1990: claritypledge.com on Cloudflare. Pages and /api/* run through here; the folders in direct-paths.ts do not.
 */
import vercelConfig from '../../../vercel.json';
import cspReport from '../../../api/csp-report.js';
import og from '../../../api/og.js';
import seriesRedirect from '../../../api/series-redirect.js';
import { createHostRules, type HostConfig, type RequestFacts } from './host-rules';
import { runVercelHandler, type VercelHandler } from './vercel-adapter';

interface Env { ASSETS: { fetch(request: Request): Promise<Response> } }

const rules = createHostRules(vercelConfig as HostConfig);

const API: Record<string, VercelHandler> = {
  '/api/csp-report': cspReport,
  '/api/og': og,
  '/api/series-redirect': seriesRedirect,
};

function file(env: Env, request: Request, path: string): Promise<Response> {
  const url = new URL(request.url);
  url.pathname = path.endsWith('/') ? `${path}index.html` : path;
  url.search = '';
  return env.ASSETS.fetch(new Request(url, request));
}

async function answer(request: Request, env: Env, facts: RequestFacts): Promise<Response> {
  const api = API[facts.path];
  if (api) return runVercelHandler(api, request, facts.search);

  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });

  const exact = await file(env, request, facts.path);
  if (exact.status !== 404) return exact;

  const target = rules.rewrite(facts);
  if (!target) return new Response('Not found', { status: 404 });
  const targetApi = API[target.path];
  return targetApi ? runVercelHandler(targetApi, request, target.search) : file(env, request, target.path);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const facts: RequestFacts = { host: url.hostname, path: url.pathname, search: url.searchParams, header: (n) => request.headers.get(n) };

    const redirect = rules.redirect(facts);
    const response = redirect
      ? new Response(null, { status: redirect.status, headers: { Location: redirect.location, 'Cache-Control': 'public, max-age=0, must-revalidate' } })
      : await answer(request, env, facts).catch((error: unknown) => {
        // Uncaught, it would become Cloudflare's own error page, without the site's security headers.
        console.error('request failed', facts.path.split('/')[1], error instanceof Error ? error.message : 'unknown error');
        return new Response('Internal Server Error', { status: 500, headers: { 'Cache-Control': 'no-store' } });
      });
    const headers = new Headers(response.headers);
    for (const [name, value] of rules.headers(facts)) headers.set(name, value);
    // The test address must never be indexed; the real domain keeps exactly what vercel.json says.
    if (url.hostname.endsWith('.workers.dev')) headers.set('X-Robots-Tag', 'noindex, nofollow');
    return new Response(response.body, { status: response.status, headers });
  },
};

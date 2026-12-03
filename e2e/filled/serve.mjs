/**
 * P1765 harness server: serves a built dist/ the way the Vercel deployment does for the
 * properties filled pages depend on, with no Vercel account.
 *
 *  - a file that exists is served as is (assets are immutable, the rest revalidates);
 *  - otherwise vercel.json "rewrites" apply in order (header conditions honoured; /api targets
 *    skipped), with the first match winning;
 *  - vercel.json "redirects" without a condition apply first, before any file or rewrite, as on
 *    Vercel (a permanent one answers 308); a rewrite's destination is never redirected again;
 *  - vercel.json "headers" apply to the REQUEST path, before any rewrite, as on Vercel;
 *  - request header `x-p1765-plain: 1` serves the plain index.html instead of the rewrite
 *    target, for comparing a filled page with what the same address served before;
 *  - the file <ROOT>/down makes the server drop every connection (an offline switch).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { pathToRegexp, compile } = require('path-to-regexp');

const PORT = Number(process.env.FILLED_PORT);
const ROOT = process.env.FILLED_ROOT;
const DIST = process.env.FILLED_DIST;
const BACKEND = process.env.FILLED_BACKEND_ORIGIN || '';
if (!PORT || !ROOT || !DIST) {
  console.error('serve.mjs: FILLED_PORT, FILLED_ROOT and FILLED_DIST are required');
  process.exit(2);
}

const vercel = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8'));
const headerRules = (vercel.headers || []).map((h) => ({ re: pathToRegexp(h.source, [], { strict: true, sensitive: true }), headers: h.headers }));
const rewriteRules = (vercel.rewrites || []).map((r) => ({ re: pathToRegexp(r.source, [], { strict: true, sensitive: true }), rule: r }));

const redirectRules = (vercel.redirects || [])
  .filter((r) => !r.has && !r.destination.startsWith('/api'))
  .map((r) => ({ re: pathToRegexp(r.source, [], { strict: true, sensitive: true }), keys: (() => { const k = []; pathToRegexp(r.source, k, { strict: true, sensitive: true }); return k; })(), rule: r }));

function redirectTarget(urlPath) {
  for (const { re, keys, rule } of redirectRules) {
    const m = re.exec(urlPath);
    if (!m) continue;
    const params = Object.fromEntries(keys.map((k, i) => [k.name, m[i + 1]]));
    return { location: compile(rule.destination, { encode: (x) => x })(params), status: rule.permanent ? 308 : 307 };
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.map': 'application/json', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4',
};

function hasMatches(rule, req) {
  return (rule.has || []).every((cond) => {
    if (cond.type !== 'header') return false;
    const v = req.headers[cond.key.toLowerCase()];
    return v !== undefined && new RegExp(`^${cond.value}$`).test(String(v));
  });
}

function rewriteTarget(urlPath, req) {
  for (const { re, rule } of rewriteRules) {
    if (!re.test(urlPath) || !hasMatches(rule, req)) continue;
    if (rule.destination.startsWith('/api')) continue;
    return rule.destination.split('?')[0];
  }
  return null;
}

function send(req, res, status, file, cacheControl, urlPath) {
  for (const { re, headers } of headerRules) {
    if (re.test(urlPath)) for (const h of headers) res.setHeader(h.key, h.value);
  }
  // The only departure from vercel.json: a build made against the TEST backend must be allowed to
  // reach it (production's policy allows *.supabase.co only). Applied to every response alike.
  const csp = res.getHeader('Content-Security-Policy');
  if (BACKEND && typeof csp === 'string') {
    res.setHeader('Content-Security-Policy', csp.replace(/connect-src /, () => `connect-src ${BACKEND} ${BACKEND.replace(/^http/, 'ws')} `));
  }
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.writeHead(status);
  fs.createReadStream(file).pipe(res);
}

const isFile = (f) => fs.existsSync(f) && fs.statSync(f).isFile();

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (urlPath === '/__bench/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  if (fs.existsSync(path.join(ROOT, 'down'))) {
    req.socket.destroy();
    return;
  }
  const redirect = redirectTarget(urlPath);
  if (redirect) {
    res.writeHead(redirect.status, { Location: redirect.location, 'Cache-Control': 'public, max-age=0, must-revalidate' });
    res.end();
    return;
  }
  const file = path.normalize(path.join(DIST, urlPath));
  if (!file.startsWith(DIST)) {
    res.writeHead(400);
    res.end();
    return;
  }
  if (urlPath !== '/' && isFile(file)) {
    const cache = urlPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate';
    send(req, res, 200, file, cache, urlPath);
    return;
  }
  if (urlPath.startsWith('/assets/')) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  const target = rewriteTarget(urlPath, req);
  const plain = req.headers['x-p1765-plain'] === '1';
  const served = !target || plain ? path.join(DIST, 'index.html') : path.join(DIST, target);
  send(req, res, 200, served, 'public, max-age=0, must-revalidate', urlPath);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`p1765 server on http://localhost:${PORT} serving ${DIST}`);
});

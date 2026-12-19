#!/usr/bin/env node
/**
 * P1555: run by hand, before launch and after a guide change. Checks that every story and point the guide links to is
 * public and current on production and every video still exists. Reads only, with the public key the website itself uses.
 *
 *   node scripts/support-guide-live-check.mjs [--guide FILE] [--env FILE]   exit 1 when one is missing
 */
import { readFileSync } from 'node:fs';
import { appRoutes, readGuide } from './support-guide.mjs';

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const env = Object.fromEntries(
  readFileSync(arg('--env', '.env.prod'), 'utf8')
    .split('\n')
    .map((l) => l.match(/^(VITE_SUPABASE_URL|VITE_SUPABASE_ANON_KEY)=["']?([^"'\s]+)/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const { links } = readGuide(readFileSync(arg('--guide', 'docs/support-guide.md'), 'utf8'), appRoutes());

const playsOnYouTube = async (url) => {
  const page = await (await fetch(url, { headers: { 'Accept-Language': 'en' } })).text();
  return /"playabilityStatus":\{"status":"OK"/.test(page) && /"isPrivate":false/.test(page);
};

const missing = [];
let checked = 0;
for (const [id, { to }] of Object.entries(links)) {
  const story = to.match(/^\/story\/([0-9a-f-]{36})$/)?.[1];
  const point = to.match(/^\/point\/([0-9a-f-]{36})$/)?.[1];
  const video = to.match(/watch\?v=([\w-]+)$/)?.[1];
  if (!story && !point && !video) continue;
  checked++;
  // A point that was replaced by a newer wording is missing too: the guide would teach the old one.
  const rest = story ? `stories?select=id&visibility=eq.public&id=eq.${story}` : point && `points?select=id&visibility=eq.public&superseded_by=is.null&id=eq.${point}`;
  const res = rest
    ? await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${rest}`, { headers: { apikey: env.VITE_SUPABASE_ANON_KEY } })
    : await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(to)}`);
  // 401 from YouTube also means "public, but embedding is off": then the video's own page decides.
  if (video && res.status === 401 && (await playsOnYouTube(to))) continue;
  if (!res.ok || (rest && (await res.json()).length !== 1)) missing.push(`${id}: ${to} (HTTP ${res.status})`);
}
if (checked === 0) missing.push('no story, point or video link found in the guide');
if (missing.length) {
  console.error(`support guide, production: ${missing.length} problem(s)\n- ${missing.join('\n- ')}`);
  process.exit(1);
}
console.log(`support guide, production: ok, ${checked} stories, points and videos`);

#!/usr/bin/env node
/**
 * P1555: run by hand, before launch and after a guide change. Checks that every story the guide links to is
 * public on production and every video still exists. Reads only, with the public key the website itself uses.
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

const missing = [];
let checked = 0;
for (const [id, { to }] of Object.entries(links)) {
  const story = to.match(/^\/story\/([0-9a-f-]{36})$/)?.[1];
  const video = to.match(/watch\?v=([\w-]+)$/)?.[1];
  if (!story && !video) continue;
  checked++;
  const res = story
    ? await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/stories?select=id&visibility=eq.public&id=eq.${story}`, { headers: { apikey: env.VITE_SUPABASE_ANON_KEY } })
    : await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(to)}`);
  if (!res.ok || (story && (await res.json()).length !== 1)) missing.push(`${id}: ${to} (HTTP ${res.status})`);
}
if (checked === 0) missing.push('no story or video link found in the guide');
if (missing.length) {
  console.error(`support guide, production: ${missing.length} problem(s)\n- ${missing.join('\n- ')}`);
  process.exit(1);
}
console.log(`support guide, production: ok, ${checked} stories and videos`);
